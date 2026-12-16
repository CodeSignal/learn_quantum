import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);

test('task workspace selects the config for preview and Submit', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'quantum setup '));
  t.after(() => rm(temp, {recursive:true, force:true}));
  const bundle = path.join(temp, 'shared runtime');
  await mkdir(bundle);
  const runtimeFiles = (await readFile(path.join(root,'base-task/runtime-files.txt'),'utf8')).split(/\s+/).filter(Boolean);
  for (const file of runtimeFiles) {
    await mkdir(path.dirname(path.join(bundle,file)),{recursive:true});
    await copyFile(path.join(root,file), path.join(bundle,file));
  }
  const fallback = JSON.parse(await readFile(path.join(root,'config.json')));
  fallback.id = 'bundle-default';
  const bundledConfig = JSON.stringify(fallback);
  await writeFile(path.join(bundle,'config.json'), bundledConfig);

  const env = {...process.env, HOST:'127.0.0.1', PORT:'0'};
  delete env.QUANTUM_CONFIG;
  delete env.QUANTUM_SESSION_DIR;
  for (const [id, source] of [['bell','config.json'],['opposites','configs/opposites.json'],['bell-bases','configs/bell-bases.json']]) {
    const workspace = path.join(temp,id);
    const files = path.join(workspace,'.codesignal');
    await mkdir(files,{recursive:true});
    for (const file of ['setup.sh','main.sh','run.js','.codesignal/run_solution.sh']) {
      await copyFile(path.join(root,file),path.join(workspace,file));
    }
    await symlink(bundle,path.join(files,'quantum-runtime'),'dir');
    const authored = path.join(files,'quantum.config.json');
    const config = JSON.parse(await readFile(path.join(root,source)));
    await writeFile(authored, JSON.stringify(config));
    const start = path.join(workspace,'setup.sh');
    const child = spawn(start,[],{cwd:temp,env,stdio:['ignore','pipe','pipe']});
    const exited = once(child,'exit');
    try {
      const [message] = await Promise.race([
        once(child.stdout,'data'),
        exited.then(([code]) => {throw Error('Setup exited before listening: '+code);})
      ]);
      const port = String(message).match(/port: (\d+)/)[1];
      const view = await (await fetch('http://127.0.0.1:'+port+'/api/view')).json();
      assert.equal(view.practice.id,id);
      assert.deepEqual(view.practice.gates,config.gates);
      const {stdout} = await run(path.join(workspace,'main.sh'),[],{cwd:temp,env:{...env,PORT:port}});
      assert.equal(JSON.parse(stdout).state.practiceId,id);
      assert.equal(JSON.parse(stdout).state.configVersion,config.version);
      const submit = async () => (await run(path.join(workspace,'main.sh'),[],{cwd:temp,env:{...env,PORT:port}})).stdout;
      assert.equal(await submit(), stdout);
      if (config.comparison) {
        const initial = JSON.parse(stdout).state;
        assert.equal(initial.measurementBasis,'Z');
        assert.deepEqual(initial.circuits.map(c=>c.measurement.probabilities),[[.5,0,0,.5],[.5,0,0,.5]]);
        const action = (payload,revision) => fetch('http://127.0.0.1:'+port+'/api/action',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({practiceId:id,configVersion:config.version,revision,...payload})});
        assert.equal((await action({action:'add',gate:{op:'X',target:0}},0)).status,400);
        assert.equal((await action({action:'basis',basis:'Y'},0)).status,400);
        assert.equal((await action({action:'basis',basis:'X'},0)).status,200);
        const x = await submit();
        const measured = JSON.parse(x).state;
        assert.equal(measured.measurementBasis,'X');
        assert.deepEqual(measured.circuits.map(c=>c.measurement.probabilities),[[.5,0,0,.5],[0,.5,.5,0]]);
        assert.deepEqual(measured.circuits.map(c=>[c.measurement.sameBits,c.measurement.differentBits]),[[1,0],[0,1]]);
        assert.deepEqual(measured.circuits.map(c=>c.authoredGates),initial.circuits.map(c=>c.authoredGates));
        assert.deepEqual(measured.learnerEdits,{basisChanges:1,gateEdits:[]});
        assert.equal(await submit(),x);
        assert.equal((await action({action:'basis',basis:'Z'},0)).status,409);
        assert.equal((await action({action:'basis',basis:'Z'},1)).status,200);
        const restored = JSON.parse(await submit()).state;
        assert.deepEqual(restored.circuits,initial.circuits);
        assert.equal(restored.learnerEdits.basisChanges,2);
      }
    } finally {
      child.kill();
      await exited;
    }
    const options = {cwd:temp,env,timeout:2500};
    await assert.rejects(run(start,[],{...options,env:{...env,QUANTUM_CONFIG:'missing.json'}}),
      e => e.code===1 && e.stderr.includes('missing.json'));
    for (const invalid of ['{',JSON.stringify({...config,id:null}),JSON.stringify({...config,features:'yes'})]) {
      await writeFile(authored,invalid);
      await assert.rejects(run(start,[],options), e => e.code===1 && !e.stdout);
    }
    await rm(authored);
    await assert.rejects(run(start,[],options),e => e.code===1 && e.stderr.includes('quantum.config.json'));
  }
  assert.equal(await readFile(path.join(bundle,'config.json'),'utf8'),bundledConfig);
});
