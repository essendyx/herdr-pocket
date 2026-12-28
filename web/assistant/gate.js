// In Bereitschaft geht nur Ton zum Server, in dem jemand sprechen könnte, sonst wären es über 100 MB in der Stunde.
// Das Urteil fällt weiter beim Dienst: die Schwelle liegt klar unter seiner empfindlichsten Stufe (0,007), und nach dem letzten
// Laut geht es lange genug weiter, dass er das Satzende selbst hört.
const LEVEL = 0.003;
const BEFORE = 25; // Stücke zu 20 ms vor dem ersten Laut
const AFTER = 150;

/** @param {(chunk: ArrayBuffer) => void} send */
export function createGate(send) {
  let kept = [], left = 0;
  return {
    push(chunk) {
      const pcm = new Int16Array(chunk);
      let sum = 0;
      for (const v of pcm) sum += (v / 32768) ** 2;
      if (Math.sqrt(sum / pcm.length) > LEVEL) left = AFTER;
      if (left > 0) {
        left--;
        kept.forEach(send);
        kept = [];
        return send(chunk);
      }
      kept.push(chunk);
      if (kept.length > BEFORE) kept.shift();
    },
    reset() { kept = []; left = 0; },
  };
}
