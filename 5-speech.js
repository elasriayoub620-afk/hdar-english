// Microphone recording (MediaRecorder) + free in-browser transcription (SpeechRecognition).
// Both are best effort: the app keeps working if either one is missing.

export class Recorder {
  constructor() {
    this.stream = null;
    this.mr = null;
    this.chunks = [];
    this.ctx = null;
    this.analyser = null;
    this.data = null;
    this.startedAt = 0;
    this.mime = '';
  }

  static pickMime() {
    const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    if (typeof MediaRecorder === 'undefined') return '';
    for (const m of options) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {}
    }
    return '';
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('mic-unsupported');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    // level meter
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
      this.data = new Uint8Array(this.analyser.frequencyBinCount);
    } catch (e) { this.analyser = null; }

    const mime = Recorder.pickMime();
    this.mime = mime;
    this.chunks = [];
    try {
      this.mr = mime ? new MediaRecorder(this.stream, { mimeType: mime }) : new MediaRecorder(this.stream);
    } catch (e) {
      this.mr = new MediaRecorder(this.stream);
    }
    this.mr.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.mr.start(250);
    this.startedAt = Date.now();
  }

  level() {
    if (!this.analyser || !this.data) return 0;
    this.analyser.getByteFrequencyData(this.data);
    let sum = 0;
    for (let i = 0; i < this.data.length; i++) sum += this.data[i];
    const avg = sum / this.data.length / 255;
    return Math.min(1, avg * 2.6);
  }

  get elapsedMs() { return this.startedAt ? Date.now() - this.startedAt : 0; }

  stop() {
    return new Promise((resolve) => {
      const finish = () => {
        const type = (this.mr && this.mr.mimeType) || this.mime || 'audio/webm';
        const blob = new Blob(this.chunks, { type });
        const durationMs = this.elapsedMs;
        this.cleanup();
        resolve({ blob, mime: type, durationMs });
      };
      if (!this.mr || this.mr.state === 'inactive') { finish(); return; }
      this.mr.onstop = finish;
      try { this.mr.stop(); } catch (e) { finish(); }
    });
  }

  cancel() {
    try { if (this.mr && this.mr.state !== 'inactive') this.mr.stop(); } catch (e) {}
    this.cleanup();
  }

  cleanup() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} });
      this.stream = null;
    }
    if (this.ctx) { try { this.ctx.close(); } catch (e) {} this.ctx = null; }
    this.analyser = null;
    this.data = null;
    this.mr = null;
  }
}

export class SpeechRecognizer {
  static supported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  constructor({ lang = 'en-US', onInterim } = {}) {
    this.lang = lang;
    this.onInterim = onInterim || (() => {});
    this.final = '';
    this.interim = '';
    this.active = false;
    this.restarts = 0;
    this.rec = null;
    this.resolver = null;
    this.hadError = null;
  }

  get text() {
    return (this.final + ' ' + this.interim).replace(/\s+/g, ' ').trim();
  }

  start() {
    if (!SpeechRecognizer.supported()) return false;
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.active = true;
    this.restarts = 0;
    this._spawn(Ctor);
    return true;
  }

  _spawn(Ctor) {
    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const t = (r[0] && r[0].transcript) || '';
        if (r.isFinal) {
          this.final = (this.final + ' ' + t).replace(/\s+/g, ' ').trim();
          this.interim = '';
        } else {
          this.interim = t;
        }
      }
      this.onInterim(this.text);
    };
    rec.onerror = (ev) => {
      this.hadError = ev.error;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') this.active = false;
    };
    rec.onend = () => {
      // Chrome stops on its own after a pause; keep listening while the recording is running.
      if (this.active && this.restarts < 10) {
        this.restarts++;
        try { this._spawn(Ctor); } catch (e) { this.active = false; this._settle(); }
        return;
      }
      this.active = false;
      this._settle();
    };
    this.rec = rec;
    try { rec.start(); } catch (e) { this.active = false; this._settle(); }
  }

  stop() {
    return new Promise((resolve) => {
      this.resolver = resolve;
      this.active = false;
      try { if (this.rec) this.rec.stop(); } catch (e) {}
      // Do not wait forever for onend.
      setTimeout(() => this._settle(), 1200);
    });
  }

  _settle() {
    if (this.resolver) {
      const r = this.resolver;
      this.resolver = null;
      r(this.text);
    }
  }
}

/* Turn any recorded blob into 16 kHz mono WAV, base64 — for models that accept audio. */
export async function blobToWavBase64(blob) {
  const buf = await blob.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  let audio;
  try {
    audio = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf.slice(0), res, rej);
      if (p && p.then) p.then(res, rej);
    });
  } finally {
    try { ctx.close(); } catch (e) {}
  }
  const rate = 16000;
  const len = Math.max(1, Math.ceil(audio.duration * rate));
  const off = new OfflineAudioContext(1, len, rate);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const data = rendered.getChannelData(0);
  return encodeWavBase64(data, rate);
}

function encodeWavBase64(samples, rate) {
  const bytesPerSample = 2;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * bytesPerSample, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    let s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
