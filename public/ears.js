// Dual-Path Ears for Helium · 3D Composer Studio:
// 1) Continuous speech commands, split on pauses without closing the mic.
// 2) Live Hum / Sing Pitch-to-MIDI Capture (Autocorrelation Hz -> quantized note list)

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function hzToMidi(hz) {
  return Math.round(69 + 12 * Math.log2(hz / 440));
}

function midiToName(midi) {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function durationMsToBeatLabel(ms, bpm) {
  const beats = (ms / 1000) * (bpm / 60);
  if (beats >= 1.5) return '1/2';
  if (beats >= 0.75) return '1/4';
  if (beats >= 0.375) return '1/8';
  return '1/16';
}

// Robust autocorrelation pitch detector for vocals & humming (85 Hz .. 1100 Hz)
export function detectPitchHz(buffer, sampleRate) {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i++) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / size);
  if (rms < 0.018) return null;

  const minLag = Math.max(1, Math.floor(sampleRate / 1100));
  const maxLag = Math.min(size - 64, Math.ceil(sampleRate / 85));
  if (maxLag < minLag) return null;
  const scores = new Float32Array(maxLag + 2);
  let strongest = 0;
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let corr = 0;
    let energy = 0;
    for (let i = 0; i < size - lag; i++) {
      const a = buffer[i];
      const b = buffer[i + lag];
      corr += a * b;
      energy += a * a + b * b;
    }
    scores[lag] = energy > 0 ? (2 * corr) / energy : 0;
    if (lag > minLag && scores[lag - 1] > scores[lag - 2] && scores[lag - 1] >= scores[lag]) {
      strongest = Math.max(strongest, scores[lag - 1]);
    }
  }

  // A multiple of the period can land closer to an integer sample than the
  // fundamental. Prefer the first comparable peak and refine its lag locally.
  if (strongest < 0.62) return null;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const left = scores[lag - 1];
    const peak = scores[lag];
    const right = scores[lag + 1];
    if (peak < 0.95 * strongest || peak <= left || peak < right) continue;
    const offset = (right - left) / (2 * (2 * peak - left - right));
    const hz = sampleRate / (lag + offset);
    return hz >= 85 && hz <= 1100 ? hz : null;
  }
  return null;
}

function pickSupportedRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

export function computeFrameStats(buf) {
  let sumSq = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    sumSq += v * v;
    if (i > 0 && ((buf[i - 1] >= 0 && v < 0) || (buf[i - 1] < 0 && v >= 0))) {
      zeroCrossings++;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buf.length));
  const zcr = zeroCrossings / Math.max(1, buf.length - 1);
  // Spoken voice sits in mid ZCR (0.012..0.38) with sustained energy > 0.024
  const isSpeechFrame = rms > 0.024 && zcr > 0.012 && zcr < 0.38;
  return { rms, zcr, isSpeechFrame };
}

// This module also runs in the audio rendering thread. Keep the mic off the
// speaker graph and deliver uniform frames even when the visualizer is idle.
const FRAME_MS = 32;
if (typeof AudioWorkletProcessor !== 'undefined') {
  class CommandInput extends AudioWorkletProcessor {
    constructor() {
      super();
      this.size = Math.round(sampleRate * FRAME_MS / 1000);
      this.frame = new Float32Array(this.size);
      this.offset = 0;
    }

    process(inputs) {
      const channel = inputs[0]?.[0];
      if (!channel) return true;
      for (const sample of channel) {
        this.frame[this.offset++] = sample;
        if (this.offset === this.size) {
          this.port.postMessage(this.frame, [this.frame.buffer]);
          this.frame = new Float32Array(this.size);
          this.offset = 0;
        }
      }
      return true;
    }
  }
  registerProcessor('helium-command-input', CommandInput);
}

// Keep a short lead-in so the first consonant survives speech detection.
// Pauses finish an utterance, never the microphone session.
export class SpeechSegments {
  constructor() {
    this.noise = 0.0015;
    this.reset();
  }

  reset() {
    this.frames = [];
    this.recent = [];
    this.speaking = false;
    this.quiet = 0;
  }

