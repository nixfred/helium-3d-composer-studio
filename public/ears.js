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
const PRE_ROLL_FRAMES = 22; // ~704 ms lead-in so first consonants survive onset detection
const QUIET_TIMEOUT_MS = 1200;
const QUICK_PAUSE_MS = 800;
const TAIL_KEEP_FRAMES = 8; // ~256 ms trailing room tail; trims excess dead air for faster STT
const MAX_CLIP_MS = 12000;
const MAX_MANUAL_MS = 15000;
const HPF_CUTOFF_HZ = 85;

// Only reject a whole nonverbal result. Keep “Mm, mute bass” and short
// commands like “stop” intact, including the original punctuation.
export function isNonverbalTranscript(text) {
  const words = String(text ?? '').trim().toLowerCase()
    .replace(/[\s\p{P}]+/gu, ' ').trim();
  if (!words || /^(no speech detected|blank audio|silence|background music|humming)$/.test(words)) return true;
  return words.split(' ').every(word => /^(?:m{2,}|h+m+h*|m+h+m*|u+h+|u+m+|e+r+m*|h+u+h+)$/.test(word));
}

// Load the model only for hands-free listening. The inference session is
// reusable, but the recurrent state must never cross mic sessions.
let speechModel;
async function loadSpeechModel() {
  const ort = await import('/vendor/ort.wasm.bundle.min.mjs');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const getBytes = async name => {
    const res = await fetch('/vendor/' + name, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(name + ' unavailable');
    return res.arrayBuffer();
  };
  const [wasm, model] = await Promise.all([
    getBytes('ort-wasm-simd-threaded.wasm'), getBytes('silero_vad_v6.onnx'),
  ]);
  ort.env.wasm.wasmBinary = wasm;
  const inference = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  return { inference, Tensor: ort.Tensor };
}

export async function createSpeechDetector() {
  speechModel ??= loadSpeechModel().catch(error => {
    speechModel = null;
    throw error;
  });
  const { inference, Tensor } = await speechModel;
  const sr = new Tensor('int64', [16000n], [1]);
  let state = new Tensor('float32', new Float32Array(256), [2, 1, 128]);
  const pcm = new Float32Array(64 + 512);
  const input = new Tensor('float32', pcm, [1, pcm.length]);
  return async frame => {
    // Worklet blocks span 32 ms at the device rate. Average into 512
    // samples at 16 kHz, keeping 64 samples of context for Silero.
    pcm.copyWithin(0, 512);
    let start = 0;
    for (let i = 0; i < 512; i++) {
      const end = Math.round((i + 1) * frame.length / 512);
      let sum = 0;
      for (let j = start; j < end; j++) sum += frame[j];
      pcm[64 + i] = end > start ? sum / (end - start) : frame[start];
      start = end;
    }
    const { output, stateN } = await inference.run({ input, state, sr });
    state.dispose();
    state = stateN;
    const score = output.data[0];
    output.dispose();
    if (!Number.isFinite(score)) throw new Error('Invalid speech confidence');
    return score;
  };
}

// Short commands can use the local recognizer and controls without a composer.
export function canUseLocalVoice(info) {
  return info?.quickVoice === true && info.sttFound === true &&
    (info.sttMode === 'local' || info.sttMode === 'auto');
}

export function buildMicConstraints(mode = 'direct', deviceId = '') {
  // 'direct' bypasses Chromium's WebRTC AEC3/APM completely so headphones +
  // separate mics never suffer mid-sentence double-talk/echo-suppression dropouts.
  const normalized = mode === 'filtered' || mode === 'natural' || mode === 'direct' ? mode : 'direct';
  const audio = {
    channelCount: 1,
    echoCancellation: normalized !== 'direct',
    noiseSuppression: normalized === 'filtered',
    autoGainControl: normalized === 'filtered',
  };
  if (deviceId) audio.deviceId = { ideal: deviceId };
  return audio;
}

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

// Lightweight 1-pole high-pass filter (~85 Hz) to strip DC bias, mic bumps,
// breath wind, and sub-bass speaker rumble before speech detection.
function highPassFrame(frame, state, sampleRate = 48000) {
  const rc = 1 / (2 * Math.PI * HPF_CUTOFF_HZ);
  const dt = 1 / Math.max(8000, sampleRate);
  const alpha = rc / (rc + dt);
  const out = new Float32Array(frame.length);
  let prevX = state.x;
  let prevY = state.y;
  for (let i = 0; i < frame.length; i++) {
    const x = frame[i];
    const y = alpha * (prevY + x - prevX);
    out[i] = y;
    prevX = x;
    prevY = y;
  }
  state.x = prevX;
  state.y = prevY;
  return out;
}

// A click or a clipped syllable followed by silence can sound like a whole
// word to the recognizer. Measure active time, not the padded clip length.
export function hasSustainedInput(levels) {
  let peak = 0;
  for (const frame of levels) peak = Math.max(peak, frame.rms);
  const floor = Math.max(0.0012, peak * 0.04);
  let activeMs = 0;
  for (const { rms, ms } of levels) {
    if (rms >= floor) activeMs += ms;
  }
  return activeMs >= 160;
}

// Active-speech RMS normalization with a soft-knee limiter so a single plosive
// or mic pop never crushes the rest of the spoken command into whisper level.
export function normalizeSpeechPcm(samples, sampleRate = 16000) {
  if (!samples || samples.length === 0) return samples;
  const winSize = Math.max(64, Math.round(sampleRate * 0.02));
  const winRms = [];
  let maxWinRms = 0;
  for (let start = 0; start < samples.length; start += winSize) {
    const end = Math.min(samples.length, start + winSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) sumSq += samples[i] * samples[i];
    const r = Math.sqrt(sumSq / Math.max(1, end - start));
    winRms.push(r);
    if (r > maxWinRms) maxWinRms = r;
  }
  if (maxWinRms < 0.0004) return samples;

  const activeFloor = Math.max(0.0015, maxWinRms * 0.18);
  let activeSumSq = 0;
  let activeCount = 0;
  for (const r of winRms) {
    if (r >= activeFloor) {
      activeSumSq += r * r;
      activeCount++;
    }
  }
  const activeRms = activeCount > 0 ? Math.sqrt(activeSumSq / activeCount) : maxWinRms;
  const targetRms = 0.16;
  const gain = Math.min(22, Math.max(0.5, targetRms / Math.max(activeRms, 0.0025)));

  const knee = 0.82;
  const headroom = 0.13; // soft ceiling ~0.95
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] * gain;
    const abs = Math.abs(v);
    if (abs <= knee) {
      samples[i] = v;
    } else {
      samples[i] = Math.sign(v) * (knee + headroom * Math.tanh((abs - knee) / headroom));
    }
  }
  return samples;
}

