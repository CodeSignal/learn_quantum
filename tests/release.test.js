import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);
// Learn empties workspace files over this size when it saves a session (session-server MAX_BROADCAST_FILE_SIZE).
const SAVED_FILE_LIMIT = 102400;

async function workspaceFiles(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(path.join(dir, prefix), {withFileTypes: true})) {
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await workspaceFiles(dir, rel));
    else files.push(rel);
  }
  return files;
}

async function startLauncher(workspace, env) {
  const child = spawn('bash', ['.codesignal/setup.sh', '-a'], {cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = once(child, 'exit');
  const port = await new Promise((resolve, reject) => {
    let stdout = '';
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/port: (\d+)/);
      if (match) resolve(match[1]);
    });
    exited.then(([code]) => reject(Object.assign(Error('Launcher exited before listening: ' + code), {code, stderr})));
  });
  return {child, exited, port, stderr: () => stderr};
}

test('learner sessions download the pinned runtime and survive a recreated session', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'quantum release '));
  t.after(() => rm(temp, {recursive: true, force: true}));

  const archivePath = path.join(temp, 'release.tar.gz');
  await run('sh', [path.join(root, 'base-task/pack.sh'), archivePath]);
  const archive = await readFile(archivePath);
  const sha256 = createHash('sha256').update(archive).digest('hex');

  let flakyRequests = 0;
  const releases = createServer((req, res) => {
    if (req.url === '/flaky' && ++flakyRequests === 1) { res.writeHead(503); return res.end(); }
    if (req.url === '/release.tar.gz' || req.url === '/flaky') { res.writeHead(200); return res.end(archive); }
    res.writeHead(404); res.end();
  });
  releases.listen(0, '127.0.0.1');
  await once(releases, 'listening');
  t.after(() => releases.close());
  const base = 'http://127.0.0.1:' + releases.address().port;

  // The workspace holds only what the Engine base task renders: small launch scripts and the preview config.
  async function makeWorkspace(name, expected = sha256) {
    const workspace = path.join(temp, name);
    await mkdir(path.join(workspace, '.codesignal'), {recursive: true});
    for (const file of ['setup.sh', 'main.sh', 'run.js', '.codesignal/run_solution.sh']) {
      await copyFile(path.join(root, file), path.join(workspace, file));
    }
    const launcher = (await readFile(path.join(root, 'base-task/setup.sh'), 'utf8'))
      .replace('@SHA256@', expected).replace('@COMMIT@', 'test');
    await writeFile(path.join(workspace, '.codesignal/setup.sh'), launcher);
    await copyFile(path.join(root, 'base-task/preview.config.json'), path.join(workspace, '.codesignal/quantum.config.json'));
    return workspace;
  }

  const env = {...process.env, HOST: '127.0.0.1', PORT: '0'};
  delete env.QUANTUM_CONFIG;
  delete env.QUANTUM_SESSION_DIR;
  delete env.QUANTUM_RUNTIME_DIR;
  const preview = JSON.parse(await readFile(path.join(root, 'base-task/preview.config.json'), 'utf8'));
  const assets = JSON.parse(await readFile(path.join(root, 'assets.json'), 'utf8'));

  async function assertServes(workspace, url) {
    const session = await startLauncher(workspace, {...env, QUANTUM_RUNTIME_URL: url});
    try {
      const view = await (await fetch(`http://127.0.0.1:${session.port}/api/view`)).json();
      assert.equal(view.practice.id, preview.id);
      for (const file of assets) {
        const route = file === 'public/index.html' ? '/' : '/' + file.replace(/^public\//, '');
        assert.equal((await fetch(`http://127.0.0.1:${session.port}${route}`)).status, 200, route);
      }
    } finally {
      session.child.kill();
      await session.exited;
    }
  }

  const launchLog = workspace => readFile(path.join(workspace, '.quantum-session/launch.log'), 'utf8');

  // Fresh session.
  const fresh = await makeWorkspace('fresh');
  await assertServes(fresh, base + '/release.tar.gz');
  assert.match(await launchLog(fresh), /download attempt 1: http[^\n]*\n[\s\S]*downloaded \d+ bytes\n.*checksum ok, runtime extracted; starting server\n[\s\S]*launcher stopped by TERM/);
  for (const file of await workspaceFiles(fresh)) {
    assert.ok((await stat(path.join(fresh, file))).size <= 90000, file + ' would be emptied when Learn saves the session');
  }

  // Recreated session: seeded only from what Learn saved, without the ignored session state.
  const recreated = path.join(temp, 'recreated');
  for (const file of await workspaceFiles(fresh)) {
    if (file.startsWith('.quantum-session')) continue;
    const content = await readFile(path.join(fresh, file));
    await mkdir(path.dirname(path.join(recreated, file)), {recursive: true});
    await writeFile(path.join(recreated, file), content.length > SAVED_FILE_LIMIT ? '' : content);
  }
  await assertServes(recreated, base + '/release.tar.gz');

  // A failed download is retried.
  const flaky = await makeWorkspace('flaky');
  await assertServes(flaky, base + '/flaky');
  assert.equal(flakyRequests, 2);
  assert.match(await launchLog(flaky), /download attempt 1 failed \(exit \d+\)\n.*download attempt 2\n[\s\S]*checksum ok/);

  // A tampered or wrong release never starts the simulator.
  const tampered = await makeWorkspace('tampered', '0'.repeat(64));
  await assert.rejects(startLauncher(tampered, {...env, QUANTUM_RUNTIME_URL: base + '/release.tar.gz'}),
    error => error.code !== 0 && error.stderr.includes('Quantum runtime checksum mismatch.'));
  assert.match(await launchLog(tampered), /checksum mismatch: got [0-9a-f]{64}/);
});

test('the release contains exactly the runtime files and every served asset', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'quantum pack '));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const archivePath = path.join(temp, 'release.tar.gz');
  await run('sh', [path.join(root, 'base-task/pack.sh'), archivePath]);
  const {stdout} = await run('tar', ['-tzf', archivePath]);
  const listed = stdout.split('\n').filter(name => name && !name.endsWith('/')).sort();
  const runtime = (await readFile(path.join(root, 'base-task/runtime-files.txt'), 'utf8')).split(/\s+/).filter(Boolean).sort();
  assert.deepEqual(listed, runtime);
  const assets = JSON.parse(await readFile(path.join(root, 'assets.json'), 'utf8'));
  for (const asset of assets) assert.ok(runtime.includes(asset), asset + ' is served but not packed');
});
