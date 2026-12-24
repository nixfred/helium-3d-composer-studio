// Helium · 3D Composer Studio — Local HTTP + WebSocket + Streamable HTTP MCP Server
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { StudioSession } from './session.mjs';
import { handleMcpRequest, executeDawTool } from './mcp.mjs';
import { AgyBridge } from './agyBridge.mjs';
import { detectLocalStt, transcribeLocalAudio } from './stt.mjs';
import { exportSessionToMidi } from './midiExport.mjs';
import { listStarterPresets } from './presets.mjs';
import {
  resolveAgyBinary,
  checkSetupStatus,
  loadLocalConfig,
  saveLocalConfig,
} from './setup.mjs';
import { isTrustedRequest } from './requestGuard.mjs';
import { probeOllama } from './ollama.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const VOICE_TMP_DIR = path.join(ROOT_DIR, '.voice_tmp');
const SESSIONS_DIR = path.join(ROOT_DIR, '.studio-sessions');
const AUTOSAVE_FILE = path.join(SESSIONS_DIR, 'latest.helium.json');
const THREE_BUILD_DIR = path.join(ROOT_DIR, 'node_modules', 'three', 'build');
// Keep the detector entirely local. Only these three package assets are public.
const VOICE_ASSETS = new Map([
  ['/vendor/ort.wasm.bundle.min.mjs', 'onnxruntime-web/dist/ort.wasm.bundle.min.mjs'],
  ['/vendor/ort-wasm-simd-threaded.wasm', 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'],
  ['/vendor/silero_vad_v6.onnx', '@ricky0123/vad-web/dist/silero_vad_v6.onnx'],
]);

fs.mkdirSync(VOICE_TMP_DIR, { recursive: true });
fs.mkdirSync(SESSIONS_DIR, { recursive: true });

const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '127.0.0.1';
const localCfg = loadLocalConfig(ROOT_DIR);
const DEFAULT_MODEL = process.env.HELIUM_MODEL || localCfg.model || 'gemini-helium-low';
let currentSttMode = process.env.HELIUM_STT_MODE || localCfg.sttMode || 'auto';
let currentLanguage = localCfg.language;
let cachedSttInfo = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.flac': 'audio/flac',
};

const session = new StudioSession();
session.enableAutoSave(AUTOSAVE_FILE);
if (!process.env.HELIUM_NO_AUTOSAVE_RESTORE && fs.existsSync(AUTOSAVE_FILE)) {
  session.restoreAutoSave(AUTOSAVE_FILE);
}
const agyBridge = new AgyBridge(session, {
  cwd: ROOT_DIR,
  model: DEFAULT_MODEL,
  chatterFilter: localCfg.chatterFilter !== false,
  allowDawTools: localCfg.allowDawTools,
  fastPath: localCfg.fastPath,
});

// Starts the composer chosen in Setup. Returns after it is ready, failed, or 8 seconds.
async function connectComposer({ model } = {}) {
  const cfg = loadLocalConfig(ROOT_DIR);
  const { chatterFilter } = cfg;
  if (cfg.composer === 'ollama') {
    const ollama = { url: cfg.ollamaUrl, model: cfg.ollamaModel, language: cfg.language };
    const { error, models } = await probeOllama(ollama.url);
    const problem = error
      || (!ollama.model && 'Choose an Ollama model in Setup.')
      || (!models.includes(ollama.model) && `${ollama.model} is not available on ${ollama.url}. Choose another model in Setup.`);
    if (problem) {
      agyBridge.ollama = ollama.model ? ollama : null;
      agyBridge.stop(problem);
      return problem;
    }
    agyBridge.configure({ ollama, model, chatterFilter });
  } else {
    const resolved = await resolveAgyBinary(ROOT_DIR);
    if (!resolved.found) {
      agyBridge.ollama = null;
      agyBridge.stop(resolved.error || 'agy binary not found.');
      return resolved.error;
    }
    agyBridge.configure({ ollama: null, agyBin: resolved.path, model, chatterFilter });
  }
  await Promise.race([agyBridge.readyPromise, new Promise((r) => setTimeout(r, 8000))]);
  return null;
}