// Keep a generous lead-in so the first consonant survives speech detection.
// Uses dual-threshold hysteresis so soft syllables stay connected and trims
// dead-air silence on pause without closing the microphone session.
export class SpeechSegments {
  constructor(sampleRate = 48000, quickVoice = false) {
    this.sampleRate = sampleRate;
    this.quickVoice = quickVoice;
    this.noise = 0.0006;
    this.hpfState = { x: 0, y: 0 };
    this.lastRms = 0;
    this.lastThreshold = 0.0016;
    this.duckCandidate = false;
    this.reset();
  }

  reset() {
    this.frames = [];
    this.recent = [];
    this.speaking = false;
    this.duckCandidate = false;
    this.quiet = 0;
    this.speechFrames = 0;
  }

  get speechMs() {
    return this.speechFrames * FRAME_MS;
  }

  push(frame, probability = null) {
    const filtered = highPassFrame(frame, this.hpfState, this.sampleRate);
    const { rms, zcr } = computeFrameStats(filtered);
    const startThreshold = Math.min(0.035, Math.max(0.0024, this.noise * 3));
    const sustainThreshold = Math.max(0.0009, startThreshold * 0.45);
    const voiced = probability !== null
      ? probability >= (this.speaking ? 0.32 : 0.65) && rms > 0.00055
      : this.speaking
        ? (rms > sustainThreshold && zcr > 0.0015 && zcr < 0.43)
        : (rms > startThreshold && zcr > 0.002 && zcr < 0.30);

    this.lastRms = rms;
    this.lastThreshold = startThreshold;
    this.frames.push(frame);

    if (!this.speaking) {
      if (!voiced) {
        const clamped = Math.min(rms, 0.012);
        const rate = clamped < this.noise ? 0.08 : 0.018;
        this.noise += rate * (clamped - this.noise);
      }
      if (this.frames.length > PRE_ROLL_FRAMES) this.frames.shift();
      // Confirm onset before ducking the studio or showing “Hearing you”.
      this.recent.push(Number(voiced));
      if (this.recent.length > 7) this.recent.shift();
      const recentCount = this.recent.reduce((sum, value) => sum + value, 0);
      this.duckCandidate = recentCount >= 4;
      if (recentCount < 5) return null;
      this.speaking = true;
      this.speechFrames = recentCount;
    } else if (voiced) {
      this.speechFrames++;
    }

    this.quiet = voiced ? 0 : this.quiet + 1;
    // Leave room for mid-sentence pauses in longer instructions.
    const pauseMs = this.quickVoice && this.speechMs <= 2400 ? QUICK_PAUSE_MS : QUIET_TIMEOUT_MS;
    if (this.quiet * FRAME_MS >= pauseMs) {
      return this.finish(true);
    }
    if (this.frames.length * FRAME_MS >= MAX_CLIP_MS) {
      return this.finish(false);
    }
    return null;
  }

