// A fake Web Audio API (and speech synthesis) for sound tests: page.addInitScript(fakeAudio) before the game loads.
// It records what the game asks for in window.__fa: contexts made, nodes created and still connected, sources started,
// resume/suspend calls and utterances spoken. Time stands still unless a test sets window.__fa.now.
export function fakeAudio() {
  const fa = window.__fa = { now: 0, ctors: 0, created: 0, live: 0, started: [], resumed: 0, suspended: 0, speech: [] };
  const param = v => ({ value: v, setValueAtTime() { return this; }, linearRampToValueAtTime() { return this; }, exponentialRampToValueAtTime() { return this; }, setTargetAtTime() { return this; }, cancelScheduledValues() { return this; } });
  class Node {
    constructor(type) {
      this.type = type; this.on = false; fa.created++;
      for (const k of ['gain', 'frequency', 'Q', 'pan', 'detune', 'playbackRate', 'threshold', 'knee', 'ratio', 'attack', 'release']) this[k] = param(k === 'gain' ? 1 : 0);
    }
    connect(n) { if (!this.on) { this.on = true; fa.live++; } return n; }
    disconnect() { if (this.on) { this.on = false; fa.live--; } }
    start(t = 0) { fa.started.push({ type: this.type, t: Math.max(t, fa.now) }); }
    stop() {}
  }
  class Ctx {
    constructor() { fa.ctors++; this.state = 'suspended'; this.sampleRate = 8000; this.destination = new Node('destination'); fa.ctx = this; }
    get currentTime() { return fa.now; }
    resume() { fa.resumed++; this.state = 'running'; return Promise.resolve(); }
    suspend() { fa.suspended++; this.state = 'suspended'; return Promise.resolve(); }
    createBuffer(ch, len, rate) { const d = new Float32Array(len); return { duration: len / rate, getChannelData: () => d }; }
  }
  for (const [m, t] of [['createGain', 'gain'], ['createOscillator', 'osc'], ['createBufferSource', 'buffer'], ['createBiquadFilter', 'filter'], ['createStereoPanner', 'pan'], ['createDynamicsCompressor', 'comp']]) Ctx.prototype[m] = function () { return new Node(t); };
  window.AudioContext = Ctx; window.webkitAudioContext = Ctx;
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { pending: false, speaking: false, speak: u => fa.speech.push(u.text), cancel() {} } });
  window.SpeechSynthesisUtterance = function (text) { this.text = text; };
}
