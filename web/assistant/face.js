// Dasselbe Gesicht wie firmware/src/Face.cpp, Zahlen und Farben bitte in beiden Dateien gleich halten.
const W = 320, H = 240;
const EYE_DX = 70, EYE_Y = 95, MOUTH_Y = 180;
const BG = "rgb(6, 10, 20)", GLOW = "rgb(10, 60, 85)", EYE = "rgb(70, 215, 255)", SHINE = "rgb(235, 252, 255)";
const LISTEN = "rgb(80, 230, 130)", THINK = "rgb(255, 185, 70)", ERR = "rgb(255, 85, 85)";
const random = (from, to) => Math.floor(from + Math.random() * (to - from));
const approach = (from, to, k) => from + (to - from) * k;

export class Face {
  constructor(ctx) {
    this.ctx = ctx;
    this.state = "idle";
    this.stateSince = this.last = this.blinkStart = 0;
    this.nextBlink = 2000;
    this.nextGlance = 1500;
    this.glanceX = this.glanceY = 0;
    this.mouthLevel = -1; // negativ: eingebaute Sprechbewegung
    this.pose = { eyeW: 54, eyeH: 70, eyeX: 0, eyeY: 0, mouthW: 90, open: 0, smile: 16 };
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    this.stateSince = this.last;
  }

  blink(now) {
    if (!this.blinkStart) {
      if (now < this.nextBlink) return 1;
      this.blinkStart = now;
    }
    const t = now - this.blinkStart;
    if (t >= 180) {
      this.blinkStart = 0;
      this.nextBlink = now + random(2000, 5500);
      return 1;
    }
    return Math.abs((2 * t) / 180 - 1);
  }

  target(now) {
    if (now >= this.nextGlance) {
      this.glanceX = random(-14, 15);
      this.glanceY = random(-6, 7);
      this.nextGlance = now + random(1200, 3500);
    }
    const t = (now - this.stateSince) / 1000;
    const pose = (eyeW, eyeH, eyeX, eyeY, mouthW, open, smile) => ({ eyeW, eyeH, eyeX, eyeY, mouthW, open, smile });
    switch (this.state) {
      case "listening": return pose(60, 82, 0, -4, 50, 0, 10);
      case "thinking": return pose(54, 50, 16 * Math.sin(t * 1.3), -16, 40, 0, 0);
      case "speaking": {
        let open = this.mouthLevel;
        if (open < 0) open = 0.15 + 0.85 * Math.abs(Math.sin(t * 7) * Math.sin(t * 2.3 + 0.6));
        return pose(54, 68, this.glanceX * 0.4, 0, 78, Math.min(1, open), 12);
      }
      case "error": return pose(54, 30, 0, 6, 70, 0, -14);
      default: return pose(54, 70, this.glanceX, this.glanceY, 90, 0, 16);
    }
  }

  update(now) {
    const dt = Math.min(now - this.last, 100) / 1000;
    this.last = now;
    const to = this.target(now);
    const k = 1 - Math.exp(-dt * 10), kMouth = 1 - Math.exp(-dt * 25);
    for (const key in to) this.pose[key] = approach(this.pose[key], to[key], key === "open" ? kMouth : k);
    this.draw(this.pose, this.blink(now), now);
  }

  draw(p, blink, now) {
    const c = this.ctx;
    const box = (x, y, w, h, r, color) => { c.fillStyle = color; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
    const oval = (x, y, rx, ry, color) => { c.fillStyle = color; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI); c.fill(); };
    const main = this.state === "error" ? ERR : EYE;
    c.fillStyle = BG;
    c.fillRect(0, 0, W, H);

    const w = p.eyeW, h = Math.max(6, p.eyeH * blink);
    for (const side of [-1, 1]) {
      const cx = W / 2 + side * EYE_DX + p.eyeX, cy = EYE_Y + p.eyeY, r = Math.min(w, h) / 3;
      box(cx - w / 2 - 5, cy - h / 2 - 5, w + 10, h + 10, r + 5, GLOW);
      box(cx - w / 2, cy - h / 2, w, h, r, main);
      if (h > 30) oval(cx - w / 5, cy - h / 4, 6, 6, SHINE);
    }

    if (p.open > 0.08) {
      const mw = (p.mouthW * (1 - 0.25 * p.open)) / 2, mh = 4 + p.open * 24;
      oval(W / 2, MOUTH_Y, mw + 4, mh + 4, GLOW);
      oval(W / 2, MOUTH_Y, mw, mh, main);
      if (mh > 9) oval(W / 2, MOUTH_Y, mw - 6, mh - 6, BG);
    } else {
      const half = p.mouthW / 2;
      for (let x = -half; x <= half; x += 2) oval(W / 2 + x, MOUTH_Y + p.smile * (0.5 - (x / half) ** 2), 4, 4, main);
    }

    const t = now / 1000;
    if (this.state === "listening") {
      for (let i = -3; i <= 3; i++) {
        const bar = 4 + 8 * Math.abs(Math.sin(t * 5 + i * 0.9));
        box(W / 2 + i * 12 - 3, 224 - bar, 6, bar * 2, 3, LISTEN);
      }
    } else if (this.state === "thinking") {
      for (let i = -1; i <= 1; i++) oval(W / 2 + i * 22, 222 - 5 * Math.max(0, Math.sin(t * 5 - i)), 5, 5, THINK);
    }
  }
}
