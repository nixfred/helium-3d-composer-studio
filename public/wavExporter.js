// Faster-than-realtime OfflineAudioContext Stereo WAV Mixdown + Individual Stems (.zip)
// + Standard MIDI (.mid) Export helper for Helium · 3D Composer Studio (#11)
import { StudioAudioEngine } from './audioEngine.js';
import { loadSamples } from './sampleBank.js';

export function encodeAudioBufferToWav(audioBuffer) {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels || 2);
  const sampleRate = audioBuffer.sampleRate || 44100;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2; // 16-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(audioBuffer.getChannelData(Math.min(ch, audioBuffer.numberOfChannels - 1)));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

// Standard IEEE 802.3 CRC-32 for uncompressed ZIP archives
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function createZipArchive(files) {
  // files: [{ name: 'harmony.wav', data: Uint8Array }]
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); // store (uncompressed)
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function triggerBrowserDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

export function audibleTracks(state) {
  const tracks = Object.values(state?.tracks || {});
  const anySolo = tracks.some((track) => track.solo);
  return tracks.filter((track) => !track.muted && (!anySolo || track.solo));
}

// Starting thousands of future synth nodes at once makes browsers process
// those connections for every earlier render quantum. Feed a single context
// just ahead of the playhead so tails, FX, automation and sample times survive.
export async function renderInWindows(ctx, events, endTime) {
  events.sort((a, b) => a.time - b.time);
  if (typeof ctx.suspend !== 'function' || typeof ctx.resume !== 'function' || events.length < 64) {
    for (const event of events) event.schedule();
    return ctx.startRendering();
  }

  let rendered;
  let cursor = 0;
  for (let boundary = 1; ; boundary++) {
    // Leave a little lookahead for browsers that round suspend to a render quantum.
    const last = boundary + 0.1 >= endTime;
    while (cursor < events.length && (last || events[cursor].time < boundary + 0.1)) {
      events[cursor++].schedule();
    }
    const more = cursor < events.length;
    const paused = more ? ctx.suspend(boundary) : null;
    if (!rendered) rendered = ctx.startRendering();
    else await ctx.resume();
    if (!more) return rendered;
    await Promise.race([paused, rendered]);
    if (ctx.state === 'closed') return rendered;
  }
}

export async function renderSessionOffline(
  state,
  { onlyTrackName = null, loops = 1, vocalBuffer = null, vocalMeta = null, customDrumSamples = null, sampleRate = 44100, acoustic = true } = {},
) {
  const bpm = Math.max(50, Math.min(200, Number(state?.bpm) || 122));
  const bars = Math.max(1, Number(state?.bars) || 4);
  const secPerBeat = 60 / bpm;
  const loopSec = bars * 4 * secPerBeat;
  const sections = StudioAudioEngine.loopSong(state);
  const passes = Math.max(1, Math.floor(loops) || 1) * Math.max(1, sections.length);
  const totalSec = loopSec * passes + 1.2; // tail for reverb/delay decay
  if (totalSec * sampleRate > 32_000_000) {
    throw new RangeError('WAV is too long to render safely. Choose fewer repeats or switch to Loop.');
  }
  const totalSamples = Math.ceil(totalSec * sampleRate);

  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offlineCtx = new OfflineCtx(2, totalSamples, sampleRate);

  const renderer = new StudioAudioEngine();
  renderer.acoustic = acoustic;
  renderer.ctx = offlineCtx;
  renderer.samples = await loadSamples(offlineCtx);
  renderer.state = structuredClone(state);
  if (customDrumSamples) {
    renderer.customDrumSamples = new Map(customDrumSamples);
  }
  renderer._setupMasterGraph(offlineCtx);
  renderer._syncDelayTempo();

  const events = [];
  const tracks = audibleTracks(renderer.state).filter((t) => !onlyTrackName || t.name === onlyTrackName);

  for (const track of tracks) {
    renderer._getOrCreateTrackBus(track);
  }

  for (let rep = 0; rep < passes; rep++) {
    const repStart = rep * loopSec;
    if (sections.length) {
      const name = sections[rep % sections.length];
      const steps = bars * 16;
      for (let step = 0; step < steps; step++) {
        renderer._scheduleSectionStep(name, step, steps, repStart + step * secPerBeat / 4);
      }
    }
    for (const track of tracks) {
      if (track.role === 'vocals' && vocalBuffer) {
        const bus = renderer._getOrCreateTrackBus(track);
        const src = offlineCtx.createBufferSource();
        src.buffer = vocalBuffer;
        src.connect(bus.input);
        const offsetSec = Math.min(Math.max(0, (vocalMeta?.latencyCompMs || 0) / 1000),
          Math.max(0, vocalBuffer.duration - 0.1));
        src.start(repStart, offsetSec, Math.min(loopSec, vocalBuffer.duration - offsetSec));
        continue;
      }
      for (const note of track.notes || []) {
        const noteTime = repStart + (Number(note.startBeat) || 0) * secPerBeat;
        const durSec = Math.max(0.055, (Number(note.durationBeats) || 0.25) * secPerBeat);
        events.push({
          time: noteTime,
          schedule: () => renderer._triggerSynth(track, note, noteTime, durSec, bpm),
        });
      }
    }
  }

  return renderInWindows(offlineCtx, events, totalSec);
}

export function downloadMidiFile(loops = 1) {
  const a = document.createElement('a');
  a.href = `/api/export/midi?loops=${encodeURIComponent(loops)}`;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 300);
}

export async function exportStereoWavMixdown(state, audioEngine, loops = 1) {
  const rendered = await renderSessionOffline(state, {
    loops,
    vocalBuffer: await audioEngine?.prepareVocal?.(state) ?? audioEngine?.vocalBuffer ?? null,
    vocalMeta: audioEngine?.vocalMeta || null,
    customDrumSamples: audioEngine?.customDrumSamples || null,
    acoustic: audioEngine?.acoustic ?? true,
  });
  const wavBytes = encodeAudioBufferToWav(rendered);
  const slug = `${state.session || 'studio'}-${state.style || 'jam'}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  triggerBrowserDownload(new Blob([wavBytes], { type: 'audio/wav' }), `helium-${slug}-mix.wav`);
  return wavBytes.length;
}

export async function exportIndividualStemsZip(state, audioEngine, loops = 1) {
  const tracks = audibleTracks(state).filter(
    (t) => t.notes?.length || (t.role === 'vocals' && audioEngine?.vocalBuffer),
  );
  if (tracks.length === 0) {
    throw new Error('No active tracks to export.');
  }
  const files = [];
  for (const track of tracks) {
    const rendered = await renderSessionOffline(state, {
      onlyTrackName: track.name,
      loops,
      vocalBuffer: await audioEngine?.prepareVocal?.(state) ?? audioEngine?.vocalBuffer ?? null,
      vocalMeta: audioEngine?.vocalMeta || null,
      customDrumSamples: audioEngine?.customDrumSamples || null,
      acoustic: audioEngine?.acoustic ?? true,
    });
    files.push({
      name: `${track.name}.wav`,
      data: encodeAudioBufferToWav(rendered),
    });
  }
  const zipBytes = createZipArchive(files);
  const slug = `${state.session || 'studio'}-${state.style || 'jam'}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  triggerBrowserDownload(new Blob([zipBytes], { type: 'application/zip' }), `helium-${slug}-stems.zip`);
  return files.map((f) => f.name);
}
