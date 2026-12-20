// Main frontend controller for Helium · 3D Composer Studio
import { StudioAudioEngine } from './audioEngine.js';
import { StudioVisualizer } from './visualizer.js';
import { StudioEars } from './ears.js';
import { StudioDrawer } from './studioDrawer.js';
import {
  downloadMidiFile,
  exportStereoWavMixdown,
  exportIndividualStemsZip,
} from './wavExporter.js';

const canvas = document.getElementById('scene-canvas');
const audioUnlockBtn = document.getElementById('audio-unlock-btn');
const sessionBadge = document.getElementById('session-badge');
const sessionMeta = document.getElementById('session-meta');
const jsonLog = document.getElementById('json-log');
const jsonPanel = document.getElementById('json-panel');
const streamClock = document.getElementById('stream-clock');
const tracksRail = document.getElementById('tracks-rail');
const btnPlay = document.getElementById('btn-play');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnSaveTake = document.getElementById('btn-save-take');
const takesSelect = document.getElementById('takes-select');
const quantizeSelect = document.getElementById('quantize-select');
const presetSelect = document.getElementById('preset-select');
const exportSelect = document.getElementById('export-select');
const projectFileInput = document.getElementById('project-file-input');
const btnDrawer = document.getElementById('btn-drawer');
const studioDrawerEl = document.getElementById('studio-drawer');
const btnJson = document.getElementById('btn-json');
const btnProject = document.getElementById('btn-project');
const btnSetup = document.getElementById('btn-setup');
const btnClear = document.getElementById('btn-clear');
const btnMic = document.getElementById('btn-mic');
const micFilter = document.getElementById('mic-filter');
try {
  const saved = localStorage.getItem('helium.commandMic');
  if (saved === 'natural' || saved === 'filtered') micFilter.value = saved;
} catch { /* Storage is optional in private browsing. */ }
micFilter.addEventListener('change', () => {
  try { localStorage.setItem('helium.commandMic', micFilter.value); } catch { /* Session only. */ }
});
const btnHum = document.getElementById('btn-hum');
const btnVocal = document.getElementById('btn-vocal');
const modelSelect = document.getElementById('model-select');
const midiSelect = document.getElementById('midi-select');
const promptForm = document.getElementById('prompt-form');
const promptInput = document.getElementById('prompt-input');
const interimCaption = document.getElementById('interim-caption');
const voiceBar = document.getElementById('voice-bar');
const voiceActivity = document.getElementById('voice-activity');
const voiceHeard = document.getElementById('voice-heard');

function displayVoiceStatus(speaking, pending) {
  const active = ears.speechActive;
  audio.setSpeechDucking(Boolean(speaking && active));
  const stateLabel = active ? (speaking ? 'Hearing you' : 'Listening') : 'Mic off';
  const next = stateLabel + (pending ? ` · ${pending} pending` : '');
  if (voiceActivity.textContent !== next) voiceActivity.textContent = next;
  voiceBar.classList.toggle('hearing', Boolean(speaking && active));
  const hidden = !active && !pending && !voiceHeard.textContent;
  if (voiceBar.hidden !== hidden) voiceBar.hidden = hidden;
}

function displayTranscript(text) {
  if (!text) return;
  const noise = /^(?:\([^()]+\)\s*)+$/.test(text);
  voiceHeard.textContent = noise ? 'No words detected. Try speaking closer.' : `Heard “${text}”`;
  voiceHeard.title = voiceHeard.textContent;
  voiceBar.hidden = false;
}

const statusPill = document.getElementById('status-pill');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const quantizeBadge = document.getElementById('quantize-badge');

// Setup modal elements
const setupModal = document.getElementById('setup-modal');
const setupCloseBtn = document.getElementById('setup-close-btn');
const setupSkipBtn = document.getElementById('setup-skip-btn');
const setupForm = document.getElementById('setup-form');
const setupAgyBinInput = document.getElementById('setup-agy-bin');
const setupModelSelect = document.getElementById('setup-model');
const setupSttModeSelect = document.getElementById('setup-stt-mode');
const setupChatterCheckbox = document.getElementById('setup-chatter-filter');
const setupConnectBtn = document.getElementById('setup-connect-btn');
const setupErrorBox = document.getElementById('setup-error-box');
const chkAgyDot = document.getElementById('chk-agy-dot');
const chkAgyDetail = document.getElementById('chk-agy-detail');
const chkConnDot = document.getElementById('chk-conn-dot');
const chkConnDetail = document.getElementById('chk-conn-detail');
const chkFfmpegDot = document.getElementById('chk-ffmpeg-dot');
const chkFfmpegDetail = document.getElementById('chk-ffmpeg-detail');
const chkSttDot = document.getElementById('chk-stt-dot');
const chkSttDetail = document.getElementById('chk-stt-detail');

let setupDismissed = false;
let liveToolSteps = [];

let state = null;
let audioUnlocked = false;
const bootTime = performance.now();

