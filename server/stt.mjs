// Optional Local Fast Speech-to-Text detector & runner for Helium · 3D Composer Studio
// Supports whisper-cli / whisper.cpp, faster-whisper, and voxtype with graceful fallback
// to native Gemini Helium audio listening when no local STT backend is installed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isNonverbalTranscript } from '../public/ears.js';

const execFileAsync = promisify(execFile);

export const STUDIO_STT_PROMPT =
  'Music studio commands: set the beats per minute, BPM, tempo, faster, slower, add a bassline, bass line, chords, drum beat, drums, disco, house, funk, techno, hip hop, synthwave, ambient, lofi, organ, piano, rhodes, strings, pad, arp, arpeggiator, lead synth, first bar, second bar, third bar, fourth bar, play, pause, stop, mute, unmute, solo, undo, redo, clear, save take, only bass, only drums, drop the bass, drop the kick, Dm7, Fmaj7, G.';

// Other languages need their own vocabulary hint: an English one pulls the text towards English.
const STT_PROMPTS = {
  en: STUDIO_STT_PROMPT,
  tr: 'Müzik stüdyosu komutları: bas hattı ekle, akorları La minör yap, davul, swing, tempo 110 BPM, lo-fi, techno, funk, arpej, reverb, org, piyano, geri al, sustur, tüneli yavaşlat.',
};

// Known Whisper / caption-training hallucinations produced on pure silence or breath noise.
const HALLUCINATION_ONLY_RE =
  /^(?:(?:thanks?|thank\s+you)\s+for\s+(?:watching|listening)|please\s+subscribe|like\s+and\s+subscribe|subscribe\s+to\s+(?:my|our|the)\s+channel|subtitles?\s+by\b.*|captioned\s+by\b.*|transcribed\s+by\b.*|www\.amara\.org|amara\.org|mbc\s+news|altyazı.*|[iİ]zlediğiniz\s+için\s+teşekkür.*|abone\s+ol.*)[.!?,\s]*$/iu;

function isExecutable(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function whichCmd(binName) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(finder, [binName], { timeout: 2500 });
    return stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

function findWhisperModelFile(configuredModel) {
  const envModel = process.env.HELIUM_WHISPER_MODEL || configuredModel || process.env.WHISPER_MODEL;
  if (envModel && fs.existsSync(envModel)) return envModel;

  const home = os.homedir();
  const dirs = [
    path.join(home, '.local', 'share', 'whisper.cpp'),
    path.join(home, '.local', 'share', 'whisper'),
    path.join(home, '.local', 'share', 'voxtype', 'models'),
    path.join(home, '.cache', 'whisper'),
    '/usr/local/share/whisper.cpp',
    '/usr/share/whisper.cpp',
  ];
  const preferred = [
    'ggml-base.en.bin',
    'ggml-small.en.bin',
    'ggml-tiny.en.bin',
    'ggml-base.bin',
    'ggml-small.bin',
    'ggml-tiny.bin',
  ];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of preferred) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    try {
      const anyGgml = fs.readdirSync(dir).find((f) => f.startsWith('ggml-') && f.endsWith('.bin'));
      if (anyGgml) return path.join(dir, anyGgml);
    } catch {}
  }
  return null;
}

export async function detectLocalStt(configuredModel = '') {
  const home = os.homedir();

  // 1. whisper.cpp (`whisper-cli` or `whisper-cpp`)
  for (const bin of ['whisper-cli', 'whisper-cpp']) {
    const found = await whichCmd(bin);
    if (found) {
      const modelPath = findWhisperModelFile(configuredModel);
      if (modelPath) {
        return {
          found: true,
          backend: 'whisper.cpp',
          path: found,
          modelPath,
        };
      }
    }
  }

  // 2. faster-whisper CLI or Python module
  const fwBin = await whichCmd('faster-whisper');
  if (fwBin) {
    return {
      found: true,
      backend: 'faster-whisper',
      path: fwBin,
      modelPath: process.env.FASTER_WHISPER_MODEL || 'base.en',
    };
  }
  const pyBin = (await whichCmd('python3')) || (await whichCmd('python'));
  if (pyBin) {
    try {
      await execFileAsync(pyBin, ['-c', 'import faster_whisper'], { timeout: 2500 });
      return {
        found: true,
        backend: 'faster-whisper-python',
        path: pyBin,
        modelPath: process.env.FASTER_WHISPER_MODEL || 'base.en',
      };
    } catch {}
  }

  // 3. voxtype local CLI (if installed with a local model)
  const voxCandidates = [
    path.join(home, '.local', 'bin', 'voxtype'),
    await whichCmd('voxtype'),
  ].filter(Boolean);
  for (const voxBin of voxCandidates) {
    if (isExecutable(voxBin)) {
      const modelsDir = path.join(home, '.local', 'share', 'voxtype', 'models');
      if (fs.existsSync(modelsDir)) {
        const whisperModel = findWhisperModelInDir(modelsDir);
        return {
          found: true,
          backend: 'voxtype',
          path: voxBin,
          modelPath: modelsDir,
          whisperModel: whisperModel || '',
        };
      }
    }
  }

  return {
    found: false,
    backend: 'none',
    path: '',
    modelPath: '',
  };
}

