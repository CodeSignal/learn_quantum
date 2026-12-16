// Describe only the controls available here. Never read the learner's state or circuit.
export function helpContent({comparison, gates, features}) {
  if (comparison) return `
    <h3>Compare the circuits</h3>
    <p>Both circuits are fixed. Choose Z or X to change how both are measured. With the basis control in focus, use the arrow keys to switch.</p>
    <h3>Read the tables</h3>
    <p>Each row gives the chance of one outcome. Read q1 first, then q0. Z uses 0 and 1. X uses + and −.</p>
    <p>Same bits gives the total probability of matching symbols. Different bits covers the other two rows.</p>`;

  const parts = [
    '<h3>Build a circuit</h3>',
    '<p>Choose a gate, then a wire to add it on the right. The top wire is q0 and the bottom wire is q1. Gates run from left to right.</p>'
  ];
  if (gates.includes('CX')) {
    parts.push('<p>For CX, choose the control wire (dot) first, then the target wire (plus).</p>');
  }
  parts.push('<p>Select a placed gate and choose Delete gate, or press Delete. Escape clears the selection. Undo and Redo change the last edit. Reset restores the starting circuit.</p>');
  if (features.inspectSteps) {
    parts.push('<p>Use the step arrows to inspect part of the circuit. Dimmed gates are still in the circuit.</p>');
  }
  if (features.liveResults) {
    parts.push('<h3>Read the results</h3>',
      '<p>Each label lists q1 first and q0 second. The percentage beside it is the chance of that outcome.</p>');
    if (features.amplitudes) parts.push('<p>Amplitude bars extend left for negative values and right for positive values. Squaring the magnitude gives the probability.</p>');
    if (features.sampling) parts.push('<p>Choose Sample 128 at the final step. Counts shows how often each outcome appeared in 128 measurements. Samples can vary.</p>');
  }
  parts.push('<h3>Use the keyboard</h3><p>Tab moves between controls. Enter or Space activates a button. Escape closes this window.</p>');
  return parts.join('');
}