let visualizer = null;
try {
  visualizer = new StudioVisualizer(canvas);
} catch (error) {
  // Keep audio, setup, editing and exports usable without a WebGL context.
  console.warn('3D visualization unavailable', error);
  btnProject.disabled = true;
  btnProject.textContent = '3D unavailable';
  btnProject.title = 'Projection requires WebGL 2. Audio and editing are available.';
  statusPill.removeAttribute('title');
  statusPill.style.cursor = 'default';
}
const drawer = new StudioDrawer(studioDrawerEl, {
  onToggle: (open) => {
    btnDrawer.classList.toggle('active', open);
    btnDrawer.setAttribute('aria-expanded', String(open));
  },
  onDirectTool: (tool, args) => {
    ensureAudioUnlocked();
    sendWs({ type: 'direct_tool', tool, args });
  },
  onLoadDrumSample: async (midi, buf) => {
    await ensureAudioUnlocked();
    await audio.loadDrumSample(midi, buf);
  },
});

const audio = new StudioAudioEngine({
  onNoteTriggered: (track, note) => {
    visualizer?.spawnNoteBlock(track, note);
  },
  onQuantizeState: ({ pending, mode, beatsUntilCommit }) => {
    if (pending) {
      quantizeBadge.textContent = `⏱ ${mode} (${Math.ceil(beatsUntilCommit)}b)`;
      quantizeBadge.classList.remove('hidden');
    } else {
      quantizeBadge.classList.add('hidden');
    }
  },
  onSectionAdvance: (nextSection, arrangementIndex) => {
    sendWs({ type: 'section_advance', nextSection, arrangementIndex });
  },
  onBarTick: (pos) => {
    drawer.highlightPlaybackPosition(pos);
  },
});

async function ensureAudioUnlocked() {
  if (!audioUnlocked) {
    await audio.init();
    audioUnlocked = true;
    audioUnlockBtn.classList.add('hidden');
    if (state) audio.updateState(state);
    refreshMidiOutputs();
  } else if (audio.ctx?.state === 'suspended') {
    await audio.ctx.resume();
  }
}

// Removing the banner on pointerdown moves the controls before pointerup,
// so the first click never reaches the button that was pressed.
document.addEventListener('click', () => {
  ensureAudioUnlocked().catch(() => {});
}, { once: true, capture: true });

async function refreshMidiOutputs() {
  const outputs = await audio.listMidiOutputs();
  midiSelect.innerHTML = '<option value="">MIDI Out: Built-in Web Audio</option>';
  for (const out of outputs) {
    const opt = document.createElement('option');
    opt.value = out.id;
    opt.textContent = `MIDI Out: ${out.name}`;
    midiSelect.appendChild(opt);
  }
}

midiSelect.addEventListener('change', () => {
  audio.selectMidiOutput(midiSelect.value);
});

let replyTimer;
function showCommandReply(data) {
  const response = String(data?.response || '').trim();
  const transcript = String(data?.transcript || '').trim();
  // Local transcription can return only sound labels instead of spoken words.
  const noSpeech = /^(?:\([^()]+\)\s*)+$/.test(transcript)
    || /^Transcript:\s*"\(no speech detected\)"/i.test(response);
  clearTimeout(replyTimer);
  const caption = noSpeech
    ? 'No words detected. Move closer to the mic or type your request.'
    : response ? `Helium: ${response}` : 'Helium returned no reply. Check the tracks before retrying.';
  interimCaption.textContent = caption;
  replyTimer = setTimeout(() => {
    if (interimCaption.textContent === caption) interimCaption.textContent = '';
  }, 8000);
}

// WebSocket connection to local Node server (which bridges unmodified `agy` + MCP)
let ws = null;
function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);

  ws.onopen = () => {
    updateStatusPill();
  };

  ws.onmessage = (evt) => {
    let msg;
    try {
      msg = JSON.parse(evt.data);
    } catch {
      return;
    }

    if (msg.type === 'state') {
      if (state?.playing && !msg.data.playing) cancelVocalCountIn();
      state = msg.data;
      audio.updateState(state);
      visualizer?.updateVisualState(state.visuals);
      renderSessionHeader();
      renderHistoryControls();
      renderTracks();
      drawer.updateState(state);
      renderStreamLog(state.streamLog || []);
      updateStatusPill();
    } else if (msg.type === 'stream') {
      appendStreamCard(msg.data);
    } else if (msg.type === 'stream_update') {
      updateStreamCard(msg.data);
      if (ears.upload && msg.data?.inst?.startsWith('local_stt:') && msg.data.status === 'Working') {
        displayTranscript(msg.data.transcript);
      }
    } else if (msg.type === 'agy_status') {
      if (state) state.agyStatus = msg.data;
      if (!msg.data?.thinking) liveToolSteps = [];
      updateStatusPill();
    } else if (msg.type === 'agy_step') {
      handleAgyStep(msg.data);
    } else if (msg.type === 'agy_reply') {
      showCommandReply(msg.data);
    } else if (msg.type === 'export_request') {
      handleExportAction(msg.data?.format || 'all', msg.data?.loops || 1);
    } else if (msg.type === 'error') {
      interimCaption.textContent = `Error: ${msg.error}`;
      setTimeout(() => {
        if (interimCaption.textContent.startsWith('Error:')) interimCaption.textContent = '';
      }, 5000);
    }
  };

  ws.onclose = () => {
    ears.stopSpeech(false);
    cancelVocalCountIn();
    statusDot.className = 'status-dot';
    statusText.textContent = 'Reconnecting to studio server…';
    setTimeout(connectWs, 1500);
  };
}

