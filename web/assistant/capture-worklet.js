// Reicht den Ton des Mikrofons in Stücken von rund 20 ms als 16 kHz, 16 Bit an die Seite weiter
import { createResampler } from "./resample.js";

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.resample = createResampler(sampleRate, 16000);
    this.parts = [];
    this.length = 0;
  }
  process([input]) {
    if (!input?.[0]) return true;
    const samples = this.resample(input[0]);
    this.parts.push(samples);
    this.length += samples.length;
    if (this.length >= 320) {
      const all = new Int16Array(this.length);
      let at = 0;
      for (const p of this.parts) { all.set(p, at); at += p.length; }
      this.port.postMessage(all.buffer, [all.buffer]);
      this.parts = [];
      this.length = 0;
    }
    return true;
  }
}
registerProcessor("capture", Capture);
