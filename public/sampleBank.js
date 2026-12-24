// Individual, fixed-length recording slots. See samples/README.md for source credits.
const drums = {
  36: [[0, 1], [2, 3], [4, 5]],
  38: [[6, 7], [8, 9], [10, 11]],
  39: [[12], [13], [14]],
  42: [[15, 16], [17, 18], [19, 20]],
  45: [[21], [22]],
  46: [[23, 24], [25, 26]],
  48: [[27], [28]],
};

export const banks = {
  drums: { seconds: 1.6, count: 29 },
  piano: { seconds: 3.8, roots: [30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96], layers: 2 },
  guitar: { seconds: 3, roots: [40, 43, 48, 52, 55, 60, 64, 67, 72, 76, 79, 84] },
  upright: { seconds: 2.8, roots: [28, 31, 34, 36, 38, 40, 42, 45, 49, 52, 56, 59], takes: 2 },
  strings: { seconds: 4.8, roots: [36, 40, 43, 47, 50, 53, 57, 60, 64, 66, 69, 72, 76, 79, 83, 86] },
};

const patches = new Map([
  ['disco_piano', 'piano'], ['grand_piano', 'piano'], ['nylon_guitar', 'guitar'],
  ['disco_strings', 'strings'], ['studio_strings', 'strings'],
  ['upright_bass', 'upright'],
]);

export function slotCount(spec) {
  return spec.count ?? spec.roots.length * (spec.layers ?? 1) * (spec.takes ?? 1);
}

export function sampleRegion(bank, key, velocity, turn = 0) {
  const spec = banks[bank];
  if (!spec || !Number.isFinite(key)) return null;
  let root = key;
  let index;
  if (bank === 'drums') {
    const levels = drums[key];
    if (!levels) return null;
    const takes = levels[Math.min(levels.length - 1, Math.floor(velocity * levels.length))];
    index = takes[turn % takes.length];
  } else {
    const keys = spec.roots;
    root = keys.reduce((a, b) => Math.abs(key - b) < Math.abs(key - a) ? b : a);
    const layer = Number(spec.layers === 2 && velocity >= 0.63);
    const takes = spec.takes ?? 1;
    index = (keys.indexOf(root) * (spec.layers ?? 1) + layer) * takes + turn % takes;
  }
  return { offset: index * spec.seconds, rate: 2 ** ((key - root) / 12), seconds: spec.seconds - 0.01 };
}

// AudioBuffers are reusable in both live and offline contexts. Share downloads
// across simultaneous exports but allow a failed bank to load on a later try.
const decoded = new Map();
export async function loadSamples(ctx, report = console.warn) {
  const buffers = new Map();
  if (!ctx?.decodeAudioData) return buffers;
  await Promise.all(Object.entries(banks).map(async ([name, spec]) => {
    if (!decoded.has(name)) {
      const pending = (async () => {
        const response = await fetch(new URL('./samples/' + name + '.flac', import.meta.url), {
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        const slots = slotCount(spec);
        if (Math.abs(buffer.duration - slots * spec.seconds) > 0.01) throw new Error('Incomplete bank');
        return buffer;
      })();
      decoded.set(name, pending);
    }
    const pending = decoded.get(name);
    try {
      buffers.set(name, await pending);
    } catch (err) {
      if (decoded.get(name) === pending) decoded.delete(name);
      report(name + ' samples unavailable. Using synth fallback. ' + err.message);
    }
  }));
  return buffers;
}

export function playRecording(engine, track, key, velocity, time, duration, bus) {
  const percussion = track.role === 'drums' || track.inst === 'disco_drums';
  const bank = percussion ? 'drums' : patches.get(track.inst);
  const buffer = engine.samples.get(bank);
  if (!buffer || (percussion && engine.customDrumSamples.has(key))) return false;
  const turnKey = bank + ':' + key;
  const turn = engine.sampleTurns.get(turnKey) || 0;
  const region = sampleRegion(bank, key, velocity, turn);
  if (!region) return false;
  if (percussion || banks[bank].takes) engine.sampleTurns.set(turnKey, turn + 1);

  const ctx = engine.ctx;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = region.rate;
  const amp = ctx.createGain();
  const fx = track.fx || {};
  const electronicKick = percussion && key === 36 && ['707', '909'].includes(fx.drumKit);
  const level = percussion ? (electronicKick ? 0.25 : key === 36 ? 0.95 : key === 42 || key === 46 ? 0.33 : 0.62)
    : bank === 'strings' ? 0.28 : bank === 'upright' ? 0.62 : 0.39;
  const peak = level * velocity;
  if (percussion) {
    src.connect(amp);
    amp.gain.setValueAtTime(peak, time);
  } else {
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = Math.min(ctx.sampleRate / 2, Math.max(100, fx.filterCutoff ?? 8500));
    tone.Q.value = Math.min(8, Math.max(0, fx.resonance ?? 0.7));
    src.connect(tone);
    tone.connect(amp);
    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + Math.min(duration / 2, fx.attack ?? 0.004));
  }
  amp.connect(bus.input);
  const end = time + region.seconds / region.rate;
  const stop = percussion ? end : Math.min(end, time + duration + Math.max(0.06, fx.release ?? 0.3));
  if (!percussion) {
    amp.gain.setValueAtTime(peak, Math.min(time + duration, stop - 0.01));
    amp.gain.exponentialRampToValueAtTime(0.0001, stop);
  }
  src.start(time, region.offset, region.seconds);
  src.stop(stop);
  engine._registerVoice(track.name, stop, amp, [(at) => src.stop(Math.min(stop, at))]);
  // The acoustic attack sits on top of the existing electronic kick body.
  return !electronicKick;
}