function sendWs(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatJsonHtml(obj) {
  const raw = JSON.stringify(obj, null, 2);
  return escapeHtml(raw)
    .replace(/"([^"]+)":/g, '<span class="k">"$1"</span>:')
    .replace(/: "([^"]*)"/g, ': <span class="s">"$1"</span>')
    .replace(/: (-?\d+(\.\d+)?)/g, ': <span class="n">$1</span>');
}

function renderSessionHeader() {
  if (!state) return;
  const chords = (state.progression || []).map((p) => p.chord).join(' → ') || 'empty';
  sessionBadge.textContent = `${state.session} · ${state.bpm} BPM · ${state.style}`;
  btnPlay.textContent = state.playing ? '▶ Playing' : '⏸ Paused';
  btnPlay.classList.toggle('active', Boolean(state.playing));

  if (state.agyStatus?.model && modelSelect.value !== state.agyStatus.model) {
    modelSelect.value = state.agyStatus.model;
  }

  const headerObj = {
    session: state.session,
    bpm: state.bpm,
    window: state.window,
    style: state.style,
    voicing: state.voicing || 'close',
    chords,
  };
  sessionMeta.innerHTML = formatJsonHtml(headerObj);
}

function renderHistoryControls() {
  const hist = state?.history || {};
  const canUndo = Boolean(hist.canUndo);
  const canRedo = Boolean(hist.canRedo);
  const takes = Array.isArray(hist.takes) ? hist.takes : [];

  btnUndo.disabled = !canUndo;
  btnUndo.title = hist.lastUndoLabel
    ? `Undo: ${hist.lastUndoLabel} (Ctrl+Z)`
    : 'Nothing to undo (Ctrl+Z)';

  btnRedo.disabled = !canRedo;
  btnRedo.title = hist.lastRedoLabel
    ? `Redo: ${hist.lastRedoLabel} (Ctrl+Shift+Z)`
    : 'Nothing to redo (Ctrl+Shift+Z)';

  takesSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = takes.length > 0 ? `Takes (${takes.length})` : 'Takes (0)';
  takesSelect.appendChild(placeholder);

  for (const take of takes) {
    const opt = document.createElement('option');
    opt.value = take.name;
    opt.textContent = `${take.name} — ${take.summary}`;
    takesSelect.appendChild(opt);
  }
  takesSelect.disabled = takes.length === 0;
}

// The tool call can be taller than the whole log. Keep the latest spoken
// request visible independently of the scroll position of its JSON card.
const latestVoice = document.getElementById('latest-voice');
const editVoice = document.createElement('button');
editVoice.type = 'button';
editVoice.className = 'mute-btn';
editVoice.textContent = 'Correct';
editVoice.title = 'Edit the last transcript before sending it again';
editVoice.addEventListener('click', () => {
  if (promptInput.value) return;
  promptInput.value = editVoice.value;
  promptInput.focus();
  promptInput.select();
  editVoice.disabled = true;
});
promptInput.addEventListener('input', () => { editVoice.disabled = Boolean(promptInput.value); });

function showVoiceEntry(entry) {
  if (!entry?.status || entry.event !== 'voice.prompt') return;
  if (Number(latestVoice.dataset.id) > entry.id) return;
  latestVoice.dataset.id = String(entry.id);
  const actions = [entry.intent].flat().map(i => {
    if (i?.action === 'session.control' && i.bpm) return `Tempo ${i.bpm} BPM`;
    if (i?.action === 'session.control' && typeof i.playing === 'boolean') return i.playing ? 'Playing' : 'Paused';
    if (i?.action === 'compose.generate_drums') return i.drumKit ? `Drums (${i.drumKit})` : 'Drums';
    if (i?.action === 'compose.generate_bassline') return 'Bass line';
    return i?.action;
  }).filter(Boolean);
  const outcome = entry.status === 'Applied' ? actions.join(', ') : entry.status;
  const words = entry.transcript ? `“${entry.transcript}”` : '';
  const summary = ['Mic', words, outcome].filter(Boolean).join(' · ');
  latestVoice.textContent = latestVoice.title = summary;
  if (entry.transcript && (entry.status === 'No action' || entry.status === 'Failed')) {
    editVoice.value = entry.transcript;
    editVoice.disabled = Boolean(promptInput.value);
    latestVoice.append(' ', editVoice);
  }
  latestVoice.hidden = false;
}

