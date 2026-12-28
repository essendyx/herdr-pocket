// Bringt den Mikrofonton auf 16 kHz und 16 Bit. Mittelt über die übersprungenen Werte, damit nichts zischelt.
export function createResampler(from, to) {
  const step = from / to;
  let at = 0; // Anfang des nächsten Ausgabewerts, gerechnet ab dem ersten Wert in rest
  let rest = new Float32Array(0);
  return (input) => {
    const all = new Float32Array(rest.length + input.length);
    all.set(rest);
    all.set(input, rest.length);
    const out = [];
    while (at + step <= all.length) {
      const first = Math.floor(at), end = at + step;
      let sum = 0;
      for (let i = first; i < end; i++) sum += all[i] * (Math.min(i + 1, end) - Math.max(i, at));
      out.push(Math.round(Math.max(-1, Math.min(1, sum / step)) * 32767));
      at = end;
    }
    const used = Math.floor(at);
    rest = all.slice(used);
    at -= used;
    return Int16Array.from(out);
  };
}