  finish(trimTail = false) {
    if (!this.speaking) {
      this.reset();
      return null;
    }
    let frames = this.frames;
    if (trimTail && this.quiet > TAIL_KEEP_FRAMES) {
      const trimCount = this.quiet - TAIL_KEEP_FRAMES;
      if (frames.length > trimCount + 4) {
        frames = frames.slice(0, frames.length - trimCount);
      }
    }
    this.reset();
    return frames;
  }
}

// Match the same 16 kHz mono WAV format as the server's audio converter,
// with high-pass conditioning and active-speech RMS normalization.
async function encodeCommand(frames, rate) {
  const { encodeAudioBufferToWav } = await import('./wavExporter.js');
  const length = frames.length * frames[0].length;
  const context = new OfflineAudioContext(1, Math.ceil(length * 16000 / rate), 16000);
  const source = context.createBufferSource();
  const buffer = context.createBuffer(1, length, rate);
  const pcm = buffer.getChannelData(0);
  frames.forEach((frame, i) => pcm.set(frame, i * frame.length));
  source.buffer = buffer;

  const hpf = context.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = HPF_CUTOFF_HZ;
  hpf.Q.value = 0.707;

  source.connect(hpf);
  hpf.connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  normalizeSpeechPcm(samples, 16000);
  return new Blob([encodeAudioBufferToWav(rendered)], { type: 'audio/wav' });
}

