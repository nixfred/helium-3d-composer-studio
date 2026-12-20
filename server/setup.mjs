// Local environment preflight & configuration helper for Helium · 3D Composer Studio
// Non-secret host preferences live in gitignored `.studio-config.json`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectLocalStt } from './stt.mjs';

const execFileAsync = promisify(execFile);

export function getConfigPath(rootDir) {
  return path.join(rootDir, '.studio-config.json');
}

const ALLOWED_STT_MODES = new Set(['auto', 'local', 'native']);

export function loadLocalConfig(rootDir) {
  const cfgPath = getConfigPath(rootDir);
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      agyBin: typeof parsed.agyBin === 'string' ? parsed.agyBin.trim() : '',
      model: typeof parsed.model === 'string' ? parsed.model.trim() : '',
      whisperModel: typeof parsed.whisperModel === 'string' ? parsed.whisperModel.trim() : '',
      whisperCpuOnly: parsed.whisperCpuOnly === true,
      sttMode: ALLOWED_STT_MODES.has(parsed.sttMode) ? parsed.sttMode : 'auto',
      chatterFilter: typeof parsed.chatterFilter === 'boolean' ? parsed.chatterFilter : true,
      quickVoice: parsed.quickVoice === true,
      allowDawTools: parsed.allowDawTools === true,
    };
  } catch {
    return { agyBin: '', model: '', sttMode: 'auto', chatterFilter: true, allowDawTools: false };
  }
}

export function saveLocalConfig(rootDir, patch) {
  const current = loadLocalConfig(rootDir);
  const next = {
    agyBin: typeof patch.agyBin === 'string' ? patch.agyBin.trim() : current.agyBin,
    model: typeof patch.model === 'string' ? patch.model.trim() : current.model,
    // A filesystem path is a host setting, never a browser-supplied override.
    ...(current.whisperModel ? { whisperModel: current.whisperModel } : {}),
    ...(current.whisperCpuOnly ? { whisperCpuOnly: true } : {}),
    sttMode: ALLOWED_STT_MODES.has(patch.sttMode) ? patch.sttMode : current.sttMode,
    chatterFilter: typeof patch.chatterFilter === 'boolean' ? patch.chatterFilter : current.chatterFilter,
    ...(current.quickVoice ? { quickVoice: true } : {}),
    // Only the host operator can opt in. Never accept grants from a setup request.
    allowDawTools: current.allowDawTools,
  };
  fs.writeFileSync(getConfigPath(rootDir), JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

function isExecutableFile(filePath) {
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
    const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

export async function resolveAgyBinary(rootDir, overrideBin = '') {
  const cfg = loadLocalConfig(rootDir);
  const explicit = (overrideBin || process.env.AGY_BIN || cfg.agyBin || '').trim();
  if (explicit) {
    const expanded = explicit.startsWith('~/')
      ? path.join(os.homedir(), explicit.slice(2))
      : explicit;
    if (isExecutableFile(expanded)) {
      return { found: true, path: expanded, source: 'configured' };
    }
    const viaWhich = await whichCmd(expanded);
    if (viaWhich) {
      return { found: true, path: viaWhich, source: 'configured' };
    }
    return {
      found: false,
      path: expanded,
      source: 'configured',
      error: `Configured agy binary not found or not executable: ${expanded}`,
    };
  }

  // 1. Check PATH
  const onPath = await whichCmd('agy');
  if (onPath) {
    return { found: true, path: onPath, source: 'PATH' };
  }

  // 2. Check common default install locations
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(home, '.local', 'bin', 'agy.exe'),
          path.join(home, 'AppData', 'Local', 'Programs', 'antigravity', 'agy.exe'),
        ]
      : [
          path.join(home, '.local', 'bin', 'agy'),
          '/usr/local/bin/agy',
          '/opt/homebrew/bin/agy',
          path.join(home, 'bin', 'agy'),
        ];

  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return { found: true, path: candidate, source: 'auto-detected' };
    }
  }

  return {
    found: false,
    path: '',
    source: 'none',
    error: 'Could not find `agy` on PATH or in standard locations (~/.local/bin/agy).',
  };
}

export async function checkSetupStatus({ rootDir, port, agyBridge, session }) {
  const cfg = loadLocalConfig(rootDir);
  const [agyBinInfo, ffmpegPath, sttInfo] = await Promise.all([
    resolveAgyBinary(rootDir),
    whichCmd('ffmpeg'),
    detectLocalStt(cfg.whisperModel),
  ]);

  const agyStatus = session.state.agyStatus || {};
  const ready = Boolean(agyBinInfo.found && agyStatus.connected);

  return {
    ready,
    agyFound: agyBinInfo.found,
    agyPath: agyBinInfo.path || '',
    agySource: agyBinInfo.source,
    agyConnected: Boolean(agyStatus.connected),
    agyStarting: Boolean(agyBridge.isStarting()),
    agyError: agyStatus.lastError || agyBinInfo.error || null,
    ffmpegFound: Boolean(ffmpegPath),
    ffmpegPath: ffmpegPath || '',
    sttFound: Boolean(sttInfo.found),
    sttBackend: sttInfo.backend || 'none',
    sttModel: sttInfo.backend === 'whisper.cpp' ? path.basename(sttInfo.modelPath) : '',
    sttPath: sttInfo.path || '',
    sttMode: cfg.sttMode || 'auto',
    chatterFilter: cfg.chatterFilter !== false,
    model: agyBridge.model,
    configuredAgyBin: cfg.agyBin || '',
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    platform: process.platform,
  };
}
