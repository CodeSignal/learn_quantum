import {helpContent} from './help.js';

const $ = id => document.getElementById(id);
const gateNames = {H:'Hadamard',X:'Pauli X',Z:'Pauli Z',CX:'Controlled X'};
const basis = ['00','01','10','11'];
const esc = v => String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function button(action, label, cls='', disabled=false, extra='') {
  if (!['wire','selectGate'].includes(action)) {
    const style = action==='sample' ? 'primary' : action==='choose' ? 'tertiary' : 'text';
    cls = `button button-xsmall button-${style} ${cls}`;
  }
  return `<button type="button" data-action="${action}" class="${cls}" ${disabled?'disabled':''} ${extra}>${label}</button>`;
}
const fmt = n => Number(n.toFixed(3)).toString();
let model, selected=null, control=null, gateIndex=null, tab='probability', busy=false, noteTimer;
function notice(msg) { clearTimeout(noteTimer); $('notice').textContent=msg; noteTimer=setTimeout(()=>$('notice').textContent='',4500); }
async function request(path, body) {
  const res=await fetch(path,body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await res.json();
  if (!res.ok) throw Object.assign(Error(data.error),{status:res.status});
  return data;
}
async function load() {
  model=await request('/api/view');
  selected=null; control=null; gateIndex=null; tab='probability'; render();
}
async function commit(action, props={}) {
  model=await request('/api/action',{action,practiceId:model.practice.id,configVersion:model.practice.version,revision:model.state.revision,...props});
  if (['reset','undo','redo','delete','add'].includes(action)) {selected=null;control=null;gateIndex=null;tab='probability';}
  render();
}
function renderControls(p,s) {
  $('editActions').innerHTML=button('undo','Undo','',!s.canUndo)+button('redo','Redo','',!s.canRedo)
    +button('reset','Reset')+(gateIndex!==null?button('delete','Delete gate'):'');
  $('palette').innerHTML=p.gates.map(g=>button('choose',g,'tool',false,
    `data-gate="${g}" aria-label="${g}, ${gateNames[g]}" title="${gateNames[g]}" aria-pressed="${selected===g}"`)).join('');
}
function circuit(s) {
  const {gates,step}=s;
  const cols=Math.max(gates.length+1,4);
  function glyph(g,i) {
    const top=g.op==='CX'?g.control:g.target;
    const cls='placed '+(g.op==='CX'?'cx ':'')+(top===0?'upper ':'lower ')+(i>=step?'future ':'')+(i===gateIndex?'picked':'');
    const desc=g.op==='CX'?`CX from q${g.control} to q${g.target}`:`${g.op} on q${g.target}`;
    return button('selectGate',g.op==='CX'?'<i class="dot"></i><i class="cross">+</i>':esc(g.op),cls,false,`style="--i:${i}" data-index="${i}" aria-pressed="${i===gateIndex}" aria-label="Select gate ${i+1}, ${desc}" title="${desc}"`);
  }
  const wires=[0,1].map(q=>button('wire',`<strong>q${q}</strong><span class="ket">|0⟩</span><i></i>`, 'wire w'+q+(control===q?' controlling':''),false,`data-wire="${q}" aria-label="Place on qubit ${q}"`)).join('');
  const ticks=gates.map((g,i)=>`<span aria-hidden="true" class="column" style="--i:${i}">${i+1}</span>`).join('');
  return `<div class="board-scroll"><div class="tracks" style="min-width:${110+cols*52}px">${ticks}${wires}${gates.map(glyph).join('')}</div></div>`;
}
function transport(p,s) {
  const stepper=p.features.inspectSteps?`<div class="stepper">${button('prev','‹','',s.step===0,'aria-label="Previous step"')}
    <span>Step ${s.step} / ${s.gates.length}</span>${button('next','›','',s.step===s.gates.length,'aria-label="Next step"')}</div>`:'';
  const armed=selected==='CX'?(control===null?'CX · Control wire':`CX · Control q${control} · Target wire`):selected?`${selected} · Target wire`:'';
  return stepper+(s.predictionAvailable?`<label>Prediction <select id="prediction"><option value="">—</option>${p.choices.map(c=>`<option ${c===s.prediction?'selected':''}>${esc(c)}</option>`).join('')}</select></label>`:'')
    +`<span class="armed" role="status">${armed}</span>`;
}
function inspect(p,s,result) {
  const choices=[['probability','Probabilities']];
  if(p.features.amplitudes) choices.push(['amplitude','Amplitudes']);
  if(p.features.sampling) choices.push(['shots','Counts']);
  $('resultControls').innerHTML=(choices.length>1?choices.map(([id,label])=>button('tab',label,'metric',
    id==='shots' && (!s.sample || s.step!==s.gates.length),`data-tab="${id}" aria-pressed="${tab===id}"`)).join(''):'')
    +(p.features.sampling?button('sample','Sample 128','sample',s.step!==s.gates.length,'aria-label="Sample 128 shots"'):'');
  const heading={probability:'Probability',amplitude:'Amplitude',shots:'Count'}[tab];
  const values=basis.map((b,i)=>{
    if(tab==='shots') return s.sample.counts[i];
    if(tab==='amplitude') return result.amplitudes[i].re;
    return result.probabilities[i]*100;
  });
  const maximum={probability:100,amplitude:1,shots:s.sample?.shots}[tab];
  const signed=tab==='amplitude';
  const rows=values.map((value,i)=>{
    const fraction=Math.min(1,Math.abs(value)/maximum);
    const width=fraction*(signed?50:100);
    const start=signed?(value<0?50-width:50):0;
    const label=fmt(value)+(tab==='probability'?'%':'');
    return `<tr><th scope="row">${basis[i]}</th><td class="plot"><div aria-hidden="true" class="track ${signed?'signed':''}"><i style="width:${width}%;left:${start}%"></i></div></td><td class="number">${label}</td></tr>`;
  });
  return `<table><thead><tr><th scope="col">q1 q0</th><th aria-label="Bar chart"></th><th class="number" scope="col">${heading}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
// Read-only circuit diagrams share a scale so equal gates align across panes.
function preparedDiagram(circuit, columns) {
  const width = 84 + Math.max(columns, 1) * 42;
  const y = wire => 30 + wire * 48;
  const wires = [0,1].map(wire => `<text x="4" y="${y(wire)+4}">q${wire}</text>
    <text class="ket" x="27" y="${y(wire)+4}">|0⟩</text>
    <path d="M52 ${y(wire)} H${width-5}"/>`).join('');
  const gates = circuit.authoredGates.map((g,i) => {
    const x = 72 + i*42, target = y(g.target);
    if (g.op === 'CX') return `<path d="M${x} ${y(g.control)} V${target}"/>
      <circle class="control" cx="${x}" cy="${y(g.control)}" r="4.5"/>
      <circle cx="${x}" cy="${target}" r="10"/><path d="M${x-7} ${target}h14 M${x} ${target-7}v14"/>`;
    return `<rect x="${x-12}" y="${target-12}" width="24" height="24" rx="2"/>
      <text class="gate-symbol" x="${x}" y="${target+4}">${esc(g.op)}</text>`;
  }).join('');
  const description = circuit.authoredGates.map(g => g.op === 'CX'
    ? `CX from q${g.control} to q${g.target}` : `${g.op} on q${g.target}`).join(', ');
  return `<svg viewBox="0 0 ${width} 108" role="img" aria-label="${esc(circuit.label+', '+description)}">${wires}${gates}</svg>`;
}
function renderComparison() {
  const {state,circuits} = model;
  const columns = Math.max(...circuits.map(c => c.authoredGates.length));
  for (const radio of document.querySelectorAll('input[name=basis]')) {
    radio.checked = radio.value === state.measurementBasis;
  }
  const percent = n => fmt(n*100)+'%';
  $('pair').innerHTML = circuits.map(c => {
    const m = c.measurement;
    const metrics = [['Same bits',m.sameBits],['Different bits',m.differentBits]].map(([label,value]) =>
      `<div class="summary-row"><dt>${label}</dt><dd>${percent(value)}</dd>
        <div aria-hidden="true" class="track"><i style="width:${percent(value)}"></i></div></div>`).join('');
    const outcomes = m.labels.map((label,i) =>
      `<tr><th scope="row">${esc(label.replaceAll('-','−'))}</th><td>${percent(m.probabilities[i])}</td></tr>`).join('');
    return `<section class="prepared" aria-label="${esc(c.label)}"><h2>${esc(c.label)}</h2>
      <div class="diagram">${preparedDiagram(c,columns)}</div><dl class="summary">${metrics}</dl>
      <table class="outcomes"><thead><tr><th scope="col">q1 q0</th><th scope="col">Probability</th></tr></thead>
        <tbody>${outcomes}</tbody></table></section>`;
  }).join('');
  $('basisAnnouncement').textContent = state.measurementBasis+' basis. '+circuits.map(c =>
    c.label+', same bits '+percent(c.measurement.sameBits)+', different bits '+percent(c.measurement.differentBits)).join('. ');
}
function render() {
  const {practice:p,state:s,result}=model;
  $('toolbar').hidden=false;
  $('heading').textContent=p.comparison ? 'Measurement basis' : 'Circuit';
  $('palette').hidden=$('editActions').hidden=!!p.comparison;
  document.querySelector('.basis-choice').hidden=!p.comparison;
  $('comparison').hidden=!p.comparison;
  document.querySelector('.editor').hidden=!!p.comparison;
  if (p.comparison) {
    document.querySelector('.results').hidden=true;
    renderComparison();
    return;
  }
  const active=document.activeElement, data=active?.dataset, focusId=active?.id;
  const scroll=document.querySelector('.board-scroll')?.scrollLeft || 0;
  renderControls(p,s);
  $('board').innerHTML=circuit(s);
  $('transport').innerHTML=transport(p,s);
  if(tab==='shots' && (!s.sample || s.step!==s.gates.length)) tab='probability';
  document.querySelector('.results').hidden=!result;
  if(result) $('inspector').innerHTML=inspect(p,s,result);
  document.querySelector('.board-scroll').scrollLeft=scroll;
  if(focusId) $(focusId)?.focus({preventScroll:true});
  else if(data?.action) {
    const controls = [...document.querySelectorAll('[data-action]:enabled')];
    const same = controls.find(el=>Object.keys(data).every(k=>el.dataset[k]===data[k]));
    const opposite = {prev:'next',next:'prev',undo:'redo',redo:'undo'}[data.action];
    const fallback = controls.find(el=>el.dataset.action===opposite) || document.querySelector('.tool');
    (same || fallback)?.focus({preventScroll:true});
  }
}
async function dispatch(b) {
  const {action,gate,wire,index}=b.dataset, s=model.state;
  switch(action) {
    case 'choose': selected=gate;control=null;gateIndex=null;render();break;
    case 'wire': {
      const target=Number(wire);
      if (!selected) {notice('No gate selected.');break;}
      if(selected==='CX') {
        if(control===null){control=target;render();break;}
        if(control===target){notice('Control and target must differ.');break;}
      }
      await commit('add',{gate:selected==='CX'?{op:selected,target,control}:{op:selected,target}});
      document.querySelector('.board-scroll').scrollLeft=9999;
      document.querySelector('.tool')?.focus({preventScroll:true});break;
    }
    case 'selectGate': selected=null;control=null;gateIndex=Number(index);render();break;
    case 'delete': await commit('delete',{index:gateIndex});break;
    case 'prev': case 'next': await commit('step',{step:s.step+(action==='next'?1:-1)});break;
    case 'tab':
      tab=b.dataset.tab;render();break;
    case 'sample': await commit('sample');tab='shots';render();break;
    case 'reset': $('dialog').showModal();break;
    case 'confirmReset':
      await commit('reset');
      $('dialog').close();
      document.querySelector('[data-action=reset]').focus();
      break;
    default: await commit(action);
  }
}
async function guarded(fn) {
  if(busy) return;
  busy=true;
  try { await fn(); } catch(e) {
    if(e.status===409) await load();
    notice(e.message);
  } finally {busy=false;}
}
$('help').addEventListener('click',()=>{
  $('helpContent').innerHTML=helpContent(model.practice);
  $('helpContent').scrollTop=0;
  $('helpDialog').showModal();
});
$('helpDialog').addEventListener('close',()=>$('help').focus());
document.addEventListener('click',e=>{const b=e.target.closest('button[data-action]');if(b)guarded(()=>dispatch(b));});
document.querySelector('.basis-choice').addEventListener('change',async e=>{
  if (busy) { renderComparison(); return; }
  await guarded(()=>commit('basis',{basis:e.target.value}));
  renderComparison();
});
document.addEventListener('change',e=>{if(e.target.id==='prediction')guarded(()=>commit('prediction',{value:e.target.value}));});
document.addEventListener('keydown',e=>{
  if ($('helpDialog').open || $('dialog').open || !model || ['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)) return;
  if(e.key==='Escape'){selected=null;control=null;gateIndex=null;render();}
  if(e.key==='Delete' && gateIndex!==null)guarded(()=>commit('delete',{index:gateIndex}));
});
load().catch(e=>notice(e.message));