// Estimate the length of a hummed beat in song beats. Compare several spans
// around the current attack so a late note followed by an early one does not
// look like a tempo change. The bounded window can follow gradual drift.
function humPulse(notes, index) {
  // Keep a full window at the ends too, where a single early attack
  // otherwise has disproportionate influence on the estimated beat.
  const first = Math.max(0, Math.min(index - 3, notes.length - 8));
  const last = Math.min(notes.length - 1, first + 7);
  // A steady pulse with a few rushed or late attacks is much more likely
  // than a change of subdivision on every beat.
  const gaps = notes.slice(first + 1, last + 1).map((n, i) => n.startBeat - notes[first + i].startBeat);
  if (gaps.length >= 2) {
    const average = (notes[last].startBeat - notes[first].startBeat) / gaps.length;
    const uniform = gaps.every(gap => Math.abs(gap - average) <= 0.1);
    if (uniform || gaps.every(gap => gap >= 0.75 && gap <= 1.3)) {
      // Prefer a rushed beat over a dotted eighth when both are plausible.
      const pulses = average >= 0.82 ? [1] : [0.25, 1 / 3, 0.5, 0.75];
      const grid = pulses.reduce((a, b) => Math.abs(average - a) < Math.abs(average - b) ? a : b);
      const rate = average / grid;
      if (rate >= 0.8 && rate <= 1.3) return { period: Math.min(1.2, rate), grid, regular: true };
    }
  }
  const spans = [];
  for (let i = first; i < last; i++) {
    for (let j = i + 1; j <= Math.min(i + 3, last); j++) {
      const span = notes[j].startBeat - notes[i].startBeat;
      if (span > 0 && span <= 4) spans.push(span);
    }
  }

  // Compare beat lengths within 20% of the project tempo. Triplets and
  // sixteenths need a better fit, especially without any quick attacks.
  // A single interval gives too little evidence to infer a tempo change.
  let best = { period: 1, grid: 0.5, cost: Infinity };
  const range = spans.length >= 3 ? 20 : 0;
  const finePenalty = gaps.some(gap => gap < 0.36) ? 0.003 : 0.013;
  for (const [grid, penalty] of [[0.5, 0], [1 / 3, finePenalty], [0.25, finePenalty]]) {
    for (let offset = -range; offset <= range; offset++) {
      const period = 1 + offset / 100;
      let error = 0;
      for (const span of spans) {
        const steps = Math.max(1, Math.round(span / (period * grid)));
        error += Math.min(0.07, (span - steps * period * grid) ** 2);
      }
      const cost = error / Math.max(1, spans.length) + penalty + 0.16 * (period - 1) ** 2;
      if (cost < best.cost) best = { period, grid, cost };
    }
  }
  return best;
}

// Work on continuous beat positions, before wrapping at the loop boundary.
// Only timing is edited. The original take stays available for comparison.
export function alignHumTiming(notes, { playing = false } = {}) {
  if (!notes.length) return [];
  const roundBeat = beat => Math.round(beat * 1000) / 1000;
  const first = notes[0].startBeat;
  const pickup = Math.round(first * 4) / 4;
  const anchor = Math.abs(first - pickup) < 0.04 ? pickup : Math.round(first * 2) / 2;
  let start = playing ? anchor : 0;
  // Keep a rhythm already on sixteenths, even with a late first attack.
  const onGrid = notes.every(n => {
    const offset = n.startBeat - first;
    return Math.abs(offset - Math.round(offset * 4) / 4) <= 0.01;
  });
  let residual = 0;
  return notes.map((note, i) => {
    const { period, grid, regular } = onGrid ? { period: 1, grid: 0.25 } : humPulse(notes, i);
    const aligned = { ...note, startBeat: roundBeat(start) };
    let duration = note.durationBeats / period;
    const next = notes[i + 1];
    if (next) {
      const gap = next.startBeat - note.startBeat;
      // Let a short run keep distinct attacks even inside a slower phrase.
      const interval = gap > 4 ? gap : gap / period;
      const step = interval < grid * 0.6 ? 0.125 : grid;
      const target = interval + residual;
      const advance = regular ? grid : Math.max(0.125, Math.round(target / step) * step);
      const nextStart = start + advance;
      // Carry part of the error forward so independent rounding cannot
      // accumulate, but let an isolated bad attack settle quickly.
      residual = Math.max(-0.1, Math.min(0.1, (target - advance) * 0.6));
      const available = roundBeat(nextStart) - aligned.startBeat;
      duration = available * Math.min(1, note.durationBeats / Math.max(0.001, gap));
      start = nextStart;
    }
    aligned.durationBeats = Math.max(0.125, roundBeat(duration));
    return aligned;
  });
}

