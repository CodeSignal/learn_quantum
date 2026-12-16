import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {validateGate, simulate, sample, labels, measurePair} from './quantum.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.env.QUANTUM_CONFIG ?? path.join(root, 'config.json');
const practice = JSON.parse(fs.readFileSync(configPath, 'utf8'));
if (typeof practice?.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(practice.id) || !Number.isSafeInteger(practice.version) ||
    practice.qubits !== 2 || !Array.isArray(practice.gates) || !practice.gates.length ||
    !practice.gates.every(op => ['H','X','CX','Z'].includes(op)) ||
    !Array.isArray(practice.starter) || practice.starter.length > 24 ||
    !practice.features || typeof practice.features !== 'object' || Array.isArray(practice.features) ||
    !Object.values(practice.features).every(value => typeof value === 'boolean')) {
  throw Error('Invalid two-qubit practice configuration.');
}
practice.starter = practice.starter.map(g => validateGate(g, practice));
if (practice.features.prediction && (!Array.isArray(practice.choices) || !practice.choices.length ||
    !practice.choices.every(choice => typeof choice === 'string'))) {
  throw Error('Predictions require a list of choices.');
}
if (practice.predictionAfter !== undefined) {
  if (!Array.isArray(practice.predictionAfter)) throw Error('predictionAfter must be a gate list.');
  practice.predictionAfter = practice.predictionAfter.map(g => validateGate(g,practice));
}
if (practice.comparison !== undefined) {
  const circuits = practice.comparison?.circuits;
  if (!Array.isArray(circuits) || circuits.length !== 2 || practice.starter.length) {
    throw Error('A comparison requires two prepared circuits and an empty starter.');
  }
  const ids = new Set();
  for (const circuit of circuits) {
    if (typeof circuit?.id !== 'string' || !circuit.id || ids.has(circuit.id) ||
        typeof circuit.label !== 'string' || !circuit.label.trim() ||
        !Array.isArray(circuit.gates) || circuit.gates.length > 24) {
      throw Error('Invalid prepared circuit.');
    }
    ids.add(circuit.id);
    circuit.gates = circuit.gates.map(g => validateGate(g, practice));
  }
}
const directory = process.env.QUANTUM_SESSION_DIR || path.join(root, '.session');
fs.mkdirSync(directory, {recursive:true});
const savePath = path.join(directory, practice.id + '-v' + practice.version + '.json');
function fresh(p, revision=0) {
  if (p.comparison) {
    return {configVersion:p.version, practiceId:p.id, revision, measurementBasis:'Z', basisChanges:0};
  }
  return {configVersion:p.version, practiceId:p.id, revision, gates:structuredClone(p.starter),
    history:[], redo:[], step:p.starter.length, prediction:'', sample:null};
}
function restore() {
  if (fs.existsSync(savePath)) return JSON.parse(fs.readFileSync(savePath));
  // The pilot stored multiple attempts in a single file. Import only this task.
  const legacyPath = path.join(directory, 'session-v' + practice.version + '.json');
  const saved = fs.existsSync(legacyPath) && JSON.parse(fs.readFileSync(legacyPath)).sessions?.[practice.id];
  if (!saved) return fresh(practice);
  const state = fresh(practice);
  for (const key of Object.keys(state)) state[key] = saved[key] ?? state[key];
  return state;
}
function predictionAvailable(p, s) {
  return !!p.features.prediction && (p.predictionAfter || []).every((gate, i) => {
    const actual = s.gates[i];
    return actual && actual.op === gate.op && actual.target === gate.target && actual.control === gate.control;
  });
}
function clearInvalidPrediction(s) {
  if (!practice.comparison && (!predictionAvailable(practice,s) || !practice.choices.includes(s.prediction))) {
    s.prediction = '';
  }
}
let session = restore();
clearInvalidPrediction(session);
function persist(next) {
  clearInvalidPrediction(next);
  fs.writeFileSync(savePath + '.tmp', JSON.stringify(next));
  fs.renameSync(savePath + '.tmp', savePath);
  session = next;
}
function edit(s,gates) {
  s.gates=gates; s.step=gates.length; s.sample=null;
}
function update(s,p,a) {
  if (p.comparison) {
    if (a.action !== 'basis' || !['X','Z'].includes(a.basis)) throw Error('Invalid comparison action.');
    if (s.measurementBasis !== a.basis) {
      s.measurementBasis = a.basis;
      s.basisChanges++;
      s.revision++;
    }
    return s;
  }
  switch (a.action) {
    case 'reset': return fresh(p,s.revision+1);
    case 'add':
    case 'delete': {
      const gates = s.gates.slice();
      if (a.action === 'add') {
        if (gates.length>=24) throw Error('This workspace fits 24 gates.');
        gates.push(validateGate(a.gate,p));
      } else {
        if (!Number.isInteger(a.index) || !gates[a.index]) throw Error('Choose a gate to remove.');
        gates.splice(a.index,1);
      }
      s.history=[...s.history.slice(-63),s.gates]; s.redo=[]; edit(s,gates); break;
    }
    case 'undo':
    case 'redo': {
      const [from,to] = a.action === 'undo' ? [s.history,s.redo] : [s.redo,s.history];
      if (!from.length) throw Error('No edit available.');
      to.push(s.gates); edit(s,from.pop()); break;
    }
    case 'step':
      if (!p.features.inspectSteps || !Number.isInteger(a.step) || a.step<0 || a.step>s.gates.length) throw Error('Choose a circuit step.');
      s.step=a.step; break;
    case 'prediction':
      if (!predictionAvailable(p,s) || !['',...p.choices].includes(a.value)) throw Error('Choose a listed prediction.');
      s.prediction=a.value; break;
    case 'sample': {
      if (!p.features.sampling || s.step !== s.gates.length) throw Error('Inspect the final step to sample.');
      const seed=randomBytes(4).readUInt32LE();
      s.sample={revision:s.revision+1, basis:'Z',shots:128,seed,counts:sample(simulate(s.gates).probabilities,128,seed)};
      break;
    }
    default: throw Error('Unknown action.');
  }
  s.revision++; return s;
}
function preparedCircuits(p,s) {
  return p.comparison.circuits.map(({id,label,gates}) => ({
    id, label, authoredGates:gates, measurement:measurePair(gates,s.measurementBasis)
  }));
}
function view(p,s) {
  if (p.comparison) return {practice:p, state:s, circuits:preparedCircuits(p,s)};

  const {history,redo,...state} = s;
  return {practice:p, state:{...state,predictionAvailable:predictionAvailable(p,s),canUndo:!!history.length,canRedo:!!redo.length},
    result:p.features.liveResults ? simulate(s.gates.slice(0,s.step)) : null};
}
function evidence(p,s) {
  if (p.comparison) {
    return {schemaVersion:3, state:{
      practiceId:p.id, configVersion:p.version, revision:s.revision, initialBasis:'00', qubits:p.qubits,
      order:'q1 q0', measurementBasis:s.measurementBasis,
      learnerEdits:{basisChanges:s.basisChanges, gateEdits:[]}, circuits:preparedCircuits(p,s)
    }, task:{}};
  }

  const gates = s.gates.map(g => validateGate(g,p));
  const state = {practiceId:p.id, configVersion:p.version, revision:s.revision,
    initialBasis:'00', qubits:p.qubits, order:'q1 q0', basis:'Z', starterGates:p.starter, gates, labels,
    ...simulate(gates), sample:s.sample};
  return {schemaVersion:2, state, task:predictionAvailable(p,s) && s.prediction ? {prediction:s.prediction} : {}};
}
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.ttf':'font/ttf'};
const assets = JSON.parse(fs.readFileSync(path.join(root,'assets.json'),'utf8'));
const routes = new Map(assets.map(file => {
  const url = file === 'public/index.html' ? '/' : '/' + file.replace(/^public\//,'');
  return [url,file];
}));
const server=http.createServer(async(req,res)=>{
  function send(status,body,type='application/json') {
    res.writeHead(status,{'content-type':type.startsWith('font/') ? type : type+'; charset=utf-8','cache-control':'no-store'});
    res.end(type==='application/json'?JSON.stringify(body):body);
  }
  try {
    const url=new URL(req.url,'http://localhost');
    if (url.searchParams.has('practice') && url.searchParams.get('practice') !== practice.id) {
      return send(404,{error:'This session belongs to a different practice.'});
    }
    if (req.method==='GET') {
      if (url.pathname==='/api/view') return send(200,view(practice,session));
      if (['/api/state','/api/task','/api/run'].includes(url.pathname)) {
        const both=evidence(practice,session);
        const value=url.pathname==='/api/run'?both:both[url.pathname.slice(5)];
        return url.searchParams.get('format')==='text'?send(200,JSON.stringify(value,null,2),'text/plain'):send(200,value);
      }
      const file=routes.get(url.pathname);
      if (!file) return send(404,{error:'Unknown resource.'});
      return send(200,fs.readFileSync(path.join(root,file)),types[path.extname(file)]);
    }
    if (req.method !== 'POST' || url.pathname !== '/api/action') return send(404,{error:'Unknown resource.'});
    if (!req.headers['content-type']?.startsWith('application/json') || (req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)) return send(403,{error:'Use the local workspace.'});
    let raw='';
    for await (const part of req) { raw+=part; if (raw.length>4096) return send(413,{error:'Request too large.'}); }
    const a=JSON.parse(raw);
    // Read the latest revision after the asynchronous body read.
    if (a.practiceId !== practice.id || a.configVersion !== practice.version || a.revision !== session.revision) {
      return send(409,{error:'The session changed. Your view has been refreshed.'});
    }
    persist(update(structuredClone(session),practice,a));
    send(200,view(practice,session));
  } catch (err) { send(400,{error:err.message}); }
});
server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1',()=>console.log('Quantum lab listening on',server.address()));