// Without allowDawTools, agy silently drops tool calls. Ollama has no such gate.
const mayLackToolAccess = () => !agyBridge.allowDawTools && !agyBridge.ollama;

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'This request did not come from the studio.' }));
    return;
  }
  const url = new URL(req.url || '/', `http://${req.headers.host}`);

  // 1. Streamable HTTP MCP Endpoint for unmodified `agy`
  if (url.pathname === '/mcp') {
    await handleMcpRequest(req, res, session);
    return;
  }

  // 2. Simple REST API for health / setup / state / direct UI actions
  if (url.pathname === '/api/setup/ollama-models' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    let address = '';
    try {
      address = JSON.parse(body || '{}').url;
    } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(await probeOllama(address)));
    return;
  }

  if (url.pathname === '/api/setup/status' && req.method === 'GET') {
    const status = await checkSetupStatus({ rootDir: ROOT_DIR, port: PORT, agyBridge, session });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(status));
    return;
  }

  if (url.pathname === '/api/setup/configure' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    try {
      const { agyBin, model, sttMode, chatterFilter, composer, ollamaUrl, ollamaModel, language } = JSON.parse(body || '{}');
      const saved = saveLocalConfig(ROOT_DIR, {
        ...(typeof agyBin === 'string' ? { agyBin } : {}),
        composer,
        ollamaUrl,
        ollamaModel,
        language,
        ...(model ? { model: String(model).trim() } : {}),
        ...(sttMode ? { sttMode: String(sttMode).trim() } : {}),
        ...(typeof chatterFilter === 'boolean' ? { chatterFilter } : {}),
      });
      currentSttMode = process.env.HELIUM_STT_MODE || saved.sttMode || 'auto';
      currentLanguage = saved.language;
      await connectComposer({ model });
      const status = await checkSetupStatus({ rootDir: ROOT_DIR, port: PORT, agyBridge, session });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status.ready, status }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (url.pathname === '/api/state' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(session.getSnapshot()));
    return;
  }

  // Export Standard MIDI File (.mid) (#11)
  if (url.pathname === '/api/export/midi' && req.method === 'GET') {
    const loops = Number(url.searchParams.get('loops') || 1);
    const midiBuf = exportSessionToMidi(session.state, { loops });
    const slug = `${session.state.session}-${session.state.style}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    res.writeHead(200, {
      'Content-Type': 'audio/midi',
      'Content-Disposition': `attachment; filename="helium-${slug || 'jam'}.mid"`,
      'Content-Length': String(midiBuf.length),
    });
    res.end(midiBuf);
    return;
  }

  // Portable .helium.json session export & import (#14)
  if (url.pathname === '/api/session/export' && req.method === 'GET') {
    const project = session.exportProjectJson();
    const body = JSON.stringify(project, null, 2);
    const slug = `${session.state.session}-${session.state.style}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug || 'studio'}.helium.json"`,
    });
    res.end(body);
    return;
  }

  if (url.pathname === '/api/session/import' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    try {
      const payload = JSON.parse(body || '{}');
      const result = session.importProjectJson(payload);
      res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // Curated Starter Jam Presets (#14)
  if (url.pathname === '/api/presets' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, presets: listStarterPresets() }));
    return;
  }

  if (url.pathname.startsWith('/api/presets/') && req.method === 'POST') {
    const presetId = decodeURIComponent(url.pathname.slice('/api/presets/'.length));
    const result = session.loadPreset(presetId);
    res.writeHead(result.ok ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  if (url.pathname === '/api/voice-audio' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const audioBuf = Buffer.concat(chunks);
    if (audioBuf.length < 200) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Audio clip too short' }));
      return;
    }

    const durationMs = Number(url.searchParams.get('durationMs') || 0);
    const contentType = String(req.headers['content-type'] || 'audio/webm').toLowerCase();
    const ext = contentType.includes('ogg')
      ? 'ogg'
      : contentType.includes('mp4')
        ? 'mp4'
        : contentType.includes('wav')
          ? 'wav'
          : 'webm';
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const rawPath = path.join(VOICE_TMP_DIR, `raw-${stamp}.${ext}`);
    const wavName = `clip-${stamp}.wav`;
    const wavPath = path.join(VOICE_TMP_DIR, wavName);
    const micEntry = session.beginMicPrompt();

    try {
      await fs.promises.writeFile(rawPath, audioBuf);
      if (ext === 'wav') {
        await fs.promises.rename(rawPath, wavPath);
      } else {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          rawPath,
          '-ar',
          '16000',
          '-ac',
          '1',
          '-f',
          'wav',
          wavPath,
        ]);
        fs.promises.unlink(rawPath).catch(() => {});
      }

      // Keep .voice_tmp small (retain only latest 6 clips)
      fs.promises
        .readdir(VOICE_TMP_DIR)
        .then((files) => {
          const wavs = files.filter((f) => f.endsWith('.wav')).sort();
          for (const old of wavs.slice(0, -6)) {
            fs.promises.unlink(path.join(VOICE_TMP_DIR, old)).catch(() => {});
          }
        })
        .catch(() => {});

      // Issue #1: Optional Local Fast STT -> single-turn text prompt into agy (with graceful native fallback)
      if (currentSttMode !== 'native') {
        if (!cachedSttInfo) cachedSttInfo = await detectLocalStt(localCfg.whisperModel);
        if (cachedSttInfo.found) {
          const localRes = await transcribeLocalAudio(wavPath, cachedSttInfo, {
            cpuOnly: localCfg.whisperCpuOnly,
            language: currentLanguage,
          });
          if (localRes.ok) {
            if (!localRes.text) {
              session.finishMicPrompt(micEntry);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  ok: true,
                  response: 'Transcript: "(no speech detected)" | chatter',
                  filtered: true,
                  sttBackend: localRes.backend,
                  sttMs: localRes.durationMs,
                }),
              );
              return;
            }
            const promptRes = await agyBridge.sendVoicePrompt(localRes.text, {
              quickVoice: localCfg.quickVoice === true || url.searchParams.get('performance') === '1',
              openingRevision: url.searchParams.has('opening') ? Number(url.searchParams.get('opening')) : undefined,
              source: `local_stt:${localRes.backend}`,
              micEntry,
            });
            const finished = session.finishMicPrompt(micEntry, promptRes);
            const permissionHint = Boolean(
              mayLackToolAccess() &&
              !promptRes.filtered && !promptRes.direct &&
              finished.status === 'No action',
            );
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: true,
                transcript: localRes.text,
                sttBackend: localRes.backend,
                sttMs: localRes.durationMs,
                status: finished.status,
                permissionHint,
                ...promptRes,
              }),
            );
            return;
          }
        }
      }

      if (currentSttMode === 'local') {
        cachedSttInfo = null;
        session.finishMicPrompt(micEntry, { error: true });
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Local transcription unavailable. Check the speech model in Setup.' }));
        return;
      }
      const result = await agyBridge.sendVoiceAudio(wavPath, { durationMs, micEntry });
      const finished = session.finishMicPrompt(micEntry, result);
      const permissionHint = Boolean(
        mayLackToolAccess() &&
        !result.filtered &&
        finished.status === 'No action',
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: finished.status, permissionHint, ...result }));
    } catch (err) {
      session.finishMicPrompt(micEntry, { error: true });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  if (url.pathname === '/api/prompt' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk.toString();
    try {
      const { transcript, humNotes, source } = JSON.parse(body || '{}');
      if (!transcript && !humNotes) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing transcript or humNotes' }));
        return;
      }
      const result = await agyBridge.sendVoicePrompt(transcript || '', {
        source: source || 'voice_engine',
        humNotes: humNotes || null,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...result }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // 3. Serve bundled Three.js module cleanly without CDN dependency
  if (VOICE_ASSETS.has(url.pathname)) {
    serveFile(res, path.join(ROOT_DIR, 'node_modules', VOICE_ASSETS.get(url.pathname)));
    return;
  }
  if (url.pathname === '/vendor/three.module.js') {
    serveFile(res, path.join(THREE_BUILD_DIR, 'three.module.js'));
    return;
  }
  if (url.pathname === '/vendor/three.core.js') {
    serveFile(res, path.join(THREE_BUILD_DIR, 'three.core.js'));
    return;
  }

  // 4. Static frontend files from /public
  let reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  serveFile(res, fullPath);
});

// WebSocket broadcast hub
const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ req }) => isTrustedRequest(req),
});

