// Shared live DAW session state & tool execution engine for Helium · 3D Composer Studio
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  beatsToBeatLabel,
  defaultProgressionForKey,
  formatDur,
  generateHarmonyNotes,
  generateBasslineNotes,
  generateArpNotes,
  generateDrumNotes,
  getGrooveTemplate,
  midiToHz,
  midiToNoteName,
  normalizeVoicingStyle,
  quantizeTranscribedNotes,
} from './musicTheory.mjs';
import { findStarterPreset } from './presets.mjs';

const STYLE_PALETTES = {
  disco: 'disco_gold',
  house: 'magenta_cyan',
  funk: 'disco_gold',
  synthwave: 'purple_blue',
  ambient: 'purple_blue',
  techno: 'neon_emerald',
  lofi: 'purple_blue',
  'hip-hop': 'purple_blue',
};

const VALID_PALETTES = new Set([
  'magenta_cyan',
  'disco_gold',
  'purple_blue',
  'neon_emerald',
  'sunset_vapor',
  'solar_flare',
  'arctic_ice',
  'mono_chrome',
]);
const VALID_RING_SHAPES = new Set(['torus', 'hexagon', 'triangle', 'square', 'octagon']);
const VALID_NOTE_SHAPES = new Set(['box', 'sphere', 'octahedron', 'pyramid', 'torus']);
const VALID_CORE_SHAPES = new Set(['sphere', 'icosahedron', 'torus_knot', 'octahedron']);

export function sanitizeVisualsPatch(patch = {}) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  if (typeof patch.palette === 'string' && VALID_PALETTES.has(patch.palette)) {
    out.palette = patch.palette;
  }
  if (typeof patch.cameraZoom === 'number' && Number.isFinite(patch.cameraZoom)) {
    out.cameraZoom = Number(Math.max(0.5, Math.min(2.5, patch.cameraZoom)).toFixed(2));
  }
  if (typeof patch.tunnelSpeed === 'number' && Number.isFinite(patch.tunnelSpeed)) {
    out.tunnelSpeed = Number(Math.max(0, Math.min(3.0, patch.tunnelSpeed)).toFixed(2));
  }
  if (typeof patch.coreGlow === 'number' && Number.isFinite(patch.coreGlow)) {
    out.coreGlow = Number(Math.max(0.1, Math.min(1.5, patch.coreGlow)).toFixed(2));
  }
  if (typeof patch.intensity === 'number' && Number.isFinite(patch.intensity)) {
    out.intensity = Number(Math.max(0.1, Math.min(1.0, patch.intensity)).toFixed(2));
  }
  if (typeof patch.ringShape === 'string' && VALID_RING_SHAPES.has(patch.ringShape)) {
    out.ringShape = patch.ringShape;
  }
  if (typeof patch.noteShape === 'string' && VALID_NOTE_SHAPES.has(patch.noteShape)) {
    out.noteShape = patch.noteShape;
  }
  if (typeof patch.coreShape === 'string' && VALID_CORE_SHAPES.has(patch.coreShape)) {
    out.coreShape = patch.coreShape;
  }
  for (const flag of [
    'showGoldDiscs',
    'showBlockClusters',
    'showSlabs',
    'showWaveform',
    'showStarfield',
    'wireframe',
    'colorCycle',
  ]) {
    if (typeof patch[flag] === 'boolean') out[flag] = patch[flag];
  }
  for (const hexKey of ['customPrimaryColor', 'customSecondaryColor']) {
    if (typeof patch[hexKey] === 'string') {
      const trimmed = patch[hexKey].trim();
      if (trimmed === '' || /^#[0-9a-fA-F]{6}$/.test(trimmed)) {
        out[hexKey] = trimmed;
      }
    }
  }
  return out;
}