function createLogCard(entry) {
  const div = document.createElement('div');
  const isTool = entry.event === 'tool.call';
  const isPitch = entry.event === 'pitch.note' || entry.event === 'voice.hum';
  div.className = `log-card${isTool ? ' tool' : isPitch ? ' pitch' : ''}`;
  if (entry.id) div.dataset.entryId = String(entry.id);
  if (entry.status && entry.event === 'voice.prompt') div.classList.add('voice');

  let display;
  if (entry.event === 'pitch.note') {
    display = {
      note: entry.note,
      dur: entry.dur,
      beat: entry.beat,
      hz: entry.hz,
    };
  } else if (entry.event === 'tool.call') {
    display = { t: entry.t, intent: entry.intent };
  } else {
    display = {
      t: entry.t,
      event: entry.event,
      inst: entry.inst || 'voice_engine',
      transcript: entry.transcript,
      status: entry.status,
      ...(entry.intent ? { intent: entry.intent } : {}),
    };
  }
  div.innerHTML = formatJsonHtml(display);
  return div;
}

const logHistory = document.getElementById('json-history');
const logWidth = document.getElementById('json-width');
let browsingLog = false;
let fitFrame = 0;

function fitLog() {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const cards = [...jsonLog.children];
    logHistory.textContent = browsingLog ? 'Live' : `History (${cards.length})`;
    logHistory.setAttribute('aria-pressed', String(browsingLog));
    for (const card of cards) {
      card.hidden = false;
      card.classList.remove('compact');
    }
    if (browsingLog || !cards.length) return;
    // A live log should never start on the closing brace of an older event.
    // Fit whole cards. One very large payload can scroll inside the panel.
    jsonLog.scrollTop = 0;
    const bottom = jsonLog.getBoundingClientRect().bottom - 8;
    // Try wrapping the latest event inline before resorting to scrolling.
    if (cards[0].getBoundingClientRect().bottom > bottom) cards[0].classList.add('compact');
    const firstPartial = cards.findIndex((card, i) => i > 0 && card.getBoundingClientRect().bottom > bottom);
    if (firstPartial >= 0) {
      for (const card of cards.slice(firstPartial)) card.hidden = true;
    }
  });
}

logHistory.addEventListener('click', () => {
  browsingLog = !browsingLog;
  jsonLog.scrollTop = 0;
  fitLog();
});
logWidth.addEventListener('click', () => {
  const wide = jsonPanel.classList.toggle('wide');
  logWidth.textContent = wide ? 'Narrow' : 'Widen';
  logWidth.setAttribute('aria-pressed', String(wide));
  fitLog();
});
new ResizeObserver(fitLog).observe(jsonLog);

function updateStreamCard(entry) {
  if (!entry?.id) return;
  showVoiceEntry(entry);
  const existing = jsonLog.querySelector(`[data-entry-id="${entry.id}"]`);
  if (existing) {
    existing.replaceWith(createLogCard(entry));
    fitLog();
  }
}

function renderStreamLog(entries) {
  latestVoice.hidden = true;
  delete latestVoice.dataset.id;
  showVoiceEntry(entries.findLast(e => e.event === 'voice.prompt' && e.status));
  const previous = jsonLog.scrollTop;
  const cards = entries.slice(-50).reverse().map(createLogCard);
  jsonLog.replaceChildren(...cards);
  jsonLog.scrollTop = browsingLog ? previous : 0;
  fitLog();
}

function appendStreamCard(entry) {
  showVoiceEntry(entry);
  jsonLog.prepend(createLogCard(entry));
  while (jsonLog.children.length > 50) jsonLog.lastChild.remove();
  fitLog();
}

function renderTracks() {
  if (!state) return;
  const tracks = Object.values(state.tracks || {});
  tracksRail.innerHTML = '';

  if (tracks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'track-card';
    empty.innerHTML = `
      <div class="track-name">No tracks yet</div>
      <div class="track-meta">Press Space once to listen. Say “Add a disco beat” and pause between commands.</div>
    `;
    tracksRail.appendChild(empty);
    return;
  }

  for (const tr of tracks) {
    const card = document.createElement('div');
    const meta = tr.role === 'vocals'
      ? (audio.vocalBuffer ? 'This tab' : 'No local audio')
      : `${tr.notes?.length || 0} notes · ch ${tr.midiChannel}`;
    card.className = `track-card${tr.muted ? ' muted' : ''}`;
    card.innerHTML = `
      <div class="track-row">
        <span class="track-name">${escapeHtml(tr.name)}</span>
        <button class="mute-btn">${tr.muted ? 'UNMUTE' : 'MUTE'}</button>
      </div>
      <div class="track-row">
        <span class="track-inst">${tr.role === 'vocals' ? 'Vocal loop' : escapeHtml(tr.inst)}</span>
        <span class="track-meta">${escapeHtml(meta)}</span>
      </div>
    `;
    card.querySelector('.mute-btn').addEventListener('click', () => {
      ensureAudioUnlocked();
      sendWs({
        type: 'direct_tool',
        tool: 'compose_set_patch',
        args: { track: tr.name, muted: !tr.muted },
      });
    });
    tracksRail.appendChild(card);
  }
}

