import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const run = promisify(execFile);
const h = {op:'H',target:0};
const cx = {op:'CX',control:0,target:1};

test('native submission reads the current single-practice session without any grading action',async t=>{
  const dir = await mkdtemp(path.join(os.tmpdir(),'quantum-submit-test-'));
  let child, base, port, view;
  async function start(config='config.json') {
    child = spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,PORT:'0',
      QUANTUM_CONFIG:config, QUANTUM_SESSION_DIR:dir},stdio:['ignore','pipe','inherit']});
    const [out] = await once(child.stdout,'data');
    port = String(out).match(/port: (\d+)/)[1];
    base = 'http://127.0.0.1:'+port;
    view = await (await fetch(base+'/api/view')).json();
  }
  async function stop() {
    if (child && child.exitCode===null && !child.killed) {
      const done = once(child,'exit'); child.kill(); await done;
    }
  }
  async function submit() {
    const {stdout,stderr} = await run(path.join(root,'main.sh'),[],{cwd:dir,env:{...process.env,PORT:port}});
    assert.equal(stderr,'');
    const output = JSON.parse(stdout);
    assert.doesNotMatch(stdout,/"(?:checked|assessment|rule|pass|verdict|grade)"\s*:/);
    return output;
  }
  function post(action,props={}) {
    const body = {action,practiceId:view.practice.id,configVersion:view.practice.version,revision:view.state.revision,...props};
    return fetch(base+'/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  }
  async function edit(action,props) {
    const response = await post(action,props);
    assert.equal(response.status,200);
    view = await response.json();
  }
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  // Carry forward just the configured session from a pilot save with a stale verdict.
  await writeFile(path.join(dir,'session-v1.json'),JSON.stringify({active:'opposites',sessions:{
    bell:{gates:[h],step:1,revision:2,history:[[]],prediction:'00 and 11',checked:{pass:true}}
  }}));
  await start();
  assert.equal(view.practice.id,'bell');
  assert.ok(!('menu' in view) && !('checked' in view.state));
  assert.deepEqual((await submit()).state.gates,[h]);
  assert.equal(view.state.prediction,'');
  assert.equal((await post('prediction',{value:'00 and 11'})).status,400);
  await edit('add',{gate:{...cx, comment:'ignored'}});
  const bell = await submit();
  assert.deepEqual(bell.state.gates,[h,cx]);
  assert.deepEqual(bell.task,{});
  assert.deepEqual(bell.state.labels,['00','01','10','11']);
  assert.ok(Math.abs(bell.state.probabilities[3]-.5)<1e-12);
  assert.ok(Math.abs(bell.state.amplitudes[0].re-Math.SQRT1_2)<1e-12);
  assert.equal(bell.state.sample,null);
  assert.deepEqual(await submit(),bell);
  await edit('sample');
  await edit('step',{step:0});
  assert.deepEqual(view.result.probabilities,[1,0,0,0]);
  const stepped = await submit();
  assert.deepEqual(stepped.state.probabilities,bell.state.probabilities);
  assert.equal(stepped.state.sample.counts.reduce((a,b)=>a+b),128);
  assert.deepEqual(await submit(),stepped);
  assert.equal((await post('check')).status,400);
  assert.equal((await post('activate')).status,400);
  assert.equal((await post('add',{gate:{op:'CX',target:0,control:0}})).status,400);
  assert.equal((await fetch(base+'/api/run',{method:'POST'})).status,404);
  assert.equal((await fetch(base+'/api/run?practice=opposites')).status,404);
  await edit('delete',{index:1});assert.equal((await submit()).state.sample,null);
  await edit('undo');assert.deepEqual((await submit()).state.gates,[h,cx]);
  await edit('redo');assert.deepEqual((await submit()).state.gates,[h]);
  await stop();await start();assert.equal(view.state.prediction,'');
  const previous=view.state.revision;await edit('reset');
  assert.equal((await post('add',{revision:previous,gate:h})).status,409);
  assert.deepEqual((await submit()).state.probabilities,[1,0,0,0]);
  // An old per-practice save may also contain a prediction for a missing gate prefix.
  const config = {...view.practice, id:'prefix-test', features:{...view.practice.features,prediction:true},
    predictionAfter:[h], choices:['a','b']};
  const configPath = path.join(dir,'prediction.json');
  await writeFile(configPath,JSON.stringify(config));
  await writeFile(path.join(dir,'prefix-test-v1.json'),JSON.stringify({
    practiceId:config.id,configVersion:1,revision:1,gates:[],step:0,history:[],redo:[],sample:null,prediction:'a'}));
  await stop();await start(configPath);
  assert.equal(view.state.prediction,'');
  assert.deepEqual((await submit()).task,{});
  assert.equal((await post('prediction',{value:'a'})).status,400);
  await edit('add',{gate:h});await edit('prediction',{value:'a'});
  assert.deepEqual((await submit()).task,{prediction:'a'});
  await edit('delete',{index:0});
  assert.deepEqual((await submit()).task,{});
  await edit('undo');
  assert.deepEqual((await submit()).task,{});
  await stop();await start('configs/opposites.json');
  assert.equal(view.practice.id,'opposites');
  for(const gate of [h,cx,{op:'X',target:1}]) await edit('add',{gate});
  const other=await submit();
  assert.ok(Math.abs(other.state.probabilities[1]-.5)<1e-12);
  assert.ok(Math.abs(other.state.probabilities[2]-.5)<1e-12);
  await stop();
  await assert.rejects(()=>run(path.join(root,'main.sh'),[],{cwd:dir,env:{...process.env,PORT:port}}),
    e=>e.code!==0 && e.stdout==='' && !!e.stderr);
});
