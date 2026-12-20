// Dual-Path Ears for Helium · 3D Composer Studio:
// 1) Universal Talk Mic (getUserMedia + MediaRecorder + live level meter + smart silence-end)
//    Works in ALL browsers (Chrome, Chromium, Firefox, Brave, Edge) — Gemini Helium listens directly to the audio!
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

export class StudioEars {
  constructor({
    onVoiceAudio,
    onInterim,
    onSpeechStatus,
    onHumNote,
    onHumFinished,
    onVocalStatus,
    onVocalFinished,
    getBpm,
  }) {
    this.onVoiceAudio = onVoiceAudio || (() => {});
    this.onInterim = onInterim || (() => {});
    this.onSpeechStatus = onSpeechStatus || (() => {});
    this.onHumNote = onHumNote || (() => {});
    this.onHumFinished = onHumFinished || (() => {});
    this.onVocalStatus = onVocalStatus || (() => {});
    this.onVocalFinished = onVocalFinished || (() => {});
    this.getBpm = getBpm || (() => 122);

    // Talk recording state (universal getUserMedia + MediaRecorder)
    this.speechActive = false;
    this.talkStream = null;
    this.talkCtx = null;
    this.talkAnalyser = null;
    this.talkRecorder = null;
    this.talkChunks = [];
    this.talkRaf = null;
    this.talkStartTime = 0;
    this.heardVoiceInClip = false;
    this.speechFrames = 0;
    this.peakRms = 0;
    this.lastVoiceTime = 0;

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
    if (this.speechActive) {
      this.stopSpeech(true);
    } else {
      await this.startSpeech();
    }
    return this.speechActive;
  }

  async startSpeech() {
    if (this.speechActive) return;
    if (this.humActive) this.stopHum();

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.onSpeechStatus(false, 'Microphone recording is unavailable in this browser.');
      return;
    }

    try {
      this.talkStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      this.onSpeechStatus(false, `Mic error: ${err.message}`);
      return;
    }

    const mimeType = pickSupportedRecorderMime();
    this.talkChunks = [];
    this.talkRecorder = mimeType
      ? new MediaRecorder(this.talkStream, { mimeType })
      : new MediaRecorder(this.talkStream);

    this.talkRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.talkChunks.push(e.data);
    };

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.talkCtx = new AudioCtx();
    const src = this.talkCtx.createMediaStreamSource(this.talkStream);
    this.talkAnalyser = this.talkCtx.createAnalyser();
    this.talkAnalyser.fftSize = 1024;
    src.connect(this.talkAnalyser);

    this.speechActive = true;
    this.talkStartTime = performance.now();
    this.heardVoiceInClip = false;
    this.speechFrames = 0;
    this.peakRms = 0;
    this.lastVoiceTime = this.talkStartTime;

    this.talkRecorder.start(150);
    this.onSpeechStatus(true, 'Recording');

    const buf = new Float32Array(this.talkAnalyser.fftSize);
    const meterLoop = () => {
      if (!this.speechActive) return;
      this.talkAnalyser.getFloatTimeDomainData(buf);
      const { rms, isSpeechFrame } = computeFrameStats(buf);
      const now = performance.now();
      const elapsedSec = ((now - this.talkStartTime) / 1000).toFixed(1);

      const bars = Math.min(8, Math.round(rms * 55));
      const meter = '█'.repeat(bars) + '░'.repeat(8 - bars);
      this.onInterim(`🎙 Recording ${elapsedSec}s [${meter}] — pause or press M to send`);

      if (rms > this.peakRms) this.peakRms = rms;
      if (isSpeechFrame) {
        this.speechFrames++;
        if (this.speechFrames >= 3) {
          this.heardVoiceInClip = true;
          this.lastVoiceTime = now;
        }
      }

      // Auto-send after 1.35s of silence once speech was detected, or at 10s safety cap
      const silenceMs = now - this.lastVoiceTime;
      const totalMs = now - this.talkStartTime;
      if ((this.heardVoiceInClip && silenceMs > 1350 && totalMs > 900) || totalMs > 10000) {
        this.stopSpeech(true);
        return;
      }

      this.talkRaf = requestAnimationFrame(meterLoop);
    };
    meterLoop();
  }

  stopSpeech(sendAudio = true) {
    if (!this.speechActive) return;
    this.speechActive = false;

    if (this.talkRaf) cancelAnimationFrame(this.talkRaf);
    const durationMs = Math.max(100, Math.round(performance.now() - this.talkStartTime));
    const hasSpeech = this.heardVoiceInClip || (this.speechFrames >= 3 && this.peakRms > 0.028);
    const recorder = this.talkRecorder;
    const stream = this.talkStream;
    const ctx = this.talkCtx;
    this.talkRecorder = null;
    this.talkStream = null;
    this.talkCtx = null;

    this.onSpeechStatus(false, 'Mic off');

    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(this.talkChunks, { type: mimeType });
        this.talkChunks = [];
        stream?.getTracks().forEach((t) => t.stop());
        ctx?.close().catch(() => {});

        // Issue #2: Client-side silence / accidental click gate before upload
        if (sendAudio && !hasSpeech) {
          this.onInterim('🎙 Silence / click ignored locally');
          setTimeout(() => {
            this.onInterim('');
          }, 1800);
          return;
        }

        if (sendAudio && blob.size > 400) {
          this.onInterim('🎙 Sending voice clip to studio…');
          this.onVoiceAudio(blob, durationMs);
        } else {
          this.onInterim('');
        }
      };
      try {
        recorder.stop();
      } catch {
        stream?.getTracks().forEach((t) => t.stop());
        ctx?.close().catch(() => {});
        this.onInterim('');
      }
    } else {
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
      this.onInterim('');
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