function handleAgyStep(step) {
  if (!step) return;
  if (step.phase === 'tool_start' && step.toolName) {
    if (!liveToolSteps.includes(step.toolName)) liveToolSteps.push(step.toolName);
    if (step.streamEntryId) {
      const card = jsonLog.querySelector(`[data-entry-id="${step.streamEntryId}"]`);
      if (card) {
        let pills = card.querySelector('.live-step-pills');
        if (!pills) {
          pills = document.createElement('div');
          pills.className = 'live-step-pills';
          card.appendChild(pills);
        }
        pills.innerHTML = liveToolSteps
          .map((t) => `<span class="step-pill">⚡ Calling ${escapeHtml(t)}…</span>`)
          .join('');
      }
    }
  } else if (step.phase === 'turn_done') {
    liveToolSteps = [];
    jsonLog.querySelectorAll('.live-step-pills').forEach((el) => el.remove());
  }
  updateStatusPill();
}

function updateStatusPill() {
  const agy = state?.agyStatus || {};
  statusDot.className = 'status-dot';

  if (ears.vocalActive) {
    statusDot.classList.add('thinking');
    statusText.textContent = '🎤 Recording vocal audio take — synced to loop';
    return;
  }

  if (ears.humActive) {
    statusDot.classList.add('thinking');
    statusText.textContent = '🎵 Humming capture live — press H or Hum to transcribe';
    return;
  }

  if (agy.thinking) {
    statusDot.classList.add('thinking');
    const stepText =
      liveToolSteps.length > 0
        ? liveToolSteps.map((t) => `Calling ${t}…`).join(' → ')
        : `Helium (${agy.model || 'gemini-helium-low'}) composing…`;
    statusText.textContent = stepText;
  } else if (agy.connected) {
    statusDot.classList.add('connected');
    const micLabel = ears.speechActive ? ' · 🎙 Listening' : '';
    statusText.textContent = `Helium · ${agy.model || 'gemini-helium-low'} ready${micLabel}`;
  } else if (agy.lastError) {
    statusText.textContent = `agy: ${agy.lastError}`;
  } else {
    statusText.textContent = `Starting unmodified agy (${agy.model || 'gemini-helium-low'})…`;
  }
}

