const endpoint = new URL('/api/run', 'http://127.0.0.1:' + (process.env.PORT || 3000));
async function writeEvidence() {
  const response = await fetch(endpoint, {signal: AbortSignal.timeout(5000)});
  if (!response.ok) throw Error('HTTP ' + response.status);
  const evidence = await response.json();
  const single = evidence.schemaVersion === 2 && Array.isArray(evidence.state?.gates);
  const pair = evidence.schemaVersion === 3 && evidence.state?.circuits?.length === 2 &&
    ['X','Z'].includes(evidence.state.measurementBasis);
  if (!single && !pair) {
    throw Error('Unexpected simulator evidence format.');
  }
  process.stdout.write(JSON.stringify(evidence) + '\n');
}

writeEvidence().catch(error => {
  console.error('Unable to read circuit state:', error.message);
  process.exitCode = 1;
});
