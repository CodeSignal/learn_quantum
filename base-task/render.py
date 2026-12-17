"""Render Engine Base Task Markdown for a verified Quantum release."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('commit', help='Full Git commit of the release')
parser.add_argument('archive', type=Path)
parser.add_argument('sha256', help='Digest recorded by GitHub for the release asset')
parser.add_argument('output', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
if not re.fullmatch(r'[0-9a-f]{40}', args.commit):
    parser.error('Expected a full Git commit')
archive = args.archive.read_bytes()
if hashlib.sha256(archive).hexdigest() != args.sha256:
    parser.error('Release digest mismatch')


def committed(path):
    return subprocess.check_output(['git', 'show', f'{args.commit}:{path}'], cwd=root)


# Only files necessary to serve the simulator may be downloaded into learner sessions.
runtime = set(committed('base-task/runtime-files.txt').decode().split())
with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as bundle:
    seen = set()
    for member in bundle:
        if member.isdir():
            continue
        if member.name not in runtime or member.name in seen or not member.isfile():
            parser.error('Unexpected archive entry: ' + member.name)
        if bundle.extractfile(member).read() != committed(member.name):
            parser.error('File differs from pinned commit: ' + member.name)
        seen.add(member.name)
    if seen != runtime:
        parser.error('Incomplete runtime archive')

launcher = committed('base-task/setup.sh').decode().replace('@SHA256@', args.sha256).replace('@COMMIT@', args.commit)
# No default .codesignal/quantum.config.json: every practice task supplies its own. When a task
# file replaces a longer base-task file at the same path, Learn can keep the longer file's tail,
# which leaves invalid JSON and a simulator that never starts.
files = {'.codesignal/setup_steps.sh': ('bash', '#!/bin/sh\nset -e'),
         '.codesignal/setup.sh': ('bash', launcher)}
for name in ['main.sh', '.codesignal/run_solution.sh', 'setup.sh', 'run.js']:
    files[name] = ('javascript' if name.endswith('.js') else 'bash', committed(name).decode())

# Learn empties workspace files over 102,400 bytes when it saves a session; keep a wide margin.
for name, (_, source) in files.items():
    if len(source.encode()) > 90_000:
        parser.error(f'{name} is too large for a learner workspace')

options = {'persistentPreview':'expanded', 'persistentPreviewHeader':'hidden',
           'learnLeftPanel':'default', 'answerPanel':'collapsed', 'filesOpenByDefault':[],
           'codingDetailsVisibility':'hidden', 'autoScoringEnabled':False,
           'customPreviewLoadingMessageOption':'custom', 'customPreviewLoadingMessage':'Loading circuit…',
           'timeLimit':30000, 'containerMemory':'4g'}
parts = ['### Task Description', 'Two-qubit circuit simulator. Each practice supplies .codesignal/quantum.config.json. '
         'Native Submit reports circuit evidence as JSON. Runtime revision ' + args.commit + '.',
         '### Ignored Paths', '- .quantum-session', '### Configuration',
         '```json\n' + json.dumps(options, indent=2) + '\n```', '### Project Files']
for name, (language, source) in files.items():
    parts.extend(['`readonly_' + name + '`', '```' + language + '\n' + source.rstrip('\n') + '\n```'])
args.output.write_text('\n\n'.join(parts) + '\n')