// Dual-Path Ears (Talk Audio -> Gemini Helium Native Audio + Hum-to-MIDI)
const ears = new StudioEars({
  getMicFilter: () => micFilter.value === 'filtered',
  getBpm: () => state?.bpm || 122,
  onVoiceAudio: async (blob, durationMs, signal) => {
    const resp = await fetch(`/api/voice-audio?durationMs=${encodeURIComponent(durationMs)}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type },
      body: blob,
      signal,
    });
    const data = await resp.json();
    if (signal.aborted) return;
    if (!resp.ok || !data.ok) throw new Error(data.error || 'Upload failed');
    const words = data.transcript || data.response?.match(/Transcript:\s*"([^"]+)"/i)?.[1];
    displayTranscript(words);
    showCommandReply(data);
  },
  onLevel: displayVoiceStatus,
  onInterim: (text) => {
    interimCaption.textContent = text || '';
  },
  onSpeechStatus: (active, label) => {
    micFilter.disabled = active || Boolean(ears.listener);
    syncMicControls();
    btnMic.classList.toggle('live', active);
    btnMic.textContent = active ? 'Stop · Space' : ears.listener ? 'Cancel · Space' : 'Listen · Space';
    btnMic.setAttribute('aria-pressed', String(active));
    btnMic.title = active ? 'Stop listening (Space). Escape discards unfinished speech.' : 'Start continuous voice commands (Space or M)';
    if (!active && label !== 'Mic off') interimCaption.textContent = label;
    if (active || label === 'Mic off') interimCaption.textContent = '';
    displayVoiceStatus(false, ears.commands.length);
    updateStatusPill();
  },
  onHumNote: (noteObj) => {
    interimCaption.textContent = `🎵 ${noteObj.note} (${noteObj.hz} Hz · ${noteObj.beat})`;
    sendWs({ type: 'pitch_preview', ...noteObj });
  },
  onHumFinished: (notes) => {
    interimCaption.textContent = `Sending ${notes.length} hummed notes to Gemini Helium…`;
    sendWs({
      type: 'voice_prompt',
      transcript: `Transcribe my hummed melody (${notes.length} notes) onto topLine.`,
      source: 'vocal_pitch_engine',
      humNotes: notes,
    });
    setTimeout(() => {
      if (interimCaption.textContent.startsWith('Sending')) interimCaption.textContent = '';
    }, 3500);
  },
  onVocalStatus: (active, label) => {
    syncMicControls();
    btnVocal.classList.toggle('live', active);
    btnVocal.textContent = active ? 'Finish loop' : 'Record loop';
    if (label) interimCaption.textContent = label;
    updateStatusPill();
  },
  onVocalFinished: async (blob, { bars }) => {
    try {
      interimCaption.textContent = '🎤 Aligning vocal take to loop…';
      await audio.setVocalAudioBlob(blob, { bars, latencyCompMs: 45 });
      sendWs({
        type: 'direct_tool',
        tool: 'vocals_register_take',
        args: { bars, latencyCompMs: 45 },
      });
      interimCaption.textContent = '🎤 Loop recorded. Use MUTE on the vocals track to silence playback.';
      setTimeout(() => {
        if (interimCaption.textContent.startsWith('🎤')) interimCaption.textContent = '';
      }, 4000);
    } catch (err) {
      interimCaption.textContent = `Vocal decode error: ${err.message}`;
    }
  },
});

const idleVocalLabel = btnVocal.textContent.trim();
let countIn = null;
let micOpening = false;

function syncMicControls() {
  btnMic.disabled = micOpening || ears.vocalActive || ears.humActive;
  btnHum.disabled = micOpening || ears.vocalActive || Boolean(ears.listener);
  btnVocal.disabled = micOpening || Boolean(ears.listener) || ears.humActive;
}

function cancelVocalCountIn() {
  if (!countIn) return false;
  countIn.abort();
  countIn = null;
  audio.cancelCountIn();
  ears.stopVocalCapture(false);
  btnVocal.textContent = idleVocalLabel;
  btnVocal.classList.remove('live');
  interimCaption.textContent = 'Count-in cancelled';
  return true;
}

async function toggleMicMode(toggle) {
  cancelVocalCountIn();
  micOpening = true;
  syncMicControls();
  try {
    await ensureAudioUnlocked();
    await toggle();
    updateStatusPill();
  } catch (err) {
    interimCaption.textContent = `Mic error: ${err.message}`;
  } finally {
    micOpening = false;
    syncMicControls();
  }
}

btnMic.addEventListener('click', async () => {
  if (ears.listener) {
    ears.stopSpeech(true);
    return;
  }
  if (ws?.readyState !== WebSocket.OPEN) {
    interimCaption.textContent = 'Wait for the studio to reconnect before listening.';
    return;
  }
  cancelVocalCountIn();
  if (ears.humActive || ears.vocalActive) return;
  // Begin in the original keyboard or pointer gesture. The mic stays live
  // until stopped, independent of the playback transport and response time.
  ensureAudioUnlocked().catch((err) => { interimCaption.textContent = err.message; });
  await ears.startSpeech();
});

window.addEventListener('pagehide', () => ears.stopSpeech(false));

btnHum.addEventListener('click', () => toggleMicMode(async () => {
  const active = await ears.toggleHum();
  btnHum.classList.toggle('hum-live', active);
  btnHum.textContent = active ? 'Finish melody' : 'Hum melody';
}));

btnVocal.addEventListener('click', async () => {
  if (cancelVocalCountIn()) return;
  if (ears.vocalActive) {
    ears.stopVocalCapture(true);
    return;
  }
  const request = new AbortController();
  countIn = request;
  btnVocal.textContent = 'Cancel count-in';
  btnVocal.classList.add('live');
  const failed = (err) => {
    if (request.signal.aborted) return;
    cancelVocalCountIn();
    interimCaption.textContent = `Vocal mic error: ${err.message}`;
  };
  try {
    const bars = state?.bars || 4;
    await ensureAudioUnlocked();
    if (request.signal.aborted) return;
    await ears.prepareVocalStream(request.signal);
    if (request.signal.aborted) return;
    if (!state?.playing) {
      sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: true } });
    }
    interimCaption.textContent = `🎤 After four clicks, your voice will record and repeat for ${bars} bars.`;
    audio.scheduleCountInAndRecord(async (bpm) => {
      if (request.signal.aborted) return;
      try {
        await ears.startVocalCapture({ bars, bpm });
        countIn = null;
      } catch (err) {
        failed(err);
      }
    });
  } catch (err) {
    failed(err);
  }
});

quantizeSelect.addEventListener('change', () => {
  audio.setQuantization(quantizeSelect.value);
});

async function loadStarterPresetsList() {
  try {
    const res = await fetch('/api/presets').then((r) => r.json());
    presetSelect.innerHTML = '<option value="">✨ Presets</option>';
    for (const p of res.presets || []) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} (${p.bpm} BPM)`;
      presetSelect.appendChild(opt);
    }
  } catch {}
}

presetSelect.addEventListener('change', async () => {
  const id = presetSelect.value;
  if (!id) return;
  await ensureAudioUnlocked();
  try {
    await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'POST' });
  } finally {
    presetSelect.value = '';
  }
});

