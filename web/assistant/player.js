// Spielt den Ton vom Backend lückenlos ab und meldet, welcher Satz zu Ende gehört wurde.
const LEAD = 0.05; // Vorlauf in Sekunden, gleicht Schwankungen im Netz aus

export function createPlayer({ ctx, rate, onStarted, onPlayed }) {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.connect(ctx.destination);
  const wave = new Float32Array(512);
  let sentence = null; // der Satz, zu dem ankommender Ton gehört
  let playing = new Set();
  let nextTime = 0;
  let startedTurn = null;

  function check(s) {
    if (s.ended && !s.open && !s.dead) onPlayed(s.turn, s.index);
  }

  return {
    begin({ turn, index }) {
      sentence = { turn, index, open: 0, ended: false, dead: false };
    },
    push(data) {
      const s = sentence;
      if (!s) return;
      const pcm = new Int16Array(data);
      const buffer = ctx.createBuffer(1, pcm.length, rate);
      buffer.copyToChannel(Float32Array.from(pcm, (v) => v / 32768), 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser);
      nextTime = Math.max(nextTime, ctx.currentTime + LEAD);
      source.start(nextTime);
      nextTime += buffer.duration;
      s.open++;
      const entry = { source, s };
      playing.add(entry);
      source.onended = () => {
        playing.delete(entry);
        s.open--;
        check(s);
      };
      if (startedTurn !== s.turn) onStarted((startedTurn = s.turn));
    },
    end() {
      const s = sentence;
      sentence = null;
      if (!s) return;
      s.ended = true;
      check(s);
    },
    flush() {
      if (sentence) sentence.dead = true;
      sentence = null;
      for (const { source, s } of playing) {
        s.dead = true;
        source.stop();
      }
      playing = new Set();
      nextTime = 0;
    },
    newConversation() {
      startedTurn = null;
    },
    // Lautstärke 0 bis 1, für den Mund
    level() {
      if (!playing.size) return 0;
      analyser.getFloatTimeDomainData(wave);
      let sum = 0;
      for (const v of wave) sum += v * v;
      return Math.min(1, Math.sqrt(sum / wave.length) * 6);
    },
  };
}
