import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateDrumNotes,
  generateHarmonyNotes,
  getGrooveTemplate,
} from '../server/musicTheory.mjs';
import { StudioSession } from '../server/session.mjs';
import { StudioAudioEngine } from '../public/audioEngine.js';
import { executeDawTool } from '../server/mcp.mjs';

describe('Issues #6, #7, #9, #10: Humanization, Multi-Section Song Arrangement, Synth FX & Vocals', () => {
  it('#7: applies style-specific groove templates, swing, ghost snares, and bar-4 turnaround drum fills', () => {
    const funkTpl = getGrooveTemplate('funk');
    const technoTpl = getGrooveTemplate('techno');
    assert.ok(funkTpl.swing > technoTpl.swing, 'Funk should have more default swing than techno');

    const straightDrums = generateDrumNotes(4, 122, 'disco', { swing: 0, humanize: 0, drumFill: false });
    const swungDrums = generateDrumNotes(4, 122, 'funk', { swing: 0.5, humanize: 0.6, drumFill: true });

    // Swung/humanized notes should contain non-zero timingOffsetMs and subtle micro-offsets
    const swungOffsets = swungDrums.filter((n) => Math.abs(n.timingOffsetMs) > 2);
    assert.ok(swungOffsets.length > 10, 'Expected humanized notes to have non-zero micro-timing offsets');

    // Straight zero-humanize notes should have 0 timing offset
    assert.ok(straightDrums.every((n) => n.timingOffsetMs === 0));

    // Ghost snares (soft velocity < 0.45 on snare MIDI 38) present in funk
    const ghosts = swungDrums.filter((n) => n.midi === 38 && n.velocity < 0.45);
    assert.ok(ghosts.length >= 2, 'Expected funk ghost snare hits');

    // Bar 4 turnaround fill includes toms (MIDI 45/48) near beat 15+
    const fillToms = swungDrums.filter((n) => (n.midi === 45 || n.midi === 48) && n.startBeat >= 14.5);
    assert.ok(fillToms.length >= 2, 'Expected 4th-bar turnaround drum fill toms');

    // Harmony notes also respond to swing parameter
    const straightChords = generateHarmonyNotes([{ chord: 'Dm7', bars: 2 }], 2, 120, 'funk', 'close', {
      swing: 0,
      humanize: 0,
    });
    const swungChords = generateHarmonyNotes([{ chord: 'Dm7', bars: 2 }], 2, 120, 'funk', 'close', {
      swing: 0.6,
      humanize: 0.5,
    });
    assert.notDeepEqual(
      straightChords.map((n) => n.startBeat),
      swungChords.map((n) => n.startBeat),
    );
  });

  it('#7: exposes swing, humanize, and drumFill via MCP tools', () => {
    const session = new StudioSession();
    executeDawTool(session, 'compose_set_style', { style: 'funk', swing: 0.42, humanize: 0.55, drumFill: true });
    assert.equal(session.state.swing, 0.42);
    assert.equal(session.state.humanize, 0.55);
    assert.equal(session.state.drumFill, true);

    executeDawTool(session, 'session_control', { swing: 0.1, humanize: 0.15, drumFill: false });
    assert.equal(session.state.swing, 0.1);
    assert.equal(session.state.drumFill, false);
  });

  it('#6: advances through repeated names, including consecutive sections and loop wrap', () => {
    const session = new StudioSession();
    const sequence = ['Verse', 'Verse', 'Chorus', 'Verse', 'Outro'];
    session.setArrangement({ sequence });
    session.sessionControl({ playing: true });
    const history = session.undoStack.length;
    const engine = new StudioAudioEngine({
      onSectionAdvance(name, arrangementIndex) {
        session.switchSection({ name, arrangementIndex, recordHistory: false });
      },
    });
    engine.ctx = { currentTime: 0 };
    for (let i = 0; i < sequence.length; i++) {
      assert.equal(session.state.activeSection, sequence[i]);
      assert.equal(session.state.arrangementIndex, i);
      engine.updateState(structuredClone(session.getSnapshot()));
      engine.currentStep = session.state.bars * 16 - 1;
      engine.nextStepTime = 0.08;
      engine._schedulerTick();
    }
    assert.equal(session.state.arrangementIndex, 0);
    assert.equal(session.undoStack.length, history);
    session.switchSection({ name: 'Verse', arrangementIndex: 3 });
    const restored = new StudioSession();
    restored.importProjectJson(session.exportProjectJson());
    assert.equal(restored.state.arrangementIndex, 3);
  });

  it('#6: creates, duplicates, mutates, sequences, and switches multi-section song arrangements', () => {
    const session = new StudioSession();
    executeDawTool(session, 'compose_generate_harmony', { instrument: 'disco_piano' });
    executeDawTool(session, 'compose_generate_bassline', { instrument: 'disco_bass' });
    executeDawTool(session, 'compose_generate_drums', { style: 'disco' });

    // Create 8-bar Breakdown without drums or bass
    const brk = executeDawTool(session, 'compose_create_section', {
      name: 'Breakdown',
      bars: 8,
      mutedTracks: ['drums', 'bass'],
      visualPalette: 'purple_blue',
      energy: 0.45,
    });
    assert.equal(brk.ok, true);
    assert.equal(session.state.activeSection, 'Breakdown');
    assert.equal(session.state.bars, 8);
    assert.equal(session.state.tracks.drums.muted, true);
    assert.equal(session.state.tracks.bass.muted, true);
    assert.equal(session.state.tracks.harmony.muted, false);

    // Create Chorus copying Main with all tracks unmuted
    executeDawTool(session, 'compose_create_section', {
      name: 'Chorus',
      copyFrom: 'Main',
      bars: 4,
      mutedTracks: [],
      visualPalette: 'disco_gold',
      energy: 1.0,
    });
    assert.equal(session.state.activeSection, 'Chorus');
    assert.equal(session.state.tracks.drums.muted, false);
    assert.equal(session.state.tracks.bass.muted, false);

    // Sequence full arrangement
    const arr = executeDawTool(session, 'compose_set_arrangement', {
      sequence: ['Main', 'Breakdown', 'Chorus'],
      playMode: 'arrangement',
    });
    assert.equal(arr.ok, true);
    assert.deepEqual(session.state.arrangement, ['Main', 'Breakdown', 'Chorus']);
    assert.equal(session.state.playMode, 'arrangement');

    // Switch back to Breakdown
    executeDawTool(session, 'compose_switch_section', { name: 'Breakdown', playMode: 'loop' });
    assert.equal(session.state.activeSection, 'Breakdown');
    assert.equal(session.state.playMode, 'loop');
    assert.equal(session.state.tracks.drums.muted, true);
  });

  it('#9: preserves a loaded drum on decode failure and resets one pad at a time', async () => {
    const { StudioAudioEngine } = await import('../public/audioEngine.js');
    const engine = new StudioAudioEngine();
    engine.ctx = {
      async decodeAudioData(data) {
        if (!data.byteLength) throw new Error('invalid audio');
        return { duration: 0.5 };
      },
    };
    await engine.loadDrumSample(36, new ArrayBuffer(8));
    await engine.loadDrumSample(38, new ArrayBuffer(8));
    const kick = engine.customDrumSamples.get(36);
    await assert.rejects(engine.loadDrumSample(36, new ArrayBuffer(0)), /invalid audio/);
    assert.equal(engine.customDrumSamples.get(36), kick);
    await engine.loadDrumSample(36, null);
    assert.equal(engine.customDrumSamples.has(36), false);
    assert.ok(engine.customDrumSamples.has(38));
  });

  it('#9 & #10: supports upgraded synth patches, sidechain/EQ/909 kits, and vocal audio track FX control', () => {
    const session = new StudioSession();
    executeDawTool(session, 'compose_generate_harmony', { instrument: 'fm_rhodes' });
    executeDawTool(session, 'compose_generate_bassline', { instrument: 'slap_bass' });
    executeDawTool(session, 'compose_generate_drums', { style: 'house', drumKit: '909' });

    assert.equal(session.state.tracks.harmony.inst, 'fm_rhodes');
    assert.equal(session.state.tracks.bass.inst, 'slap_bass');
    assert.equal(session.state.tracks.drums.fx.drumKit, '909');

    // Sidechain pumping + 3-band EQ + Juno pad via compose_set_patch
    const p = executeDawTool(session, 'compose_set_patch', {
      track: 'harmony',
      instrument: 'juno_pad',
      solo: true,
      fx: { sidechain: 0.8, eqLow: -2, eqMid: 1, eqHigh: 3, chorus: 0.7 },
    });
    assert.equal(p.ok, true);
    assert.equal(session.state.tracks.harmony.inst, 'juno_pad');
    assert.equal(session.state.tracks.harmony.solo, true);
    assert.equal(session.state.tracks.harmony.fx.sidechain, 0.8);
    assert.equal(session.state.tracks.harmony.fx.eqHigh, 3);

    // Vocal audio take registration + voice-controlled vocal FX rack (#10)
    const v = executeDawTool(session, 'vocals_register_take', { bars: 4, latencyCompMs: 42 });
    assert.equal(v.ok, true);
    assert.equal(session.state.tracks.vocals.role, 'vocals');

    executeDawTool(session, 'compose_set_patch', {
      track: 'vocals',
      gain: 0.95,
      fx: { reverb: 0.65, delay: 0.38 },
    });
    assert.equal(session.state.tracks.vocals.gain, 0.95);
    assert.equal(session.state.tracks.vocals.fx.reverb, 0.65);

    // Clear vocal take
    executeDawTool(session, 'session_control', { clearTrack: 'vocals' });
    assert.equal(session.state.tracks.vocals, undefined);
  });
});