async function handleExportAction(action, loops = 1) {
  if (!state) return;
  try {
    if (action === 'midi') {
      downloadMidiFile(loops);
      interimCaption.textContent = '⬇ Downloaded Standard MIDI (.mid)';
    } else if (action === 'wav') {
      interimCaption.textContent = '⏳ Rendering stereo WAV mixdown…';
      await exportStereoWavMixdown(state, audio, loops);
      interimCaption.textContent = '⬇ Downloaded Stereo Mixdown (.wav)';
    } else if (action === 'stems') {
      interimCaption.textContent = '⏳ Rendering individual WAV stems…';
      const names = await exportIndividualStemsZip(state, audio, loops);
      interimCaption.textContent = `⬇ Downloaded ${names.length} stems (.zip)`;
    } else if (action === 'all') {
      downloadMidiFile(loops);
      interimCaption.textContent = '⏳ Rendering stereo WAV + stems…';
      await exportStereoWavMixdown(state, audio, loops);
      await exportIndividualStemsZip(state, audio, loops);
      interimCaption.textContent = '⬇ Exported MIDI, stereo WAV, and stems!';
    } else if (action === 'save_json') {
      const a = document.createElement('a');
      a.href = '/api/session/export';
      a.download = '';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 300);
      interimCaption.textContent = '⬇ Saved portable .helium.json project';
    } else if (action === 'load_json') {
      projectFileInput.click();
      return;
    }
    setTimeout(() => {
      if (interimCaption.textContent.startsWith('⬇')) interimCaption.textContent = '';
    }, 3500);
  } catch (err) {
    interimCaption.textContent = `Export error: ${err.message}`;
  }
}

exportSelect.addEventListener('change', async () => {
  const action = exportSelect.value;
  exportSelect.value = '';
  if (!action) return;
  await handleExportAction(action, 1);
});

projectFileInput.addEventListener('change', async () => {
  const file = projectFileInput.files?.[0];
  projectFileInput.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const resp = await fetch('/api/session/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: text,
    });
    const res = await resp.json();
    interimCaption.textContent = res.ok
      ? `📂 Loaded project: ${res.session} (${res.bpm} BPM)`
      : `Import error: ${res.error}`;
  } catch (err) {
    interimCaption.textContent = `Import error: ${err.message}`;
  }
});

btnDrawer.addEventListener('click', () => {
  drawer.toggle();
});

promptForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await ensureAudioUnlocked();
  const text = promptInput.value.trim();
  if (!text) return;
  promptInput.value = '';
  editVoice.disabled = false;
  sendWs({ type: 'voice_prompt', transcript: text, source: 'voice_engine' });
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', async () => {
    await ensureAudioUnlocked();
    const prompt = chip.getAttribute('data-prompt');
    if (prompt) {
      sendWs({ type: 'voice_prompt', transcript: prompt, source: 'voice_engine' });
    }
  });
});

btnPlay.addEventListener('click', async () => {
  await ensureAudioUnlocked();
  sendWs({
    type: 'direct_tool',
    tool: 'session_control',
    args: { playing: !(state?.playing ?? true) },
  });
});

btnUndo.addEventListener('click', async () => {
  if (btnUndo.disabled) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_undo', args: { steps: 1 } });
});

btnRedo.addEventListener('click', async () => {
  if (btnRedo.disabled) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_redo', args: { steps: 1 } });
});

btnSaveTake.addEventListener('click', async () => {
  await ensureAudioUnlocked();
  const used = new Set((state?.history?.takes || []).map((take) => take.name.toLowerCase()));
  let nextNum = 1;
  while (used.has(`take ${nextNum}`)) nextNum++;
  const suggested = `Take ${nextNum}`;
  const name = window.prompt('Name this take (e.g. "Organ Version", "Take 1"):', suggested);
  if (name === null) return;
  sendWs({
    type: 'direct_tool',
    tool: 'session_save_take',
    args: { name: name.trim() },
  });
});

takesSelect.addEventListener('change', async () => {
  const name = takesSelect.value;
  if (!name) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_restore_take', args: { name } });
  takesSelect.value = '';
});

btnJson.addEventListener('click', () => {
  jsonPanel.classList.toggle('hidden');
  btnJson.classList.toggle('active', !jsonPanel.classList.contains('hidden'));
});

function toggleProjectionMode() {
  if (!visualizer) return;
  document.body.classList.toggle('projection-mode');
  const on = document.body.classList.contains('projection-mode');
  btnProject.classList.toggle('active', on);
}

btnProject.addEventListener('click', toggleProjectionMode);
statusPill.addEventListener('click', toggleProjectionMode);

btnClear.addEventListener('click', () => {
  cancelVocalCountIn();
  sendWs({ type: 'direct_tool', tool: 'session_control', args: { clearAll: true } });
});

modelSelect.addEventListener('change', () => {
  sendWs({ type: 'set_model', model: modelSelect.value });
});