  push(frame) {
    const { rms, zcr } = computeFrameStats(frame);
    const threshold = Math.min(0.024, Math.max(0.004, this.noise * 3));
    const voiced = rms > threshold && zcr > 0.002 && zcr < 0.4;
    this.frames.push(frame);
    if (!this.speaking) {
      if (!voiced) this.noise += 0.04 * (Math.min(rms, 0.008) - this.noise);
      if (this.frames.length > 14) this.frames.shift();
      // At least three speech frames in the last six, not three isolated clicks.
      this.recent.push(Number(voiced));
      if (this.recent.length > 6) this.recent.shift();
      if (this.recent.reduce((sum, value) => sum + value, 0) < 3) return null;
      this.speaking = true;
    }
    this.quiet = voiced ? 0 : this.quiet + 1;
    if (this.quiet * FRAME_MS >= 950 || this.frames.length * FRAME_MS >= 12000) {
      return this.finish();
    }
    return null;
  }

  finish() {
    const frames = this.speaking ? this.frames : null;
    this.reset();
    return frames;
  }
}

// Match the same 16 kHz mono WAV format as the server's audio converter.
async function encodeCommand(frames, rate) {
  const { encodeAudioBufferToWav } = await import('./wavExporter.js');
  const length = frames.length * frames[0].length;
  const context = new OfflineAudioContext(1, Math.ceil(length * 16000 / rate), 16000);
  const source = context.createBufferSource();
  const buffer = context.createBuffer(1, length, rate);
  const pcm = buffer.getChannelData(0);
  frames.forEach((frame, i) => pcm.set(frame, i * frame.length));
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const gain = Math.min(8, 0.9 / Math.max(peak, 0.001));
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return new Blob([encodeAudioBufferToWav(rendered)], { type: 'audio/wav' });
}

// A click or a clipped syllable followed by silence can sound like a whole
// word to the recognizer. Measure active time, not the padded clip length.
export function hasSustainedInput(levels) {
  let peak = 0;
  for (const frame of levels) peak = Math.max(peak, frame.rms);
  const floor = Math.max(0.002, peak * 0.04);
  let activeMs = 0;
  for (const { rms, ms } of levels) {
    if (rms >= floor) activeMs += ms;
  }
  return activeMs >= 160;
}

export class StudioEars {
  constructor({
    onVoiceAudio,
    onLevel,
    onInterim,
    onSpeechStatus,
    onHumNote,
    onHumFinished,
    onVocalStatus,
    onVocalFinished,
    getMicFilter = () => true,
    getBpm,
  }) {
    this.getMicFilter = getMicFilter;
    this.onVoiceAudio = onVoiceAudio || (() => {});
    this.onLevel = onLevel || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onSpeechStatus = onSpeechStatus || (() => {});
    this.onHumNote = onHumNote || (() => {});
    this.onHumFinished = onHumFinished || (() => {});
    this.onVocalStatus = onVocalStatus || (() => {});
    this.onVocalFinished = onVocalFinished || (() => {});
    this.getBpm = getBpm || (() => 122);

    this.speechActive = false;
    this.listener = null;
    this.commands = [];
    this.upload = null;

    // Live vocal take recording state (#10)
    this.vocalActive = false;
    this.vocalStream = null;
    this.vocalRecorder = null;
    this.vocalChunks = [];
    this.vocalTimer = null;
    this.vocalBars = 4;

    // Hum pitch capture state
    this.humActive = false;
    this.micStream = null;
    this.micCtx = null;
    this.micAnalyser = null;
    this.humRaf = null;
    this.capturedNotes = [];
    this.currentMidi = null;
    this.currentNoteStart = 0;
    this.humStartTime = 0;
    this.stableCounter = 0;
    this.candidateMidi = null;
  }

  async toggleSpeech() {
    if (this.listener) this.stopSpeech(true);
    else await this.startSpeech();
    return this.speechActive;
  }

