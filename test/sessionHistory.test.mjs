import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { StudioSession } from '../server/session.mjs';
import { DAW_TOOLS, executeDawTool, handleMcpRequest } from '../server/mcp.mjs';

describe('Issue #12: Undo / Redo snapshot history and named takes', () => {
  it('records snapshots for every musical mutation and supports single & multi-step undo/redo without stopping playback', () => {
    const session = new StudioSession();
    assert.equal(session.state.playing, false);
    assert.equal(session.getHistorySummary().canUndo, false);

    // Step 1: Harmony
    session.generateHarmony({ instrument: 'disco_piano' });
    assert.equal(session.state.tracks.harmony.inst, 'disco_piano');
    assert.equal(session.getHistorySummary().undoCount, 1);

    // Step 2: Patch to organ
    session.setPatch({ track: 'harmony', instrument: 'organ' });
    assert.equal(session.state.tracks.harmony.inst, 'organ');

    // Step 3: Add bassline
    session.generateBassline({ instrument: 'disco_bass' });
    assert.ok(session.state.tracks.bass);

    // Step 4: Change progression & style
    session.setProgression({
      chords: [
        { chord: 'Am7', bars: 2 },
        { chord: 'Fmaj7', bars: 1 },
        { chord: 'G', bars: 1 },
      ],
      key: 'A minor',
    });
    assert.equal(session.state.session, 'A minor');
    assert.equal(session.getHistorySummary().undoCount, 4);

    // Undo 1 step -> progression reverts to D minor, bass still present, playback still running
    const u1 = session.undo({ steps: 1 });
    assert.equal(u1.ok, true);
    assert.equal(u1.steps, 1);
    assert.equal(session.state.session, 'D minor');
    assert.ok(session.state.tracks.bass);
    assert.equal(session.state.playing, true);
    assert.equal(session.getHistorySummary().redoCount, 1);

    // Undo 2 more steps ("go back two steps") -> removes bass and reverts organ back to disco_piano
    const u2 = session.undo({ steps: 2 });
    assert.equal(u2.ok, true);
    assert.equal(u2.steps, 2);
    assert.equal(session.state.tracks.bass, undefined);
    assert.equal(session.state.tracks.harmony.inst, 'disco_piano');
    assert.equal(session.state.playing, true);
    assert.equal(session.getHistorySummary().redoCount, 3);

    // Redo 2 steps -> brings organ and bass back cleanly
    const r1 = session.redo({ steps: 2 });
    assert.equal(r1.ok, true);
    assert.equal(session.state.tracks.harmony.inst, 'organ');
    assert.ok(session.state.tracks.bass);
    assert.equal(session.state.playing, true);

    // A new mutation clears the redo stack
    session.generateArp({ instrument: 'sparkle_arp' });
    assert.equal(session.getHistorySummary().canRedo, false);
    assert.equal(session.getHistorySummary().redoCount, 0);
  });

  it('restores the right take bank across project undo and redo only', () => {
    const session = new StudioSession();
    session.sessionControl({ bpm: 100 });
    session.saveTake({ name: 'Original' });
    const other = new StudioSession();
    other.sessionControl({ bpm: 135 });
    other.saveTake({ name: 'Imported' });
    session.importProjectJson(other.exportProjectJson());
    session.sessionControl({ bpm: 150 });
    session.saveTake({ name: 'Later' });
    const names = () => session.listTakes().map((take) => take.name);

    session.undo();
    assert.deepEqual(names(), ['Imported', 'Later']);
    session.undo();
    assert.deepEqual(names(), ['Original']);
    assert.equal(session.findTake('Original').state.bpm, 100);
    session.redo({ steps: 2 });
    assert.equal(session.state.bpm, 150);
    assert.deepEqual(names(), ['Imported', 'Later']);
    assert.equal(session.findTake('Imported').state.bpm, 135);
  });

  it('does not pollute undo history on pure transport play/pause toggles', () => {
    const session = new StudioSession();
    session.generateHarmony({ instrument: 'disco_piano' });
    assert.equal(session.getHistorySummary().undoCount, 1);

    session.sessionControl({ playing: false });
    session.sessionControl({ playing: true });
    assert.equal(session.getHistorySummary().undoCount, 1);

    // Musical sessionControl changes (BPM, clearAll) ARE undoable
    session.sessionControl({ bpm: 130 });
    assert.equal(session.state.bpm, 130);
    assert.equal(session.getHistorySummary().undoCount, 2);
    session.undo();
    assert.equal(session.state.bpm, 122);
  });

  it('keeps saved snapshots strictly immutable against later mutations', () => {
    const session = new StudioSession();
    session.generateHarmony({ instrument: 'organ' });
    session.saveTake({ name: 'Organ Version', description: 'Warm church organ chords' });

    // Mutate harmony heavily afterwards
    session.setPatch({ track: 'harmony', instrument: 'warm_pad', gain: 0.25, fx: { reverb: 0.9 } });
    session.sessionControl({ clearAll: true });
    assert.deepEqual(Object.keys(session.state.tracks), []);

    // Restore take -> exact original organ settings return untouched
    const restored = session.restoreTake({ name: 'go back to the organ version' });
    assert.equal(restored.ok, true);
    assert.equal(restored.restored, 'Organ Version');
    assert.equal(session.state.tracks.harmony.inst, 'organ');
    assert.notEqual(session.state.tracks.harmony.gain, 0.25);
    assert.equal(session.state.playing, true);

    // Restoring a take is itself undoable
    session.undo();
    assert.deepEqual(Object.keys(session.state.tracks), []);
  });

  it('supports auto-named takes and returns helpful error on missing take or empty stack', () => {
    const session = new StudioSession();
    assert.equal(session.undo().ok, false);
    assert.equal(session.redo().ok, false);

    const t1 = session.saveTake();
    assert.equal(t1.ok, true);
    assert.equal(t1.take.name, 'Take 1');

    const t2 = session.saveTake();
    assert.equal(t2.take.name, 'Take 2');

    const miss = session.restoreTake({ name: 'nonexistent techno drop' });
    assert.equal(miss.ok, false);
    assert.equal(miss.takes.length, 2);
  });

  it('skips existing take numbers after project restore without changing explicit overwrites', () => {
    const original = new StudioSession();
    original.sessionControl({ bpm: 88 });
    original.saveTake();
    original.saveTake({ name: 'TAKE 2' });

    const restored = new StudioSession();
    restored.importProjectJson(original.exportProjectJson());
    restored.sessionControl({ bpm: 142 });
    assert.equal(restored.saveTake({ name: '  ' }).take.name, 'Take 3');
    assert.equal(restored.listTakes().length, 3);
    assert.equal(restored.findTake('Take 1').state.bpm, 88);
    assert.equal(restored.findTake('Take 2').state.bpm, 88);

    restored.saveTake({ name: 'Take 1' });
    assert.equal(restored.findTake('Take 1').state.bpm, 142);
    assert.equal(restored.listTakes().length, 3);
  });

  it('exposes session_undo, session_redo, session_save_take, session_restore_take over MCP JSON-RPC', async () => {
    const toolNames = DAW_TOOLS.map((t) => t.name);
    for (const expected of ['session_undo', 'session_redo', 'session_save_take', 'session_restore_take']) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool ${expected}`);
    }

    const session = new StudioSession();
    const server = http.createServer((req, res) => handleMcpRequest(req, res, session));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    async function rpc(method, params = {}) {
      const resp = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      assert.equal(resp.status, 200);
      return resp.json();
    }

    try {
      const emptyUndo = await rpc('tools/call', { name: 'session_undo' });
      assert.equal(emptyUndo.result.isError, true);
      assert.equal(JSON.parse(emptyUndo.result.content[0].text).error, 'Nothing to undo.');

      const missing = await rpc('tools/call', {
        name: 'session_restore_take',
        arguments: { name: 'Missing' },
      });
      assert.equal(missing.result.isError, true);
      assert.match(JSON.parse(missing.result.content[0].text).error, /Missing/);
      const read = await rpc('tools/call', { name: 'session_get_state' });
      assert.equal(read.result.isError, false);

      // Compose harmony -> save take -> add drums -> undo -> redo -> restore take
      await rpc('tools/call', { name: 'compose_generate_harmony', arguments: { instrument: 'organ' } });
      const saveResp = await rpc('tools/call', {
        name: 'session_save_take',
        arguments: { name: 'Organ Groove' },
      });
      assert.equal(saveResp.result.isError, false);
      assert.equal(JSON.parse(saveResp.result.content[0].text).take.name, 'Organ Groove');

      await rpc('tools/call', { name: 'compose_generate_drums', arguments: { style: 'disco' } });
      assert.ok(session.state.tracks.drums);

      const undoResp = await rpc('tools/call', { name: 'session_undo', arguments: { steps: 1 } });
      assert.equal(JSON.parse(undoResp.result.content[0].text).ok, true);
      assert.equal(session.state.tracks.drums, undefined);

      const redoResp = await rpc('tools/call', { name: 'session_redo', arguments: { steps: 1 } });
      assert.equal(JSON.parse(redoResp.result.content[0].text).ok, true);
      assert.ok(session.state.tracks.drums);

      const restoreResp = await rpc('tools/call', {
        name: 'session_restore_take',
        arguments: { name: 'organ' },
      });
      assert.equal(JSON.parse(restoreResp.result.content[0].text).restored, 'Organ Groove');
      assert.equal(session.state.tracks.drums, undefined);

      const stateRes = executeDawTool(session, 'session_get_state', {});
      assert.equal(stateRes.history.takes.length, 1);
      assert.equal(stateRes.history.canUndo, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