// === Initial Setup / Link Local agy CLI ===
function renderSetupStatus(info) {
  chkAgyDot.className = `chk-dot ${info.agyFound ? 'ok' : 'err'}`;
  chkAgyDetail.textContent = info.agyFound
    ? `Found (${info.agySource}): ${info.agyPath}`
    : 'Not found on PATH or standard install locations';

  chkConnDot.className = `chk-dot ${info.agyConnected ? 'ok' : info.agyStarting ? 'warn' : 'err'}`;
  chkConnDetail.textContent = info.agyConnected
    ? `Connected (${info.model}) · MCP ${info.mcpUrl}`
    : info.agyStarting
      ? 'Starting local agy session…'
      : 'Not connected — sign in with `agy login` and click Test & Connect';

  chkFfmpegDot.className = `chk-dot ${info.ffmpegFound ? 'ok' : 'warn'}`;
  chkFfmpegDetail.textContent = info.ffmpegFound
    ? `Installed: ${info.ffmpegPath}`
    : 'Optional for compressed uploads. Listen sends WAV audio directly.';

  chkSttDot.className = `chk-dot ${info.sttFound ? 'ok' : 'warn'}`;
  chkSttDetail.textContent = info.sttFound
    ? `Detected (${info.sttBackend}): ${info.sttPath}`
    : 'Not installed — seamlessly using Native Gemini Helium Audio listening';

  if (info.sttMode && setupSttModeSelect) {
    setupSttModeSelect.value = info.sttMode;
  }
  if (typeof info.chatterFilter === 'boolean' && setupChatterCheckbox) {
    setupChatterCheckbox.checked = info.chatterFilter;
  }

  if (info.agyError && !info.agyConnected) {
    setupErrorBox.textContent = info.agyError;
    setupErrorBox.classList.remove('hidden');
  } else {
    setupErrorBox.classList.add('hidden');
  }

  if (document.activeElement !== setupAgyBinInput) {
    setupAgyBinInput.value = info.configuredAgyBin || '';
  }
  if (info.model) {
    setupModelSelect.value = info.model;
  }

  btnSetup.classList.toggle('active', !info.ready);
}

async function refreshSetupStatus({ autoOpenIfNeeded = false } = {}) {
  try {
    const info = await fetch('/api/setup/status').then((r) => r.json());
    renderSetupStatus(info);

    // Auto-open setup screen ONLY if agy isn't ready and isn't mid-startup
    if (autoOpenIfNeeded && !setupDismissed && !info.ready && !info.agyStarting) {
      setupModal.classList.remove('hidden');
    }
    return info;
  } catch {
    return null;
  }
}

function openSetupModal() {
  setupModal.classList.remove('hidden');
  refreshSetupStatus();
}

function closeSetupModal() {
  setupDismissed = true;
  setupModal.classList.add('hidden');
}

btnSetup.addEventListener('click', openSetupModal);
setupCloseBtn.addEventListener('click', closeSetupModal);
setupSkipBtn.addEventListener('click', closeSetupModal);

setupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  setupConnectBtn.disabled = true;
  setupConnectBtn.textContent = 'Connecting…';
  setupErrorBox.classList.add('hidden');

  try {
    const resp = await fetch('/api/setup/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agyBin: setupAgyBinInput.value.trim(),
        model: setupModelSelect.value,
        sttMode: setupSttModeSelect?.value || 'auto',
        chatterFilter: setupChatterCheckbox ? setupChatterCheckbox.checked : true,
      }),
    });
    const data = await resp.json();
    if (data.status) {
      renderSetupStatus(data.status);
      if (data.status.ready) {
        setTimeout(() => closeSetupModal(), 650);
      }
    } else if (data.error) {
      setupErrorBox.textContent = data.error;
      setupErrorBox.classList.remove('hidden');
    }
  } catch (err) {
    setupErrorBox.textContent = `Request failed: ${err.message}`;
    setupErrorBox.classList.remove('hidden');
  } finally {
    setupConnectBtn.disabled = false;
    setupConnectBtn.textContent = 'Test & Connect agy';
  }
});

// Keyboard shortcuts (ignored while typing inside input or setup modal)
window.addEventListener('keydown', async (e) => {
  if (e.isComposing) return;
  if (e.key === 'Escape' && (ears.listener || ears.commands.length)) {
    ears.stopSpeech(false);
    return;
  }
  if (
    e.target?.closest?.('input, textarea, select, [contenteditable="true"]') ||
    !setupModal.classList.contains('hidden')
  ) {
    if (e.key === 'Escape' && !setupModal.classList.contains('hidden')) {
      closeSetupModal();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      btnRedo.click();
    } else {
      btnUndo.click();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    btnRedo.click();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  if (e.repeat && ['m', 'h', 'v'].includes(e.key.toLowerCase())) return;
  if (e.key === 'Escape' && cancelVocalCountIn()) return;
  if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault();
    if (e.repeat) return;
    if (e.shiftKey) btnPlay.click();
    else btnMic.click();
  } else if (e.key.toLowerCase() === 'f') {
    toggleProjectionMode();
  } else if (e.key.toLowerCase() === 'j') {
    btnJson.click();
  } else if (e.key.toLowerCase() === 'm') {
    if (!e.repeat) btnMic.click();
  } else if (e.key.toLowerCase() === 'h') {
    btnHum.click();
  } else if (e.key.toLowerCase() === 'v') {
    btnVocal.click();
  } else if (e.key.toLowerCase() === 'd') {
    btnDrawer.click();
  }
});

// 60fps render loop + live clock
function animate() {
  requestAnimationFrame(animate);
  visualizer?.render(audio.getAudioMetrics());
  streamClock.textContent = `${((performance.now() - bootTime) / 1000).toFixed(2)}s`;
}

connectWs();
loadStarterPresetsList();
animate();
// Check local agy CLI health shortly after load (gives agy ~2.5s to finish initial handshake)
setTimeout(() => refreshSetupStatus({ autoOpenIfNeeded: true }), 2600);
