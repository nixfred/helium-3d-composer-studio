// Procedural Web Audio Synth Engine + Web Worker Clock + Quantized Transitions +
// Reusable Track Sub-Busses + Voice Pooling + Sidechain/EQ/Chorus/Saturation +
// Sample-Backed Drum Kits + Live Vocal Audio Loop & FX Rack for Helium · 3D Composer Studio

import { loadSamples, playRecording, recordingFx } from './sampleBank.js';

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// An odd-length transfer curve maps digital silence to exactly zero.
export function makeSoftClipCurve(amount = 0.25) {
  const curve = new Float32Array(2049);
  const k = 1 + Math.max(0, Math.min(1, amount)) * 3;
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / (curve.length - 1) - 1;
    curve[i] = amount > 0 ? Math.tanh(k * x) / Math.tanh(k) : x;
  }
  return curve;
}

// A compressor can pass a fast transient. Leave the center linear and
// round only the top of the waveform before the speech ducking stage.
export function masterCurve() {
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++) {
    const x = 4 * ((i * 2) / (curve.length - 1) - 1);
    const excess = Math.abs(x) - 0.72;
    curve[i] = excess <= 0 ? x : Math.sign(x) * (0.72 + 0.22 * Math.tanh(excess / 0.22));
  }
  return curve;
}

function createWorkerTicker(intervalMs, onTick) {
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const code = `
        let timer = null;
        self.onmessage = (e) => {
          if (e.data === 'stop') {
            if (timer) clearInterval(timer);
            timer = null;
          } else if (e.data && e.data.cmd === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(() => self.postMessage('tick'), e.data.interval || 25);
          }
        };
      `;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = () => onTick();
      worker.postMessage({ cmd: 'start', interval: intervalMs });
      return {
        kind: 'worker',
        stop() {
          try {
            worker.postMessage('stop');
            worker.terminate();
            URL.revokeObjectURL(url);
          } catch {}
        },
      };
    } catch {}
  }

  const id = setInterval(onTick, intervalMs);
  return {
    kind: 'interval',
    stop() {
      clearInterval(id);
    },
  };
}

// Separate automation preserves user faders, solos and live edits.
const sectionLevels = {
  Intro:     { drums: [0.38, 0.76], bass: [0.1, 0.38],   other: [0.52, 0.84] },
  Build:     { drums: [0.76, 1],    bass: [0.38, 0.9],   other: [0.84, 1] },
  Breakdown: { drums: [0.08, 0.3],  bass: [0.12, 0.18],  other: [0.9, 0.62] },
  Drop:      { drums: [1, 1],       bass: [1, 1],        other: [1, 1] },
  Outro:     { drums: [0.92, 0],    bass: [0.84, 0],    other: [1, 0.08] },
};

function hashArrangementSignature(st) {
  if (!st) return '';
  const trackSigs = Object.entries(st.tracks || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, t]) => {
      // A piano roll edit can change just one interior note without changing the count.
      const notes = (t.notes || []).map((n) => [n.midi, n.hz, n.startBeat, n.durationBeats, n.velocity]);
      return JSON.stringify([k, t.inst, notes]);
    })
    .join('|');
  const prog = (st.progression || []).map((p) => `${p.chord}:${p.bars}`).join(',');
  const section = st.sections?.[st.activeSection]?.fromLoop ? '' : st.activeSection;
  return `${st.bpm}|${st.bars}|${st.style}|${st.voicing}|${section}|${prog}|${trackSigs}`;
}

export class StudioAudioEngine {
  static loopSong(state) {
    if (state?.playMode !== 'arrangement' || !state.arrangement?.length) return [];
    return state.arrangement.every(name => state.sections?.[name]?.fromLoop === true &&
      Object.hasOwn(sectionLevels, name)) ? state.arrangement : [];
  }

  constructor({ onNoteTriggered, onQuantizeState, onSectionAdvance, onBarTick } = {}) {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.limiter = null;
    this.analyser = null;
    this.reverbSend = null;
    this.delaySend = null;
    this.delayNode = null;
    this.noiseBuffer = null;

    this.state = null;
    this.pendingState = null;
    this.quantization = 'bar'; // 'instant' | 'beat' | 'bar' | 'loop'
    this.isRunning = false;
    this.ticker = null;

    // Reusable per-track sub-busses & voice pool (#5)
    this.trackBusses = new Map();
    this.activeVoices = [];
    this.maxPolyphony = 32;
    this.maxTrackVoices = 12;

    // Optional user-dropped drum WAV samples (#9)
    this.customDrumSamples = new Map();
    this.samples = new Map();
    this.acoustic = true;
    this.sampleTurns = new Map();

    // Live vocal audio buffer & FX state (#10)
    this.vocalBuffer = null;
    this.vocalMeta = { bars: 4, latencyCompMs: 45 };
    this.activeVocalSource = null;
    this.pendingCountInCallback = null;
    this.countInTimer = null;
    this.countInClicks = [];

    // Sample-accurate 16th-note step scheduler
    this.currentStep = 0;
    this.nextStepTime = 0;
    this.lookaheadMs = 25;
    this.scheduleAheadSec = 0.12;
    this.startTime = 0;
    this.lastScheduledStep = 0;

    this.onNoteTriggered = onNoteTriggered || (() => {});
    this.onQuantizeState = onQuantizeState || (() => {});
    this.onSectionAdvance = onSectionAdvance || (() => {});
    this.onBarTick = onBarTick || (() => {});
    this.freqData = new Uint8Array(128);
    this.timeData = new Uint8Array(128);

    // Optional Web MIDI Out
    this.midiAccess = null;
    this.selectedMidiOutput = null;
  }

  setAcoustic(enabled) {
    this.acoustic = Boolean(enabled);
    this._syncAllTrackBusses();
  }

  async init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return this.sampleLoad;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const context = this.ctx = new AudioCtx();
    this._setupMasterGraph(context);
    this.sampleLoad = loadSamples(context, this.onSampleError);
    const samples = await this.sampleLoad;
    if (context !== this.ctx) return;
    this.samples = samples;