function findWhisperModelInDir(dir) {
  const preferred = [
    'ggml-base.en.bin',
    'ggml-small.en.bin',
    'ggml-tiny.en.bin',
    'ggml-base.bin',
    'ggml-small.bin',
    'ggml-tiny.bin',
  ];
  for (const name of preferred) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const anyGgml = fs.readdirSync(dir).find((f) => f.startsWith('ggml-') && f.endsWith('.bin'));
    return anyGgml ? path.join(dir, anyGgml) : '';
  } catch {
    return '';
  }
}

export function buildVoxtypeArgs(wavPath, info = {}, { engineOverride = process.env.HELIUM_VOXTYPE_ENGINE, threads, language = 'en' } = {}) {
  const cpuCount = Math.max(2, Math.min(8, Number(threads) || os.cpus()?.length || 4));
  const engine = String(engineOverride || '').trim().toLowerCase();
  if (engine === 'whisper' || (!engine && info?.whisperModel)) {
    return [
      '--threads', String(cpuCount),
      '--language', language,
      ...(STT_PROMPTS[language] ? ['--initial-prompt', STT_PROMPTS[language]] : []),
      'transcribe',
      '--engine', 'whisper',
      wavPath,
    ];
  }
  if (engine) {
    return ['--threads', String(cpuCount), '--language', language, 'transcribe', '--engine', engine, wavPath];
  }
  return ['--language', language, 'transcribe', wavPath];
}

export function cleanTranscriptOutput(rawText) {
  const cleaned = String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\d{4}-\d{2}-\d{2}T/.test(line) && !/^(Loading|Audio format:|Processing |whisper_)/i.test(line))
    .join(' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:music|background music|silence|gasping|laughing|applause|inaudible|no speech detected)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (isNonverbalTranscript(cleaned) || HALLUCINATION_ONLY_RE.test(cleaned)) return '';
  return cleaned;
}

export function defaultSttTimeoutMs(backend, cpuOnly) {
  // Loading and decoding with a larger model can take over 12s on battery.
  return backend === 'whisper.cpp' && cpuOnly ? 25000 : 12000;
}

export async function transcribeLocalAudio(wavPath, sttInfo = null, { timeoutMs, cpuOnly = false, language = 'en' } = {}) {
  const info = sttInfo || (await detectLocalStt());
  if (!info.found) {
    return { ok: false, reason: 'no_local_stt', text: '', backend: 'none', durationMs: 0 };
  }
  timeoutMs ??= defaultSttTimeoutMs(info.backend, cpuOnly);

  const startedAt = Date.now();
  try {
    let stdout = '';
    if (info.backend === 'whisper.cpp') {
      const res = await execFileAsync(
        info.path,
        [
          '-m', info.modelPath, '-f', wavPath, '--no-timestamps', '-l', language,
          '--beam-size', '3',
          ...(cpuOnly ? ['--no-gpu', '--threads', '6'] : []),
          ...(STT_PROMPTS[language] ? ['--prompt', STT_PROMPTS[language]] : []),
        ],
        { timeout: timeoutMs },
      );
      stdout = res.stdout;
    } else if (info.backend === 'faster-whisper') {
      const res = await execFileAsync(
        info.path,
        [wavPath, '--model', info.modelPath || 'base.en', '--language', language],
        { timeout: timeoutMs },
      );
      stdout = res.stdout;
    } else if (info.backend === 'faster-whisper-python') {
      const pyScript = [
        'import sys',
        'from faster_whisper import WhisperModel',
        'model = WhisperModel(sys.argv[2], device="cpu", compute_type="int8")',
        'segments, _ = model.transcribe(sys.argv[1], language=sys.argv[3], vad_filter=True)',
        'print(" ".join(s.text.strip() for s in segments))',
      ].join('; ');
      const res = await execFileAsync(
        info.path,
        ['-c', pyScript, wavPath, info.modelPath || 'base.en', language],
        { timeout: timeoutMs },
      );
      stdout = res.stdout;
    } else if (info.backend === 'voxtype') {
      const args = buildVoxtypeArgs(wavPath, info, { language });
      const res = await execFileAsync(info.path, args, { timeout: timeoutMs });
      stdout = res.stdout;
    } else {
      return { ok: false, reason: 'unsupported_backend', text: '', backend: info.backend, durationMs: 0 };
    }

    const text = cleanTranscriptOutput(stdout);
    return {
      ok: true,
      text,
      backend: info.backend,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err.message || 'local_stt_failed',
      text: '',
      backend: info.backend,
      durationMs: Date.now() - startedAt,
    };
  }
}