const DEFAULT_FX = {
  filterCutoff: 3200,
  resonance: 2.2,
  reverb: 0.28,
  delay: 0.2,
  chorus: 0.25,
  drive: 0.08,
  sidechain: 0.25,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  drumKit: 'acoustic_disco',
  attack: 0.015,
  release: 0.22,
  detune: 6,
  octave: 0,
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validProgression(progression) {
  return Array.isArray(progression) && progression.every((chord) =>
    isRecord(chord) && typeof chord.chord === 'string' && Number.isFinite(chord.bars) && chord.bars > 0);
}

function validProjectState(state) {
  if (!isRecord(state) || !isRecord(state.tracks)) return false;
  if (state.bars !== undefined && !(Number.isFinite(state.bars) && state.bars >= 1 && state.bars <= 16)) return false;
  if (state.bpm !== undefined && !(Number.isFinite(state.bpm) && state.bpm > 0)) return false;
  if (state.progression !== undefined && !validProgression(state.progression)) return false;
  if (state.arrangement !== undefined && (!Array.isArray(state.arrangement) ||
      !state.arrangement.every((name) => typeof name === 'string'))) return false;
  if (state.sections !== undefined && (!isRecord(state.sections) ||
      !Object.values(state.sections).every((s) => isRecord(s) && typeof s.name === 'string' &&
        validProgression(s.progression) && Number.isFinite(s.bars) && s.bars >= 1 && s.bars <= 16))) return false;
  return Object.values(state.tracks).every((track) =>
    isRecord(track) && typeof track.name === 'string' && Array.isArray(track.notes) &&
    track.notes.every((note) => isRecord(note) && Number.isFinite(note.midi) &&
      Number.isFinite(note.startBeat) && Number.isFinite(note.durationBeats)));
}

export class StudioSession extends EventEmitter {
  constructor() {
    super();
    this.startedAt = Date.now();
    this.state = {
      session: 'D minor',
      bpm: 122,
      bars: 4,
      window: '4 bars (16 beats)',
      style: 'disco',
      voicing: 'close',
      swing: 0.16,
      humanize: 0.35,
      drumFill: true,
      playing: false,
      playMode: 'loop', // 'loop' | 'arrangement'
      activeSection: 'Main',
      arrangementIndex: -1,
      sections: {},
      arrangement: [],
      progression: [],
      tracks: {},
      visuals: {
        palette: 'magenta_cyan',
        intensity: 0.72,
        showGoldDiscs: false,
        showBlockClusters: false,
        showSlabs: true,
        showWaveform: true,
        showStarfield: true,
        tunnelSpeed: 1.0,
        cameraZoom: 1.0,
        coreGlow: 0.65,
        ringShape: 'torus',
        noteShape: 'box',
        coreShape: 'sphere',
        wireframe: false,
        colorCycle: false,
        customPrimaryColor: '',
        customSecondaryColor: '',
      },
      agyStatus: {
        model: 'gemini-helium-low',
        connected: false,
        thinking: false,
        activeTools: [],
        conversationId: null,
        lastError: null,
      },
    };
    this.streamLog = [];
    this.nextEventId = 1;
    this.activePromptEventId = null;
    this.maxHistoryDepth = 50;
    this.undoStack = [];
    this.redoStack = [];
    this.takes = new Map();
    this.nextSnapshotId = 1;
    this.nextTakeNumber = 1;
    this.autoSavePath = null;
    this.autoSaveTimer = null;
  }

  elapsedLabel() {
    return `${((Date.now() - this.startedAt) / 1000).toFixed(2)}s`;
  }

  setActivePromptEventId(eventId) {
    this.activePromptEventId = eventId || null;
  }

  emitAgyStep(step) {
    if (step?.phase === 'tool_start' && step.toolName) {
      const curr = Array.isArray(this.state.agyStatus.activeTools)
        ? this.state.agyStatus.activeTools
        : [];
      if (!curr.includes(step.toolName)) {
        this.state.agyStatus.activeTools = [...curr, step.toolName];
      }
    } else if (step?.phase === 'tool_done' && step.toolName) {
      const curr = Array.isArray(this.state.agyStatus.activeTools)
        ? this.state.agyStatus.activeTools
        : [];
      this.state.agyStatus.activeTools = curr.filter((t) => t !== step.toolName);
    } else if (step?.phase === 'turn_done') {
      this.state.agyStatus.activeTools = [];
    }
    this.emit('agy_step', {
      t: this.elapsedLabel(),
      activeTools: this.state.agyStatus.activeTools || [],
      ...step,
    });
  }

  captureMusicalState() {
    return structuredClone({
      session: this.state.session,
      bpm: this.state.bpm,
      bars: this.state.bars,
      window: this.state.window,
      style: this.state.style,
      voicing: this.state.voicing,
      swing: this.state.swing,
      humanize: this.state.humanize,
      drumFill: this.state.drumFill,
      playMode: this.state.playMode,
      activeSection: this.state.activeSection,
      arrangementIndex: this.state.arrangementIndex,
      sections: this.state.sections,
      arrangement: this.state.arrangement,
      progression: this.state.progression,
      tracks: this.state.tracks,
      visuals: this.state.visuals,
    });
  }

  applyMusicalState(musicalSnapshot) {
    const restored = structuredClone(musicalSnapshot);
    const keepPlaying = this.state.playing;
    this.state = {
      ...this.state,
      ...restored,
      playing: keepPlaying,
    };
  }

  _historyEntry(label, includeTakes) {
    return {
      id: this.nextSnapshotId++,
      label: String(label || 'Session change'),
      timestamp: Date.now(),
      t: this.elapsedLabel(),
      state: this.captureMusicalState(),
      // Project loads replace the take bank. Ordinary edits must leave later saves alone.
      ...(includeTakes ? { takes: structuredClone(this.takes), nextTakeNumber: this.nextTakeNumber } : {}),
    };
  }

  _restoreHistoryEntry(entry, oppositeStack) {
    oppositeStack.push(this._historyEntry(entry.label, Boolean(entry.takes)));
    this.applyMusicalState(entry.state);
    if (entry.takes) {
      this.takes = entry.takes;
      this.nextTakeNumber = entry.nextTakeNumber;
    }
  }

  pushHistory(label, { includeTakes = false } = {}) {
    this.undoStack.push(this._historyEntry(label, includeTakes));
    if (this.undoStack.length > this.maxHistoryDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  listTakes() {
    return Array.from(this.takes.values()).map((take) => ({
      name: take.name,
      description: take.description,
      savedAt: take.savedAt,
      t: take.t,
      summary: take.summary,
    }));
  }

  getHistorySummary() {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      lastUndoLabel: this.undoStack[this.undoStack.length - 1]?.label || null,
      lastRedoLabel: this.redoStack[this.redoStack.length - 1]?.label || null,
      takes: this.listTakes(),
    };
  }

  getSnapshot() {
    return {
      ...this.state,
      editRevision: this.nextSnapshotId,
      elapsed: this.elapsedLabel(),
      tempoKeepsNotes: true,
      history: this.getHistorySummary(),
      streamLog: this.streamLog.slice(-60),
    };
  }

  emitState() {
    this.emit('state', this.getSnapshot());
    this.scheduleAutoSave();
  }

  logStreamEvent(entry) {
    const event = {
      id: this.nextEventId++,
      t: entry.t || this.elapsedLabel(),
      ...entry,
    };
    // Issue #3: Link resolved MCP tool intents onto their parent voice.prompt card
    if (event.event === 'tool.call' && event.intent && this.activePromptEventId) {
      const parent = this.streamLog.find((e) => e.id === this.activePromptEventId);
      if (parent) {
        if (!parent.intent) {
          parent.intent = event.intent;
        } else if (Array.isArray(parent.intent)) {
          parent.intent = [...parent.intent, event.intent];
        } else {
          parent.intent = [parent.intent, event.intent];
        }
        this.emit('stream_update', parent);
      }
    }
    this.streamLog.push(event);
    if (this.streamLog.length > 150) {
      this.streamLog = this.streamLog.slice(-150);
    }
    this.emit('stream', event);
    return event;
  }

  beginMicPrompt() {
    return this.logStreamEvent({
      event: 'voice.prompt', inst: 'studio_mic', transcript: '', status: 'Transcribing',
    });
  }

  updateMicPrompt(entry, patch) {
    Object.assign(entry, patch);
    this.emit('stream_update', entry);
    return entry;
  }

  finishMicPrompt(entry, result = {}) {
    const ignored = result.filtered || entry.intent?.action === 'chatter.ignored';
    const status = result.error ? 'Failed'
      : !entry.transcript || entry.transcript === '(no speech detected)' ? 'No words detected'
      : ignored || !entry.intent ? 'No action' : 'Applied';
    return this.updateMicPrompt(entry, { status });
  }

  updateStreamIntent(eventId, intent) {
    const found = this.streamLog.find((e) => e.id === eventId);
    if (found) {
      found.intent = intent;
      this.emit('stream_update', found);
    }
  }

  updateStreamTranscript(eventId, transcript) {
    const found = this.streamLog.find((e) => e.id === eventId);
    if (found) {
      found.transcript = transcript;
      this.emit('stream_update', found);
    }
  }

  setAgyStatus(patch) {
    this.state.agyStatus = { ...this.state.agyStatus, ...patch };
    this.emit('agy_status', this.state.agyStatus);
  }

  ensureTrack(name, defaults) {
    if (!this.state.tracks[name]) {
      const existingCount = Object.keys(this.state.tracks).length;
      this.state.tracks[name] = {
        name,
        role: defaults.role || 'harmony',
        inst: defaults.inst || 'disco_piano',
        muted: false,
        solo: false,
        gain: defaults.gain ?? 0.75,
        pan: defaults.pan ?? 0,
        midiChannel: defaults.midiChannel ?? ((existingCount % 15) + 1),
        fx: { ...DEFAULT_FX, ...(defaults.fx || {}) },
        notes: [],
      };
    } else if (defaults.inst) {
      this.state.tracks[name].inst = defaults.inst;
    }
    return this.state.tracks[name];
  }

  refreshVisualEnergy() {
    const activeTracks = Object.values(this.state.tracks).filter((t) => !t.muted && t.notes.length > 0);
    const count = activeTracks.length;
    this.state.visuals.intensity = Math.min(1.0, 0.45 + count * 0.14);
    this.state.visuals.showBlockClusters = count >= 3;
    this.state.visuals.showGoldDiscs = count >= 4 || this.state.style === 'disco';
    this.state.visuals.coreGlow = Math.min(1.0, 0.4 + count * 0.15);
  }

  grooveOpts() {
    return {
      swing: this.state.swing,
      humanize: this.state.humanize,
      drumFill: this.state.drumFill,
    };
  }

  regenerateDerivedTracks() {
    if (this.state.progression.length === 0) {
      this.state.progression = defaultProgressionForKey(this.state.session);
    }
    const groove = this.grooveOpts();
    for (const track of Object.values(this.state.tracks)) {
      if (track.role === 'harmony') {
        track.notes = generateHarmonyNotes(
          this.state.progression,
          this.state.bars,
          this.state.bpm,
          this.state.style,
          this.state.voicing,
          groove,
        );
      } else if (track.role === 'bass') {
        track.notes = generateBasslineNotes(
          this.state.progression,
          this.state.bars,
          this.state.bpm,
          this.state.style,
          groove,
        );
      } else if (track.role === 'arp') {
        track.notes = generateArpNotes(
          this.state.progression,
          this.state.bars,
          this.state.bpm,
          this.state.style,
          track.fx?.octave || 1,
          groove,
        );
      } else if (track.role === 'drums') {
        track.notes = generateDrumNotes(this.state.bars, this.state.bpm, this.state.style, groove);
      }
    }
  }

  // === DAW TOOL IMPLEMENTATIONS ===

  startInstrument(text, revision) {
    const command = String(text).trim().toLowerCase().replace(/[.,!?]+$/, '').replace(/\s+/g, ' ');
    const hasProject = Object.keys(this.state.tracks).length || Object.keys(this.state.sections).length;
    if (revision !== this.nextSnapshotId) {
      return { ok: false, error: 'The project changed. Choose again or resume it.' };
    }
    if (hasProject && /^(play|resume|continue)( the)?( last| saved)?( music| song| project)?$/.test(command)) {
      this.sessionControl({ playing: true });
      return { ok: true, response: 'Resumed project.' };
    }
    const choice = /^(?:please )?(?:(?:add|play|give me|bring in|start with|start off with) )?(?:a |an |the |some )?(drums?|drum beat|beat|(?:(?:upright|double|acoustic|synth) )?bass(?: ?line)?|piano|grand piano|chords|strings|guitar|acoustic guitar|nylon guitar|organ|(?:synth )?arp(?:eggiator)?)$/.exec(command)?.[1];
    if (!choice) return { ok: false, error: 'Name one instrument to start, or choose a button.' };

    // Build in isolation. Only commit a successful choice, as one undo step.
    const fresh = new StudioSession();
    for (const key of ['session', 'bpm', 'bars', 'window', 'style', 'swing', 'humanize', 'visuals']) {
      fresh.state[key] = structuredClone(this.state[key]);
    }
    const electronic = ['techno', 'house', 'hip-hop'].includes(fresh.state.style);
    if (/drum|beat/.test(choice)) fresh.generateDrums({ drumKit: electronic ? '909' : 'acoustic_disco' });
    else if (choice.includes('bass')) fresh.generateBassline({ instrument: choice.startsWith('synth') ? 'synth_bass' : 'upright_bass' });
    else if (choice.includes('arp')) fresh.generateArp();
    else if (choice.includes('guitar')) fresh.generateHarmony({ track: 'guitar', instrument: 'nylon_guitar' });
    else if (choice === 'strings') fresh.generateHarmony({ track: 'strings', instrument: 'studio_strings' });
    else if (choice.includes('piano')) fresh.generateHarmony({ track: 'piano', instrument: 'grand_piano' });
    else fresh.generateHarmony({ instrument: choice === 'organ' ? 'organ' : 'disco_piano' });

    const saved = hasProject ? this.saveTake({ description: 'Before starting with ' + choice }).take : null;
    this.pushHistory('Start with ' + choice);
    this.applyMusicalState(fresh.captureMusicalState());
    this.state.playing = true;
    this.logStreamEvent({ event: 'tool.call', intent: fresh.streamLog.at(-1).intent });
    this.emitState();
    return { ok: true, response: 'Started with ' + choice + '.' + (saved ? ' Previous project saved as ' + saved.name + '.' : '') };
  }

  generateHarmony({ instrument = 'disco_piano', track = 'harmony', style, voicing } = {}) {
    this.pushHistory(`Generate harmony (${instrument})`);
    if (style) this.state.style = style.toLowerCase();
    if (voicing) this.state.voicing = normalizeVoicingStyle(voicing);
    if (this.state.progression.length === 0) {
      this.state.progression = defaultProgressionForKey(this.state.session);
    }
    const tr = this.ensureTrack(track, {
      role: 'harmony',
      inst: instrument,
      gain: 0.72,
      midiChannel: 1,
      fx: instrument === 'organ'
        ? { filterCutoff: 4200, chorus: 0.55, reverb: 0.35, attack: 0.01, release: 0.18 }
        : { filterCutoff: 4800, reverb: 0.3, delay: 0.18, attack: 0.008, release: 0.25 },
    });
    tr.inst = instrument;
    tr.muted = false;
    tr.notes = generateHarmonyNotes(
      this.state.progression,
      this.state.bars,
      this.state.bpm,
      this.state.style,
      this.state.voicing,
      this.grooveOpts(),
    );
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.generate_harmony',
      inst: instrument,
      track,
      voicing: this.state.voicing,
      chords: this.state.progression.map((p) => p.chord),
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      track,
      inst: instrument,
      voicing: this.state.voicing,
      noteCount: tr.notes.length,
      progression: this.state.progression,
    };
  }

  setStyle({ style = 'disco', includeDrums = true, voicing, swing, humanize, drumFill } = {}) {
    const s = String(style).toLowerCase();
    this.pushHistory(`Set style: ${s}`);
    this.state.style = s;
    const tpl = getGrooveTemplate(s);
    this.state.swing = typeof swing === 'number' ? Math.max(0, Math.min(0.75, swing)) : tpl.swing;
    this.state.humanize = typeof humanize === 'number' ? Math.max(0, Math.min(1, humanize)) : tpl.humanize;
    if (typeof drumFill === 'boolean') this.state.drumFill = drumFill;
    else this.state.drumFill = tpl.drumFill;
    if (voicing) this.state.voicing = normalizeVoicingStyle(voicing);
    this.state.visuals.palette = STYLE_PALETTES[s] || 'magenta_cyan';
    if (s === 'disco') {
      this.state.visuals.showGoldDiscs = true;
      if (this.state.bpm < 112 || this.state.bpm > 132) this.state.bpm = 122;
    } else if (s === 'techno') {
      if (this.state.bpm < 126) this.state.bpm = 132;
    } else if (s === 'lofi') {
      this.state.bpm = 86;
    } else if (s === 'hip-hop') {
      this.state.bpm = 94;
    }

    if (includeDrums) {
      const drums = this.ensureTrack('drums', {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.82,
        midiChannel: 10,
      });
      drums.muted = false;
      if (s === 'hip-hop') drums.fx.drumKit = '909';
    }

    this.regenerateDerivedTracks();
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.set_style',
      style: s,
      bpm: this.state.bpm,
      swing: this.state.swing,
      humanize: this.state.humanize,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      style: s,
      bpm: this.state.bpm,
      swing: this.state.swing,
      humanize: this.state.humanize,
      groove: tpl.name,
      palette: this.state.visuals.palette,
    };
  }

  setProgression({ chords = [], key, voicing } = {}) {
    const preview = (chords || [])
      .map((c) => (typeof c === 'string' ? c.trim() : c?.chord))
      .filter(Boolean)
      .slice(0, 4)
      .join(' → ');
    this.pushHistory(preview ? `Set progression: ${preview}` : 'Set progression');
    if (key) this.state.session = key;
    if (voicing) this.state.voicing = normalizeVoicingStyle(voicing);
    const normalized = [];
    for (const entry of chords) {
      if (typeof entry === 'string') {
        normalized.push({ chord: entry.trim(), bars: 1 });
      } else if (entry && entry.chord) {
        normalized.push({ chord: String(entry.chord).trim(), bars: Number(entry.bars) || 1 });
      }
    }
    if (normalized.length === 0) {
      normalized.push(...defaultProgressionForKey(this.state.session));
    }

    const totalBars = normalized.reduce((acc, c) => acc + c.bars, 0);
    if (totalBars >= 2 && totalBars <= 16) {
      this.state.bars = totalBars;
      this.state.window = `${totalBars} bars (${totalBars * 4} beats)`;
    }
    this.state.progression = normalized;

    // Ensure harmony track exists so the progression is immediately audible
    if (!Object.values(this.state.tracks).some((t) => t.role === 'harmony')) {
      this.ensureTrack('harmony', { role: 'harmony', inst: 'disco_piano', gain: 0.72, midiChannel: 1 });
    }
    this.regenerateDerivedTracks();
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.set_progression',
      voicing: this.state.voicing,
      chords: normalized.map((c) => (c.bars > 1 ? `${c.chord} (${c.bars} bars)` : c.chord)),
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, progression: normalized, voicing: this.state.voicing, window: this.state.window };
  }

  generateBassline({ instrument = 'disco_bass', track = 'bass', style } = {}) {
    this.pushHistory(`Generate bassline (${instrument})`);
    if (style) this.state.style = style.toLowerCase();
    if (this.state.progression.length === 0) {
      this.state.progression = defaultProgressionForKey(this.state.session);
    }
    const tr = this.ensureTrack(track, {
      role: 'bass',
      inst: instrument,
      gain: 0.85,
      midiChannel: 2,
      fx: instrument === 'upright_bass'
        ? { filterCutoff: 6800, resonance: 0.6, reverb: 0.07, delay: 0, chorus: 0, drive: 0.01, attack: 0.003, release: 0.15 }
        : { filterCutoff: 1400, resonance: 4.5, reverb: 0.06, delay: 0.05, drive: 0.18 },
    });
    tr.inst = instrument;
    tr.muted = false;
    tr.notes = generateBasslineNotes(
      this.state.progression,
      this.state.bars,
      this.state.bpm,
      this.state.style,
      this.grooveOpts(),
    );
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = { action: 'compose.generate_bassline', inst: instrument, track };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track, inst: instrument, noteCount: tr.notes.length };
  }

  generateArp({ instrument = 'sparkle_arp', track = 'arp', octave = 1 } = {}) {
    this.pushHistory(`Generate arp (${instrument})`);
    if (this.state.progression.length === 0) {
      this.state.progression = defaultProgressionForKey(this.state.session);
    }
    const tr = this.ensureTrack(track, {
      role: 'arp',
      inst: instrument,
      gain: 0.58,
      pan: 0.18,
      midiChannel: 3,
      fx: { filterCutoff: 7600, resonance: 2.0, reverb: 0.52, delay: 0.45, chorus: 0.4, octave },
    });
    tr.inst = instrument;
    tr.fx.octave = octave;
    tr.muted = false;
    tr.notes = generateArpNotes(
      this.state.progression,
      this.state.bars,
      this.state.bpm,
      this.state.style,
      octave,
      this.grooveOpts(),
    );
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = { action: 'compose.generate_arp', inst: instrument, track, octave };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track, inst: instrument, noteCount: tr.notes.length };
  }

  generateDrums({ style, track = 'drums', drumKit, drumFill } = {}) {
    const s = (style || this.state.style || 'disco').toLowerCase();
    this.pushHistory(`Generate drums (${s})`);
    if (typeof drumFill === 'boolean') this.state.drumFill = drumFill;
    const tr = this.ensureTrack(track, {
      role: 'drums',
      inst: 'disco_drums',
      gain: 0.84,
      midiChannel: 10,
      fx: { reverb: 0.14, drive: 0.12, drumKit: drumKit || 'acoustic_disco' },
    });
    if (drumKit) tr.fx.drumKit = drumKit;
    tr.muted = false;
    tr.notes = generateDrumNotes(this.state.bars, this.state.bpm, s, this.grooveOpts());
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.generate_drums',
      style: s,
      track,
      drumKit: tr.fx.drumKit,
      drumFill: this.state.drumFill,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track, style: s, drumKit: tr.fx.drumKit, noteCount: tr.notes.length };
  }

  cleanMix() {
    // Gain staging before saturation preserves the attack of stacked notes.
    const profiles = {
      // trim, fader, pan, low/mid/high dB, room, echo, width, duck
      drums:   [0.82, 0.93, 0,    1, -1, 2, 0.085, 0,    0,    0],
      bass:    [0.57, 0.82, 0,    1, -2, 0, 0,     0,    0,    0.34],
      harmony: [0.41, 0.73,-0.18,-6, -2, 2, 0.29,  0.08, 0.44, 0.23],
      arp:     [0.49, 0.49, 0.28,-8, -2, 1, 0.36,  0.34, 0.28, 0.21],
      lead:    [0.53, 0.68, 0.08,-5,  0, 1, 0.24,  0.18, 0.17, 0.12],
      vocals:  [0.95, 0.95, 0,   -3,  1, 2, 0.23,  0.13, 0.08, 0.07],
    };
    const tracks = Object.values(this.state.tracks).filter(t => Object.hasOwn(profiles, t.role));
    if (!tracks.length) return { ok: false, error: 'Add a track first.' };
    this.pushHistory('Clean mix');
    const layers = tracks.filter(track => track.role === 'harmony');
    for (const tr of tracks) {
      const [trim, gain, pan, eqLow, eqMid, eqHigh, reverb, delay, width, sidechain] = profiles[tr.role];
      Object.assign(tr, { gain, pan });
      if (tr.role === 'harmony' && layers.length > 1) {
        tr.pan = 0.68 * layers.indexOf(tr) / (layers.length - 1) - 0.34;
        tr.gain /= Math.sqrt(layers.length);
      }
      const drive = tr.role === 'bass' ? 0.16 : 0.01;
      tr.fx = { ...tr.fx, trim, eqLow, eqMid, eqHigh, reverb, delay, width, sidechain, drive, chorus: 0 };
    }
    this.logStreamEvent({ event: 'tool.call', intent: { action: 'compose.clean_mix' } });
    this.emitState();
    return { ok: true };
  }

  setPatch({ track = 'harmony', instrument, gain, muted, solo, pan, voicing, drumKit, fx = {} } = {}) {
    if (fx?.vocalMode !== undefined && (!['dry', 'tune', 'harmony', 'vocoder'].includes(fx.vocalMode)
        || this.state.tracks[track]?.role !== 'vocals')) {
      return { ok: false, error: 'Record a vocal loop first and choose a valid vocal mode.' };
    }
    const detail =
      instrument ||
      (typeof muted === 'boolean' ? (muted ? 'mute' : 'unmute') : typeof solo === 'boolean' ? (solo ? 'solo' : 'unsolo') : voicing || drumKit || 'fx');
    this.pushHistory(`Patch ${track} (${detail})`);
    let tr = this.state.tracks[track];
    if (!tr) {
      // Try matching by role or fallback to harmony
      tr = Object.values(this.state.tracks).find((t) => t.role === track) || this.state.tracks.harmony;
    }
    if (!tr) {
      tr = this.ensureTrack(track, { role: track === 'vocals' ? 'vocals' : 'harmony', inst: instrument || 'organ' });
    }
    if (instrument) tr.inst = instrument;
    if (typeof gain === 'number') tr.gain = Math.max(0, Math.min(1.2, gain));
    if (typeof muted === 'boolean') tr.muted = muted;
    if (typeof solo === 'boolean') tr.solo = solo;
    if (typeof pan === 'number') tr.pan = Math.max(-1, Math.min(1, pan));
    if (fx && typeof fx === 'object') {
      tr.fx = { ...tr.fx, ...fx };
    }
    if (drumKit) {
      tr.fx.drumKit = drumKit;
    }
    if (voicing) {
      this.state.voicing = normalizeVoicingStyle(voicing);
      if (tr.role === 'harmony') {
        if (this.state.progression.length === 0) {
          this.state.progression = defaultProgressionForKey(this.state.session);
        }
        tr.notes = generateHarmonyNotes(
          this.state.progression,
          this.state.bars,
          this.state.bpm,
          this.state.style,
          this.state.voicing,
          this.grooveOpts(),
        );
      }
    }
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.set_patch',
      track: tr.name,
      inst: tr.inst,
      ...(voicing ? { voicing: this.state.voicing } : {}),
      ...(drumKit ? { drumKit } : {}),
      ...(typeof muted === 'boolean' ? { muted } : {}),
      ...(typeof solo === 'boolean' ? { solo } : {}),
      ...(Object.keys(fx || {}).length > 0 ? { fx } : {}),
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      track: tr.name,
      inst: tr.inst,
      gain: tr.gain,
      muted: tr.muted,
      solo: Boolean(tr.solo),
      voicing: this.state.voicing,
      fx: tr.fx,
    };
  }

  transcribeVocalMelody({
    notes = [],
    track = 'topLine',
    instrument = 'grand_piano',
    snapToKey = true,
    preserveTiming = false,
  } = {}) {
    this.pushHistory(`Transcribe melody (${track})`);
    const quantized = quantizeTranscribedNotes(
      notes,
      this.state.bars,
      this.state.bpm,
      this.state.session,
      snapToKey,
      preserveTiming,
    );
    const tr = this.ensureTrack(track, {
      role: 'lead',
      inst: instrument,
      gain: 0.72,
      pan: 0,
      midiChannel: 4,
      fx: { filterCutoff: 8200, reverb: 0.16, delay: 0.02, chorus: 0, attack: 0.004, release: 0.23 },
    });
    tr.inst = instrument;
    tr.muted = false;
    tr.notes = quantized;
    this.state.playing = true;
    this.refreshVisualEnergy();
    const intent = {
      action: 'transcribe.vocal_melody',
      inst: instrument,
      track,
      notes: quantized.slice(0, 8).map((n) => ({
        note: n.note,
        dur: n.dur,
        beat: n.beat,
        hz: n.hz,
      })),
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track, inst: instrument, noteCount: quantized.length, notes: quantized };
  }

  sessionControl({ bpm, key, bars, playing, swing, humanize, drumFill, clearTrack, clearAll, visuals } = {}) {
    const hasMusicalChange = Boolean(
      (typeof bpm === 'number' && bpm >= 50 && bpm <= 200) ||
      (typeof key === 'string' && key.trim()) ||
      (typeof bars === 'number' && bars >= 1 && bars <= 16) ||
      typeof swing === 'number' ||
      typeof humanize === 'number' ||
      typeof drumFill === 'boolean' ||
      clearAll ||
      (clearTrack && this.state.tracks[clearTrack]) ||
      (visuals && typeof visuals === 'object' && Object.keys(visuals).length > 0),
    );
    if (hasMusicalChange) {
      const label = clearAll
        ? 'Clear session'
        : clearTrack
          ? `Clear track: ${clearTrack}`
          : bpm
            ? `Set tempo: ${Math.round(bpm)} BPM`
            : key
              ? `Set key: ${key.trim()}`
              : typeof swing === 'number'
                ? `Set swing: ${Math.round(swing * 100)}%`
                : typeof humanize === 'number'
                  ? `Set humanize: ${Math.round(humanize * 100)}%`
                  : typeof drumFill === 'boolean'
                    ? `Drum fills: ${drumFill ? 'on' : 'off'}`
                    : bars
                      ? `Set length: ${Math.round(bars)} bars`
                      : 'Update visuals';
      this.pushHistory(label);
    }

    if (typeof bpm === 'number' && bpm >= 50 && bpm <= 200) {
      this.state.bpm = Math.round(bpm);
    }
    if (typeof key === 'string' && key.trim()) {
      this.state.session = key.trim();
    }
    if (typeof bars === 'number' && bars >= 1 && bars <= 16) {
      this.state.bars = Math.round(bars);
      this.state.window = `${this.state.bars} bars (${this.state.bars * 4} beats)`;
    }
    if (typeof swing === 'number') {
      this.state.swing = Math.max(0, Math.min(0.75, swing));
    }
    if (typeof humanize === 'number') {
      this.state.humanize = Math.max(0, Math.min(1, humanize));
    }
    if (typeof drumFill === 'boolean') {
      this.state.drumFill = drumFill;
    }
    if (typeof playing === 'boolean') {
      this.state.playing = playing;
    }
    if (clearAll) {
      this.state.tracks = {};
      this.state.progression = [];
      this.state.sections = {};
      this.state.arrangement = [];
      this.state.arrangementIndex = -1;
      this.state.playMode = 'loop';
      this.state.activeSection = 'Main';
    } else if (clearTrack && this.state.tracks[clearTrack]) {
      delete this.state.tracks[clearTrack];
    }
    let sanitizedVisuals = null;
    if (visuals && typeof visuals === 'object') {
      sanitizedVisuals = sanitizeVisualsPatch(visuals);
      if (Object.keys(sanitizedVisuals).length > 0) {
        this.state.visuals = { ...this.state.visuals, ...sanitizedVisuals };
      }
    }
    if (
      (key || bars || typeof swing === 'number' || typeof humanize === 'number' || typeof drumFill === 'boolean') &&
      Object.keys(this.state.tracks).length > 0
    ) {
      this.regenerateDerivedTracks();
    } else if (typeof bpm === 'number' && bpm >= 50 && bpm <= 200) {
      // A tempo change rescales time. It must not recompose hand-edited parts.
      for (const track of Object.values(this.state.tracks)) {
        for (const note of track.notes || []) note.dur = formatDur(note.durationBeats, this.state.bpm);
      }
    }
    this.refreshVisualEnergy();
    const intent = {
      action: 'session.control',
      ...(bpm ? { bpm: this.state.bpm } : {}),
      ...(key ? { key: this.state.session } : {}),
      ...(typeof swing === 'number' ? { swing: this.state.swing } : {}),
      ...(typeof humanize === 'number' ? { humanize: this.state.humanize } : {}),
      ...(typeof drumFill === 'boolean' ? { drumFill: this.state.drumFill } : {}),
      ...(typeof playing === 'boolean' ? { playing } : {}),
      ...(clearTrack ? { clearTrack } : {}),
      ...(clearAll ? { clearAll: true } : {}),
      ...(sanitizedVisuals && Object.keys(sanitizedVisuals).length > 0 ? { visuals: sanitizedVisuals } : {}),
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      session: this.state.session,
      bpm: this.state.bpm,
      swing: this.state.swing,
      humanize: this.state.humanize,
      drumFill: this.state.drumFill,
      window: this.state.window,
      playing: this.state.playing,
      tracks: Object.keys(this.state.tracks),
    };
  }

  undo({ steps = 1 } = {}) {
    if (this.undoStack.length === 0) {
      return {
        ok: false,
        error: 'Nothing to undo.',
        ...this.getHistorySummary(),
      };
    }
    const count = Math.max(1, Math.min(this.undoStack.length, Math.round(Number(steps) || 1)));
    let undoneEntry = null;
    for (let i = 0; i < count; i++) {
      const entry = this.undoStack.pop();
      this._restoreHistoryEntry(entry, this.redoStack);
      undoneEntry = entry;
    }

    const intent = {
      action: 'session.undo',
      steps: count,
      undone: undoneEntry?.label || null,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      steps: count,
      undone: undoneEntry?.label || null,
      tracks: Object.keys(this.state.tracks),
      ...this.getHistorySummary(),
    };
  }

  redo({ steps = 1 } = {}) {
    if (this.redoStack.length === 0) {
      return {
        ok: false,
        error: 'Nothing to redo.',
        ...this.getHistorySummary(),
      };
    }
    const count = Math.max(1, Math.min(this.redoStack.length, Math.round(Number(steps) || 1)));
    let redoneEntry = null;
    for (let i = 0; i < count; i++) {
      const entry = this.redoStack.pop();
      this._restoreHistoryEntry(entry, this.undoStack);
      redoneEntry = entry;
    }

    const intent = {
      action: 'session.redo',
      steps: count,
      redone: redoneEntry?.label || null,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      steps: count,
      redone: redoneEntry?.label || null,
      tracks: Object.keys(this.state.tracks),
      ...this.getHistorySummary(),
    };
  }

  saveTake({ name, description = '' } = {}) {
    let cleanName = String(name || '').trim();
    if (!cleanName) {
      // Imported projects and manually named takes can already own this number.
      do {
        cleanName = `Take ${this.nextTakeNumber++}`;
      } while (this.takes.has(cleanName.toLowerCase()));
    }
    const key = cleanName.toLowerCase();
    const trackNames = Object.keys(this.state.tracks);
    const summary = `${this.state.session} · ${this.state.bpm} BPM · ${this.state.style} · ${trackNames.length} track${trackNames.length === 1 ? '' : 's'}`;
    const takeRecord = {
      name: cleanName,
      description: String(description || '').trim(),
      savedAt: Date.now(),
      t: this.elapsedLabel(),
      summary,
      state: this.captureMusicalState(),
    };
    this.takes.set(key, takeRecord);

    const intent = {
      action: 'session.save_take',
      name: cleanName,
      summary,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      take: {
        name: takeRecord.name,
        description: takeRecord.description,
        savedAt: takeRecord.savedAt,
        t: takeRecord.t,
        summary: takeRecord.summary,
      },
      takes: this.listTakes(),
    };
  }

  findTake(query) {
    const raw = String(query || '').trim().toLowerCase();
    if (!raw) return null;
    if (this.takes.has(raw)) return this.takes.get(raw);

    const normalize = (s) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\b(the|my|version|take|back|to)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const normQuery = normalize(raw);
    let best = null;
    for (const take of this.takes.values()) {
      const nameLow = take.name.toLowerCase();
      const normName = normalize(take.name);
      if (nameLow.includes(raw) || raw.includes(nameLow)) {
        return take;
      }
      if (normQuery && normName && (normName.includes(normQuery) || normQuery.includes(normName))) {
        best = take;
      }
    }
    return best;
  }

  restoreTake({ name } = {}) {
    const found = this.findTake(name);
    if (!found) {
      return {
        ok: false,
        error: `No saved take matching "${name || ''}".`,
        takes: this.listTakes(),
      };
    }

    this.pushHistory(`Restore take: ${found.name}`);
    this.applyMusicalState(found.state);

    const intent = {
      action: 'session.restore_take',
      name: found.name,
      summary: found.summary,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      restored: found.name,
      summary: found.summary,
      tracks: Object.keys(this.state.tracks),
      ...this.getHistorySummary(),
    };
  }

  // === MULTI-SECTION SONG ARRANGEMENT (#6) ===

  _findSectionKey(name) {
    const q = String(name || '').trim().toLowerCase();
    if (!q) return null;
    for (const key of Object.keys(this.state.sections)) {
      if (key.toLowerCase() === q) return key;
    }
    for (const key of Object.keys(this.state.sections)) {
      if (key.toLowerCase().includes(q) || q.includes(key.toLowerCase())) return key;
    }
    return null;
  }

  _applySectionToLiveState(section, index) {
    this.state.activeSection = section.name;
    this.state.arrangementIndex = Number.isInteger(index) && this.state.arrangement[index] === section.name
      ? index
      : this.state.arrangement.indexOf(section.name);
    // A loop arrangement only automates the mix. Preserve live edits and recorded parts.
    if (section.fromLoop === true) return;
    this.state.bars = section.bars;
    this.state.window = `${section.bars} bars (${section.bars * 4} beats)`;
    if (section.style) this.state.style = section.style;
    if (section.voicing) this.state.voicing = section.voicing;
    if (typeof section.swing === 'number') this.state.swing = section.swing;
    if (typeof section.drumFill === 'boolean') this.state.drumFill = section.drumFill;
    if (Array.isArray(section.progression) && section.progression.length > 0) {
      this.state.progression = structuredClone(section.progression);
    }
    if (section.visualPalette) {
      this.state.visuals.palette = section.visualPalette;
    }
    if (typeof section.energy === 'number') {
      this.state.visuals.intensity = Math.max(0.2, Math.min(1, section.energy));
    }

    const mutedSet = new Set((section.mutedTracks || []).map((t) => String(t).toLowerCase()));
    const activeSet =
      Array.isArray(section.activeTracks) && section.activeTracks.length > 0
        ? new Set(section.activeTracks.map((t) => String(t).toLowerCase()))
        : null;

    for (const tr of Object.values(this.state.tracks)) {
      const nameLow = tr.name.toLowerCase();
      const roleLow = (tr.role || '').toLowerCase();
      if (mutedSet.has(nameLow) || mutedSet.has(roleLow)) {
        tr.muted = true;
      } else if (activeSet) {
        tr.muted = !(activeSet.has(nameLow) || activeSet.has(roleLow));
      } else {
        tr.muted = false;
      }
    }

    this.regenerateDerivedTracks();
    this.refreshVisualEnergy();
  }

  createSection({
    name = 'Verse',
    bars,
    progression,
    style,
    voicing,
    swing,
    mutedTracks,
    activeTracks,
    visualPalette,
    energy,
    drumFill,
    copyFrom,
    switchTo = true,
  } = {}) {
    const cleanName = String(name || 'Section').trim();
    this.pushHistory(`Create section: ${cleanName}`);

    // Snapshot current live state into initial "Main" section if this is the first section created
    if (Object.keys(this.state.sections).length === 0 && Object.keys(this.state.tracks).length > 0) {
      const initName = this.state.activeSection || 'Main';
      if (initName.toLowerCase() !== cleanName.toLowerCase()) {
        this.state.sections[initName] = {
          name: initName,
          bars: this.state.bars,
          progression: structuredClone(
            this.state.progression.length > 0
              ? this.state.progression
              : defaultProgressionForKey(this.state.session),
          ),
          style: this.state.style,
          voicing: this.state.voicing,
          swing: this.state.swing,
          drumFill: this.state.drumFill,
          mutedTracks: Object.values(this.state.tracks)
            .filter((t) => t.muted)
            .map((t) => t.name),
          activeTracks: [],
          visualPalette: this.state.visuals.palette,
          energy: this.state.visuals.intensity,
        };
        if (!this.state.arrangement.includes(initName)) {
          this.state.arrangement.push(initName);
        }
      }
    }

    const baseKey = copyFrom ? this._findSectionKey(copyFrom) : null;
    const baseSec = baseKey ? this.state.sections[baseKey] : null;

    let normalizedProg = null;
    if (Array.isArray(progression) && progression.length > 0) {
      normalizedProg = progression.map((entry) =>
        typeof entry === 'string'
          ? { chord: entry.trim(), bars: 1 }
          : { chord: String(entry.chord || 'Dm7').trim(), bars: Number(entry.bars) || 1 },
      );
    }

    const secBars = Math.max(
      1,
      Math.min(16, Math.round(Number(bars) || baseSec?.bars || this.state.bars || 4)),
    );
    const section = {
      name: cleanName,
      bars: secBars,
      progression: structuredClone(
        normalizedProg ||
          baseSec?.progression ||
          (this.state.progression.length > 0
            ? this.state.progression
            : defaultProgressionForKey(this.state.session)),
      ),
      style: style ? String(style).toLowerCase() : baseSec?.style || this.state.style,
      voicing: voicing ? normalizeVoicingStyle(voicing) : baseSec?.voicing || this.state.voicing,
      swing: typeof swing === 'number' ? Math.max(0, Math.min(0.75, swing)) : baseSec?.swing ?? this.state.swing,
      drumFill: typeof drumFill === 'boolean' ? drumFill : baseSec?.drumFill ?? this.state.drumFill,
      mutedTracks: Array.isArray(mutedTracks) ? [...mutedTracks] : structuredClone(baseSec?.mutedTracks || []),
      activeTracks: Array.isArray(activeTracks) ? [...activeTracks] : structuredClone(baseSec?.activeTracks || []),
      visualPalette: visualPalette || baseSec?.visualPalette || this.state.visuals.palette,
      energy: typeof energy === 'number' ? energy : baseSec?.energy ?? this.state.visuals.intensity,
    };

    this.state.sections[cleanName] = section;
    if (!this.state.arrangement.includes(cleanName)) {
      this.state.arrangement.push(cleanName);
    }

    if (switchTo) {
      this._applySectionToLiveState(section);
    }

    const intent = {
      action: 'compose.create_section',
      name: cleanName,
      bars: secBars,
      mutedTracks: section.mutedTracks,
      arrangement: this.state.arrangement,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      section,
      arrangement: this.state.arrangement,
      activeSection: this.state.activeSection,
      playMode: this.state.playMode,
    };
  }

  setArrangement({ sequence = [], playMode, fromLoop = false } = {}) {
    if (fromLoop === true) {
      const parts = Object.values(this.state.tracks);
      const solo = parts.some(t => t.solo);
      if (!parts.some(t => !t.muted && (!solo || t.solo) && (t.gain ?? 1) > 0 && (t.notes?.length || t.vocalMeta))) {
        return { ok: false, error: 'Add or unmute an instrument first.' };
      }
      if (Object.values(this.state.sections).some(s => s.fromLoop !== true)) {
        return { ok: false, error: 'This project has custom sections. Use Song to play them.' };
      }
      sequence = ['Intro', 'Build', 'Breakdown', 'Drop', 'Outro'];
      playMode = 'arrangement';
      this.pushHistory('Arrange loop');
      this.state.sections = Object.fromEntries(sequence.map(name => [
        name, { name, bars: this.state.bars, progression: [], fromLoop: true },
      ]));
      this.state.activeSection = sequence[0];
      this.state.playing = true;
    } else {
      this.pushHistory('Set arrangement');
    }
    const resolved = [];
    for (const item of sequence || []) {
      const key = this._findSectionKey(item);
      if (key) {
        resolved.push(key);
      } else if (typeof item === 'string' && item.trim()) {
        // Auto-create placeholder section from current state if named in arrangement
        const clean = item.trim();
        this.state.sections[clean] = {
          name: clean,
          bars: this.state.bars,
          progression: structuredClone(
            this.state.progression.length > 0
              ? this.state.progression
              : defaultProgressionForKey(this.state.session),
          ),
          style: this.state.style,
          voicing: this.state.voicing,
          swing: this.state.swing,
          drumFill: this.state.drumFill,
          mutedTracks: [],
          activeTracks: [],
          visualPalette: this.state.visuals.palette,
          energy: this.state.visuals.intensity,
        };
        resolved.push(clean);
      }
    }

    if (resolved.length > 0) {
      this.state.arrangement = resolved;
      this.state.arrangementIndex = resolved.indexOf(this.state.activeSection);
    }
    if (playMode === 'arrangement' || playMode === 'loop') {
      this.state.playMode = playMode;
    } else if (resolved.length > 1) {
      this.state.playMode = 'arrangement';
    }

    if (this.state.arrangement.length > 0 && !this.state.arrangement.includes(this.state.activeSection)) {
      this._applySectionToLiveState(this.state.sections[this.state.arrangement[0]]);
    }

    const intent = {
      action: 'compose.set_arrangement',
      arrangement: this.state.arrangement,
      playMode: this.state.playMode,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      arrangement: this.state.arrangement,
      playMode: this.state.playMode,
      activeSection: this.state.activeSection,
    };
  }

  switchSection({ name, playMode, recordHistory = true, arrangementIndex } = {}) {
    if (playMode === 'loop' || playMode === 'arrangement') {
      this.state.playMode = playMode;
    }
    const key = name ? this._findSectionKey(name) : null;
    if (!key) {
      if (playMode) {
        this.emitState();
        return {
          ok: true,
          activeSection: this.state.activeSection,
          playMode: this.state.playMode,
          arrangement: this.state.arrangement,
        };
      }
      return {
        ok: false,
        error: `No section matching "${name || ''}".`,
        sections: Object.keys(this.state.sections),
      };
    }

    if (recordHistory) {
      this.pushHistory(`Switch section: ${key}`);
    }
    const section = this.state.sections[key];
    if (!recordHistory && key === this.state.activeSection && this.state.arrangement[arrangementIndex] === key) {
      // Consecutive repeats only advance transport. Keep any live edits intact.
      this.state.arrangementIndex = arrangementIndex;
    } else {
      this._applySectionToLiveState(section, arrangementIndex);
    }

    if (recordHistory) {
      const intent = {
        action: 'compose.switch_section',
        name: key,
        playMode: this.state.playMode,
      };
      this.logStreamEvent({ event: 'tool.call', intent });
    }
    this.emitState();
    return {
      ok: true,
      activeSection: key,
      playMode: this.state.playMode,
      bars: this.state.bars,
      arrangement: this.state.arrangement,
    };
  }

  // === LIVE VOCAL AUDIO TRACK REGISTRATION (#10) ===

  registerVocalTake({ bars, latencyCompMs = 45, name = 'Vocal Take' } = {}) {
    this.pushHistory('Record vocal take');
    const tr = this.ensureTrack('vocals', {
      role: 'vocals',
      inst: 'vocal_audio',
      gain: 0.9,
      pan: 0,
      midiChannel: 5,
      fx: {
        filterCutoff: 12000,
        reverb: 0.42,
        delay: 0.24,
        chorus: 0.22,
        drive: 0.06,
        sidechain: 0.1,
        eqLow: -2,
        eqMid: 1.5,
        eqHigh: 2,
      },
    });
    tr.muted = false;
    tr.vocalMeta = {
      name,
      bars: Math.max(1, Math.min(16, Number(bars) || this.state.bars)),
      latencyCompMs: Number(latencyCompMs) || 0,
      recordedAt: Date.now(),
    };
    this.refreshVisualEnergy();
    const intent = {
      action: 'vocals.record_take',
      track: 'vocals',
      bars: tr.vocalMeta.bars,
      latencyCompMs: tr.vocalMeta.latencyCompMs,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track: 'vocals', vocalMeta: tr.vocalMeta };
  }

  // === QUICK PIANO ROLL NOTE EDITING (#13) ===

  editTrackNotes({ track, notes } = {}) {
    const tr = this.state.tracks[track];
    if (!tr) {
      return { ok: false, error: `Track "${track}" not found.` };
    }
    if (!Array.isArray(notes)) {
      return { ok: false, error: 'notes must be an array.' };
    }
    this.pushHistory(`Edit notes: ${track}`);
    tr.notes = notes.map((n) => {
      const pitch = Number(n.midi ?? 60);
      const midi = Number.isFinite(pitch) ? Math.max(0, Math.min(127, Math.round(pitch))) : 60;
      const durationBeats = Math.max(0.125, Number(n.durationBeats) || 0.25);
      return {
        ...n,
        midi,
        note: midiToNoteName(midi),
        hz: midiToHz(midi),
        startBeat: Math.max(0, Number(n.startBeat) || 0),
        durationBeats,
        beat: beatsToBeatLabel(durationBeats),
        dur: formatDur(durationBeats, this.state.bpm),
        velocity: Math.max(0.05, Math.min(1, Number(n.velocity) || 0.8)),
      };
    });
    this.refreshVisualEnergy();
    const intent = {
      action: 'compose.edit_notes',
      track: tr.name,
      noteCount: tr.notes.length,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return { ok: true, track: tr.name, noteCount: tr.notes.length };
  }

  // === TRACK EXPORT TRIGGER (#11) ===

  requestExport({ format = 'all', loops = 1 } = {}) {
    const fmt = String(format || 'all').toLowerCase();
    const payload = {
      format: ['midi', 'wav', 'stems', 'all'].includes(fmt) ? fmt : 'all',
      loops: Math.max(1, Math.min(8, Math.round(Number(loops) || 1))),
      midiUrl: `/api/export/midi?loops=${Math.max(1, Math.min(8, Math.round(Number(loops) || 1)))}`,
    };
    this.emit('export_request', payload);
    const intent = { action: 'session.export', format: payload.format, loops: payload.loops };
    this.logStreamEvent({ event: 'tool.call', intent });
    return { ok: true, ...payload };
  }

  // === AUTO-SAVE, PORTABLE .helium.json & STARTER PRESETS (#14) ===

  exportProjectJson() {
    return {
      format: 'helium-studio-project',
      version: 1,
      savedAt: new Date().toISOString(),
      musicalState: this.captureMusicalState(),
      takes: Array.from(this.takes.values()).map((t) => ({
        name: t.name,
        description: t.description,
        savedAt: t.savedAt,
        t: t.t,
        summary: t.summary,
        state: structuredClone(t.state),
      })),
    };
  }

  importProjectJson(payload, { recordHistory = true, silent = false } = {}) {
    // Validate the entire file before touching live music, history or the take bank.
    if (!isRecord(payload) || !validProjectState(payload.musicalState) ||
        (payload.format !== undefined && payload.format !== 'helium-studio-project') ||
        (payload.version !== undefined && payload.version !== 1)) {
      return { ok: false, error: 'Invalid .helium.json project file.' };
    }
    const takes = payload.takes === undefined ? [] : payload.takes;
    if (!Array.isArray(takes) || !takes.every((take) => isRecord(take) &&
        typeof take.name === 'string' && take.name.trim() && validProjectState(take.state))) {
      return { ok: false, error: 'Invalid saved takes in project file.' };
    }
    const nextTakes = new Map(takes.map((t) => [t.name.toLowerCase(), structuredClone(t)]));
    if (nextTakes.size !== takes.length) {
      return { ok: false, error: 'Duplicate take names in project file.' };
    }
    if (recordHistory) {
      this.pushHistory('Load project (.helium.json)', { includeTakes: true });
    }
    const ms = payload.musicalState;
    this.applyMusicalState({
      session: ms.session || 'D minor',
      bpm: Number(ms.bpm) || 122,
      bars: Number(ms.bars) || 4,
      window: ms.window || `${Number(ms.bars) || 4} bars (${(Number(ms.bars) || 4) * 4} beats)`,
      style: ms.style || 'disco',
      voicing: normalizeVoicingStyle(ms.voicing || 'close'),
      swing: typeof ms.swing === 'number' ? ms.swing : getGrooveTemplate(ms.style || 'disco').swing,
      humanize: typeof ms.humanize === 'number' ? ms.humanize : getGrooveTemplate(ms.style || 'disco').humanize,
      drumFill: typeof ms.drumFill === 'boolean' ? ms.drumFill : true,
      playMode: ms.playMode === 'arrangement' ? 'arrangement' : 'loop',
      activeSection: ms.activeSection || 'Main',
      arrangementIndex: Number.isInteger(ms.arrangementIndex) ? ms.arrangementIndex : -1,
      sections: ms.sections && typeof ms.sections === 'object' ? ms.sections : {},
      arrangement: Array.isArray(ms.arrangement) ? ms.arrangement : [],
      progression: Array.isArray(ms.progression) ? ms.progression : [],
      tracks: ms.tracks && typeof ms.tracks === 'object' ? ms.tracks : {},
      visuals: {
        ...this.state.visuals,
        ...(ms.visuals && typeof ms.visuals === 'object' ? ms.visuals : {}),
      },
    });

    this.takes = nextTakes;

    this.refreshVisualEnergy();
    if (!silent) {
      this.logStreamEvent({
        event: 'tool.call',
        intent: {
          action: 'session.import_project',
          session: this.state.session,
          bpm: this.state.bpm,
          tracks: Object.keys(this.state.tracks),
        },
      });
    }
    this.emitState();
    return {
      ok: true,
      session: this.state.session,
      bpm: this.state.bpm,
      style: this.state.style,
      tracks: Object.keys(this.state.tracks),
    };
  }

  loadPreset(idOrName) {
    const preset = findStarterPreset(idOrName);
    if (!preset) {
      return { ok: false, error: `Starter preset "${idOrName || ''}" not found.` };
    }
    this.pushHistory(`Load preset: ${preset.name}`);
    this.state.session = preset.key;
    this.state.bpm = preset.bpm;
    this.state.bars = preset.bars;
    this.state.window = `${preset.bars} bars (${preset.bars * 4} beats)`;
    this.state.style = preset.style;
    this.state.voicing = normalizeVoicingStyle(preset.voicing);
    this.state.swing = preset.swing;
    this.state.humanize = preset.humanize;
    this.state.drumFill = preset.drumFill;
    this.state.progression = structuredClone(preset.progression);
    this.state.sections = {};
    this.state.arrangement = [];
    this.state.arrangementIndex = -1;
    this.state.playMode = 'loop';
    this.state.activeSection = 'Main';
    this.state.tracks = {};
    this.state.visuals = { ...this.state.visuals, ...preset.visuals };

    let ch = 1;
    for (const [name, def] of Object.entries(preset.tracks)) {
      const midiCh = def.role === 'drums' ? 10 : ch++;
      this.ensureTrack(name, {
        role: def.role,
        inst: def.inst,
        gain: def.gain,
        pan: def.pan ?? 0,
        midiChannel: midiCh,
        fx: def.fx || {},
      });
    }
    this.regenerateDerivedTracks();
    this.state.playing = true;
    this.refreshVisualEnergy();

    const intent = {
      action: 'session.load_preset',
      preset: preset.id,
      name: preset.name,
      bpm: preset.bpm,
      style: preset.style,
    };
    this.logStreamEvent({ event: 'tool.call', intent });
    this.emitState();
    return {
      ok: true,
      preset: preset.id,
      name: preset.name,
      session: this.state.session,
      bpm: this.state.bpm,
      tracks: Object.keys(this.state.tracks),
    };
  }

  enableAutoSave(filePath) {
    this.autoSavePath = filePath;
    if (filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
  }

  scheduleAutoSave() {
    if (!this.autoSavePath) return;
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => {
      this.saveAutoSaveNow();
    }, 350);
  }

  saveAutoSaveNow() {
    if (!this.autoSavePath) return false;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    try {
      fs.mkdirSync(path.dirname(this.autoSavePath), { recursive: true });
      const data = JSON.stringify(this.exportProjectJson(), null, 2);
      const tmp = `${this.autoSavePath}.tmp`;
      fs.writeFileSync(tmp, data, 'utf8');
      fs.renameSync(tmp, this.autoSavePath);
      return true;
    } catch {
      return false;
    }
  }

  restoreAutoSave(filePath) {
    const target = filePath || this.autoSavePath;
    if (!target || !fs.existsSync(target)) return false;
    try {
      const raw = fs.readFileSync(target, 'utf8');
      const parsed = JSON.parse(raw);
      const res = this.importProjectJson(parsed, { recordHistory: false, silent: true });
      return Boolean(res.ok);
    } catch {
      return false;
    }
  }
}