    this.startTime = this.ctx.currentTime;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this._startScheduler();
    if (this.state) this._syncAllTrackBusses();
  }

  // Reduce the studio's own speaker output only during a spoken command.
  // Leave individual track gains, MIDI, vocal takes and export levels alone.
  setSpeechDucking(speaking) {
    if (!this.masterGain || this.ducking === speaking) return;
    this.ducking = speaking;
    const gain = this.masterGain.gain;
    const now = this.ctx.currentTime;
    // Another phrase may start while the previous release is still ramping.
    if (speaking && this.preSpeechGain == null) this.preSpeechGain = gain.value;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(speaking ? this.preSpeechGain * 0.28 : this.preSpeechGain, now, speaking ? 0.015 : 0.18);
  }

  _setupMasterGraph(ctx) {
    // Keep subsonic energy out of the dynamics detector.
    this.mixInput = ctx.createBiquadFilter();
    this.mixInput.type = 'highpass';
    this.mixInput.frequency.value = 24;
    this.mixInput.Q.value = -3;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 2.4;
    this.compressor.attack.value = 0.018;
    this.compressor.release.value = 0.16;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5;
    this.limiter.knee.value = 2;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.06;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.84;
    this.ducking = false;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.frequencyBinCount);

    const headroom = ctx.createGain();
    headroom.gain.value = 0.25;
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = masterCurve();
    this.mixInput.connect(this.compressor);
    this.compressor.connect(this.limiter);
    this.limiter.connect(headroom);
    headroom.connect(ceiling);
    ceiling.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Lush plate-style reverb send
    const convolver = ctx.createConvolver();
    convolver.buffer = this._createReverbImpulse(ctx, 2.2, 2.5);
    const reverbHp = ctx.createBiquadFilter();
    reverbHp.type = 'highpass';
    reverbHp.frequency.value = 220;
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.44;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 1.0;
    this.reverbSend.connect(reverbHp);
    reverbHp.connect(convolver);
    convolver.connect(reverbReturn);
    reverbReturn.connect(this.mixInput);

    // Tempo-synced dotted-8th stereo-ish delay send
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 1.0;
    this.delayNode = ctx.createDelay(2.0);
    this.delayNode.delayTime.value = 0.37;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 3600;
    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = 0.38;
    const delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.35;

    const delayHp = ctx.createBiquadFilter();
    delayHp.type = 'highpass';
    delayHp.frequency.value = 160;
    this.delaySend.connect(delayHp);
    delayHp.connect(this.delayNode);
    this.delayNode.connect(delayFilter);
    delayFilter.connect(delayFeedback);
    delayFeedback.connect(this.delayNode);
    delayFilter.connect(delayReturn);
    delayReturn.connect(this.mixInput);

    this.noiseBuffer = this._createNoiseBuffer(ctx);
  }

  setQuantization(mode) {
    if (['instant', 'beat', 'bar', 'loop'].includes(mode)) {
      this.quantization = mode;
      if (mode === 'instant' && this.pendingState) {
        this._commitPendingState();
      }
    }
  }

  async loadDrumSample(midi, arrayBuffer) {
    if (arrayBuffer === null) return this.customDrumSamples.delete(Number(midi));
    if (!this.ctx) await this.init();
    const decoded = await this.ctx.decodeAudioData(arrayBuffer.slice(0));
    this.customDrumSamples.set(Number(midi), decoded);
    return true;
  }

  async setVocalAudioBlob(blob, { bars = 4, latencyCompMs = 45 } = {}) {
    if (!this.ctx) await this.init();
    const arrayBuf = await blob.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(arrayBuf);
    this.vocalBuffer = decoded;
    this._refreshVocal(this.state);
    this.vocalMeta = { bars, latencyCompMs: Math.max(0, Number(latencyCompMs) || 0) };
    return { durationSec: decoded.duration, bars, latencyCompMs: this.vocalMeta.latencyCompMs };
  }

  // Cache one rendered take per engine. Changing modes never modifies the dry recording.
  prepareVocal(state) {
    const raw = this.vocalBuffer;
    const mode = state?.tracks?.vocals?.fx?.vocalMode;
    const key = state?.session;
    const current = this.vocalRender;
    if (current && current.raw === raw && current.mode === mode && current.key === key) return current.ready;
    current?.cancel();
    this.vocalRender = null;
    if (!raw || !['tune', 'harmony', 'vocoder'].includes(mode)) return Promise.resolve(raw);

    const job = { raw, key, mode };
    const worker = new Worker(new URL('./vocalWorker.js', import.meta.url), { type: 'module' });
    job.ready = new Promise((resolve, reject) => {
      job.cancel = () => {
        worker.terminate();
        reject(new Error('Vocal processing interrupted by a take or effect change.'));
      };
      worker.onerror = () => {
        worker.terminate();
        reject(new Error('Could not process this vocal take.'));
      };
      worker.onmessage = ({ data }) => {
        worker.terminate();
        job.buffer = this.ctx.createBuffer(1, raw.length, raw.sampleRate);
        job.buffer.copyToChannel(data, 0);
        resolve(job.buffer);
      };
    });
    this.vocalRender = job;
    const samples = raw.getChannelData(0).slice();
    worker.postMessage({ samples, rate: raw.sampleRate, key, mode }, [samples.buffer]);
    return job.ready;
  }

  _refreshVocal(state) {
    const previous = this.vocalRender;
    const ready = this.prepareVocal(state);
    const job = this.vocalRender;
    if (previous === job) return;
    this.onVocalEffect?.(job ? 'Processing vocal loop…' : '');
    ready.then(() => {
      if (job && this.vocalRender === job) this.onVocalEffect?.('Vocal ready for the next loop.');
    }).catch(err => {
      if (this.vocalRender === job) this.onVocalEffect?.(err.message);
    });
  }

  clearVocalAudio() {
    this.vocalRender?.cancel();
    this.vocalRender = null;
    this.vocalBuffer = null;
    this._stopVocalPlayback();
  }

  _stopVocalPlayback() {
    if (this.activeVocalSource) {
      try {
        this.activeVocalSource.stop();
      } catch {}
      this.activeVocalSource = null;
    }
  }

  scheduleCountInAndRecord(onRecordStart) {
    this.cancelCountIn();
    this.pendingCountInCallback = onRecordStart;
  }

  cancelCountIn() {
    this.pendingCountInCallback = null;
    clearTimeout(this.countInTimer);
    this.countInTimer = null;
    for (const click of this.countInClicks) click.disconnect();
    this.countInClicks = [];
  }

  async listMidiOutputs() {
    if (!navigator.requestMIDIAccess) return [];
    try {
      this.midiAccess = await navigator.requestMIDIAccess();
      return Array.from(this.midiAccess.outputs.values()).map((o) => ({
        id: o.id,
        name: o.name || o.id,
      }));
    } catch {
      return [];
    }
  }

  selectMidiOutput(id) {
    if (!this.midiAccess || !id) {
      this.selectedMidiOutput = null;
      return;
    }
    this.selectedMidiOutput = this.midiAccess.outputs.get(id) || null;
  }

  // Issue #4: Live mixer/FX edits apply immediately; arrangement changes quantize to boundary
  updateState(newState) {
    if (!newState) return;
    // A scheduled buffer keeps playing independently of the transport tick.
    if (!newState.playing) this._stopVocalPlayback();
    if (this.vocalBuffer && newState.tracks?.vocals) this._refreshVocal(newState);
    if (!this.state) {
      this.state = newState;
      this._syncAllTrackBusses();
      this._syncDelayTempo();
      return;
    }

    const hadActiveTracks = Object.values(this.state.tracks || {}).some(
      (t) => (t.notes && t.notes.length > 0) || t.role === 'vocals',
    );
    const arrangementChanged = hashArrangementSignature(this.state) !== hashArrangementSignature(newState);
    const wasSong = StudioAudioEngine.loopSong(this.state).length > 0;
    const isSong = StudioAudioEngine.loopSong(newState).length > 0;
    if (wasSong !== isSong || this.state.activeSection !== newState.activeSection) this.nextSongSection = null;
    if (isSong && !wasSong) this.currentStep = 0;
    if (wasSong && !isSong && this.ctx) {
      for (const { sectionGain } of this.trackBusses.values()) {
        sectionGain.gain.cancelScheduledValues(this.ctx.currentTime);
        sectionGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.015);
      }
    }

    // Always apply transport, visuals, and live mixer/FX parameters immediately (zero lag!)
    this.state.playing = newState.playing;
    this.state.visuals = newState.visuals;
    this.state.agyStatus = newState.agyStatus;
    this.state.history = newState.history;
    this.state.playMode = newState.playMode;
    this.state.sections = newState.sections;
    this.state.arrangement = newState.arrangement;
    this.state.arrangementIndex = newState.arrangementIndex;

    if (!newState.tracks?.vocals && this.vocalBuffer) {
      this.clearVocalAudio();
    }

    for (const [name, incomingTr] of Object.entries(newState.tracks || {})) {
      if (this.state.tracks?.[name]) {
        this.state.tracks[name].muted = incomingTr.muted;
        this.state.tracks[name].solo = incomingTr.solo;
        this.state.tracks[name].gain = incomingTr.gain;
        this.state.tracks[name].pan = incomingTr.pan;
        this.state.tracks[name].fx = incomingTr.fx;
      }
    }
    this._syncAllTrackBusses();

    const shouldQuantize =
      arrangementChanged &&
      wasSong === isSong &&
      hadActiveTracks &&
      this.state.playing &&
      this.ctx &&
      this.quantization !== 'instant';

    if (shouldQuantize) {
      this.pendingState = newState;
      this.onQuantizeState({
        pending: true,
        mode: this.quantization,
        beatsUntilCommit: this._beatsUntilNextBoundary(),
      });
    } else {
      this.pendingState = null;
      this.state = newState;
      this._syncAllTrackBusses();
      this._syncDelayTempo();
      this.onQuantizeState({ pending: false, mode: this.quantization, beatsUntilCommit: 0 });
    }
  }

  _syncDelayTempo() {
    if (this.delayNode && this.ctx && this.state?.bpm) {
      const dottedEighth = (60 / this.state.bpm) * 0.75;
      this.delayNode.delayTime.setTargetAtTime(dottedEighth, this.ctx.currentTime, 0.05);
    }
  }

  _commitPendingState() {
    if (!this.pendingState) return;
    this.state = this.pendingState;
    this.pendingState = null;
    this._syncAllTrackBusses();
    this._syncDelayTempo();
    this.onQuantizeState({ pending: false, mode: this.quantization, beatsUntilCommit: 0 });
  }

  _beatsUntilNextBoundary() {
    const totalBars = Math.max(1, Number(this.state?.bars) || 4);
    const totalSteps = totalBars * 16;
    const step = this.currentStep % totalSteps;
    if (this.quantization === 'beat') return ((4 - (step % 4)) % 4 || 4) / 4;
    if (this.quantization === 'bar') return ((16 - (step % 16)) % 16 || 16) / 4;
    if (this.quantization === 'loop') return ((totalSteps - step) % totalSteps || totalSteps) / 4;
    return 0;
  }

  _isQuantizeBoundary(stepIndex, totalSteps) {
    if (this.quantization === 'instant') return true;
    if (this.quantization === 'beat') return stepIndex % 4 === 0;
    if (this.quantization === 'bar') return stepIndex % 16 === 0;
    if (this.quantization === 'loop') return stepIndex === 0;
    return true;
  }

  // Reusable per-track sub-bus with 3-band EQ, saturation, chorus, sidechain & sends (#5, #9, #10)
  _getOrCreateTrackBus(track) {
    if (!this.ctx || typeof this.ctx.createGain !== 'function') return null;
    const key = track.name || 'default';
    let bus = this.trackBusses.get(key);
    // The offline mixer is a frozen snapshot. Don't requeue the same ten
    // automation events for every note, especially while rendering in batches.
    if (bus && typeof this.ctx.startRendering === 'function') return bus;
    if (!bus) {
      const ctx = this.ctx;
      const input = ctx.createGain();
      const isVocal = track.role === 'vocals' || key === 'vocals';

      // Optional Vocal HPF + Vocal Compressor + De-esser (#10)
      let headOut = input;
      let vocalComp = null;
      if (isVocal) {
        const hpf = ctx.createBiquadFilter();
        hpf.type = 'highpass';
        hpf.frequency.value = 85;
        vocalComp = ctx.createDynamicsCompressor();
        vocalComp.threshold.value = -18;
        vocalComp.ratio.value = 3.5;
        vocalComp.attack.value = 0.008;
        vocalComp.release.value = 0.12;
        const deEss = ctx.createBiquadFilter();
        deEss.type = 'peaking';
        deEss.frequency.value = 6500;
        deEss.Q.value = 4.0;
        deEss.gain.value = -3.5;
        input.connect(hpf);
        hpf.connect(vocalComp);
        vocalComp.connect(deEss);
        headOut = deEss;
      }

      // 3-band EQ (#9)
      const eqLow = ctx.createBiquadFilter();
      eqLow.type = 'lowshelf';
      eqLow.frequency.value = 180;
      const eqMid = ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = isVocal ? 3200 : 1000;
      eqMid.Q.value = 1.1;
      const eqHigh = ctx.createBiquadFilter();
      eqHigh.type = 'highshelf';
      eqHigh.frequency.value = 5500;

      // Soft-clip saturation (#9)
      const shaper = ctx.createWaveShaper();
      shaper.oversample = '2x';
      shaper.curve = makeSoftClipCurve(0.08);

      // Subtle stereo chorus branch (#9)
      const chorusDelay = ctx.createDelay(0.06);
      chorusDelay.delayTime.value = 0.016;
      const chorusLfo = ctx.createOscillator();
      chorusLfo.type = 'sine';
      chorusLfo.frequency.value = 0.65;
      const chorusDepth = ctx.createGain();
      chorusDepth.gain.value = 0.003;
      const chorusWet = ctx.createGain();
      // Opposite polarity on the delayed branch adds width and cancels in mono.
      const width = ctx.createGain();
      width.gain.value = 0;
      const invert = ctx.createGain();
      invert.gain.value = -1;
      const stereo = ctx.createChannelMerger(2);
      const sideHighpass = ctx.createBiquadFilter();
      sideHighpass.type = 'highpass';
      sideHighpass.frequency.value = 180;
      chorusDelay.connect(sideHighpass);
      sideHighpass.connect(width);
      width.connect(stereo, 0, 0);
      width.connect(invert);
      invert.connect(stereo, 0, 1);
      chorusWet.gain.value = 0.0;
      chorusLfo.connect(chorusDepth);
      chorusDepth.connect(chorusDelay.delayTime);
      chorusLfo.start();

      // Sidechain ducking stage (#9)
      const sidechainGain = ctx.createGain();
      sidechainGain.gain.value = 1.0;

      // Track fader + panner
      const gainNode = ctx.createGain();
      gainNode.gain.value = track.gain ?? 0.75;
      const panner =
        typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

      // Persistent FX sends
      const revSend = ctx.createGain();
      const delSend = ctx.createGain();
      // The first attack should not leak into either effect at unity gain.
      revSend.gain.value = (track.fx?.reverb ?? 0.2) * 0.75;
      delSend.gain.value = (track.fx?.delay ?? 0.1) * 0.6;
      input.gain.value = Math.max(0, Math.min(1, track.fx?.trim ?? 1));

      headOut.connect(eqLow);
      eqLow.connect(eqMid);
      eqMid.connect(eqHigh);
      eqHigh.connect(shaper);

      shaper.connect(sidechainGain);
      shaper.connect(chorusDelay);
      chorusDelay.connect(chorusWet);
      chorusWet.connect(sidechainGain);
      stereo.connect(sidechainGain);

      const sectionGain = ctx.createGain();
      sidechainGain.connect(sectionGain);
      sectionGain.connect(gainNode);
      if (panner) {
        gainNode.connect(panner);
        panner.connect(this.mixInput);
      } else {
        gainNode.connect(this.mixInput);
      }

      gainNode.connect(revSend);
      revSend.connect(this.reverbSend);
      gainNode.connect(delSend);
      delSend.connect(this.delaySend);

      bus = {
        input,
        eqLow,
        eqMid,
        eqHigh,
        shaper,
        chorusWet,
        width,
        sidechainGain,
        sectionGain,
        gainNode,
        panner,
        revSend,
        delSend,
        lastDrive: 0.08,
        role: track.role || 'harmony',
      };
      this.trackBusses.set(key, bus);
    }

    this._updateTrackBusParams(bus, track);
    return bus;
  }

  _updateTrackBusParams(bus, track) {
    if (!this.ctx || !bus || !track) return;
    const now = this.ctx.currentTime;
    const fx = recordingFx(track, this.acoustic);
    const anySolo = Object.values(this.state?.tracks || {}).some((t) => t.solo);
    const silenced = Boolean(track.muted) || (anySolo && !track.solo);
    const targetGain = silenced ? 0.0001 : Math.max(0.0001, Math.min(1.25, track.gain ?? 0.75));

    bus.role = track.role || bus.role;
    bus.input.gain.setTargetAtTime(Math.max(0, Math.min(1, fx.trim ?? 1)), now, 0.015);
    const width = fx.width ?? (bus.role === 'harmony' ? 0.25 : bus.role === 'arp' ? 0.16 : 0);
    bus.width.gain.setTargetAtTime(Math.max(0, Math.min(0.6, width)), now, 0.02);
    bus.gainNode.gain.setTargetAtTime(targetGain, now, 0.015);
    if (bus.panner) {
      bus.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), now, 0.02);
    }
    bus.eqLow.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqLow) || 0)), now, 0.02);
    bus.eqMid.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqMid) || 0)), now, 0.02);
    bus.eqHigh.gain.setTargetAtTime(Math.max(-12, Math.min(12, Number(fx.eqHigh) || 0)), now, 0.02);
    bus.chorusWet.gain.setTargetAtTime(Math.max(0, Math.min(0.65, (Number(fx.chorus) || 0) * 0.55)), now, 0.03);
    bus.revSend.gain.setTargetAtTime(Math.max(0, Math.min(1, (fx.reverb ?? 0.2) * 0.75)), now, 0.02);
    bus.delSend.gain.setTargetAtTime(Math.max(0, Math.min(1, (fx.delay ?? 0.1) * 0.6)), now, 0.02);

    const drive = Math.max(0, Math.min(1, fx.drive ?? 0.06));
    if (drive !== bus.lastDrive) {
      bus.shaper.curve = makeSoftClipCurve(drive);
      bus.lastDrive = drive;
    }
  }

  _syncAllTrackBusses() {
    if (!this.ctx || !this.state?.tracks) return;
    for (const track of Object.values(this.state.tracks)) {
      this._getOrCreateTrackBus(track);
    }
  }

  // Kick-triggered sidechain ducking on pads, chords, bass, arp, vocals (#9)
  _triggerSidechainDuck(time, bpm) {
    if (!this.ctx || !this.state?.tracks) return;
    const releaseSec = Math.min(0.32, (60 / Math.max(50, bpm)) * 0.42);
    for (const [name, track] of Object.entries(this.state.tracks)) {
      if (track.role === 'drums' || track.inst === 'disco_drums') continue;
      const depth = Math.max(0, Math.min(0.92, Number(track.fx?.sidechain) || 0)) *
        (this.acoustic && track.role !== 'vocals' ? 0.1 : 1);
      if (depth < 0.03) continue;
      const bus = this.trackBusses.get(name);
      if (!bus) continue;
      const duckFloor = Math.max(0.08, 1 - depth);
      const param = bus.sidechainGain.gain;
      param.cancelScheduledValues(time);
      param.setValueAtTime(1.0, time);
      param.linearRampToValueAtTime(duckFloor, time + 0.008);
      param.exponentialRampToValueAtTime(1.0, time + releaseSec);
    }
  }

  // Voice pooling / stealing (#5)
  _registerVoice(trackName, stopAt, outGain, stopCallbacks) {
    // OfflineAudioContext schedules the entire song while currentTime is zero.
    // Each source already has a stop time. Only live playback needs voice stealing.
    if (typeof this.ctx?.startRendering === 'function') return;
    const now = this.ctx?.currentTime || 0;
    this.activeVoices = this.activeVoices.filter((v) => v.stopAt > now);

    const stealOldest = (filterFn) => {
      const idx = this.activeVoices.findIndex(filterFn);
      if (idx < 0) return;
      const [victim] = this.activeVoices.splice(idx, 1);
      try {
        victim.outGain.gain.cancelScheduledValues(now);
        victim.outGain.gain.setTargetAtTime(0.0001, now, 0.004);
        for (const fn of victim.stopCallbacks) fn(now + 0.015);
      } catch {}
    };

    const trackCount = this.activeVoices.filter((v) => v.trackName === trackName).length;
    if (trackCount >= this.maxTrackVoices) {
      stealOldest((v) => v.trackName === trackName);
    }
    if (this.activeVoices.length >= this.maxPolyphony) {
      stealOldest(() => true);
    }

    this.activeVoices.push({ trackName, stopAt, outGain, stopCallbacks });
  }

  _startScheduler() {
    if (this.ticker) return;
    this.isRunning = true;
    this.ticker = createWorkerTicker(this.lookaheadMs, () => this._schedulerTick());
  }

  // Pausing the clock alone leaves previously scheduled notes, delay and
  // reverb audible. Retire the complete graph and reopen only on request.
  silence() {
    const context = this.ctx;
    this.cancelCountIn();
    this.stopScheduler();
    this.analyser?.disconnect();
    if (context && context.state !== 'closed') context.close().catch(() => {});
    const output = this.selectedMidiOutput;
    if (output) {
      const channels = new Set(Object.values(this.state?.tracks || {}).map(t => (t.midiChannel || 1) - 1));
      try {
        output.clear?.();
        for (const channel of channels) output.send([0xb0 | channel, 120, 0]);
      } catch {} // The device may have been unplugged.
    }
    this.ctx = this.masterGain = this.analyser = this.delayNode = null;
    this.compressor = this.limiter = this.mixInput = this.delaySend = this.reverbSend = null;
    this.ducking = false;
    this.preSpeechGain = null;
    this.pendingState = this.state = null;
    this.currentStep = this.lastScheduledStep = this.nextStepTime = 0;
    this.activeVoices.length = 0;
    this.trackBusses.clear();
    this.sampleTurns?.clear();
    this.onQuantizeState({ pending: false, mode: this.quantization, beatsUntilCommit: 0 });
  }

  stopScheduler() {
    this._stopVocalPlayback();
    if (this.ticker) {
      this.ticker.stop();
      this.ticker = null;
    }
    this.isRunning = false;
  }

  _scheduleSectionStep(name, step, total, time) {
    const levels = sectionLevels[name];
    if (!levels) return;
    const fraction = step / Math.max(1, total - 1);
    for (const { sectionGain, role } of this.trackBusses.values()) {
      const [start, end] = Object.hasOwn(levels, role) ? levels[role] : levels.other;
      const value = start + fraction * (end - start);
      if (time === 0) sectionGain.gain.setValueAtTime(value, time);
      else sectionGain.gain.setTargetAtTime(value, time, 0.012);
    }
  }

  _schedulerTick() {
    if (!this.ctx || !this.state || !this.state.playing) return;

    if (this.nextStepTime < this.ctx.currentTime - 0.25) {
      this.nextStepTime = this.ctx.currentTime + 0.03;
    }

    while (this.nextStepTime < this.ctx.currentTime + this.scheduleAheadSec) {
      let totalSteps = Math.max(1, Number(this.state.bars) || 4) * 16;
      let stepIndex = this.currentStep % totalSteps;

      // Test the boundary on the old grid, then schedule this very step on the new grid.
      if (this.pendingState && this._isQuantizeBoundary(stepIndex, totalSteps)) {
        this._commitPendingState();
        totalSteps = Math.max(1, Number(this.state.bars) || 4) * 16;
        stepIndex %= totalSteps;
      } else if (this.pendingState && stepIndex % 4 === 0) {
        this.onQuantizeState({
          pending: true,
          mode: this.quantization,
          beatsUntilCommit: this._beatsUntilNextBoundary(),
        });
      }

      const bpm = Math.max(50, Math.min(200, Number(this.state.bpm) || 122));
      const stepDurSec = 60 / bpm / 4;

      // Live Vocal 1-bar count-in synced to bar boundary (#10)
      if (this.pendingCountInCallback && stepIndex % 16 === 0) {
        const cb = this.pendingCountInCallback;
        this.pendingCountInCallback = null;
        const secPerBeat = 60 / bpm;
        for (let b = 0; b < 4; b++) {
          this.countInClicks.push(this._playCountInClick(this.nextStepTime + b * secPerBeat, b === 0));
        }
        const startDelayMs = Math.max(0, (this.nextStepTime + 4 * secPerBeat - this.ctx.currentTime) * 1000);
        this.countInTimer = setTimeout(() => {
          this.countInTimer = null;
          this.countInClicks = [];
          cb(bpm);
        }, startDelayMs);
      }

      // Lookahead can cross a boundary before the WebSocket reply arrives.
      if (StudioAudioEngine.loopSong(this.state).length) {
        const name = this.nextSongSection || this.state.activeSection;
        this._scheduleSectionStep(name, stepIndex, totalSteps, this.nextStepTime);
      }

      // Schedule vocal AudioBuffer loop on bar 1 (#10)
      if (stepIndex === 0 && this.vocalBuffer && this.state.tracks?.vocals) {
        this._scheduleVocalLoop(this.nextStepTime);
      }

      // Notify UI live chord strip on every beat (#13)
      if (stepIndex % 4 === 0) {
        const pos = this.getPlaybackPosition(stepIndex);
        const delayMs = Math.max(0, (this.nextStepTime - this.ctx.currentTime) * 1000);
        setTimeout(() => this.onBarTick(pos), delayMs);
      }

      const beatPos = stepIndex / 4;
      this.lastScheduledStep = stepIndex;
      this._scheduleBeat(beatPos, this.nextStepTime, bpm);

      this.nextStepTime += stepDurSec;
      const nextStep = (stepIndex + 1) % totalSteps;
      // Multi-section arrangement auto-advance on loop wrap (#6)
      if (
        nextStep === 0 &&
        this.state.playMode === 'arrangement' &&
        Array.isArray(this.state.arrangement) &&
        this.state.arrangement.length > 1
      ) {
        const { arrangement, activeSection, arrangementIndex } = this.state;
        const idx = arrangement[arrangementIndex] === activeSection
          ? arrangementIndex
          : arrangement.indexOf(activeSection);
        const nextIndex = (idx + 1) % arrangement.length;
        if (StudioAudioEngine.loopSong(this.state).length) this.nextSongSection = arrangement[nextIndex];
        this.onSectionAdvance(arrangement[nextIndex], nextIndex);
      }
      this.currentStep = nextStep;
    }
  }

  transportBeat() {
    if (!this.state?.playing || !this.ctx) return this.getPlaybackPosition().beat;
    if (!this.currentStep && !this.lastScheduledStep && this.nextStepTime > this.ctx.currentTime) return 0;
    const beats = this.state.bars * 4;
    const position = this.currentStep / 4 - (this.nextStepTime - this.ctx.currentTime) * this.state.bpm / 60;
    return ((position % beats) + beats) % beats;
  }

  cueBeat(beat) {
    if (!this.state || !this.ctx || !Number.isFinite(beat)) return;
    this._stopVocalPlayback();
    this.currentStep = Math.max(0, Math.min(this.state.bars * 16 - 1, Math.round(beat * 4)));
    this.lastScheduledStep = this.currentStep;
    this.nextStepTime = this.ctx.currentTime + this.scheduleAheadSec;
  }

  getPlaybackPosition(stepOverride = null) {
    const totalBars = Math.max(1, Number(this.state?.bars) || 4);
    const totalSteps = totalBars * 16;
    const step = (stepOverride !== null ? stepOverride : this.lastScheduledStep) % totalSteps;
    const beat = step / 4;
    const bar = Math.floor(beat / 4);
    let activeChordIndex = 0;
    let cursor = 0;
    const prog = this.state?.progression || [];
    for (let i = 0; i < prog.length; i++) {
      const len = (Number(prog[i].bars) || 1) * 4;
      if (beat >= cursor && beat < cursor + len) {
        activeChordIndex = i;
        break;
      }
      cursor += len;
    }
    return {
      bar,
      beat,
      step,
      totalBars,
      activeChordIndex,
      activeSection: this.state?.activeSection || 'Main',
    };
  }

  _playCountInClick(time, accent = false) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, time);
    g.gain.setValueAtTime(accent ? 0.32 : 0.22, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.06);
    return osc;
  }

  _scheduleVocalLoop(time) {
    if (!this.ctx || !this.vocalBuffer || !this.state?.tracks?.vocals) return;
    const tr = this.state.tracks.vocals;
    if (tr.muted) return;
    const bus = this._getOrCreateTrackBus(tr);
    if (!bus) return;

    if (this.activeVocalSource) {
      try {
        this.activeVocalSource.stop(time);
      } catch {}
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.vocalRender?.buffer || this.vocalBuffer;
    src.connect(bus.input);
    const offsetSec = Math.min(
      Math.max(0, (this.vocalMeta.latencyCompMs || 0) / 1000),
      Math.max(0, this.vocalBuffer.duration - 0.1),
    );
    const loopSec = ((this.state.bars || 4) * 4 * 60) / Math.max(50, this.state.bpm || 122);
    src.start(time, offsetSec, Math.min(loopSec, this.vocalBuffer.duration - offsetSec));
    this.activeVocalSource = src;
  }

  _scheduleBeat(beatPos, time, bpm) {
    const tracks = this.state?.tracks || {};
    const secPerBeat = 60 / bpm;
    const anySolo = Object.values(tracks).some((t) => t.solo);

    for (const track of Object.values(tracks)) {
      if (track.muted || (anySolo && !track.solo) || !Array.isArray(track.notes)) continue;
      for (const note of track.notes) {
        // Match notes in [beatPos, beatPos + 0.25) and apply exact swing/humanize offset (#7)
        const deltaBeats = note.startBeat - beatPos;
        if (deltaBeats >= -0.001 && deltaBeats < 0.249) {
          const exactTime = time + Math.max(0, deltaBeats) * secPerBeat;
          const durSec = Math.max(0.055, (note.durationBeats || 0.25) * secPerBeat);
          this._triggerSynth(track, note, exactTime, durSec, bpm);
          this._sendMidiNote(track, note, exactTime, durSec);

          const delayMs = Math.max(0, (exactTime - this.ctx.currentTime) * 1000);
          setTimeout(() => this.onNoteTriggered(track, note), delayMs);
        }
      }
    }
  }

  _sendMidiNote(track, note, time, durSec) {
    const output = this.selectedMidiOutput;
    if (!output) return;
    const ch = Math.max(0, Math.min(15, (track.midiChannel || 1) - 1));
    const midi = Math.max(0, Math.min(127, Math.round(note.midi ?? 60)));
    const vel = Math.max(1, Math.min(127, Math.round((note.velocity || 0.8) * 127)));
    // Web MIDI timestamps use performance time in ms, Web Audio uses seconds.
    const startMs = performance.now() + Math.max(0, time - this.ctx.currentTime) * 1000;
    try {
      output.send([0x90 | ch, midi, vel], startMs);
      output.send([0x80 | ch, midi, 0], startMs + Math.max(30, durSec * 1000));
    } catch {}
  }

  _triggerSynth(track, note, time, durSec, bpm = 122) {
    const inst = track.inst || 'disco_piano';
    const fx = track.fx || {};
    const freq = note.hz || midiToHz(note.midi || 60);
    const vel = Math.max(0.08, Math.min(1.0, note.velocity ?? 0.8));
    const bus = this._getOrCreateTrackBus(track);
    if (!bus) return;

    if (inst === 'disco_drums' || track.role === 'drums') {
      if (note.midi === 36) {
        this._triggerSidechainDuck(time, bpm);
      }
      if (!playRecording(this, track, note.midi, vel, time, durSec, bus)) {
        this._triggerDrum(note.midi, time, vel, track, bus);
      }
      return;
    }

    if (playRecording(this, track, note.midi, vel, time, durSec, bus)) return;

    const out = this.ctx.createGain();
    out.gain.setValueAtTime(0.0001, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(fx.filterCutoff || 3600, time);
    filter.Q.setValueAtTime(fx.resonance || 1.8, time);
    filter.connect(out);
    out.connect(bus.input);

    const attack = fx.attack ?? 0.012;
    const release = fx.release ?? 0.22;
    const stopAt = time + durSec + release + 0.08;
    const stopCallbacks = [];

    const addOsc = (osc, end = stopAt) => {
      osc.start(time);
      osc.stop(end);
      stopCallbacks.push((t) => {
        try {
          osc.stop(t);
        } catch {}
      });
    };

    if (inst === 'organ') {
      const harmonics = [
        { mult: 0.5, amp: 0.22 },
        { mult: 1.0, amp: 0.42 },
        { mult: 2.0, amp: 0.28 },
        { mult: 3.0, amp: 0.14 },
        { mult: 4.0, amp: 0.09 },
      ];
      harmonics.forEach((h, i) => {
        const osc = this.ctx.createOscillator();
        osc.type = i === 1 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq * h.mult, time);
        osc.detune.setValueAtTime((i % 2 === 0 ? 1 : -1) * (fx.chorus ? fx.chorus * 12 : 5), time);
        const g = this.ctx.createGain();
        g.gain.value = h.amp * vel * 0.45;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc);
      });
      out.gain.linearRampToValueAtTime(0.9, time + 0.012);
      out.gain.setValueAtTime(0.82, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
    } else if (inst === 'fm_rhodes') {
      // Upgraded 2-operator bell-tine FM Rhodes EP (#9)
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      carrier.type = 'sine';
      mod.type = 'sine';
      carrier.frequency.setValueAtTime(freq, time);
      mod.frequency.setValueAtTime(freq * 14.0, time); // glassy tine harmonic
      modGain.gain.setValueAtTime(freq * 1.15 * vel, time);
      modGain.gain.exponentialRampToValueAtTime(8, time + 0.11);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const warmBody = this.ctx.createOscillator();
      warmBody.type = 'triangle';
      warmBody.frequency.setValueAtTime(freq, time);
      const cg = this.ctx.createGain();
      const wg = this.ctx.createGain();
      cg.gain.value = 0.42 * vel;
      wg.gain.value = 0.2 * vel;
      carrier.connect(cg);
      warmBody.connect(wg);
      cg.connect(filter);
      wg.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 4600, time);
      out.gain.linearRampToValueAtTime(0.95, time + 0.005);
      out.gain.exponentialRampToValueAtTime(0.38, time + Math.min(0.45, durSec));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release + 0.12);
      addOsc(carrier, stopAt + 0.12);
      addOsc(mod, stopAt + 0.12);
      addOsc(warmBody, stopAt + 0.12);
    } else if (inst === 'disco_strings' || inst === 'studio_strings') {
      // Brassy/lush multi-saw detuned disco string ensemble (#9)
      [-14, -5, 5, 14].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.12 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.18);
      });
      filter.frequency.setValueAtTime(Math.min(7200, (fx.filterCutoff || 4400) * 1.25), time);
      out.gain.linearRampToValueAtTime(0.86, time + Math.min(0.075, durSec * 0.35));
      out.gain.setValueAtTime(0.78, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release + 0.15);
    } else if (inst === 'juno_pad') {
      // Roland Juno-style sub-oscillator + detuned saw chorus pad (#9)
      const sub = this.ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.setValueAtTime(freq * 0.5, time);
      const sg = this.ctx.createGain();
      sg.gain.value = 0.14 * vel;
      sub.connect(sg);
      sg.connect(filter);
      addOsc(sub, stopAt + 0.3);

      [-9, 0, 9].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.15 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.3);
      });
      filter.frequency.setValueAtTime(fx.filterCutoff || 2400, time);
      out.gain.linearRampToValueAtTime(0.84, time + Math.min(0.18, durSec * 0.35));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.42);
    } else if (inst === 'slap_bass') {
      // Punchy slap/octave thumb+pop bass (#9)
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq * 2, time);
      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.62 * vel;
      g2.gain.value = 0.28 * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      const cutoff = fx.filterCutoff || 2400;
      filter.Q.setValueAtTime(4.8, time);
      filter.frequency.setValueAtTime(cutoff * 2.8, time);
      filter.frequency.exponentialRampToValueAtTime(Math.max(220, cutoff * 0.35), time + 0.09);

      out.gain.linearRampToValueAtTime(1.0, time + 0.004);
      out.gain.exponentialRampToValueAtTime(0.28, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.09);
      addOsc(osc1);
      addOsc(osc2);
    } else if (inst === 'disco_bass' || inst === 'synth_bass' || inst === 'acid_bass' || inst === 'upright_bass') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = inst === 'acid_bass' ? 'square' : 'triangle';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq, time);
      osc2.detune.setValueAtTime(-Math.min(12, Math.abs(fx.detune ?? 5)), time);

      // Keep the sub centered and independent of the resonant filter sweep.
      // Low notes already sit in the sub register. Don't halve them again.
      const sub = this.ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(freq >= 72 ? freq / 2 : freq, time);
      const subLevel = this.ctx.createGain();
      subLevel.gain.value = 0.37 * vel;
      sub.connect(subLevel);
      subLevel.connect(out);
      addOsc(sub);

      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.34 * vel;
      g2.gain.value = 0.22 * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      const cutoff = fx.filterCutoff || 1400;
      const resonance = (fx.resonance ?? 4.2) + (inst === 'acid_bass' ? 3 : 0);
      filter.Q.setValueAtTime(Math.max(0, Math.min(12, resonance)), time);
      filter.frequency.setValueAtTime(Math.min(16000, cutoff * (1.3 + vel)), time);
      filter.frequency.exponentialRampToValueAtTime(Math.max(180, cutoff * 0.55), time + Math.min(0.22, durSec));

      out.gain.linearRampToValueAtTime(0.95, time + 0.008);
      out.gain.exponentialRampToValueAtTime(0.32, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.12);
      addOsc(osc1);
      addOsc(osc2);
    } else if (inst === 'sparkle_arp') {
      const carrier = this.ctx.createOscillator();
      const mod = this.ctx.createOscillator();
      const modGain = this.ctx.createGain();
      carrier.type = 'triangle';
      mod.type = 'sine';
      carrier.frequency.setValueAtTime(freq, time);
      mod.frequency.setValueAtTime(freq * 3.0, time);
      modGain.gain.setValueAtTime(freq * 1.4, time);
      modGain.gain.exponentialRampToValueAtTime(20, time + durSec);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const shimmer = this.ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 2.0, time);
      const shimGain = this.ctx.createGain();
      shimGain.gain.value = 0.25 * vel;
      const carGain = this.ctx.createGain();
      carGain.gain.value = 0.42 * vel;

      carrier.connect(carGain);
      shimmer.connect(shimGain);
      carGain.connect(filter);
      shimGain.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 8200, time);
      out.gain.linearRampToValueAtTime(0.85, time + 0.005);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.28);
      addOsc(carrier, stopAt + 0.15);
      addOsc(mod, stopAt + 0.15);
      addOsc(shimmer, stopAt + 0.15);
    } else if (inst === 'lead_synth') {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq, time);
      osc1.detune.setValueAtTime(-7, time);
      osc2.detune.setValueAtTime(7, time);
      lfo.frequency.setValueAtTime(5.4, time);
      lfoGain.gain.setValueAtTime(7, time);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.detune);
      lfoGain.connect(osc2.detune);

      const mix = this.ctx.createGain();
      mix.gain.value = 0.36 * vel;
      osc1.connect(mix);
      osc2.connect(mix);
      mix.connect(filter);

      filter.frequency.setValueAtTime(Math.min(9000, (fx.filterCutoff || 5500) * 1.4), time);
      filter.frequency.exponentialRampToValueAtTime(fx.filterCutoff || 3400, time + 0.18);

      out.gain.linearRampToValueAtTime(0.9, time + attack);
      out.gain.setValueAtTime(0.75, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
      addOsc(osc1);
      addOsc(osc2);
      addOsc(lfo);
    } else if (inst === 'warm_pad') {
      [-10, 0, 10].forEach((det) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        osc.detune.setValueAtTime(det, time);
        const g = this.ctx.createGain();
        g.gain.value = 0.14 * vel;
        osc.connect(g);
        g.connect(filter);
        addOsc(osc, stopAt + 0.3);
      });
      filter.frequency.setValueAtTime(fx.filterCutoff || 2200, time);
      out.gain.linearRampToValueAtTime(0.8, time + Math.min(0.25, durSec * 0.4));
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + 0.45);
    } else {
      // disco_piano / electric_piano
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = inst === 'electric_piano' ? 'sine' : 'triangle';
      osc2.type = 'sawtooth';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq * 2, time);
      osc2.detune.setValueAtTime(4, time);
      const g1 = this.ctx.createGain();
      const g2 = this.ctx.createGain();
      g1.gain.value = 0.34 * vel;
      g2.gain.value = (inst === 'electric_piano' ? 0.08 : 0.15) * vel;
      osc1.connect(g1);
      osc2.connect(g2);
      g1.connect(filter);
      g2.connect(filter);

      filter.frequency.setValueAtTime(fx.filterCutoff || 4800, time);
      filter.frequency.exponentialRampToValueAtTime(1400, time + Math.min(0.35, durSec));

      out.gain.linearRampToValueAtTime(0.92, time + 0.006);
      out.gain.exponentialRampToValueAtTime(0.35, time + durSec);
      out.gain.exponentialRampToValueAtTime(0.0001, time + durSec + release);
      addOsc(osc1);
      addOsc(osc2);
    }

    this._registerVoice(track.name || 'synth', stopAt, out, stopCallbacks);
  }

  _triggerDrum(midi, time, vel, track, bus) {
    // Use user-loaded WAV sample first if provided (#9)
    const customBuf = this.customDrumSamples.get(midi);
    if (customBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = customBuf;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vel, time);
      src.connect(g);
      g.connect(bus.input);
      src.start(time);
      return;
    }

    const kit = String(track.fx?.drumKit || 'acoustic_disco').toLowerCase();
    const out = this.ctx.createGain();
    out.gain.value = 1.0;
    out.connect(bus.input);

    if (midi === 36) {
      // Kick tailored by drum kit (909 punch, 707 snappy, acoustic disco warm)
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const startHz = kit === '909' ? 190 : kit === '707' ? 165 : 148;
      const endHz = kit === '909' ? 46 : kit === '707' ? 54 : 44;
      const decay = kit === '909' ? 0.42 : kit === '707' ? 0.24 : 0.34;
      osc.frequency.setValueAtTime(startHz, time);
      osc.frequency.exponentialRampToValueAtTime(endHz, time + (kit === '909' ? 0.08 : 0.11));
      g.gain.setValueAtTime(vel * 1.18, time);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay);
      osc.connect(g);
      g.connect(out);
      osc.start(time);
      osc.stop(time + decay + 0.03);

      // 909 transient click
      if (kit === '909') {
        const click = this.ctx.createBufferSource();
        click.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.value = 2800;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(vel * 0.32, time);
        cg.gain.exponentialRampToValueAtTime(0.0001, time + 0.014);
        click.connect(hp);
        hp.connect(cg);
        cg.connect(out);
        click.start(time);
        click.stop(time + 0.02);
      }
    } else if (midi === 38 || midi === 39) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const freq = midi === 39 ? (kit === '909' ? 1350 : 1650) : kit === '707' ? 2800 : 2100;
      bp.frequency.setValueAtTime(freq, time);
      bp.Q.value = midi === 39 ? 1.5 : 0.9;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(vel * 0.68, time);
      ng.gain.exponentialRampToValueAtTime(0.0001, time + (midi === 39 ? 0.2 : 0.16));
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      noise.start(time);
      noise.stop(time + 0.24);

      if (midi === 38) {
        const body = this.ctx.createOscillator();
        const bg = this.ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(kit === '909' ? 215 : 190, time);
        body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
        bg.gain.setValueAtTime(vel * 0.52, time);
        bg.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
        body.connect(bg);
        bg.connect(out);
        body.start(time);
        body.stop(time + 0.14);
      }
    } else if (midi === 43 || midi === 45 || midi === 48) {
      // Low / Mid / High Toms for turnaround drum fills (#7)
      const tom = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      const baseHz = midi === 48 ? 220 : midi === 45 ? 165 : 118;
      tom.type = 'sine';
      tom.frequency.setValueAtTime(baseHz * 1.35, time);
      tom.frequency.exponentialRampToValueAtTime(baseHz * 0.72, time + 0.18);
      tg.gain.setValueAtTime(vel * 0.85, time);
      tg.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
      tom.connect(tg);
      tg.connect(out);
      tom.start(time);
      tom.stop(time + 0.24);
    } else {
      // Closed (42) or Open (46) Hi-Hat
      const isOpen = midi === 46;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(kit === '909' ? 8400 : 7200, time);
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(vel * (isOpen ? 0.34 : 0.26), time);
      hg.gain.exponentialRampToValueAtTime(0.0001, time + (isOpen ? 0.28 : 0.055));
      noise.connect(hp);
      hp.connect(hg);
      hg.connect(out);
      noise.start(time);
      noise.stop(time + (isOpen ? 0.3 : 0.07));
    }
  }

  _createNoiseBuffer(ctx) {
    const len = ctx.sampleRate * 0.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  _createReverbImpulse(ctx, durationSec, decay) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const impulse = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return impulse;
  }

  getAudioMetrics() {
    const bpm = this.state?.bpm || 122;
    const now = this.ctx ? this.ctx.currentTime : performance.now() / 1000;
    const beatFloat = ((now - this.startTime) * bpm) / 60;
    const beatPhase = ((beatFloat % 1) + 1) % 1;

    if (!this.analyser) {
      return { bass: 0, mid: 0, high: 0, rms: 0, beatPhase, beatFloat, waveform: null };
    }
    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    const avgRange = (start, end) => {
      let sum = 0;
      const count = Math.max(1, end - start);
      for (let i = start; i < end && i < this.freqData.length; i++) sum += this.freqData[i];
      return sum / (count * 255);
    };

    const bass = avgRange(0, 8);
    const mid = avgRange(8, 36);
    const high = avgRange(36, 96);
    const rms = bass * 0.5 + mid * 0.35 + high * 0.15;

    return { bass, mid, high, rms, beatPhase, beatFloat, waveform: this.timeData };
  }
}