  async startSpeech() {
    if (this.listener) return;
    if (this.humActive) this.stopHum();
    const session = { segments: new SpeechSegments() };
    this.listener = session;
    this.onSpeechStatus(false, 'Opening microphone…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
        throw new Error('Use HTTPS or localhost in a browser with Web Audio support.');
      }
      const ctx = new AudioContext();
      session.ctx = ctx;
      await ctx.resume();
      if (this.listener !== session) return;
      await ctx.audioWorklet.addModule(import.meta.url);
      if (this.listener !== session) return;
      const filtered = this.getMicFilter();
      const stream = await navigator.mediaDevices.getUserMedia({
        // With suppression off, auto-gain can amplify room noise through
        // the pauses between commands. Keep the two settings together.
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: filtered, autoGainControl: filtered },
      });
      if (this.listener !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      const input = new AudioWorkletNode(ctx, 'helium-command-input', {
        numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
      });
      session.input = input;
      const fail = () => {
        if (this.listener !== session) return;
        this.stopSpeech(false);
        this.onSpeechStatus(false, 'Microphone disconnected. Press Space to listen again.');
      };
      input.onprocessorerror = fail;
      stream.getAudioTracks().forEach((track) => track.addEventListener('ended', fail, { once: true }));
      input.port.onmessage = ({ data }) => {
        if (this.listener !== session) return;
        const frames = session.segments.push(data);
        if (frames) this.queueCommand(frames, ctx.sampleRate);
        this.onLevel(session.segments.speaking, this.commands.length);
      };
      session.source = ctx.createMediaStreamSource(stream);
      session.source.connect(input);
      this.speechActive = true;
      this.onSpeechStatus(true, 'Listening');
    } catch (err) {
      if (this.listener !== session) return;
      this.stopSpeech(false);
      this.onSpeechStatus(false, `Microphone: ${err.message}`);
    }
  }

  stopSpeech(sendAudio = true) {
    const session = this.listener;
    this.listener = null;
    this.speechActive = false;
    if (!sendAudio) {
      this.commands.length = 0;
      this.upload?.abort();
    }
    if (!session) return;
    session.input?.port.close();
    session.source?.disconnect();
    session.stream?.getTracks().forEach((track) => track.stop());
    session.ctx?.close().catch(() => {});
    const frames = session.segments.finish();
    if (sendAudio && frames) this.queueCommand(frames, session.ctx.sampleRate);
    this.onSpeechStatus(false, 'Mic off');
  }

  queueCommand(frames, rate) {
    const levels = frames.map(frame => ({
      rms: computeFrameStats(frame).rms, ms: frame.length * 1000 / rate,
    }));
    if (!hasSustainedInput(levels)) {
      this.onInterim('Too little speech. Try the full command again.');
      return;
    }
    if (this.commands.length >= 6) {
      this.onInterim('Voice queue full. Please repeat the last command when the queue clears.');
      return;
    }
    this.commands.push({ frames, rate });
    this.drainCommands();
  }

  async drainCommands() {
    if (this.upload) return;
    while (this.commands.length) {
      const command = this.commands[0];
      const controller = new AbortController();
      this.upload = controller;
      try {
        const { frames, rate } = command;
        const duration = Math.round(frames.length * frames[0].length * 1000 / rate);
        const blob = await encodeCommand(frames, rate);
        if (!controller.signal.aborted) {
          await this.onVoiceAudio(blob, duration, controller.signal);
        }
      } catch (err) {
        if (!controller.signal.aborted) this.onInterim(`Voice command failed: ${err.message}`);
      } finally {
        if (this.commands[0] === command) this.commands.shift();
        this.upload = null;
        this.onLevel(this.listener?.segments.speaking || false, this.commands.length);
      }
    }
  }

  async toggleHum() {
    if (this.humActive) {
      this.stopHum();
    } else {
      await this.startHum();
    }
    return this.humActive;
  }

  async startHum() {
    if (this.humActive) return;
    if (this.speechActive) this.stopSpeech(false);

    this.capturedNotes = [];
    this.currentMidi = null;
    this.candidateMidi = null;
    this.stableCounter = 0;

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.micCtx = new AudioCtx();
      const source = this.micCtx.createMediaStreamSource(this.micStream);
      this.micAnalyser = this.micCtx.createAnalyser();
      this.micAnalyser.fftSize = 2048;
      source.connect(this.micAnalyser);

      this.humActive = true;
      this.humStartTime = performance.now();
      const buf = new Float32Array(this.micAnalyser.fftSize);

      const loop = () => {
        if (!this.humActive) return;
        this.micAnalyser.getFloatTimeDomainData(buf);
        const hz = detectPitchHz(buf, this.micCtx.sampleRate);
        const now = performance.now();

        if (hz) {
          const midi = hzToMidi(hz);
          if (midi === this.candidateMidi) {
            this.stableCounter++;
          } else {
            this.candidateMidi = midi;
            this.stableCounter = 1;
          }

          if (this.stableCounter >= 3 && midi !== this.currentMidi) {
            this._commitCurrentNote(now);
            this.currentMidi = midi;
            this.currentNoteStart = now;
          }
        } else {
          this.stableCounter = 0;
          if (this.currentMidi !== null && now - this.currentNoteStart > 90) {
            this._commitCurrentNote(now);
            this.currentMidi = null;
          }
        }

        this.humRaf = requestAnimationFrame(loop);
      };
      loop();
    } catch (err) {
      this.humActive = false;
      throw err;
    }
  }

  _commitCurrentNote(now) {
    if (this.currentMidi === null) return;
    const durationMs = Math.round(now - this.currentNoteStart);
    if (durationMs < 85) return;

    const bpm = this.getBpm();
    const startSec = Math.max(0, (this.currentNoteStart - this.humStartTime) / 1000);
    const startBeat = Math.round(startSec * (bpm / 60) * 4) / 4;
    const hz = Number((440 * Math.pow(2, (this.currentMidi - 69) / 12)).toFixed(1));
    const noteObj = {
      note: midiToName(this.currentMidi),
      midi: this.currentMidi,
      hz,
      startBeat,
      durationMs,
      beat: durationMsToBeatLabel(durationMs, bpm),
      dur: `${(durationMs / 1000).toFixed(2)}s (${durationMs}ms)`,
    };
    this.capturedNotes.push(noteObj);
    this.onHumNote(noteObj);
  }

  stopHum() {
    if (!this.humActive) return;
    this._commitCurrentNote(performance.now());
    this.humActive = false;
    if (this.humRaf) cancelAnimationFrame(this.humRaf);
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micCtx) {
      this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }

    const notes = this.capturedNotes.slice();
    this.capturedNotes = [];
    if (notes.length > 0) {
      this.onHumFinished(notes);
    }
  }

  // === LIVE VOCAL AUDIO RECORDING ALIGNED TO LOOP (#10) ===

  async prepareVocalStream(signal) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Microphone recording is unavailable in this browser.');
    }
    if (this.speechActive) this.stopSpeech(false);
    if (this.humActive) this.stopHum();
    if (this.vocalStream) return this.vocalStream;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
    // Permission may arrive after the user has switched to another mic mode.
    if (signal?.aborted) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    this.vocalStream = stream;
    return stream;
  }

  async startVocalCapture({ bars = 4, bpm = 122 } = {}) {
    if (this.vocalActive) return;
    const stream = this.vocalStream || await this.prepareVocalStream();
    const mimeType = pickSupportedRecorderMime();
    this.vocalBars = bars;
    this.vocalChunks = [];
    this.vocalRecorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
    this.vocalRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.vocalChunks.push(e.data);
    };

    this.vocalRecorder.start(100);
    this.vocalActive = true;
    this.onVocalStatus(true, `Recording ${bars}-bar vocal take…`);

    const targetMs = Math.round(bars * 4 * (60 / Math.max(50, bpm)) * 1000) + 120;
    this.vocalTimer = setTimeout(() => this.stopVocalCapture(true), targetMs);
  }

  stopVocalCapture(commit = true) {
    if (!this.vocalActive) {
      this.vocalStream?.getTracks().forEach((t) => t.stop());
      this.vocalStream = null;
      this.vocalRecorder = null;
      return;
    }
    this.vocalActive = false;
    if (this.vocalTimer) {
      clearTimeout(this.vocalTimer);
      this.vocalTimer = null;
    }

    const recorder = this.vocalRecorder;
    const stream = this.vocalStream;
    const bars = this.vocalBars;
    this.vocalRecorder = null;
    this.vocalStream = null;
    this.onVocalStatus(false, '');

    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(this.vocalChunks, { type: mimeType });
        this.vocalChunks = [];
        stream?.getTracks().forEach((t) => t.stop());
        if (commit && blob.size > 400) {
          this.onVocalFinished(blob, { bars });
        }
      };
      try {
        recorder.stop();
      } catch {
        stream?.getTracks().forEach((t) => t.stop());
      }
    } else {
      stream?.getTracks().forEach((t) => t.stop());
    }
  }
}