export class StudioEars {
  constructor({
    onVoiceAudio,
    onLevel,
    onSpeaking,
    onInterim,
    onSpeechStatus,
    onUploadState,
    onDeadMic,
    onHumNote,
    onHumFinished,
    onVocalStatus,
    onVocalFinished,
    getMicMode,
    getMicFilter = () => false,
    getMicDeviceId = () => '',
    getBpm,
    getTransportBeat = () => null,
  }) {
    this.getMicFilter = getMicFilter;
    this.getMicMode = getMicMode || (() => (this.getMicFilter() ? 'filtered' : 'direct'));
    this.getMicDeviceId = getMicDeviceId;
    this.onVoiceAudio = onVoiceAudio || (() => {});
    this.onLevel = onLevel || (() => {});
    this.onSpeaking = onSpeaking || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onSpeechStatus = onSpeechStatus || (() => {});
    this.onUploadState = onUploadState || (() => {});
    this.onDeadMic = onDeadMic || (() => {});
    this.onHumNote = onHumNote || (() => {});
    this.onHumFinished = onHumFinished || (() => {});
    this.onVocalStatus = onVocalStatus || (() => {});
    this.onVocalFinished = onVocalFinished || (() => {});
    this.getBpm = getBpm || (() => 122);
    this.getTransportBeat = getTransportBeat;

    this.speechActive = false;
    this.quickVoice = false;
    this.holdMode = false;
    this.activeDeviceLabel = '';
    this.activeDeviceId = '';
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
    this.humStartBeat = 0;
    this.humRequest = 0;
    this.gapStart = null;
    this.candidateMidi = null;
  }

