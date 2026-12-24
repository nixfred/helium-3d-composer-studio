import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StudioSession } from '../server/session.mjs';
import { executeDawTool } from '../server/mcp.mjs';
import { exportSessionToMidi } from '../server/midiExport.mjs';
import { listStarterPresets } from '../server/presets.mjs';
import { audibleTracks, encodeAudioBufferToWav, createZipArchive } from '../public/wavExporter.js';
import { StudioAudioEngine } from '../public/audioEngine.js';

describe('Issues #4, #5, #11, #13, #14: MIDI/WAV Export, Quantization, Piano Roll Sync, Auto-Save & Presets', () => {
  it('retires the audio graph, queued voices and outgoing MIDI on Start Over', () => {
    const engine = new StudioAudioEngine();
    const events = [];
    engine.state = { playing: true, tracks: { lead: { midiChannel: 4 } } };
    engine.pendingState = { playing: true };
    engine.ctx = { close: async () => events.push('close') };
    engine.analyser = { disconnect: () => events.push('disconnect') };
    engine.selectedMidiOutput = { clear: () => events.push('clear'), send: event => events.push(event) };
    engine.ticker = { stop: () => events.push('stop') };
    engine.trackBusses.set('lead', {});
    engine.activeVoices.push({});
    engine.silence();
    assert.deepEqual(events, ['stop', 'disconnect', 'close', 'clear', [0xb3, 120, 0]]);
    assert.equal(engine.ctx, null);
    assert.equal(engine.state, null);
    assert.equal(engine.pendingState, null);
    assert.equal(engine.activeVoices.length, 0);
    assert.equal(engine.trackBusses.size, 0);
  });

  it('stops the current vocal loop on pause while keeping the take for playback', () => {
    const engine = new StudioAudioEngine();
    const tracks = { vocals: { name: 'vocals', role: 'vocals', notes: [] } };
    const take = { duration: 8 };
    const stops = [];
    engine.updateState({ playing: true, tracks });
    engine.vocalBuffer = take;
    engine.activeVocalSource = { stop: (...args) => stops.push(args) };
    engine.updateState({ playing: true, tracks });
    assert.deepEqual(stops, []);
    engine.updateState({ playing: false, tracks });
    engine.updateState({ playing: false, tracks });
    assert.deepEqual(stops, [[]]);
    assert.equal(engine.activeVocalSource, null);
    assert.equal(engine.vocalBuffer, take);

    engine.updateState({ playing: true, tracks });
    engine.activeVocalSource = { stop: (...args) => stops.push(args) };
    engine.stopScheduler();
    assert.equal(stops.length, 2);
    assert.equal(engine.vocalBuffer, take);
    engine.clearVocalAudio();
    assert.equal(engine.vocalBuffer, null);
  });

  it('rejects very short fragments while accepting quiet commands', async () => {
    const { hasSustainedInput } = await import('../public/ears.js');
    const quiet = Array(30).fill({ rms: 0.001, ms: 32 });
    const short = Array(4).fill({ rms: 0.2, ms: 32 });
    assert.equal(hasSustainedInput([...quiet, ...short, ...quiet]), false);
    assert.equal(hasSustainedInput([...quiet, ...Array(7).fill({ rms: 0.009, ms: 32 })]), true);
  });

  it('ducks the local mix once per phrase and restores its original level', () => {
    const engine = new StudioAudioEngine();
    const targets = [];
    engine.ctx = { currentTime: 1 };
    engine.masterGain = { gain: {
      value: 0.5, cancelScheduledValues() {},
      setTargetAtTime(value) { targets.push(value); this.value = value; },
    } };
    engine.ducking = false;
    for (const speaking of [false, true, true, false, false]) engine.setSpeechDucking(speaking);
    assert.deepEqual(targets, [0.14, 0.5]);
  });

  it('schedules both MIDI messages on the original device at the exact swung note time', () => {
    const engine = new StudioAudioEngine();
    engine.ctx = { currentTime: 1 };
    const note = { midi: 0, startBeat: 0.125, durationBeats: 0.25, velocity: 1 };
    engine.state = { tracks: { lead: { midiChannel: 3, notes: [note] } } };
    engine._triggerSynth = () => {};
    const sent = [];
    engine.selectedMidiOutput = { send: (data, time) => sent.push({ data, time }) };
    const before = performance.now();
    engine._scheduleBeat(0, 1.1, 120);
    const after = performance.now();
    engine.selectMidiOutput(null);

    assert.deepEqual(sent.map((m) => m.data), [[0x92, 0, 127], [0x82, 0, 0]]);
    // 100 ms lookahead + 1/8 beat at 120 BPM.
    assert.ok(sent[0].time >= before + 162.5 && sent[0].time <= after + 162.5 + 0.001);
    assert.ok(Math.abs(sent[1].time - sent[0].time - 125) < 0.001);
  });

  it('changes tempo in one undo step without regenerating hand-edited tracks', () => {
    const session = new StudioSession();
    session.sessionControl({ playing: false });
    session.ensureTrack('edited', { role: 'harmony', inst: 'organ' });
    session.editTrackNotes({ track: 'edited', notes: [{ midi: 60, startBeat: 0.113, durationBeats: 0.55, velocity: 0.62 }] });
    const original = session.captureMusicalState();
    const undo = session.getHistorySummary().undoCount;
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.tempoKeepsNotes, true);
    executeDawTool(session, 'session_control', { bpm: 156 });
    assert.equal(session.state.bpm, 156);
    assert.equal(session.state.playing, false);
    assert.equal(session.getHistorySummary().undoCount, undo + 1);
    const [first] = original.tracks.edited.notes;
    const [changed] = session.state.tracks.edited.notes;
    assert.notEqual(first.dur, changed.dur);
    assert.deepEqual(session.state.tracks.edited.notes, [{ ...first, dur: changed.dur }]);
    session.undo();
    assert.deepEqual(session.captureMusicalState(), original);
  });

  it('#11: exports valid Standard MIDI File (Format 1) preserving tracks, tempo, and drum channel 10', () => {
    const session = new StudioSession();
    session.loadPreset('disco-d-minor');

    const midi = exportSessionToMidi(session.state, { loops: 2 });
    assert.ok(Buffer.isBuffer(midi));
    // Verify MThd header
    assert.equal(midi.subarray(0, 4).toString('ascii'), 'MThd');
    assert.equal(midi.readUInt32BE(4), 6);
    assert.equal(midi.readUInt16BE(8), 1, 'Format 1 multi-track MIDI');
    const trackCount = midi.readUInt16BE(10);
    assert.equal(trackCount, 5, '1 tempo meta track + 4 musical tracks (harmony, bass, drums, arp)');
    assert.equal(midi.readUInt16BE(12), 480, '480 PPQN resolution');

    // Walk every MTrk chunk and confirm exact byte structure & End-Of-Track marker
    let offset = 14;
    let sawTempoMeta = false;
    let sawDrumChannelNoteOn = false;
    for (let t = 0; t < trackCount; t++) {
      assert.equal(midi.subarray(offset, offset + 4).toString('ascii'), 'MTrk');
      const chunkLen = midi.readUInt32BE(offset + 4);
      const body = midi.subarray(offset + 8, offset + 8 + chunkLen);
      // Must end with End of Track meta event FF 2F 00
      assert.deepEqual(Array.from(body.subarray(-3)), [0xff, 0x2f, 0x00]);
      if (t === 0 && body.includes(Buffer.from([0xff, 0x51, 0x03]))) {
        sawTempoMeta = true;
      }
      if (body.includes(0x99)) {
        sawDrumChannelNoteOn = true; // Channel 10 (index 9) Note On = 0x99
      }
      offset += 8 + chunkLen;
    }
    assert.equal(offset, midi.length, 'MIDI chunk sizes should match exact buffer length');
    assert.equal(sawTempoMeta, true, 'Track 0 must include Set Tempo meta event');
    assert.equal(sawDrumChannelNoteOn, true, 'Drum track must use MIDI channel 10 (0x99)');

    // Also verify session_export MCP tool emits export_request
    let emitted = null;
    session.on('export_request', (p) => {
      emitted = p;
    });
    const exp = executeDawTool(session, 'session_export', { format: 'all', loops: 2 });
    assert.equal(exp.ok, true);
    assert.equal(emitted.format, 'all');
    assert.equal(emitted.loops, 2);
  });

  it('#11: offline rendering never steals earlier notes while scheduling a long stem', () => {
    const renderer = new StudioAudioEngine();
    renderer.ctx = { currentTime: 0, startRendering() {} };
    const stops = [];
    const out = { gain: { cancelScheduledValues() {}, setTargetAtTime() {} } };
    for (let i = 0; i < 64; i++) {
      renderer._registerVoice('lead', i + 0.5, out, [(time) => stops.push(time)]);
    }
    assert.deepEqual(stops, []);
    assert.equal(renderer.activeVoices.length, 0);
  });

  it('#11: encodes valid 16-bit stereo RIFF/WAVE and valid uncompressed PKZIP stem archives', () => {
    const fakeBuf = {
      numberOfChannels: 2,
      sampleRate: 44100,
      length: 256,
      getChannelData: () => new Float32Array(256).fill(0.25),
    };
    const wav = encodeAudioBufferToWav(fakeBuf);
    assert.equal(Buffer.from(wav.subarray(0, 4)).toString('ascii'), 'RIFF');
    assert.equal(Buffer.from(wav.subarray(8, 12)).toString('ascii'), 'WAVE');
    assert.equal(wav.length, 44 + 256 * 2 * 2);

    const zip = createZipArchive([
      { name: 'harmony.wav', data: wav },
      { name: 'drums.wav', data: wav },
    ]);
    // Local file header PK\x03\x04 and End of Central Directory PK\x05\x06
    assert.equal(zip[0], 0x50);
    assert.equal(zip[1], 0x4b);
    assert.equal(zip[2], 0x03);
    assert.equal(zip[3], 0x04);
    assert.equal(zip[zip.length - 22], 0x50);
    assert.equal(zip[zip.length - 21], 0x4b);
    assert.equal(zip[zip.length - 20], 0x05);
    assert.equal(zip[zip.length - 19], 0x06);
  });

  it('#11: MIDI, WAV and stem selection follows mixer solos and mutes', () => {
    const session = new StudioSession();
    session.loadPreset('disco-d-minor');
    const names = () => audibleTracks(session.state).map((track) => track.name).sort();
    const midi = (opts) => exportSessionToMidi(session.state, opts);
    session.setPatch({ track: 'bass', solo: true });
    assert.deepEqual(names(), ['bass']);
    assert.equal(midi().readUInt16BE(10), 2); // tempo plus bass
    assert.ok(midi().includes('bass ('));
    assert.equal(midi().includes('drums ('), false);
    session.setPatch({ track: 'arp', solo: true });
    assert.deepEqual(names(), ['arp', 'bass']);
    session.setPatch({ track: 'bass', muted: true });
    assert.deepEqual(names(), ['arp']);
    assert.equal(midi().includes('bass ('), false);
    assert.equal(midi({ includeMuted: true }).readUInt16BE(10), 5);
  });

  it('#13: syncs Piano Roll note edits back to StudioSession with full Undo support', () => {
    const session = new StudioSession();
    session.transcribeVocalMelody({
      notes: [
        { note: 'D5', startBeat: 0, durationBeats: 1 },
        { note: 'F5', startBeat: 1, durationBeats: 1 },
      ],
    });
    assert.equal(session.state.tracks.topLine.notes.length, 2);

    const edited = structuredClone(session.state.tracks.topLine.notes);
    edited[0].midi += 2; // shift D5 -> E5
    edited[0].durationBeats = 2;
    edited[0].startBeat = 0.1234;
    edited.pop(); // delete second note

    const res = executeDawTool(session, 'compose_edit_notes', { track: 'topLine', notes: edited });
    assert.equal(res.ok, true);
    assert.equal(session.state.tracks.topLine.notes.length, 1);
    assert.equal(session.state.tracks.topLine.notes[0].midi, 76);
    const note = session.state.tracks.topLine.notes[0];
    assert.equal(note.note, 'E5');
    assert.equal(note.hz, 659.3);
    assert.equal(note.beat, '1/2');
    assert.equal(note.dur, '0.98s (984ms)');
    assert.equal(note.startBeat, 0.1234);

    // Undo restores the 2 original notes
    session.undo();
    assert.equal(session.state.tracks.topLine.notes.length, 2);
    assert.equal(session.state.tracks.topLine.notes[0].hz, 587.3);
  });

  it('#4: schedules the boundary itself at the new tempo and loop length', () => {
    const engine = new StudioAudioEngine();
    engine.ctx = { currentTime: 0 };
    const tracks = { lead: { notes: [{ midi: 60, startBeat: 0 }] } };
    engine.updateState({ playing: true, bpm: 120, bars: 4, tracks });
    engine.currentStep = 15;
    engine.scheduleAheadSec = 0.4;
    engine.updateState({ playing: true, bpm: 60, bars: 1, tracks });
    const scheduled = [];
    engine._scheduleBeat = (beat, time, bpm) => scheduled.push([beat, time, bpm]);
    engine._schedulerTick();
    assert.deepEqual(scheduled, [
      [3.75, 0, 120],
      [0, 0.125, 60],
      [0.25, 0.375, 60],
    ]);
    assert.equal(engine.currentStep, 2);
    assert.equal(engine.nextStepTime, 0.625);
  });

  it('#14: supports all starter presets, portable .helium.json export/import, and disk auto-save restore', () => {
    const presets = listStarterPresets();
    assert.equal(new Set(presets.map(p => p.id)).size, presets.length);
    for (const id of ['disco-d-minor', 'french-house', 'midnight-synthwave', 'funk-pocket', 'lofi-chill']) {
      assert.ok(presets.some(p => p.id === id), `Missing preset ${id}`);
    }

    const session = new StudioSession();
    for (const p of presets) {
      const r = session.loadPreset(p.id);
      assert.equal(r.ok, true, `Preset ${p.id} should load cleanly`);
      assert.ok(Object.keys(session.state.tracks).length >= 3);
    }

    // Save take + auto-save to temp file + restore in fresh StudioSession
    session.loadPreset('french-house');
    session.saveTake({ name: 'House Hook' });
    const tmpFile = path.join(os.tmpdir(), `helium-test-${Date.now()}.helium.json`);
    try {
      session.enableAutoSave(tmpFile);
      assert.equal(session.saveAutoSaveNow(), true);
      assert.ok(fs.existsSync(tmpFile));

      const restoredSession = new StudioSession();
      assert.equal(restoredSession.restoreAutoSave(tmpFile), true);
      assert.equal(restoredSession.state.session, 'A minor');
      assert.equal(restoredSession.state.bpm, 124);
      assert.equal(restoredSession.state.style, 'house');
      assert.equal(restoredSession.listTakes().length, 1);
      assert.equal(restoredSession.listTakes()[0].name, 'House Hook');
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  it('loads an eight-bar techno starter with four kicks per bar', () => {
    const session = new StudioSession();
    assert.equal(session.loadPreset('afterhours-techno').ok, true);
    const { bpm, bars, tracks, style } = session.state;
    assert.equal(bpm, 128);
    assert.equal(bars, 8);
    assert.equal(style, 'techno');
    assert.equal(tracks.drums.fx.drumKit, '909');
    assert.equal(tracks.drums.notes.filter(n => n.midi === 36).length, 32);
    assert.equal(tracks.bass.inst, 'acid_bass');
    assert.equal(tracks.harmony.inst, 'juno_pad');
    assert.equal(tracks.sequence.notes.length, 128);
    assert.ok(Object.values(tracks).every(t => t.notes.every(n => n.startBeat >= 0 && n.startBeat < 32)));
    session.undo();
    assert.equal(Object.keys(session.state.tracks).length, 0);
  });

  it('#4: quantizes interior pitch, timing, length and velocity edits while keeping mixer changes live', () => {
    for (const edit of [{ midi: 67 }, { startBeat: 1.25 }, { durationBeats: 2 }, { velocity: 0.4 }]) {
      const engine = new StudioAudioEngine();
      engine.ctx = { currentTime: 0 };
      const notes = [60, 62, 64].map((midi, startBeat) => ({ midi, startBeat, durationBeats: 1, velocity: 0.8 }));
      engine.updateState({ playing: true, tracks: { lead: { notes, gain: 1 } } });
      const next = structuredClone(engine.state);
      Object.assign(next.tracks.lead.notes[1], edit);
      next.tracks.lead.gain = 0.5;
      engine.updateState(next);
      assert.equal(engine.pendingState, next);
      assert.equal(engine.state.tracks.lead.gain, 0.5);
      assert.notDeepEqual(engine.state.tracks.lead.notes[1], next.tracks.lead.notes[1]);
      engine._commitPendingState();
      assert.deepEqual(engine.state.tracks.lead.notes[1], next.tracks.lead.notes[1]);
    }
  });

  it('#4 & #5: queues arrangement changes to bar boundary while applying mixer/FX edits instantly', () => {
    const qEvents = [];
    const engine = new StudioAudioEngine({
      onQuantizeState: (e) => qEvents.push(e),
    });
    engine.setQuantization('bar');
    // Mock minimal active AudioContext presence so quantization activates
    engine.ctx = { currentTime: 1.0 };

    const s1 = new StudioSession();
    s1.loadPreset('disco-d-minor');
    engine.updateState(s1.getSnapshot());
    assert.equal(engine.pendingState, null);

    // Live mixer mute edit (same arrangement) -> applies immediately, never queued!
    s1.setPatch({ track: 'arp', muted: true, gain: 0.4 });
    engine.updateState(s1.getSnapshot());
    assert.equal(engine.pendingState, null);
    assert.equal(engine.state.tracks.arp.muted, true);
    assert.equal(engine.state.tracks.arp.gain, 0.4);

    // Chord progression swap -> queued into pendingState until next bar boundary!
    s1.setProgression({
      chords: [
        { chord: 'Am9', bars: 2 },
        { chord: 'Dm9', bars: 2 },
      ],
    });
    engine.updateState(s1.getSnapshot());
    assert.ok(engine.pendingState !== null, 'Progression change should queue in bar quantization mode');
    assert.equal(qEvents[qEvents.length - 1].pending, true);

    // Commit at bar boundary
    assert.equal(engine._isQuantizeBoundary(16, 64), true);
    assert.equal(engine._isQuantizeBoundary(5, 64), false);
    engine._commitPendingState();
    assert.equal(engine.pendingState, null);
    assert.equal(engine.state.progression[0].chord, 'Am9');

    // Playback position maps step -> active chord index accurately for Live Chord Strip (#13)
    assert.equal(engine.getPlaybackPosition(0).activeChordIndex, 0);
    assert.equal(engine.getPlaybackPosition(32).activeChordIndex, 1);

    // Voice stealing (#5): enforces maxTrackVoices cap by cleanly stealing oldest voice
    let stolenCount = 0;
    engine.maxTrackVoices = 3;
    const makeFakeVoice = () => ({
      gain: { cancelScheduledValues() {}, setTargetAtTime() {} },
    });
    for (let i = 0; i < 5; i++) {
      engine._registerVoice('arp', 10.0 + i, makeFakeVoice(), [
        () => {
          stolenCount++;
        },
      ]);
    }
    assert.equal(engine.activeVoices.length, 3);
    assert.equal(stolenCount, 2, 'Oldest voices should be stolen cleanly once track cap is reached');
  });

  it('loads an editable hip hop groove without losing the previous song', () => {
    const session = new StudioSession();
    session.generateHarmony();
    const piano = structuredClone(session.state.tracks.harmony);
    session.saveTake({ name: 'Piano' });
    assert.equal(session.loadPreset('electric-hip-hop').ok, true);
    const { style, bpm, tracks, bars } = session.state;
    assert.equal(style, 'hip-hop');
    assert.equal(bpm, 94);
    assert.equal(tracks.drums.fx.drumKit, '909');
    assert.ok(tracks.drums.notes.some(n => n.midi === 36 && n.startBeat % 1 > 0.2));
    assert.ok(tracks.drums.notes.some(n => n.midi === 39));
    assert.equal(tracks.bass.inst, 'synth_bass');
    assert.equal(tracks.harmony.inst, 'fm_rhodes');
    for (const track of Object.values(tracks)) {
      assert.ok(track.notes.length > 0);
      assert.ok(track.notes.every(n => n.startBeat >= 0 && n.startBeat < bars * 4 && n.durationBeats > 0));
    }
    session.restoreTake({ name: 'Piano' });
    assert.deepEqual(session.state.tracks.harmony, piano);
  });

  it('#14: a rejected project leaves music, takes, undo and redo intact', () => {
    const session = new StudioSession();
    session.loadPreset('french-house');
    session.saveTake({ name: 'Original' });
    session.sessionControl({ bpm: 115 });
    session.undo();
    const original = session.captureMusicalState();
    const history = session.getHistorySummary();
    const project = new StudioSession().exportProjectJson();
    const take = { name: 'Take', state: project.musicalState };
    let updates = 0;
    session.on('state', () => updates++);
    for (const bad of [
      { musicalState: 'not a session' },
      { musicalState: { tracks: { lead: null } } },
      { musicalState: { tracks: { lead: { name: 'lead', notes: [null] } } } },
      { ...project, version: 2 },
      { ...project, takes: [take, { ...take, name: 123 }] },
      { ...project, takes: [take, { ...take, name: 'TAKE' }] },
      { ...project, takes: [{ ...take, state: { tracks: [] } }] },
    ]) {
      assert.equal(session.importProjectJson(bad).ok, false);
      assert.deepEqual(session.captureMusicalState(), original);
      assert.deepEqual(session.getHistorySummary(), history);
    }
    assert.equal(updates, 0);
  });
});
