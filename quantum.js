export const labels = ['00', '01', '10', '11'];
export function validateGate(gate, practice) {
  if (!gate || !practice.gates.includes(gate.op) || ![0, 1].includes(gate.target)) throw Error('Choose an available gate and wire.');
  if (gate.op !== 'CX') return { op: gate.op, target: gate.target };
  if (![0, 1].includes(gate.control) || gate.control === gate.target) throw Error('Choose two different wires.');
  return { op: 'CX', control: gate.control, target: gate.target };
}
export function simulate(gates) {
  const a = [1, 0, 0, 0];
  for (const g of gates) {
    const bit = 1 << g.target;
    for (let i = 0; i < 4; i++) {
      if ((i & bit) || (g.op === 'CX' && !(i & (1 << g.control)))) continue;
      const j = i | bit, lo = a[i], hi = a[j];
      if (g.op === 'H') {
        a[i] = (lo + hi) * Math.SQRT1_2;
        a[j] = (lo - hi) * Math.SQRT1_2;
      } else if (g.op === 'Z') {
        a[j] = -hi;
      } else {
        a[i] = hi;
        a[j] = lo;
      }
    }
  }
  return { amplitudes: a.map(re => ({re, im:0})), probabilities: a.map(x => x*x) };
}
// An X-basis measurement projects onto |+⟩ and |−⟩ on each wire.
export function measurePair(authoredGates, basis) {
  if (!['Z','X'].includes(basis)) throw Error('Unsupported measurement basis.');
  const rotation = basis === 'X' ? [{op:'H',target:0},{op:'H',target:1}] : [];
  const weights = simulate([...authoredGates, ...rotation]).probabilities;
  const norm = weights.reduce((total, weight) => total + weight, 0);
  const probabilities = weights.map(weight => weight / norm);
  return {
    basis, labels: basis === 'X' ? ['++','+-','-+','--'] : labels, probabilities,
    sameBits: probabilities[0] + probabilities[3],
    differentBits: probabilities[1] + probabilities[2]
  };
}
export function sample(probabilities, shots, seed) {
  let n = seed >>> 0;
  const counts = [0,0,0,0];
  for (let i=0;i<shots;i++) {
    n = (Math.imul(n,1664525) + 1013904223) >>> 0;
    let draw = n / 4294967296, j = 0;
    while (j < 3 && draw >= probabilities[j]) draw -= probabilities[j++];
    counts[j]++;
  }
  return counts;
}
