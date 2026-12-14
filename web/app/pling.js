// herdr App, Teil pling.js. Kurzer Ton, wenn ein Agent fertig ist: zwei helle Töne aus WebAudio, keine Tondatei.
// Nur solange die App offen ist (sonst kommt Push). Ein- und ausschalten je Gerät (localStorage), ohne Angabe an.
// Still bei stummgeschalteten Agents und in der Nachtruhe (22:00 bis 7:00, wie die Push-Nachrichten, server/push.ts).
(function () {
  const KEY = "herdr-pling", GAP = 1500;
  let ctx = null, last = 0;
  const on = () => { try { return localStorage.getItem(KEY) !== "0"; } catch (_) { return true; } };
  const set = v => { try { localStorage.setItem(KEY, v ? "1" : "0"); } catch (_) {} };
  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) { try { ctx = new AC(); } catch (_) { return null; } }
    if (ctx.state === "suspended" && ctx.resume) ctx.resume().catch(() => {});
    return ctx;
  }
  // Browser geben Ton erst nach einer Berührung frei (iOS nur innerhalb des Tippens): beim ersten Tippen vorbereiten
  const unlock = () => { audio(); document.removeEventListener("pointerdown", unlock, true); document.removeEventListener("keydown", unlock, true); };
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
  function play() {
    const c = audio(); if (!c) return;
    const t0 = c.currentTime + 0.01;
    [[880, 0], [1318.5, 0.11]].forEach(([f, dt]) => {
      const o = c.createOscillator(), g = c.createGain(), t = t0 + dt;
      o.type = "sine"; o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g); g.connect(c.destination);
      o.start(t); o.stop(t + 0.4);
    });
  }
  // Ruhezeit wie beim Push (server/push.ts inQuiet): volle Stunden, Standard 22 bis 7, gleich heißt keine
  function inQuiet(s, now) {
    if (!s || !s.quiet) return false;
    const hr = (v, d) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : d);
    const from = hr(s.quietFrom, 22), to = hr(s.quietTo, 7), h = now.getHours();
    if (from === to) return false;
    return from < to ? h >= from && h < to : h >= from || h < to;
  }
  function allowed(agent, settings, now = new Date()) {
    if (!on() || (agent && (agent.muted || agent.projectMuted))) return false;
    return !inQuiet(settings, now);
  }
  // Mehrere Agents gleichzeitig fertig: nur ein Ton
  function onDone(agent, settings) {
    if (!allowed(agent, settings) || Date.now() - last < GAP) return false;
    last = Date.now(); play(); return true;
  }
  window.HerdrPling = { on, set, play, allowed, onDone };
})();