  async listAudioInputs() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${i + 1}`,
        }));
    } catch {
      return [];
    }
  }

  async _openMicStream({ mode, deviceId }) {
    const audio = buildMicConstraints(mode, deviceId);
    if (deviceId) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio });
      } catch (err) {
        if (err?.name !== 'OverconstrainedError' && err?.name !== 'NotFoundError') throw err;
      }
    }
    return navigator.mediaDevices.getUserMedia({ audio: buildMicConstraints(mode, '') });
  }

  async toggleSpeech() {
    if (this.listener) this.stopSpeech(true);
    else await this.startSpeech();
    return this.speechActive;
  }

  async restartSpeech() {
    if (!this.listener) return;
    const wasHold = Boolean(this.listener.holdMode);
    this.stopSpeech(true);
    await this.startSpeech({ holdMode: wasHold });
  }

  // Convert an opening/active push-to-talk capture into continuous hands-free mode
  // (used when the user taps Space briefly instead of holding it).
  switchToHandsFree() {
    const session = this.listener;
    if (!session || !session.holdMode) return false;
    session.holdMode = false;
    this.holdMode = false;
    if (session.manualFrames?.length) {
      const rate = session.ctx?.sampleRate || 48000;
      for (const frame of session.manualFrames) {
        if (session.analyze) session.analyze(frame);
        else {
          const ready = session.segments.push(frame);
          if (ready) this.queueCommand(ready, rate);
        }
      }
      session.manualFrames = [];
    }
    if (this.speechActive) {
      this.onSpeaking(session.segments.speaking || session.segments.duckCandidate);
      this.onSpeechStatus(true, 'Listening');
    }
    return true;
  }

  flushSpeech() {
    const session = this.listener;
    if (!session) return false;
    if (session.holdMode) {
      const frames = session.manualFrames.slice();
      session.manualFrames = [];
      if (!frames.length) return false;
      this.queueCommand(frames, session.ctx?.sampleRate || 48000);
      return true;
    }
    if (!session.segments.speaking) return false;
    const frames = session.segments.finish(false);
    this.onSpeaking(false);
    if (frames) {
      this.queueCommand(frames, session.ctx?.sampleRate || 48000);
      this.onLevel(false, this.commands.length, {
        rms: 0,
        threshold: session.segments.lastThreshold,
        speechMs: 0,
        deviceLabel: this.activeDeviceLabel,
        holdMode: false,
      });
      return true;
    }
    return false;
  }

  async startSpeech({ holdMode = false } = {}) {
    if (this.listener) return;
    if (this.humActive) this.stopHum();
    const session = {
      segments: new SpeechSegments(),
      holdMode: Boolean(holdMode),
      manualFrames: [],
      manualHpf: { x: 0, y: 0 },
      zeroFrames: 0,
      deadNotified: false,
    };
    this.listener = session;
    this.holdMode = session.holdMode;
    this.onSpeechStatus(false, 'Opening microphone…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
        throw new Error('Use HTTPS or localhost in a browser with Web Audio support.');
      }
      const ctx = new AudioContext();
      session.ctx = ctx;
      session.segments = new SpeechSegments(ctx.sampleRate, this.quickVoice);
      await ctx.resume();
      if (this.listener !== session) return;
      await ctx.audioWorklet.addModule(import.meta.url);
      if (this.listener !== session) return;
      const mode = this.getMicMode();
      const deviceId = this.getMicDeviceId();
      const stream = await this._openMicStream({ mode, deviceId });
      if (this.listener !== session) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      const primaryTrack = stream.getAudioTracks()[0];
      this.activeDeviceLabel = primaryTrack?.label || '';
      this.activeDeviceId = primaryTrack?.getSettings?.().deviceId || deviceId || '';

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
      const consume = (data, probability = null) => {
        if (this.listener !== session) return;
        let rms = 0;
        let speaking = false;
        let speechMs = 0;
        if (session.holdMode) {
          // Push-to-Talk: capture EVERY sample uninterrupted until release (no VAD chopping!)
          const filtered = highPassFrame(data, session.manualHpf, ctx.sampleRate);
          rms = computeFrameStats(filtered).rms;
          session.manualFrames.push(data);
          speaking = true;
          speechMs = session.manualFrames.length * FRAME_MS;
          if (speechMs >= MAX_MANUAL_MS) {
            this.stopSpeech(true);
            return;
          }
          this.onSpeaking(true);
        } else {
          const frames = session.segments.push(data, probability);
          rms = session.segments.lastRms;
          speaking = session.segments.speaking;
          speechMs = session.segments.speechMs;
          if (frames) this.queueCommand(frames, ctx.sampleRate);
          this.onSpeaking(session.segments.speaking || session.segments.duckCandidate);
        }

        if (rms < 0.00001) {
          session.zeroFrames++;
          if (session.zeroFrames === 85 && !session.deadNotified) {
            session.deadNotified = true;
            this.onDeadMic(true);
          }
        } else {
          session.zeroFrames = 0;
          if (session.deadNotified) {
            session.deadNotified = false;
            this.onDeadMic(false);
          }
        }

        this.onLevel(speaking, this.commands.length, {
          rms,
          threshold: session.segments.lastThreshold,
          speechMs,
          deviceLabel: this.activeDeviceLabel,
          holdMode: session.holdMode,
        });
      };
      // Process blocks in capture order, including those received while
      // the detector loads. A stopped or replaced listener owns no results.
      let detector;
      let pending = Promise.resolve();
      let backlog = 0;
      session.analyze = data => {
        if (backlog >= 125) return; // cap buffered input at four seconds
        backlog++;
        pending = pending.then(async () => {
          backlog--;
          if (this.listener !== session) return;
          let probability = null;
          if (detector !== null) {
            try {
              detector ??= await createSpeechDetector();
              if (this.listener !== session) return;
              probability = await detector(data);
            } catch (err) {
              detector = null;
              if (this.listener !== session) return;
              console.warn('Speech detector unavailable', err);
              this.onInterim('Using basic mic detection. Hold Space for push-to-talk.');
            }
          }
          consume(data, probability);
        }).catch(fail);
      };
      input.port.onmessage = ({ data }) => {
        if (this.listener !== session) return;
        if (session.holdMode) consume(data);
        else session.analyze(data);
      };
      session.source = ctx.createMediaStreamSource(stream);
      session.source.connect(input);
      this.speechActive = true;
      this.holdMode = session.holdMode;
      this.onDeadMic(false);
      if (session.holdMode) this.onSpeaking(true);
      this.onSpeechStatus(true, session.holdMode ? 'Recording (hold Space)' : 'Listening');
    } catch (err) {
      if (this.listener !== session) return;
      this.stopSpeech(false);
      const hint = err?.name === 'NotAllowedError'
        ? 'Microphone access blocked. Allow mic permission in your browser and try again.'
        : err?.name === 'NotFoundError'
          ? 'No microphone found. Connect a mic and press Space.'
          : `Microphone: ${err.message}`;
      this.onSpeechStatus(false, hint);
    }
  }

  stopSpeech(sendAudio = true) {
    const session = this.listener;
    this.listener = null;
    this.speechActive = false;
    this.holdMode = false;
    this.onSpeaking(false);
    this.onDeadMic(false);
    if (!sendAudio) {
      this.commands.length = 0;
      this.upload?.abort();
    }
    if (!session) return;
    session.input?.port.close();
    session.source?.disconnect();
    session.stream?.getTracks().forEach((track) => track.stop());
    session.ctx?.close().catch(() => {});
    const frames = session.holdMode
      ? (session.manualFrames?.length ? session.manualFrames : null)
      : session.segments.finish(false);
    if (sendAudio && frames) this.queueCommand(frames, session.ctx?.sampleRate || 48000);
    this.onSpeechStatus(false, 'Mic off');
  }

  queueCommand(frames, rate) {
    if (!frames?.length) return;
    const frameMs = frames[0].length * 1000 / rate;
    const hpfState = { x: 0, y: 0 };
    const levels = frames.map((frame) => ({
      rms: computeFrameStats(highPassFrame(frame, hpfState, rate)).rms,
      ms: frameMs,
    }));
    if (!hasSustainedInput(levels)) {
      this.onInterim('Too short or quiet — try speaking the full command clearly.');
      return;
    }
    if (this.commands.length >= 6) {
      this.onInterim('Voice queue full. Wait a moment for the current commands to finish.');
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
      const { frames, rate } = command;
      const duration = Math.round(frames.length * frames[0].length * 1000 / rate);
      this.onUploadState({ active: true, queued: this.commands.length, durationMs: duration });
      try {
        const blob = await encodeCommand(frames, rate);
        if (!controller.signal.aborted) {
          await this.onVoiceAudio(blob, duration, controller.signal);
        }
      } catch (err) {
        if (!controller.signal.aborted) this.onInterim(`Voice command failed: ${err.message}`);
      } finally {
        if (this.commands[0] === command) this.commands.shift();
        this.upload = null;
        this.onUploadState({ active: false, queued: this.commands.length, durationMs: 0 });
        this.onLevel(this.listener?.segments.speaking || false, this.commands.length, {
          rms: this.listener?.segments.lastRms || 0,
          threshold: this.listener?.segments.lastThreshold || 0.004,
          speechMs: this.listener?.segments.speechMs || 0,
          deviceLabel: this.activeDeviceLabel,
        });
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
    if (this.listener) this.stopSpeech(false);

    this.capturedNotes = [];
    this.currentMidi = null;
    this.candidateMidi = null;
    this.gapStart = null;
    const request = ++this.humRequest;

    try {
      const stream = await this._openMicStream({ mode: this.getMicMode(), deviceId: this.getMicDeviceId() });
      if (request !== this.humRequest) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.micStream = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.micCtx = new AudioCtx();
      const source = this.micCtx.createMediaStreamSource(this.micStream);
      this.micAnalyser = this.micCtx.createAnalyser();
      this.micAnalyser.fftSize = 2048;
      source.connect(this.micAnalyser);

      this.humActive = true;
      this.humStartTime = performance.now();
      // Beat zero while playing is distinct from recording in silence.
      const transportBeat = this.getTransportBeat();
      this.humPlaying = Number.isFinite(transportBeat);
      this.humStartBeat = this.humPlaying ? transportBeat : 0;
      this.humBpm = this.getBpm();
      const buf = new Float32Array(this.micAnalyser.fftSize);

      const loop = () => {
        if (!this.humActive) return;
        this.micAnalyser.getFloatTimeDomainData(buf);
        const hz = detectPitchHz(buf, this.micCtx.sampleRate);
        this._trackHum(hz, performance.now(), computeFrameStats(buf).rms);

        this.humRaf = requestAnimationFrame(loop);
      };
      loop();
    } catch (err) {
      this.stopHum(false);
      throw err;
    }
  }

  // Measure stability in milliseconds so display refresh rate cannot change
  // the phrasing. Backdate confirmed transitions to the first matching frame.
  _trackHum(hz, now, rms) {
    if (!hz) {
      this.candidateMidi = null;
      this.gapStart ??= now;
      if (now - this.gapStart >= 95) {
        this._commitCurrentNote(this.gapStart);
        this.currentMidi = null;
      }
      return;
    }
    this.gapStart = null;
    const midi = hzToMidi(hz);
    if (midi === this.currentMidi) {
      this.candidateMidi = null;
      this.humLevel += (rms - this.humLevel) * 0.18;
      return;
    }
    if (midi !== this.candidateMidi) {
      this.candidateMidi = midi;
      this.candidateStart = now;
      return;
    }
    const octaveJump = this.currentMidi !== null && Math.abs(midi - this.currentMidi) === 12;
    if (now - this.candidateStart < (octaveJump ? 110 : 55)) return;
    this._commitCurrentNote(this.candidateStart);
    this.currentMidi = midi;
    this.currentNoteStart = this.candidateStart;
    this.humLevel = rms;
    this.candidateMidi = null;
  }

  _commitCurrentNote(now) {
    if (this.currentMidi === null) return;
    const durationMs = Math.round(now - this.currentNoteStart);
    if (durationMs < 85) return;

    const bpm = this.humBpm || this.getBpm();
    const startSec = Math.max(0, (this.currentNoteStart - this.humStartTime) / 1000);
    const onset = this.humStartBeat + startSec * (bpm / 60);
    const startBeat = Math.round(onset * 1000) / 1000;
    const hz = Number((440 * Math.pow(2, (this.currentMidi - 69) / 12)).toFixed(1));
    const noteObj = {
      note: midiToName(this.currentMidi),
      midi: this.currentMidi,
      hz,
      startBeat,
      durationMs,
      durationBeats: Math.max(0.125, Math.round(durationMs * bpm / 60) / 1000),
      velocity: Math.min(0.92, Math.max(0.36, 0.7 + 0.15 * Math.log2(Math.max(0.001, this.humLevel) / 0.08))),
      beat: durationMsToBeatLabel(durationMs, bpm),
      dur: `${(durationMs / 1000).toFixed(2)}s (${durationMs}ms)`,
    };
    this.capturedNotes.push(noteObj);
    this.onHumNote(noteObj);
  }

  stopHum(commit = true) {
    this.humRequest++;
    if (commit && this.humActive) this._commitCurrentNote(this.gapStart ?? performance.now());
    this.currentMidi = null;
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
    if (commit && notes.length > 0) {
      this.onHumFinished(notes, { playing: this.humPlaying });
    }
  }

  // === LIVE VOCAL AUDIO RECORDING ALIGNED TO LOOP (#10) ===

  async prepareVocalStream(signal) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Microphone recording is unavailable in this browser.');
    }
    if (this.listener) this.stopSpeech(false);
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