function broadcast(msg) {
  const encoded = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(encoded);
    }
  }
}

session.on('state', (snapshot) => broadcast({ type: 'state', data: snapshot }));
session.on('stream', (event) => broadcast({ type: 'stream', data: event }));
session.on('stream_update', (event) => broadcast({ type: 'stream_update', data: event }));
session.on('agy_status', (status) => broadcast({ type: 'agy_status', data: status }));
session.on('agy_step', (step) => broadcast({ type: 'agy_step', data: step }));
session.on('export_request', (reqInfo) => broadcast({ type: 'export_request', data: reqInfo }));

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'state', data: session.getSnapshot(), preserveHumTiming: true,
    defaultMicMode: localCfg.defaultMicMode, quickVoice: localCfg.quickVoice,
  }));

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'voice_prompt') {
      const transcript = String(msg.transcript || '').trim();
      if (!transcript && !msg.humNotes) return;
      try {
        const res = await agyBridge.sendVoicePrompt(transcript, {
          source: msg.source || 'voice_engine',
          openingRevision: msg.openingRevision,
          humNotes: msg.humNotes || null,
          quickVoice: msg.performance === true || localCfg.quickVoice === true,
        });
        const entry = res?.streamEntryId
          ? session.streamLog.find((e) => e.id === res.streamEntryId)
          : null;
        const permissionHint = Boolean(
          mayLackToolAccess() &&
          !res.filtered && !res.direct &&
          entry &&
          !entry.intent,
        );
        ws.send(JSON.stringify({ type: 'agy_reply', data: { ...res, transcript, permissionHint } }));
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', error: err.message }));
      }
    } else if (msg.type === 'pitch_preview') {
      // Log live hummed pitch rows into JSON_STREAM as they happen
      session.logStreamEvent({
        event: 'pitch.note',
        note: msg.note,
        dur: msg.dur,
        beat: msg.beat,
        hz: msg.hz,
      });
    } else if (msg.type === 'set_model') {
      try {
        agyBridge.setModel(msg.model);
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', error: err.message }));
      }
    } else if (msg.type === 'direct_tool') {
      // Direct manual UI controls (play/pause, mute, BPM, clear, mixer, piano roll, sections)
      try {
        const result = executeDawTool(session, msg.tool, msg.args || {});
        if (result?.ok === false) {
          ws.send(JSON.stringify({ type: 'error', error: result.error || 'Studio command failed.' }));
        }
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', error: err.message }));
      }
    } else if (msg.type === 'section_advance') {
      // Automatic arrangement playback advance from StudioAudioEngine (#6)
      try {
        if (session.state.playMode === 'arrangement' && msg.nextSection) {
          session.switchSection({
            name: msg.nextSection, arrangementIndex: msg.arrangementIndex, recordHistory: false,
          });
        }
      } catch {}
    }
  });
});

server.listen(PORT, HOST, async () => {
  console.log(`\n  Helium · 3D Composer Studio`);
  console.log(`  Studio UI : http://${HOST}:${PORT}`);
  console.log(`  MCP Server: http://${HOST}:${PORT}/mcp`);
  console.log(localCfg.composer === 'ollama'
    ? `  Composer  : ${localCfg.ollamaModel || 'no model chosen'} on ${localCfg.ollamaUrl}\n`
    : `  agy Model : ${DEFAULT_MODEL} (unmodified agy stream-json + OAuth)\n`);

  // Ollama from Setup, or a local `agy` binary (PATH, ~/.local/bin/agy or saved path)
  const problem = await connectComposer();
  if (problem) {
    console.log(`  [Setup Required] ${problem}`);
    console.log(`  Open http://${HOST}:${PORT} to finish setup.\n`);
  }
});

function shutdown() {
  session.saveAutoSaveNow();
  agyBridge.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
