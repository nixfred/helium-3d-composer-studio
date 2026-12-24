import { it } from 'node:test';
import assert from 'node:assert/strict';
import { renderInWindows } from '../public/wavExporter.js';
import { StudioAudioEngine } from '../public/audioEngine.js';

it('schedules long renders chronologically with lookahead in one continuous context', async () => {
  const seen = [];
  let calls = 0, boundary, now = 0, finish;
  const ctx = {
    suspend(time) {
      assert(time > now && time < 4.6);
      boundary = time;
      return Promise.resolve();
    },
    startRendering() {
      calls++;
      assert.equal(seen.length, 22);
      now = boundary;
      return new Promise(resolve => { finish = resolve; });
    },
    resume() {
      if (seen.length === 90) finish('complete');
      now = boundary;
    },
  };
  const events = Array.from({ length: 90 }, (_, i) => ({
    time: i / 20,
    schedule() {
      assert(i / 20 >= now);
      seen.push(i);
    },
  })).reverse();
  assert.equal(await renderInWindows(ctx, events, 4.6), 'complete');
  assert.equal(calls, 1);
  assert.deepEqual(seen, Array.from({ length: 90 }, (_, i) => i));
});

it('handles contexts without suspend and propagates a rendering failure', async () => {
  let count = 0;
  const events = Array.from({ length: 100 }, (_, time) => ({ time, schedule() { count++; } }));
  await renderInWindows({ startRendering: async () => 'complete' }, events, 100);
  assert.equal(count, 100);
  await assert.rejects(renderInWindows({
    suspend: () => new Promise(() => {}), resume() {},
    startRendering: async () => { throw new Error('render failed'); },
  }, events, 100), /render failed/);
});

it('reuses frozen offline faders without suppressing live mixer updates', () => {
  const engine = new StudioAudioEngine();
  const track = { name: 'keys' };
  const bus = {};
  engine.trackBusses.set(track.name, bus);
  let updates = 0;
  engine._updateTrackBusParams = () => updates++;
  engine.ctx = { createGain() {}, startRendering() {} };
  assert.equal(engine._getOrCreateTrackBus(track), bus);
  assert.equal(updates, 0);
  delete engine.ctx.startRendering;
  engine._getOrCreateTrackBus(track);
  assert.equal(updates, 1);
});
