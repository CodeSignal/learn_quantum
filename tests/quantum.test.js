import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {simulate,sample,validateGate} from '../quantum.js';
const practice=JSON.parse(fs.readFileSync(new URL('../config.json',import.meta.url)));
const h={op:'H',target:0}, cx={op:'CX',control:0,target:1}, rev={op:'CX',control:1,target:0}, x={op:'X',target:1};
test('two-qubit amplitudes agree with Qiskit fixtures',()=>{
  const a=1/Math.sqrt(2);
  for(const [c,want] of [[[],[1,0,0,0]],[[h],[a,a,0,0]],[[h,cx],[a,0,0,a]],[[h,rev],[a,a,0,0]],[[h,cx,x],[0,a,a,0]]]) {
    simulate(c).amplitudes.forEach(({re,im},i)=>{assert.ok(Math.abs(re-want[i])<1e-12);assert.equal(im,0);});
  }
});
test('gate validation normalizes edits and enforces the configured palette',()=>{
  assert.deepEqual(validateGate({...h,control:1,pass:true},practice),h);
  assert.throws(()=>validateGate(x,practice));
  assert.throws(()=>validateGate({op:'CX',target:1,control:1},practice));
});
test('sampling is reproducible and only includes allowed outcomes',()=>{
  const a=sample([0,.5,.5,0],128,73);
  assert.deepEqual(a,sample([0,.5,.5,0],128,73));
  assert.equal(a[1]+a[2],128);
});
