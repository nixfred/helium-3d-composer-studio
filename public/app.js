// Main frontend controller for Helium · 3D Composer Studio
import { initPerformance } from './performance.js';
import { StudioAudioEngine } from './audioEngine.js';
import { recordingBank } from './sampleBank.js';
import { StudioVisualizer, VISUAL_PALETTES } from './visualizer.js';
import { StudioEars, alignHumTiming, canUseLocalVoice, isNonverbalTranscript } from './ears.js';
import { StudioDrawer } from './studioDrawer.js';
import { StudioTutorials } from './tutorials.js';
import {
  downloadMidiFile,
  exportStereoWavMixdown,
  exportIndividualStemsZip,
} from './wavExporter.js';

const canvas = document.getElementById('scene-canvas');
const sessionBadge = document.getElementById('session-badge');
const tempoSlider = document.getElementById('tempo-slider');
const tempoReadout = document.getElementById('tempo-readout');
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
const btnTutorial = document.getElementById('btn-tutorial');
const tutorialPanelEl = document.getElementById('tutorial-panel');
const btnVisuals = document.getElementById('btn-visuals');
const visualsPanel = document.getElementById('visuals-panel');
const visCloseBtn = document.getElementById('vis-close-btn');
const visResetBtn = document.getElementById('vis-reset-btn');
const visZoomInput = document.getElementById('vis-zoom');
const visZoomVal = document.getElementById('vis-zoom-val');
const visZoomInBtn = document.getElementById('vis-zoom-in-btn');
const visZoomOutBtn = document.getElementById('vis-zoom-out-btn');
const visSpeedInput = document.getElementById('vis-speed');
const visSpeedVal = document.getElementById('vis-speed-val');
const visPaletteGrid = document.getElementById('vis-palette-grid');
const visColorCycle = document.getElementById('vis-color-cycle');
const visColorPrimary = document.getElementById('vis-color-primary');
const visColorSecondary = document.getElementById('vis-color-secondary');
const visColorClear = document.getElementById('vis-color-clear');
const visWireframe = document.getElementById('vis-wireframe');
const visRingShape = document.getElementById('vis-ring-shape');
const visNoteShape = document.getElementById('vis-note-shape');
const visCoreShape = document.getElementById('vis-core-shape');
const visGlowInput = document.getElementById('vis-glow');
const visGlowVal = document.getElementById('vis-glow-val');
const visLayerSlabs = document.getElementById('vis-layer-slabs');
const visLayerWave = document.getElementById('vis-layer-wave');
const visLayerStars = document.getElementById('vis-layer-stars');
const visLayerDiscs = document.getElementById('vis-layer-discs');
const visLayerClusters = document.getElementById('vis-layer-clusters');
const btnJson = document.getElementById('btn-json');
const btnProject = document.getElementById('btn-project');
const btnSetup = document.getElementById('btn-setup');
const btnHelp = document.getElementById('btn-help');
const btnClear = document.getElementById('btn-clear');
const btnMic = document.getElementById('btn-mic');
const btnMicSettings = document.getElementById('btn-mic-settings');
const micPopover = document.getElementById('mic-popover');
const micPopoverClose = document.getElementById('mic-popover-close');
const micDeviceSelect = document.getElementById('mic-device');
const micFilter = document.getElementById('mic-filter');
let micModeChosen = false;
try {
  const savedMode = localStorage.getItem('helium.commandMicMode');
  if (savedMode === 'direct' || savedMode === 'natural' || savedMode === 'filtered') {
    micFilter.value = savedMode;
    micModeChosen = true;
  } else {
    micFilter.value = 'direct';
  }
  const savedDevice = localStorage.getItem('helium.commandMicDevice');
  if (savedDevice) micDeviceSelect.dataset.savedDevice = savedDevice;
} catch { /* Storage is optional in private browsing. */ }

const btnHum = document.getElementById('btn-hum');
const humTiming = document.getElementById('hum-timing');
const btnVocal = document.getElementById('btn-vocal');
const modelSelect = document.getElementById('model-select');
const midiSelect = document.getElementById('midi-select');
const promptForm = document.getElementById('prompt-form');
const promptInput = document.getElementById('prompt-input');
const interimCaption = document.getElementById('interim-caption');
const voiceBar = document.getElementById('voice-bar');
const voiceActivity = document.getElementById('voice-activity');
const voiceMeter = document.getElementById('voice-meter');
const voiceMeterFill = document.getElementById('voice-meter-fill');
const voiceMeterThreshold = document.getElementById('voice-meter-threshold');
const btnSendNow = document.getElementById('btn-send-now');
const voiceHeard = document.getElementById('voice-heard');
const voiceOutcome = document.getElementById('voice-outcome');
const voiceLiveTools = document.getElementById('voice-live-tools');
const btnVoiceMode = document.getElementById('btn-voice-mode');
const btnVoiceDevice = document.getElementById('btn-voice-device');
const btnVoiceCorrect = document.getElementById('btn-voice-correct');
const btnVoiceUndo = document.getElementById('btn-voice-undo');
const btnVoiceMicPick = document.getElementById('btn-voice-mic-pick');

function shortenMicLabel(label) {
  const raw = String(label || '').trim();
  if (!raw) return 'Default mic';
  // Strip verbose Linux/ALSA/Chromium prefixes like "Default - Alder Lake PCH-P High Definition Audio Controller "
  let clean = raw
    .replace(/^Default\s*-\s*/i, '')
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .replace(/^.*High Definition Audio Controller\s+/i, '')
    .replace(/\s+Analog Stereo$/i, '')
    .replace(/\s+Mono$/i, '')
    .trim();
  if (clean.length > 26) clean = `${clean.slice(0, 25)}…`;
  return clean || raw.slice(0, 26);
}

const MIC_MODE_PILL = {
  direct: { text: '🎧 Direct', title: 'Headphones / Direct mode (WebRTC echo cancellation OFF — zero dropouts). Click to switch to Speakers mode.' },
  natural: { text: '🔊 Speakers', title: 'Speakers mode (echo cancellation ON, noise suppression OFF). Click to switch to Noisy room filter.' },
  filtered: { text: '🔇 Filtered', title: 'Noisy room mode (echo cancellation + noise suppression ON). Click to switch to Headphones Direct.' },
};

const TOOL_LABELS = {
  session_get_state: 'Checking session',
  compose_generate_harmony: 'Chords',
  compose_set_style: 'Groove & style',
  compose_set_progression: 'Chord progression',
  compose_generate_bassline: 'Bass line',
  compose_generate_arp: 'Arpeggiator',
  compose_generate_drums: 'Drums',
  compose_clean_mix: 'Clean mix',
  compose_set_patch: 'Sound / mix',
  transcribe_vocal_melody: 'Melody',
  session_control: 'Session control',
  session_undo: 'Undo',
  session_redo: 'Redo',
  session_save_take: 'Save take',
  session_restore_take: 'Restore take',
  compose_create_section: 'New section',
  compose_set_arrangement: 'Arrangement',
  compose_switch_section: 'Switch section',
  session_export: 'Export',
  session_load_preset: 'Preset',
};

function formatToolStepLabel(toolName) {
  const clean = String(toolName || '').replace(/^helium-daw[._/-]/, '');
  return TOOL_LABELS[clean] || clean.replace(/^(compose|session)_/, '').replace(/_/g, ' ');
}

function formatActionSummary(i) {
  if (!i || !i.action) return '';
  switch (i.action) {
    case 'compose.generate_harmony':
      return i.inst ? `Chords (${i.inst.replace(/_/g, ' ')})` : 'Chords';
    case 'compose.set_style':
      return i.style ? `Style: ${i.style}${i.bpm ? ` · ${i.bpm} BPM` : ''}` : 'Style updated';
    case 'compose.set_progression':
      return Array.isArray(i.chords) && i.chords.length ? `Chords: ${i.chords.join(' → ')}` : 'Progression updated';
    case 'compose.generate_bassline':
      return i.inst ? `Bass (${i.inst.replace(/_/g, ' ')})` : 'Bass line';
    case 'compose.generate_arp':
      return 'Sparkling arp';
    case 'compose.generate_drums':
      return i.drumKit ? `Drums (${i.drumKit.replace(/_/g, ' ')})` : 'Drums';
    case 'compose.set_patch':
      if (typeof i.muted === 'boolean') return `${i.muted ? 'Muted' : 'Unmuted'} ${i.track || 'track'}`;
      if (typeof i.solo === 'boolean') return `${i.solo ? 'Soloed' : 'Unsoloed'} ${i.track || 'track'}`;
      if (i.drumKit) return `Drums → ${i.drumKit.replace(/_/g, ' ')}`;
      if (i.voicing) return `${i.track || 'Harmony'} voicing: ${i.voicing}`;
      if (i.fx && Object.keys(i.fx).length > 0) return `Updated ${i.track || 'track'} FX`;
      return i.inst ? `${i.track || 'Track'} → ${i.inst.replace(/_/g, ' ')}` : `Updated ${i.track || 'track'}`;
    case 'compose.clean_mix': return 'Clean mix applied';
    case 'transcribe.vocal_melody':
      return `Transcribed melody (${i.track || 'topLine'})`;
    case 'session.control':
      if (i.clearAll) return 'Cleared session';
      if (i.clearTrack) return `Removed ${i.clearTrack}`;
      if (i.bpm) return `Tempo ${i.bpm} BPM`;
      if (i.key) return `Key: ${i.key}`;
      if (typeof i.playing === 'boolean') return i.playing ? 'Playing' : 'Paused';
      if (i.visuals) return 'Visuals updated';
      if (typeof i.swing === 'number') return `Swing ${Math.round(i.swing * 100)}%`;
      return 'Session updated';
    case 'session.undo':
      return i.undone ? `Undid ${i.undone}` : 'Undid last edit';
    case 'session.redo':
      return i.redone ? `Redid ${i.redone}` : 'Redid edit';
    case 'session.save_take':
      return i.name ? `Saved “${i.name}”` : 'Saved take';
    case 'session.restore_take':
      return i.name ? `Restored “${i.name}”` : 'Restored take';
    case 'compose.create_section':
      return i.name ? `Created ${i.name}` : 'Created section';
    case 'compose.switch_section':
      return i.name ? `Switched to ${i.name}` : 'Switched section';
    case 'compose.set_arrangement':
      return 'Updated arrangement';
    case 'session.load_preset':
      return i.preset ? `Loaded ${i.preset}` : 'Loaded preset';
    case 'session.export':
      return `Exporting ${i.format || 'project'}`;
    case 'chatter.ignored':
      return 'Chatter ignored';
    default:
      return i.action;
  }
}

function formatIntentList(intent) {
  return [intent].flat().map(formatActionSummary).filter(Boolean).join(', ');
}

const voiceUi = {
  speaking: false,
  holdMode: false,
  speechMs: 0,
  deviceLabel: '',
  pending: 0,
  uploading: false,
  transcribing: false,
  composing: false,
  deadMic: false,
  rms: 0,
  threshold: 0.0016,
  heard: '',
  outcome: '',
  outcomeKind: '', // '' | 'applied' | 'warn' | 'error'
  lastTranscript: '',
  canUndo: false,
  showMicPick: false,
  hideTimer: null,
};

function scheduleVoiceIdleHide(delayMs = 10000) {
  clearTimeout(voiceUi.hideTimer);
  voiceUi.hideTimer = setTimeout(() => {
    if (!voiceUi.speaking && !voiceUi.uploading && !voiceUi.transcribing && !voiceUi.composing && !state?.agyStatus?.thinking) {
      voiceUi.heard = '';
      voiceUi.outcome = '';
      voiceUi.outcomeKind = '';
      voiceUi.canUndo = false;
      voiceUi.showMicPick = false;
      renderVoiceBar();
    }
  }, delayMs);
}

function renderVoiceBar() {
  const active = ears.speechActive;
  const hold = Boolean(active && (voiceUi.holdMode || ears.holdMode));
  const thinking = Boolean(voiceUi.composing || state?.agyStatus?.thinking);
  // The audio POST stays open through composition. The transcript arrives
  // over the socket as soon as recognition finishes.
  const busyTranscribing = voiceUi.transcribing;
  const hasMessage = Boolean(voiceUi.heard || voiceUi.outcome || liveToolSteps.length);
  const shouldShow = active || voiceUi.pending > 0 || busyTranscribing || thinking || hasMessage;

  if (voiceBar.hidden !== !shouldShow) voiceBar.hidden = !shouldShow;
  if (!shouldShow) return;

  voiceBar.classList.remove('hearing', 'transcribing', 'composing', 'applied', 'warn', 'error');

  let stateLabel = 'Mic off';
  let tone = '';
  if (active && voiceUi.deadMic && !busyTranscribing && !thinking) {
    stateLabel = 'No mic signal';
    tone = 'warn';
  } else if (hold) {
    const secs = (voiceUi.speechMs / 1000).toFixed(1);
    stateLabel = `Recording ${secs}s`;
    tone = 'hearing';
  } else if (active && voiceUi.speaking) {
    stateLabel = 'Hearing you…';
    tone = 'hearing';
  } else if (busyTranscribing) {
    stateLabel = 'Transcribing…';
    tone = 'transcribing';
  } else if (thinking) {
    stateLabel = 'Composing…';
    tone = 'composing';
  } else if (active) {
    stateLabel = 'Listening';
    tone = voiceUi.outcomeKind;
  } else if (voiceUi.outcomeKind === 'applied') {
    stateLabel = 'Applied';
    tone = 'applied';
  } else if (voiceUi.outcomeKind === 'warn') {
    stateLabel = 'Voice';
    tone = 'warn';
  } else if (voiceUi.outcomeKind === 'error') {
    stateLabel = 'Error';
    tone = 'error';
  } else {
    stateLabel = 'Studio';
  }

  const waiting = voiceUi.pending - Number(voiceUi.uploading);
  if (waiting > 0) stateLabel += ` · ${waiting} queued`;
  if (tone) voiceBar.classList.add(tone);
  if (voiceActivity.textContent !== stateLabel) voiceActivity.textContent = stateLabel;

  // Live VU meter when mic is open (perceptually scaled so even quiet -30 dB mics visibly register)
  voiceMeter.hidden = !active;
  if (active) {
    const pct = Math.min(100, Math.round(Math.pow(Math.max(0, voiceUi.rms) / 0.10, 0.45) * 100));
    const thrPct = Math.min(90, Math.max(8, Math.round(Math.pow(Math.max(0.001, voiceUi.threshold) / 0.10, 0.45) * 100)));
    voiceMeterFill.style.width = `${pct}%`;
    voiceMeterThreshold.style.left = `${thrPct}%`;
    voiceMeterThreshold.hidden = hold;
  }

  // Inline "Send now" while actively speaking in hands-free mode
  btnSendNow.hidden = !(active && voiceUi.speaking && !hold);

  // Transcript / guidance text
  let heardText = hold ? 'Release Space when finished speaking' : voiceUi.heard;
  if (!hold && active && voiceUi.speaking) {
    heardText = 'Pause to send or press Enter now';
  } else if (!hold && busyTranscribing) {
    heardText = 'Listening for words…';
  } else if (!heardText && active && !voiceUi.outcome) {
    heardText = voiceUi.deadMic
      ? 'Check your selected microphone or OS input mute.'
      : 'Speak a command or hold Space for push-to-talk';
  }
  if (voiceHeard.textContent !== heardText) {
    voiceHeard.textContent = heardText;
    voiceHeard.title = heardText;
  }

  // Outcome badge
  const showOutcome = Boolean(voiceUi.outcome) && !busyTranscribing && !hold && !(active && voiceUi.speaking);
  voiceOutcome.hidden = !showOutcome;
  if (showOutcome && voiceOutcome.textContent !== voiceUi.outcome) {
    voiceOutcome.textContent = voiceUi.outcome;
  }

  // Live tool progress pills inside the voice bar (visible even when JSON log is hidden!)
  const showTools = thinking && liveToolSteps.length > 0;
  voiceLiveTools.hidden = !showTools;
  if (showTools) {
    voiceLiveTools.innerHTML = liveToolSteps
      .map((t) => `<span class="step-pill">⚡ ${escapeHtml(formatToolStepLabel(t))}…</span>`)
      .join('');
  }

  // Live mode & active mic pills visible while listening so wrong mic / AEC mode is immediately obvious
  const modeInfo = MIC_MODE_PILL[micFilter.value] || MIC_MODE_PILL.direct;
  btnVoiceMode.hidden = !active;
  if (active) {
    if (btnVoiceMode.textContent !== modeInfo.text) btnVoiceMode.textContent = modeInfo.text;
    btnVoiceMode.title = modeInfo.title;
  }
  const activeDev = voiceUi.deviceLabel || ears.activeDeviceLabel || '';
  btnVoiceDevice.hidden = !active;
  if (active) {
    const label = `🎙 ${shortenMicLabel(activeDev)} ▾`;
    if (btnVoiceDevice.textContent !== label) btnVoiceDevice.textContent = label;
    btnVoiceDevice.title = activeDev
      ? `Active microphone: ${activeDev} — click to switch`
      : 'Click to choose your microphone';
  }

  // Quick recovery / control buttons
  btnVoiceCorrect.hidden = !voiceUi.lastTranscript || busyTranscribing || thinking || hold || (active && voiceUi.speaking);
  btnVoiceUndo.hidden = !(voiceUi.canUndo && state?.history?.canUndo) || busyTranscribing || thinking || hold;
  btnVoiceMicPick.hidden = active || !(voiceUi.showMicPick || voiceUi.deadMic);
}

function displayVoiceStatus(speaking, pending, meter = null) {
  voiceUi.speaking = Boolean(speaking);
  voiceUi.pending = Number(pending) || 0;
  if (meter) {
    voiceUi.rms = meter.rms || 0;
    voiceUi.threshold = meter.threshold || 0.0016;
    voiceUi.speechMs = meter.speechMs || 0;
    voiceUi.holdMode = Boolean(meter.holdMode);
    if (meter.deviceLabel) voiceUi.deviceLabel = meter.deviceLabel;
  } else if (!ears.speechActive) {
    voiceUi.rms = 0;
    voiceUi.holdMode = false;
    voiceUi.speechMs = 0;
  }
  if (speaking && ears.speechActive) {
    clearTimeout(voiceUi.hideTimer);
    voiceUi.heard = '';
    voiceUi.outcome = '';
    voiceUi.outcomeKind = '';
    voiceUi.canUndo = false;
    voiceUi.showMicPick = false;
  }
  renderVoiceBar();
}

// A microphone result arrives over both the event stream and HTTP. Keep
// the last real command available for correction across either delivery.
function ignoreMicResult() {
  voiceUi.transcribing = false;
  voiceUi.composing = false;
  voiceUi.heard = '';
  voiceUi.outcome = '';
  voiceUi.outcomeKind = '';
  voiceUi.showMicPick = false;
  renderVoiceBar();
  updateStatusPill();
}

function isQuietEntry(entry) {
  return entry.status === 'No words detected' ||
    (entry.transcript && entry.status !== 'Failed' && isNonverbalTranscript(entry.transcript));
}

function syncVoiceBarFromStreamEntry(entry) {
  if (!entry || entry.event !== 'voice.prompt') return;
  if (isQuietEntry(entry)) return ignoreMicResult();
  clearTimeout(voiceUi.hideTimer);
  if (!entry.status) {
    if (entry.transcript) {
      voiceUi.heard = `“${entry.transcript}”`;
      voiceUi.lastTranscript = entry.transcript;
    }
    if (entry.intent) {
      const isChatter = entry.intent?.action === 'chatter.ignored';
      if (isChatter) {
        voiceUi.composing = false;
        voiceUi.outcome = '💬 Chatter ignored';
        voiceUi.outcomeKind = '';
        voiceUi.canUndo = false;
        scheduleVoiceIdleHide(8000);
      } else {
        const summary = formatIntentList(entry.intent);
        voiceUi.outcome = summary ? `✓ ${summary}` : '✓ Applied';
        voiceUi.outcomeKind = 'applied';
        voiceUi.canUndo = true;
      }
    }
    renderVoiceBar();
    return;
  }
  if (entry.status === 'Transcribing') {
    voiceUi.transcribing = true;
    voiceUi.composing = false;
    clearTimeout(replyTimer);
    interimCaption.textContent = '';
    voiceUi.outcome = '';
    voiceUi.outcomeKind = '';
    voiceUi.canUndo = false;
  } else if (entry.status === 'Working') {
    voiceUi.transcribing = false;
    voiceUi.composing = true;
    if (entry.transcript) {
      voiceUi.heard = `“${entry.transcript}”`;
      voiceUi.lastTranscript = entry.transcript;
    }
    voiceUi.outcome = '';
    voiceUi.outcomeKind = '';
  } else if (entry.status === 'Applied') {
    voiceUi.transcribing = false;
    voiceUi.composing = false;
    if (entry.transcript) {
      voiceUi.heard = `“${entry.transcript}”`;
      voiceUi.lastTranscript = entry.transcript;
    }
    const summary = formatIntentList(entry.intent);
    voiceUi.outcome = summary ? `✓ ${summary}` : '✓ Applied';
    voiceUi.outcomeKind = 'applied';
    voiceUi.canUndo = true;
    voiceUi.showMicPick = false;
    scheduleVoiceIdleHide(10000);
  } else if (entry.status === 'No action') {
    voiceUi.transcribing = false;
    voiceUi.composing = false;
    if (entry.transcript) {
      voiceUi.heard = `“${entry.transcript}”`;
      voiceUi.lastTranscript = entry.transcript;
    }
    const isChatter = entry.intent?.action === 'chatter.ignored';
    voiceUi.outcome = isChatter ? '💬 Chatter ignored' : 'No track change';
    voiceUi.outcomeKind = isChatter ? '' : 'warn';
    voiceUi.canUndo = false;
    scheduleVoiceIdleHide(8000);
  } else if (entry.status === 'Failed') {
    voiceUi.transcribing = false;
    voiceUi.composing = false;
    voiceUi.heard = entry.transcript ? `“${entry.transcript}”` : '';
    voiceUi.lastTranscript = entry.transcript || '';
    voiceUi.outcome = 'Command failed';
    voiceUi.outcomeKind = 'error';
    voiceUi.canUndo = false;
    scheduleVoiceIdleHide(9000);
  }
  renderVoiceBar();
  updateStatusPill();
}

const statusPill = document.getElementById('status-pill');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const quantizeBadge = document.getElementById('quantize-badge');

// Setup & Help modal elements
const setupModal = document.getElementById('setup-modal');
const setupCloseBtn = document.getElementById('setup-close-btn');
const setupSkipBtn = document.getElementById('setup-skip-btn');
const setupForm = document.getElementById('setup-form');
const setupAgyBinInput = document.getElementById('setup-agy-bin');
const setupComposerSelect = document.getElementById('setup-composer');
const setupLanguageSelect = document.getElementById('setup-language');
const setupOllamaUrlInput = document.getElementById('setup-ollama-url');
const setupOllamaFindBtn = document.getElementById('setup-ollama-find');
const setupOllamaModelSelect = document.getElementById('setup-ollama-model');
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
const chkToolsDot = document.getElementById('chk-tools-dot');
const chkToolsDetail = document.getElementById('chk-tools-detail');

const helpModal = document.getElementById('help-modal');
const helpCloseBtn = document.getElementById('help-close-btn');
const helpDoneBtn = document.getElementById('help-done-btn');
const helpMicBtn = document.getElementById('help-mic-btn');

const trackCardMap = new Map();
const trackPulseTimers = new Map();

function pulseTrackCard(trackName) {
  const card = trackCardMap.get(trackName);
  if (!card) return;
  card.classList.add('active-pulse');
  clearTimeout(trackPulseTimers.get(trackName));
  trackPulseTimers.set(
    trackName,
    setTimeout(() => card.classList.remove('active-pulse'), 130),
  );
}

let liveToolSteps = [];

let state = null;
let choosingInstrument = true;
let sessionGeneration = 0;
let resetting = false;
let openingRequest = false;
let legacyPart = null;
const starter = document.getElementById('starter');
const resumeProject = document.getElementById('resume-project');
const starterSaved = document.getElementById('starter-saved');
const starterHint = document.getElementById('starter-hint');
const hintText = starterHint.innerHTML;
const firstPlaceholder = promptInput.placeholder;

function syncPlayback() {
  if (!state) return;
  const count = Object.keys(state.tracks || {}).length;
  starterSaved.hidden = resetting || !count;
  promptInput.placeholder = tutorials.isOpen && tutorials.activeSongId ? 'Say or send the tutorial prompt'
    : choosingInstrument ? firstPlaceholder : 'Type a request, e.g. “Add guitar”';
  resumeProject.textContent = 'Resume ' + state.style + ' · ' + state.bpm + ' BPM';
  document.body.classList.toggle('choosing-instrument', choosingInstrument);
  // A second tab may have a song running. Never pause that client or let
  // its song leak into a new tab on the first click or mic permission.
  audio.updateState(choosingInstrument ? { ...state, playing: false, tracks: {} } : state);
  renderSessionHeader();
}

function enterProject() {
  if (resetting) return;
  choosingInstrument = false;
  openingRequest = false;
  syncPlayback();
}

function quietStudio() {
  sessionGeneration++;
  openingRequest = false;
  legacyPart = null;
  choosingInstrument = true;
  cancelVocalCountIn();
  ears.stopSpeech(false);
  ears.stopHum(false);
  ears.stopVocalCapture(false);
  audio.silence();
  audioUnlocked = false;
  clearTimeout(replyTimer);
  clearTimeout(voiceUi.hideTimer);
  Object.assign(voiceUi, {
    lastTranscript: '', heard: '', outcome: '', outcomeKind: '', canUndo: false,
    speaking: false, composing: false, transcribing: false, showMicPick: false,
  });
  liveToolSteps = [];
  renderVoiceBar();
  btnHum.classList.remove('hum-live');
  btnHum.textContent = '🎵 Hum';
  interimCaption.textContent = '';
  promptInput.value = '';
  starterHint.innerHTML = hintText;
  performanceStudio.enable(false);
  drawer.toggle(false);
  syncMicControls();
  syncPlayback();
}

function startOver(lesson = null) {
  quietStudio();
  if (!state || ws?.readyState !== WebSocket.OPEN) {
    interimCaption.textContent = 'Audio stopped. Reconnect before starting over.';
    return false;
  }
  if (resetting) return false;
  return clearForStart(lesson);
}

function clearForStart(lesson) {
  const populated = Object.keys(state.tracks).length || Object.keys(state.sections || {}).length;
  if (!populated && !lesson && !legacyPart) {
    if (state.playing) sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: false } });
    return true;
  }
  resetting = true;
  starterSaved.hidden = true;
  if (populated) {
    sendWs({ type: 'direct_tool', tool: 'session_save_take',
      args: { description: lesson ? 'Before tutorial: ' + lesson.title : 'Before Start Over' } });
  }
  sendWs({ type: 'direct_tool', tool: 'session_control',
    args: { clearAll: true, playing: false, ...(lesson ? { bpm: lesson.bpm, key: lesson.key } : {}) } });
  return true;
}

// Older sessions can keep their in-memory undo stacks when the browser is
// updated. Wait for the empty snapshot before unmuting their first choice.
function startLegacyPart(name) {
  if (name === 'resume') {
    enterProject();
    sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: true } });
    return;
  }
  const parts = {
    drums: ['compose_generate_drums', { drumKit: 'acoustic_disco' }],
    bass: ['compose_generate_bassline', { instrument: 'upright_bass' }],
    piano: ['compose_generate_harmony', { track: 'piano', instrument: 'grand_piano' }],
    guitar: ['compose_generate_harmony', { track: 'guitar', instrument: 'nylon_guitar' }],
    strings: ['compose_generate_harmony', { track: 'strings', instrument: 'studio_strings' }],
    arpeggiator: ['compose_generate_arp', {}],
  };
  legacyPart = parts[name];
  if (!legacyPart) return;
  clearForStart();
}

starter.addEventListener('click', async (e) => {
  const button = e.target.closest('button');
  if (!button || !choosingInstrument || resetting || starter.hasAttribute('aria-busy')) return;
  if (!state || ws?.readyState !== WebSocket.OPEN) {
    starterHint.textContent = 'Waiting for the studio to connect. Try again in a moment.';
    return;
  }
  const revision = state.editRevision;
  const generation = sessionGeneration;
  starter.setAttribute('aria-busy', 'true');
  starterHint.textContent = 'Loading instruments…';
  try {
    await ensureAudioUnlocked();
    if (!choosingInstrument || generation !== sessionGeneration) return;
    if (ws?.readyState !== WebSocket.OPEN) throw new Error('Studio disconnected. Try again once connected.');
    const transcript = button === resumeProject ? 'Resume project' : 'Add ' + button.dataset.first;
    if (revision == null) startLegacyPart(button === resumeProject ? 'resume' : button.dataset.first);
    else sendWs({ type: 'voice_prompt', transcript, source: 'starter', openingRevision: revision });
    starterHint.innerHTML = hintText;
  } catch (error) {
    starterHint.textContent = error.message;
  } finally {
    starter.removeAttribute('aria-busy');
  }
});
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
  btnVisuals.disabled = true;
  btnVisuals.title = 'Visualizer options require WebGL 2.';
  statusPill.removeAttribute('title');
  statusPill.style.cursor = 'default';
}
const tutorials = new StudioTutorials(tutorialPanelEl, {
  onToggle: (open) => {
    document.body.classList.toggle('tutorial-open', open);
    if (open) {
      tutorials.activeSongId = null;
      quietStudio();
      if (state?.playing) sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: false } });
    }
    syncPlayback();
    btnTutorial?.classList.toggle('active', open);
    btnTutorial?.setAttribute('aria-expanded', String(open));
    if (open) clearHumTiming();
  },
  onSendPrompt: async (prompt) => {
    if (resetting || ws?.readyState !== WebSocket.OPEN) {
      interimCaption.textContent = 'Wait for the studio to be ready, then send the prompt.';
      return false;
    }
    const generation = sessionGeneration;
    await ensureAudioUnlocked();
    if (generation !== sessionGeneration || ws?.readyState !== WebSocket.OPEN) return false;
    clearTimeout(voiceUi.hideTimer);
    voiceUi.heard = `“${prompt}”`;
    voiceUi.lastTranscript = prompt;
    voiceUi.composing = true;
    voiceUi.outcome = '';
    voiceUi.outcomeKind = '';
    voiceUi.canUndo = false;
    renderVoiceBar();
    sendWs({ type: 'voice_prompt', transcript: prompt, source: 'tutorial' });
  },
  onClearSession: startOver,
  onFeedback: (text) => {
    clearTimeout(replyTimer);
    interimCaption.textContent = text;
    replyTimer = setTimeout(() => {
      if (interimCaption.textContent === text) interimCaption.textContent = '';
    }, 3500);
  },
});

btnTutorial?.addEventListener('click', () => {
  tutorials.toggle();
});

const drawer = new StudioDrawer(studioDrawerEl, {
  onToggle: (open) => {
    btnDrawer.classList.toggle('active', open);
    btnDrawer.setAttribute('aria-expanded', String(open));
  },
  onDirectTool: (tool, args) => {
    ensureAudioUnlocked();
    if (args.instrument && audio.acoustic && !recordingBank({ inst: args.instrument }, false)) {
      midiSelect.value = 'patches';
      applySound();
    }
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
    if (track?.name) pulseTrackCard(track.name);
  },
  onQuantizeState: ({ pending, mode, beatsUntilCommit }) => {
    if (pending) {
      const b = Math.max(1, Math.ceil(beatsUntilCommit));
      quantizeBadge.textContent = `⏱ Drops in ${b} ${b === 1 ? 'beat' : 'beats'} (${mode})`;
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

audio.onSampleError = (message) => {
  interimCaption.textContent = message;
  console.warn(message);
};

async function ensureAudioUnlocked() {
  if (!audioUnlocked) {
    const generation = sessionGeneration;
    await audio.init();
    if (generation !== sessionGeneration) return;
    audioUnlocked = true;
    if (state) syncPlayback();
    refreshMidiOutputs();
  } else if (audio.ctx?.state === 'suspended') {
    await audio.ctx.resume();
  }
}

async function refreshMidiOutputs() {
  const choice = () => audio.selectedMidiOutput ? 'midi:' + audio.selectedMidiOutput.id : audio.acoustic ? 'acoustic' : 'patches';
  const discover = midiSelect.value === 'devices';
  midiSelect.value = choice();
  renderTracks();
  if (!discover) return;
  const outputs = await audio.listMidiOutputs();
  for (const option of [...midiSelect.options]) if (option.value.startsWith('midi:')) option.remove();
  for (const out of outputs) midiSelect.add(new Option('MIDI · ' + out.name, 'midi:' + out.id));
  if (audio.selectedMidiOutput && !outputs.some(out => out.id === audio.selectedMidiOutput.id)) audio.selectMidiOutput('');
  midiSelect.value = choice();
  interimCaption.textContent = outputs.length ? 'Choose a MIDI output from the sound menu.' : 'No MIDI outputs available.';
}

function applySound() {
  const id = midiSelect.value;
  audio.selectMidiOutput(id.startsWith('midi:') ? id.slice(5) : '');
  audio.setAcoustic(id === 'acoustic');
  refreshMidiOutputs();
}

midiSelect.addEventListener('change', () => {
  if (midiSelect.value === 'devices') refreshMidiOutputs();
  else applySound();
});

let replyTimer;
function showCommandReply(data) {
  if (choosingInstrument && openingRequest && (data?.started || (data?.status === 'Applied' && data.started !== false))) enterProject();
  const response = String(data?.response || '').trim();
  const transcript = String(data?.transcript || response.match(/Transcript:\s*"([^"]*)"/i)?.[1] || '').trim();
  if (isQuietEntry({ ...data, transcript }) || (!transcript && data?.filtered)) return ignoreMicResult();
  if (transcript) {
    voiceUi.heard = `“${transcript}”`;
    voiceUi.lastTranscript = transcript;
    voiceUi.showMicPick = false;
  }
  voiceUi.transcribing = false;
  voiceUi.composing = false;
  clearTimeout(replyTimer);

  let caption = '';
  if (data?.permissionHint) {
    caption = 'Helium heard your request, but live DAW tool access isn’t enabled yet — open ⚙ Setup for details.';
    voiceUi.outcome = 'Tool access off (see Setup)';
    voiceUi.outcomeKind = 'warn';
  } else if (data?.filtered) {
    caption = '';
    if (transcript) voiceUi.heard = `“${transcript}”`;
    voiceUi.outcome = '💬 Chatter ignored';
    voiceUi.outcomeKind = '';
  } else if (response) {
    const cleanReply = response.replace(/^Transcript:\s*"[^"]*"\s*\|?\s*/i, '').trim();
    caption = cleanReply ? (data.direct ? cleanReply : `Helium: ${cleanReply}`) : '';
  } else {
    caption = 'Helium returned no reply. Check the tracks before retrying.';
  }

  renderVoiceBar();
  scheduleVoiceIdleHide(10000);
  if (caption) {
    interimCaption.textContent = caption;
    replyTimer = setTimeout(() => {
      if (interimCaption.textContent === caption) interimCaption.textContent = '';
    }, 8000);
  }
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
      if (typeof msg.quickVoice === 'boolean') ears.quickVoice = msg.quickVoice;
      if (msg.preserveHumTiming) preserveHumTiming = true;
      // Apply the studio default once, without replacing a browser preference
      // or switching an active mic when the socket reconnects.
      if (!state && !micModeChosen && Object.hasOwn(MIC_MODE_PILL, msg.defaultMicMode)) {
        micFilter.value = msg.defaultMicMode;
      }
      if (state?.playing && !msg.data.playing) cancelVocalCountIn();
      state = msg.data;
      if (resetting && !state.playing && !Object.keys(state.tracks).length) {
        resetting = false;
        if (legacyPart) {
          const [tool, args] = legacyPart;
          legacyPart = null;
          enterProject();
          sendWs({ type: 'direct_tool', tool, args });
        }
      }
      syncPlayback();
      visualizer?.updateVisualState(state.visuals);
      syncVisualsPanel(state.visuals);
      renderHistoryControls();
      syncHumTiming();
      renderTracks();
      drawer.updateState(state);
      performanceStudio.sync();
      renderStreamLog(state.streamLog || []);
      updateStatusPill();
    } else if (msg.type === 'stream') {
      appendStreamCard(msg.data);
      syncVoiceBarFromStreamEntry(msg.data);
    } else if (msg.type === 'stream_update') {
      updateStreamCard(msg.data);
      syncVoiceBarFromStreamEntry(msg.data);
    } else if (msg.type === 'agy_status') {
      if (state) state.agyStatus = msg.data;
      if (!msg.data?.thinking) {
        liveToolSteps = [];
        voiceUi.composing = false;
      } else {
        voiceUi.composing = true;
      }
      renderVoiceBar();
      updateStatusPill();
    } else if (msg.type === 'agy_step') {
      handleAgyStep(msg.data);
    } else if (msg.type === 'agy_reply') {
      showCommandReply(msg.data);
    } else if (msg.type === 'export_request') {
      handleExportAction(msg.data?.format || 'all', msg.data?.loops || 1);
    } else if (msg.type === 'error') {
      voiceUi.transcribing = false;
      voiceUi.composing = false;
      voiceUi.outcome = msg.error || 'Error';
      voiceUi.outcomeKind = 'error';
      renderVoiceBar();
      interimCaption.textContent = `Error: ${msg.error}`;
      setTimeout(() => {
        if (interimCaption.textContent.startsWith('Error:')) interimCaption.textContent = '';
      }, 5000);
    }
  };

  ws.onclose = () => {
    resetting = false;
    legacyPart = null;
    cancelVocalCountIn();
    clearHumTiming();
    ears.stopSpeech(false);
    tempoEditing = false;
    tempoSlider.disabled = true;
    statusDot.className = 'status-dot';
    statusText.textContent = 'Reconnecting to studio server…';
    setTimeout(connectWs, 1500);
  };
}

const performanceStudio = initPerformance(audio, sendWs, () => state, updateStatusPill);
function sendWs(payload) {
  if (payload.tool === 'transcribe_vocal_melody' && choosingInstrument) enterProject();
  if (payload.type === 'voice_prompt') {
    payload.performance = performanceStudio.enabled;
    if (choosingInstrument && !payload.humNotes && payload.source !== 'tutorial' && !tutorials.isOpen) {
      if (state && state.editRevision == null) {
        const choice = payload.transcript.toLowerCase().trim().replace(/[.!?,]+$/, '')
          .replace(/^(?:please )?(?:add|play|start with|bring in) (?:an? |the |some )?/, '')
          .replace(/^(?:upright|acoustic|nylon|grand) /, '');
        const part = { drum: 'drums', beat: 'drums', arp: 'arpeggiator', 'resume project': 'resume' }[choice] || choice;
        if (['drums', 'bass', 'piano', 'guitar', 'strings', 'arpeggiator', 'resume'].includes(part)) {
          voiceUi.composing = false;
          renderVoiceBar();
          return startLegacyPart(part);
        }
      }
      openingRequest = true;
      payload.openingRevision ??= state?.editRevision;
    } else if (choosingInstrument) enterProject();
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    // Retire the comparison before the cleared project comes back over the socket.
    if (payload.tool === 'session_control' && payload.args?.clearAll) clearHumTiming();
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

let tempoEditing = false;
let tempoSaving = false;

function displayTempo(bpm) {
  tempoSlider.value = String(bpm);
  tempoReadout.value = tempoSlider.value + ' BPM';
  tempoSlider.setAttribute('aria-valuetext', tempoReadout.value);
}

// Preview the number locally. A drag commits once, so Undo returns to
// the starting tempo instead of walking through every pixel on the way.
tempoSlider.addEventListener('input', () => {
  tempoEditing = true;
  displayTempo(tempoSlider.valueAsNumber);
});
tempoSlider.addEventListener('pointercancel', () => {
  tempoEditing = false;
  if (state) displayTempo(state.bpm);
});
tempoSlider.addEventListener('change', async () => {
  tempoEditing = false;
  const bpm = tempoSlider.valueAsNumber;
  if (!state || tempoSaving || bpm === state.bpm) return;
  if (ws?.readyState !== WebSocket.OPEN) return displayTempo(state.bpm);
  if (state.tempoKeepsNotes || !Object.keys(state.tracks).length) {
    sendWs({ type: 'direct_tool', tool: 'session_control', args: { bpm } });
    return;
  }
  // Older running servers regenerate edited parts on a tempo command.
  // Use their undoable project restore until the next server upgrade.
  const before = state;
  tempoSaving = tempoSlider.disabled = true;
  try {
    const response = await fetch('/api/session/export', { cache: 'no-store' });
    if (!response.ok) throw new Error('Cannot read the current project.');
    const project = await response.json();
    if (before !== state || project.musicalState.bpm !== before.bpm || ws?.readyState !== WebSocket.OPEN) {
      throw new Error('The session changed. Try the tempo again.');
    }
    project.musicalState.bpm = bpm;
    const result = await fetch('/api/session/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(project),
    });
    if (!result.ok || !(await result.json()).ok) throw new Error('Unable to change tempo.');
  } catch (err) {
    interimCaption.textContent = err.message;
    displayTempo(state.bpm);
  } finally {
    tempoSaving = false;
    tempoSlider.disabled = ws?.readyState !== WebSocket.OPEN;
  }
});

function renderSessionHeader() {
  if (!state) return;
  tempoSlider.disabled = tempoSaving || ws?.readyState !== WebSocket.OPEN;
  if (!tempoEditing) displayTempo(state.bpm);
  const chords = (state.progression || []).map((p) => p.chord).join(' → ') || 'empty';
  sessionBadge.textContent = `${state.session} · ${state.bpm} BPM · ${state.style}`;
  const audible = !choosingInstrument && state.playing;
  btnPlay.textContent = audible ? '▶ Playing' : 'Play';
  btnPlay.classList.toggle('active', Boolean(audible));
  btnPlay.disabled = choosingInstrument && !Object.keys(state.tracks || {}).length;

  if (state.agyStatus?.model && modelSelect.value !== state.agyStatus.model) {
    modelSelect.value = state.agyStatus.model;
  }

  if (state.playMode === 'arrangement' && state.sections?.[state.activeSection]?.fromLoop) {
    sessionBadge.textContent += ' · ' + state.activeSection;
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
  if (isQuietEntry(entry)) {
    latestVoice.hidden = true;
    return;
  }
  const actions = formatIntentList(entry.intent);
  const outcome = entry.status === 'Applied' ? (actions || 'Applied') : entry.status;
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
    if (entry.event === 'voice.prompt' && isQuietEntry(entry)) existing.remove();
    else existing.replaceWith(createLogCard(entry));
    fitLog();
  }
}

function renderStreamLog(entries) {
  entries = entries.filter(entry => entry.event !== 'voice.prompt' || !isQuietEntry(entry));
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
  if (entry.event === 'voice.prompt' && isQuietEntry(entry)) return;
  showVoiceEntry(entry);
  jsonLog.prepend(createLogCard(entry));
  while (jsonLog.children.length > 50) jsonLog.lastChild.remove();
  fitLog();
}

function soundLabel(track) {
  if (track.role === 'vocals') return 'Vocal loop';
  const bank = recordingBank(track, audio.acoustic);
  if (bank && audioUnlocked && !audio.samples.has(bank)) return 'Synth fallback';
  const names = { upright: 'Upright bass', drums: 'Drum kit', guitar: 'Nylon guitar', strings: 'Strings', piano: 'Grand piano' };
  return names[bank] || (track.inst || track.role).replaceAll('_', ' ');
}

function renderTracks() {
  if (!state) return;
  const tracks = Object.values(state.tracks || {});
  tracksRail.innerHTML = '';
  trackCardMap.clear();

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
    card.className = `track-card${tr.muted ? ' muted' : ''}${tr.solo ? ' solo' : ''}`;
    card.innerHTML = `
      <div class="track-row">
        <button type="button" class="track-title-btn" title="Open ${escapeHtml(tr.name)} in Studio Mixer &amp; Piano Roll">
          <span class="track-led" aria-hidden="true"></span>
          <span class="track-name">${escapeHtml(tr.name)}</span>
        </button>
        <div class="track-btns">
          <button type="button" class="mute-btn btn-track-solo${tr.solo ? ' solo-on' : ''}" title="${tr.solo ? 'Unsolo' : 'Solo'} ${escapeHtml(tr.name)}">S</button>
          <button type="button" class="mute-btn btn-track-mute${tr.muted ? ' mute-on' : ''}" title="${tr.muted ? 'Unmute' : 'Mute'} ${escapeHtml(tr.name)}">${tr.muted ? 'UNMUTE' : 'MUTE'}</button>
        </div>
      </div>
      <div class="track-row">
        <span class="track-inst" title="Saved patch · ${escapeHtml(tr.inst || tr.role)}">${escapeHtml(soundLabel(tr))}</span>
        <span class="track-meta">${escapeHtml(meta)}</span>
      </div>
    `;
    card.querySelector('.track-title-btn').addEventListener('click', () => {
      drawer.selectedTrack = tr.name;
      drawer.toggle(true);
    });
    card.querySelector('.btn-track-solo').addEventListener('click', () => {
      ensureAudioUnlocked();
      sendWs({
        type: 'direct_tool',
        tool: 'compose_set_patch',
        args: { track: tr.name, solo: !tr.solo },
      });
    });
    card.querySelector('.btn-track-mute').addEventListener('click', () => {
      ensureAudioUnlocked();
      sendWs({
        type: 'direct_tool',
        tool: 'compose_set_patch',
        args: { track: tr.name, muted: !tr.muted },
      });
    });
    trackCardMap.set(tr.name, card);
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
          .map((t) => `<span class="step-pill">⚡ ${escapeHtml(formatToolStepLabel(t))}…</span>`)
          .join('');
      }
    }
  } else if (step.phase === 'turn_done') {
    liveToolSteps = [];
    jsonLog.querySelectorAll('.live-step-pills').forEach((el) => el.remove());
  }
  renderVoiceBar();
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

  if (voiceUi.transcribing) {
    statusDot.classList.add('thinking');
    statusText.textContent = '⏳ Transcribing voice command…';
    return;
  }

  if (agy.thinking || voiceUi.composing) {
    statusDot.classList.add('thinking');
    const stepText =
      liveToolSteps.length > 0
        ? liveToolSteps.map((t) => `Updating ${formatToolStepLabel(t)}…`).join(' → ')
        : `Helium (${agy.ollamaModel || agy.model || 'gemini-helium-low'}) composing…`;
    statusText.textContent = stepText;
  } else if (agy.connected) {
    statusDot.classList.add('connected');
    const micLabel = ears.speechActive
      ? (voiceUi.speaking ? ' · 🟢 Hearing you' : ' · 🎙 Listening')
      : '';
    statusText.textContent = `Helium · ${agy.ollamaModel || agy.model || 'gemini-helium-low'} ready${micLabel}`;
  } else if (agy.lastError && canUseLocalVoice(setupInfo)) {
    statusText.textContent = 'Local voice ready · Composer offline · Reconnect in Setup';
  } else if (performanceStudio.enabled) {
    statusText.textContent = 'Perform · Quick controls ready · Connect agy for open-ended prompts';
  } else if (agy.lastError) {
    statusText.textContent = `agy: ${agy.lastError}`;
  } else {
    statusText.textContent = agy.ollamaModel
      ? `Starting ${agy.ollamaModel}…`
      : `Starting unmodified agy (${agy.model || 'gemini-helium-low'})…`;
  }
}

// Dual-Path Ears (Talk Audio -> Local Fast STT / Gemini Helium Audio + Hum-to-MIDI)
let preserveHumTiming = false;
let lastHum = null;

function clearHumTiming() {
  lastHum = null;
  humTiming.hidden = true;
}

// The comparison belongs to this take in this tab. Only offer it while
// the server still has that performance, including after an undo or redo.
function currentHumTiming() {
  const notes = state?.tracks.topLine?.notes;
  if (!lastHum || lastHum.section !== state.activeSection || lastHum.bars !== state.bars ||
      notes?.length !== lastHum.aligned.length) return null;
  return ['aligned', 'original'].find(mode => notes.every((note, i) => {
    const captured = lastHum[mode][i];
    return note.midi === captured.midi && note.startBeat === captured.startBeat &&
      note.durationBeats === captured.durationBeats && note.velocity === captured.velocity;
  }));
}

function syncHumTiming() {
  const mode = currentHumTiming();
  humTiming.hidden = !mode;
  if (mode) {
    lastHum.confirmed = true;
    humTiming.value = mode;
  } else if (lastHum?.confirmed) {
    // A manual edit, replacement or cleared project retires the comparison.
    lastHum = null;
  }
}

humTiming.addEventListener('change', () => {
  const mode = currentHumTiming();
  if (!mode || mode === humTiming.value || ws?.readyState !== WebSocket.OPEN) return;
  const take = lastHum[humTiming.value];
  const notes = state.tracks.topLine.notes.map((note, i) => ({
    ...note, startBeat: take[i].startBeat, durationBeats: take[i].durationBeats,
  }));
  sendWs({ type: 'direct_tool', tool: 'compose_edit_notes', args: { track: 'topLine', notes } });
  humTiming.blur();
});

const ears = new StudioEars({
  onSpeaking: (speaking) => audio.setSpeechDucking(speaking),
  getMicMode: () => micFilter.value || 'direct',
  getMicDeviceId: () => micDeviceSelect.value || micDeviceSelect.dataset.savedDevice || '',
  getBpm: () => state?.bpm || 122,
  getTransportBeat: () => {
    if (!audio.state?.playing) return null;
    const backing = Object.values(audio.state.tracks).some(t => !t.muted && (t.notes?.length || t.role === 'vocals'));
    return backing ? audio.transportBeat() : null;
  },
  onUploadState: ({ active, queued }) => {
    voiceUi.uploading = Boolean(active);
    voiceUi.pending = Number(queued) || 0;
    if (active) {
      clearTimeout(voiceUi.hideTimer);
      voiceUi.transcribing = true;
      voiceUi.outcome = '';
      voiceUi.outcomeKind = '';
    } else {
      // A failed request or cancelled upload can end without a socket result.
      voiceUi.transcribing = false;
      voiceUi.composing = false;
    }
    renderVoiceBar();
    updateStatusPill();
  },
  onDeadMic: (isDead) => {
    voiceUi.deadMic = Boolean(isDead);
    renderVoiceBar();
  },
  onVoiceAudio: async (blob, durationMs, signal) => {
    if (resetting) return;
    openingRequest = choosingInstrument;
    const opening = choosingInstrument && !tutorials.isOpen && state?.editRevision != null ? '&opening=' + state.editRevision : '';
    const resp = await fetch(`/api/voice-audio?durationMs=${encodeURIComponent(durationMs)}&performance=${Number(performanceStudio.enabled)}${opening}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type },
      body: blob,
      signal,
    });
    const data = await resp.json();
    if (signal.aborted) return;
    if (!resp.ok || !data.ok) throw new Error(data.error || 'Upload failed');
    showCommandReply(data);
  },
  onLevel: displayVoiceStatus,
  onInterim: (text) => {
    if (text && /Too short|queue full|failed/i.test(text)) {
      interimCaption.textContent = '';
      voiceUi.outcome = text;
      voiceUi.outcomeKind = /failed/i.test(text) ? 'error' : 'warn';
      renderVoiceBar();
      scheduleVoiceIdleHide(6500);
    } else {
      interimCaption.textContent = text || '';
    }
  },
  onSpeechStatus: (active, label) => {
    syncMicControls();
    btnMic.classList.toggle('live', active);
    const holding = Boolean(active && ears.holdMode);
    btnMic.textContent = holding
      ? '● Release Space'
      : active
        ? '⏹ Stop · Space'
        : ears.listener
          ? 'Cancel · Space'
          : '🎙 Talk · Space';
    btnMic.setAttribute('aria-pressed', String(active));
    btnMic.title = active
      ? 'Stop listening (Space). Enter sends now; Escape discards unfinished speech.'
      : 'Hold Space for Push-to-Talk (release to send) or tap Space for hands-free listening (M also toggles).';
    if (active) {
      voiceUi.deviceLabel = ears.activeDeviceLabel || voiceUi.deviceLabel;
      voiceUi.holdMode = Boolean(ears.holdMode);
      refreshMicDevices();
    } else if (!ears.commands.length && !voiceUi.uploading) {
      voiceUi.speaking = false;
      voiceUi.holdMode = false;
      voiceUi.speechMs = 0;
      voiceUi.deadMic = false;
      voiceUi.rms = 0;
      scheduleVoiceIdleHide(6000);
    }
    if (!active && label !== 'Mic off') interimCaption.textContent = label;
    if (active || label === 'Mic off') interimCaption.textContent = '';
    displayVoiceStatus(holding, ears.commands.length, active ? {
      rms: voiceUi.rms,
      threshold: voiceUi.threshold,
      speechMs: voiceUi.speechMs,
      deviceLabel: ears.activeDeviceLabel,
      holdMode: ears.holdMode,
    } : null);
    updateStatusPill();
  },
  onHumNote: (noteObj) => {
    interimCaption.textContent = `🎵 ${noteObj.note} (${noteObj.hz} Hz · ${noteObj.beat})`;
    sendWs({ type: 'pitch_preview', ...noteObj });
  },
  onHumFinished: (captured, transport) => {
    if (!captured.length || !state || ws?.readyState !== WebSocket.OPEN) return;
    const previous = state.tracks.topLine;
    if (previous?.notes?.length) {
      sendWs({ type: 'direct_tool', tool: 'session_save_take', args: { description: 'Before new hummed lead' } });
    }
    const instrument = previous?.inst || 'grand_piano';
    // Fit before wrapping. Send only the fields used by the piano roll,
    // without stale duration labels from the live mic preview.
    const loop = state.bars * 4;
    const toEvent = ({ midi, startBeat, durationBeats, velocity }) => ({
      midi, startBeat: Number((startBeat % loop).toFixed(3)), durationBeats,
      velocity: Number(velocity.toFixed(2)),
    });
    const notes = alignHumTiming(captured, transport).map(toEvent);
    const original = captured.map(toEvent);
    const changed = notes.some((n, i) => n.startBeat !== original[i].startBeat ||
      n.durationBeats !== original[i].durationBeats);
    lastHum = changed ? { aligned: notes, original, bars: state.bars, section: state.activeSection } : null;
    humTiming.hidden = true;
    sendWs({
      type: 'direct_tool', tool: 'transcribe_vocal_melody',
      args: { notes, track: 'topLine', instrument, snapToKey: false, preserveTiming: true },
    });
    if (!preserveHumTiming && notes.some(n => !Number.isInteger(n.startBeat * 4) || !Number.isInteger(n.durationBeats * 4))) {
      // Earlier servers snap transcription to sixteenths. Their piano roll
      // already accepts exact beat positions, including on a running session.
      sendWs({ type: 'direct_tool', tool: 'compose_edit_notes', args: { track: 'topLine', notes } });
    }
    const caption = `Hummed lead · ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} · ${instrument.replaceAll('_', ' ')} · ${state.bpm} BPM`;
    interimCaption.textContent = caption;
    setTimeout(() => {
      if (interimCaption.textContent === caption) interimCaption.textContent = '';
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
    const generation = sessionGeneration;
    try {
      interimCaption.textContent = '🎤 Aligning vocal take to loop…';
      await audio.setVocalAudioBlob(blob, { bars, latencyCompMs: 45 });
      if (generation !== sessionGeneration) return;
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
  const listening = Boolean(ears.listener);
  btnMic.disabled = micOpening || ears.vocalActive || ears.humActive;
  btnHum.disabled = micOpening || ears.vocalActive || listening;
  humTiming.disabled = micOpening || ears.humActive;
  btnVocal.disabled = micOpening || listening || ears.humActive;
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
  const generation = sessionGeneration;
  cancelVocalCountIn();
  micOpening = true;
  syncMicControls();
  try {
    await ensureAudioUnlocked();
    if (generation !== sessionGeneration) return;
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
  cancelVocalCountIn();
  if (ears.listener) {
    ears.stopSpeech(true);
    return;
  }
  if (ws?.readyState !== WebSocket.OPEN) {
    interimCaption.textContent = 'Wait for the studio to reconnect before listening.';
    return;
  }
  if (ears.humActive || ears.vocalActive) return;
  // Begin in the original keyboard or pointer gesture. The mic stays live
  // until stopped, independent of the playback transport and response time.
  ensureAudioUnlocked().catch((err) => { interimCaption.textContent = err.message; });
  await ears.startSpeech();
});

window.addEventListener('pagehide', () => ears.stopSpeech(false));

// Mic popover, device enumeration, and live switching
async function refreshMicDevices() {
  const devices = await ears.listAudioInputs();
  const desired = micDeviceSelect.value || micDeviceSelect.dataset.savedDevice || '';
  micDeviceSelect.innerHTML = '<option value="">System default microphone</option>';
  let matched = false;
  for (const dev of devices) {
    if (!dev.deviceId) continue;
    const opt = document.createElement('option');
    opt.value = dev.deviceId;
    opt.textContent = dev.label;
    if (dev.deviceId === desired) matched = true;
    micDeviceSelect.appendChild(opt);
  }
  if (matched) micDeviceSelect.value = desired;
}

function toggleMicPopover(force = null) {
  const open = force !== null ? Boolean(force) : micPopover.classList.contains('hidden');
  micPopover.classList.toggle('hidden', !open);
  btnMicSettings.setAttribute('aria-expanded', String(open));
  if (open) refreshMicDevices();
}

btnMicSettings.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMicPopover();
});
micPopoverClose.addEventListener('click', () => toggleMicPopover(false));
document.addEventListener('click', (e) => {
  if (!micPopover.classList.contains('hidden') && !e.target.closest('#mic-popover') && !e.target.closest('#btn-mic-settings') && !e.target.closest('#btn-voice-mic-pick') && !e.target.closest('#btn-voice-device')) {
    toggleMicPopover(false);
  }
});

micFilter.addEventListener('change', async () => {
  micModeChosen = true;
  try { localStorage.setItem('helium.commandMicMode', micFilter.value); } catch { /* Session only. */ }
  renderVoiceBar();
  if (ears.listener) {
    await ears.restartSpeech();
  }
});

btnVoiceMode.addEventListener('click', async () => {
  const order = ['direct', 'natural', 'filtered'];
  const next = order[(order.indexOf(micFilter.value) + 1) % order.length];
  micFilter.value = next;
  micModeChosen = true;
  try { localStorage.setItem('helium.commandMicMode', next); } catch { /* Session only. */ }
  renderVoiceBar();
  if (ears.listener) {
    await ears.restartSpeech();
  }
});

btnVoiceDevice.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMicPopover(true);
});

micDeviceSelect.addEventListener('change', async () => {
  micDeviceSelect.dataset.savedDevice = micDeviceSelect.value;
  try { localStorage.setItem('helium.commandMicDevice', micDeviceSelect.value); } catch { /* Session only. */ }
  if (ears.listener) {
    await ears.restartSpeech();
  }
});

navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  refreshMicDevices();
});

btnSendNow.addEventListener('click', () => {
  ears.flushSpeech();
});

btnVoiceCorrect.addEventListener('click', () => {
  if (!voiceUi.lastTranscript) return;
  promptInput.value = voiceUi.lastTranscript;
  promptInput.focus();
  promptInput.select();
});

btnVoiceUndo.addEventListener('click', () => {
  if (!btnUndo.disabled) {
    btnUndo.click();
    voiceUi.canUndo = false;
    renderVoiceBar();
  }
});

btnVoiceMicPick.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMicPopover(true);
});

btnHum.addEventListener('click', () => toggleMicMode(async () => {
  const active = await ears.toggleHum();
  btnHum.classList.toggle('hum-live', active);
  btnHum.textContent = active ? 'Finish melody' : '🎵 Hum';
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
    if (choosingInstrument) enterProject();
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
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'POST' });
    if (res.ok) enterProject();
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
    if (res.ok) enterProject();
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

// === 3D Visualizer Options Panel (Zoom, Speed, Colors, Shapes, Layers) ===
let visualsSyncTimer = null;
let pendingVisualPatch = {};

function hexToCss(num) {
  return `#${Number(num || 0).toString(16).padStart(6, '0')}`;
}

function buildVisualPaletteSwatches() {
  if (!visPaletteGrid) return;
  visPaletteGrid.innerHTML = '';
  for (const [id, pal] of Object.entries(VISUAL_PALETTES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vis-swatch';
    btn.dataset.paletteId = id;
    btn.style.setProperty('--swatch-a', hexToCss(pal.ringA));
    btn.style.setProperty('--swatch-b', hexToCss(pal.highway));
    btn.innerHTML = `<span class="swatch-dot"></span><span>${escapeHtml(pal.label)}</span>`;
    btn.addEventListener('click', () => {
      applyVisualPatch({
        palette: id,
        customPrimaryColor: '',
        customSecondaryColor: '',
      });
    });
    visPaletteGrid.appendChild(btn);
  }
}

function applyVisualPatch(patch, { debounceMs = 0 } = {}) {
  // Apply immediately to the Three.js scene for 60fps feedback
  visualizer?.updateVisualState(patch);
  if (state) {
    state.visuals = { ...(state.visuals || {}), ...patch };
    syncVisualsPanel(state.visuals);
  }

  pendingVisualPatch = { ...pendingVisualPatch, ...patch };
  if (visualsSyncTimer) clearTimeout(visualsSyncTimer);

  const flush = () => {
    const toSend = pendingVisualPatch;
    pendingVisualPatch = {};
    visualsSyncTimer = null;
    if (Object.keys(toSend).length > 0) {
      sendWs({ type: 'direct_tool', tool: 'session_control', args: { visuals: toSend } });
    }
  };

  if (debounceMs > 0) {
    visualsSyncTimer = setTimeout(flush, debounceMs);
  } else {
    flush();
  }
}

function syncVisualsPanel(v) {
  if (!v || !visualsPanel) return;
  const zoom = Number(v.cameraZoom ?? 1.0);
  const speed = Number(v.tunnelSpeed ?? 1.0);
  const glow = Number(v.coreGlow ?? 0.65);

  if (document.activeElement !== visZoomInput) visZoomInput.value = String(zoom);
  visZoomVal.textContent = `${zoom.toFixed(2)}x`;
  if (document.activeElement !== visSpeedInput) visSpeedInput.value = String(speed);
  visSpeedVal.textContent = `${speed.toFixed(2)}x`;
  if (document.activeElement !== visGlowInput) visGlowInput.value = String(glow);
  visGlowVal.textContent = `${Math.round(glow * 100)}%`;

  visColorCycle.checked = Boolean(v.colorCycle);
  visWireframe.checked = Boolean(v.wireframe);
  visRingShape.value = v.ringShape || 'torus';
  visNoteShape.value = v.noteShape || 'box';
  visCoreShape.value = v.coreShape || 'sphere';
  visLayerSlabs.checked = v.showSlabs !== false;
  visLayerWave.checked = v.showWaveform !== false;
  visLayerStars.checked = v.showStarfield !== false;
  visLayerDiscs.checked = Boolean(v.showGoldDiscs);
  visLayerClusters.checked = Boolean(v.showBlockClusters);

  const pal = VISUAL_PALETTES[v.palette] || VISUAL_PALETTES.magenta_cyan;
  if (document.activeElement !== visColorPrimary) {
    visColorPrimary.value = v.customPrimaryColor || hexToCss(pal.ringA);
  }
  if (document.activeElement !== visColorSecondary) {
    visColorSecondary.value = v.customSecondaryColor || hexToCss(pal.highway);
  }

  visPaletteGrid?.querySelectorAll('.vis-swatch').forEach((btn) => {
    const active = btn.dataset.paletteId === (v.palette || 'magenta_cyan') && !v.customPrimaryColor && !v.customSecondaryColor;
    btn.classList.toggle('active', active);
  });
}

function toggleVisualsPanel(forceState = null) {
  if (!visualizer) return;
  const shouldOpen = forceState !== null ? Boolean(forceState) : visualsPanel.classList.contains('hidden');
  visualsPanel.classList.toggle('hidden', !shouldOpen);
  btnVisuals.classList.toggle('active', shouldOpen);
  btnVisuals.setAttribute('aria-expanded', String(shouldOpen));
  if (shouldOpen && state?.visuals) syncVisualsPanel(state.visuals);
}

function nudgeCameraZoom(delta) {
  if (!visualizer) return;
  const cur = Number(visualizer.visualState?.cameraZoom ?? state?.visuals?.cameraZoom ?? 1.0);
  const next = Number(Math.max(0.5, Math.min(2.5, cur + delta)).toFixed(2));
  applyVisualPatch({ cameraZoom: next }, { debounceMs: 140 });
}

btnVisuals.addEventListener('click', () => toggleVisualsPanel());
visCloseBtn.addEventListener('click', () => toggleVisualsPanel(false));

visZoomInput.addEventListener('input', () => {
  applyVisualPatch({ cameraZoom: Number(visZoomInput.value) }, { debounceMs: 120 });
});
visZoomInBtn.addEventListener('click', () => nudgeCameraZoom(-0.25));
visZoomOutBtn.addEventListener('click', () => nudgeCameraZoom(0.25));

visSpeedInput.addEventListener('input', () => {
  applyVisualPatch({ tunnelSpeed: Number(visSpeedInput.value) }, { debounceMs: 120 });
});
visualsPanel.querySelectorAll('[data-vis-speed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyVisualPatch({ tunnelSpeed: Number(btn.getAttribute('data-vis-speed')) });
  });
});

visColorCycle.addEventListener('change', () => applyVisualPatch({ colorCycle: visColorCycle.checked }));
visColorPrimary.addEventListener('input', () => {
  applyVisualPatch({ customPrimaryColor: visColorPrimary.value }, { debounceMs: 140 });
});
visColorSecondary.addEventListener('input', () => {
  applyVisualPatch({ customSecondaryColor: visColorSecondary.value }, { debounceMs: 140 });
});
visColorClear.addEventListener('click', () => {
  applyVisualPatch({ customPrimaryColor: '', customSecondaryColor: '' });
});

visWireframe.addEventListener('change', () => applyVisualPatch({ wireframe: visWireframe.checked }));
visRingShape.addEventListener('change', () => applyVisualPatch({ ringShape: visRingShape.value }));
visNoteShape.addEventListener('change', () => applyVisualPatch({ noteShape: visNoteShape.value }));
visCoreShape.addEventListener('change', () => applyVisualPatch({ coreShape: visCoreShape.value }));

visGlowInput.addEventListener('input', () => {
  applyVisualPatch({ coreGlow: Number(visGlowInput.value) }, { debounceMs: 120 });
});
visLayerSlabs.addEventListener('change', () => applyVisualPatch({ showSlabs: visLayerSlabs.checked }));
visLayerWave.addEventListener('change', () => applyVisualPatch({ showWaveform: visLayerWave.checked }));
visLayerStars.addEventListener('change', () => applyVisualPatch({ showStarfield: visLayerStars.checked }));
visLayerDiscs.addEventListener('change', () => applyVisualPatch({ showGoldDiscs: visLayerDiscs.checked }));
visLayerClusters.addEventListener('change', () => applyVisualPatch({ showBlockClusters: visLayerClusters.checked }));

visResetBtn.addEventListener('click', () => {
  applyVisualPatch({
    palette: 'magenta_cyan',
    cameraZoom: 1.0,
    tunnelSpeed: 1.0,
    coreGlow: 0.65,
    ringShape: 'torus',
    noteShape: 'box',
    coreShape: 'sphere',
    wireframe: false,
    colorCycle: false,
    customPrimaryColor: '',
    customSecondaryColor: '',
    showSlabs: true,
    showWaveform: true,
    showStarfield: true,
    showGoldDiscs: false,
    showBlockClusters: false,
  });
});

// Mouse wheel directly on the 3D canvas zooms smoothly out/in
window.addEventListener(
  'wheel',
  (e) => {
    if (
      e.target.closest('.json-stream-panel') ||
      e.target.closest('.tracks-rail') ||
      e.target.closest('.studio-drawer') ||
      e.target.closest('.visuals-panel') ||
      e.target.closest('.setup-card')
    ) {
      return;
    }
    const delta = e.deltaY > 0 ? 0.12 : -0.12;
    nudgeCameraZoom(delta);
  },
  { passive: true },
);

buildVisualPaletteSwatches();

promptForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await ensureAudioUnlocked();
  const text = promptInput.value.trim();
  if (!text) {
    if (ears.speechActive && voiceUi.speaking) ears.flushSpeech();
    return;
  }
  promptInput.value = '';
  editVoice.disabled = false;
  clearTimeout(voiceUi.hideTimer);
  voiceUi.heard = `“${text}”`;
  voiceUi.lastTranscript = text;
  voiceUi.composing = true;
  voiceUi.outcome = '';
  voiceUi.outcomeKind = '';
  voiceUi.canUndo = false;
  renderVoiceBar();
  sendWs({ type: 'voice_prompt', transcript: text, source: 'voice_engine' });
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', async () => {
    await ensureAudioUnlocked();
    const prompt = chip.getAttribute('data-prompt');
    if (prompt) {
      chip.classList.add('sending');
      setTimeout(() => chip.classList.remove('sending'), 550);
      clearTimeout(voiceUi.hideTimer);
      voiceUi.heard = `“${prompt}”`;
      voiceUi.lastTranscript = prompt;
      voiceUi.composing = true;
      voiceUi.outcome = '';
      voiceUi.outcomeKind = '';
      voiceUi.canUndo = false;
      renderVoiceBar();
      sendWs({ type: 'voice_prompt', transcript: prompt, source: 'voice_engine' });
    }
  });
});

btnPlay.addEventListener('click', async () => {
  if (choosingInstrument) return resumeProject.click();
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
  if (choosingInstrument) {
    choosingInstrument = false;
    sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: true } });
  }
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
  if (tutorials.isOpen) tutorials.toggle(false);
  startOver();
});

modelSelect.addEventListener('change', () => {
  sendWs({ type: 'set_model', model: modelSelect.value });
});

// === Initial Setup / Connect agy or Ollama ===
function showComposerFields() {
  const composer = setupComposerSelect.value;
  for (const el of setupModal.querySelectorAll('[data-composer]')) {
    el.classList.toggle('hidden', el.dataset.composer !== composer);
  }
  // Ollama models cannot listen to audio.
  const nativeAudio = setupSttModeSelect.querySelector('option[value="native"]');
  nativeAudio.disabled = composer === 'ollama';
  if (composer === 'ollama' && setupSttModeSelect.value === 'native') setupSttModeSelect.value = 'auto';
}

function fillOllamaModels(models, selected) {
  const placeholder = new Option(models.length ? 'Choose a model…' : 'Press Find Models first', '');
  const options = models.map((name) =>
    new Option(/[:-]cloud$/.test(name) ? `${name} (runs on Ollama's cloud)` : name, name));
  setupOllamaModelSelect.replaceChildren(placeholder, ...options);
  setupOllamaModelSelect.value = models.includes(selected) ? selected : '';
}

function showSetupError(message) {
  setupErrorBox.textContent = message;
  setupErrorBox.classList.toggle('hidden', !message);
}

async function findOllamaModels() {
  setupOllamaFindBtn.disabled = true;
  setupOllamaFindBtn.textContent = 'Searching…';
  try {
    const found = await fetch('/api/setup/ollama-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: setupOllamaUrlInput.value }),
    }).then((r) => r.json());
    if (found.url) setupOllamaUrlInput.value = found.url;
    fillOllamaModels(found.models || [], setupOllamaModelSelect.value);
    // Still connected only if this is the server the studio is already using.
    const current = setupInfo?.composer === 'ollama' && setupInfo.ollamaUrl === found.url;
    renderComposerChecks({
      ...setupInfo,
      composer: 'ollama',
      ollamaUrl: found.url || setupOllamaUrlInput.value,
      ollamaModels: found.models || [],
      ollamaFound: found.ok,
      agyConnected: Boolean(current && setupInfo.agyConnected),
      agyStarting: false,
    });
    showSetupError(found.error || '');
  } catch (err) {
    showSetupError(`Request failed: ${err.message}`);
  } finally {
    setupOllamaFindBtn.disabled = false;
    setupOllamaFindBtn.textContent = 'Find Models';
  }
}

// The two status rows about whichever composer is selected.
function renderComposerChecks(info) {
  const onOllama = info.composer === 'ollama';
  document.getElementById('chk-agy-title').textContent = onOllama ? 'Ollama Server' : 'Local agy Binary';
  document.getElementById('chk-conn-title').textContent = onOllama ? 'Ollama Model' : 'agy Session & Auth (Gemini Helium)';
  chkAgyDot.className = `chk-dot ${(onOllama ? info.ollamaFound : info.agyFound) ? 'ok' : 'err'}`;
  if (onOllama) {
    chkAgyDetail.textContent = info.ollamaFound
      ? `Reachable: ${info.ollamaUrl} (${info.ollamaModels.length} usable models)`
      : `Not reachable: ${info.ollamaUrl}`;
  } else {
    chkAgyDetail.textContent = info.agyFound
      ? `Found (${info.agySource}): ${info.agyPath}`
      : 'Not found on PATH or standard install locations';
  }

  chkConnDot.className = `chk-dot ${info.agyConnected ? 'ok' : info.agyStarting ? 'warn' : 'err'}`;
  chkConnDetail.textContent = info.agyConnected
    ? `Connected (${onOllama ? info.ollamaModel : info.model}) · MCP ${info.mcpUrl}`
    : info.agyStarting
      ? onOllama ? 'Starting…' : 'Starting local agy session…'
      : onOllama
        ? 'Not connected — choose a model and click Test & Connect'
        : 'Not connected — sign in with `agy login` and click Test & Connect';
}

let setupInfo = null;
function renderSetupStatus(info) {
  setupInfo = info;
  const onOllama = info.composer === 'ollama';
  setupComposerSelect.value = info.composer || 'agy';
  if (document.activeElement !== setupOllamaUrlInput) setupOllamaUrlInput.value = info.ollamaUrl || '';
  fillOllamaModels(info.ollamaModels || [], info.ollamaModel);
  // Keep a language that was set by hand in .studio-config.json.
  if (info.language && ![...setupLanguageSelect.options].some((o) => o.value === info.language)) {
    setupLanguageSelect.add(new Option(info.language, info.language));
  }
  setupLanguageSelect.value = info.language || 'en';

  renderComposerChecks(info);

  chkFfmpegDot.className = `chk-dot ${info.ffmpegFound ? 'ok' : 'warn'}`;
  chkFfmpegDetail.textContent = info.ffmpegFound
    ? `Installed: ${info.ffmpegPath}`
    : 'Optional for compressed uploads. Listen sends WAV audio directly.';

  chkSttDot.className = `chk-dot ${info.sttFound ? 'ok' : 'warn'}`;
  const sttMeta = [info.sttBackend, info.sttEngine, info.sttModel].filter(Boolean).join(' · ');
  const englishOnly = info.language !== 'en' && /\.en\b/.test(info.sttModel || '');
  if (englishOnly) chkSttDot.className = 'chk-dot warn';
  chkSttDetail.textContent = info.sttFound
    ? englishOnly
      ? `${info.sttModel} only understands English. Install a multilingual Whisper model for your language.`
      : `Detected (${sttMeta}): ${info.sttPath}`
    : onOllama
      ? 'Not installed — voice commands need it with Ollama. Typing works without it.'
      : 'Not installed — seamlessly using Native Gemini Helium Audio listening';

  if (chkToolsDot && chkToolsDetail) {
    chkToolsDot.className = `chk-dot ${info.allowDawTools ? 'ok' : 'warn'}`;
    chkToolsDetail.textContent = info.allowDawTools
      ? 'Enabled in .studio-config.json (19 studio tools permitted)'
      : 'Not enabled — if commands transcribe without editing tracks, add {"allowDawTools": true} to .studio-config.json and restart.';
  }

  if (info.sttMode && setupSttModeSelect) {
    setupSttModeSelect.value = info.sttMode;
  }
  if (typeof info.chatterFilter === 'boolean' && setupChatterCheckbox) {
    setupChatterCheckbox.checked = info.chatterFilter;
  }

  showComposerFields();
  showSetupError(info.agyConnected ? '' : info.agyError || '');

  if (document.activeElement !== setupAgyBinInput) {
    setupAgyBinInput.value = info.configuredAgyBin || '';
  }
  if (info.model) {
    setupModelSelect.value = info.model;
  }

  btnSetup.classList.toggle('active', !info.ready);
  if (ws?.readyState === WebSocket.OPEN) updateStatusPill();
}

async function refreshSetupStatus() {
  try {
    const info = await fetch('/api/setup/status').then((r) => r.json());
    renderSetupStatus(info);

    // Local instrument choices work without a configured composer.
    // Keep Setup available in the toolbar without interrupting a selection.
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
  setupModal.classList.add('hidden');
}

btnSetup.addEventListener('click', openSetupModal);
setupCloseBtn.addEventListener('click', closeSetupModal);
setupSkipBtn.addEventListener('click', () => {
  closeSetupModal();
  performanceStudio.enable(true);
});

function openHelpModal() {
  toggleMicPopover(false);
  helpModal.classList.remove('hidden');
}

function closeHelpModal() {
  helpModal.classList.add('hidden');
}

btnHelp?.addEventListener('click', openHelpModal);
helpCloseBtn?.addEventListener('click', closeHelpModal);
helpDoneBtn?.addEventListener('click', closeHelpModal);
helpMicBtn?.addEventListener('click', () => {
  closeHelpModal();
  toggleMicPopover(true);
});
helpModal?.addEventListener('click', (e) => {
  if (e.target === helpModal) closeHelpModal();
});

setupComposerSelect.addEventListener('change', () => {
  showComposerFields();
  showSetupError('');
  if (setupComposerSelect.value === 'ollama') findOllamaModels();
  else renderComposerChecks({ ...setupInfo, composer: 'agy', agyConnected: setupInfo?.composer === 'agy' && setupInfo.agyConnected });
});
setupOllamaFindBtn.addEventListener('click', findOllamaModels);
// Models differ between servers, so a new address needs a new list.
setupOllamaUrlInput.addEventListener('change', findOllamaModels);

setupForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (setupComposerSelect.value === 'ollama' && !setupOllamaModelSelect.value) {
    if (setupOllamaModelSelect.options.length < 2) await findOllamaModels();
    if (setupErrorBox.classList.contains('hidden')) showSetupError('Choose an Ollama model first.');
    return;
  }
  setupConnectBtn.disabled = true;
  setupConnectBtn.textContent = 'Connecting…';
  setupErrorBox.classList.add('hidden');

  try {
    const resp = await fetch('/api/setup/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        composer: setupComposerSelect.value,
        language: setupLanguageSelect.value,
        ollamaUrl: setupOllamaUrlInput.value,
        ollamaModel: setupOllamaModelSelect.value,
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
    setupConnectBtn.textContent = 'Test & Connect';
  }
});

// Smart Space gesture: hold >=380ms for uninterrupted Push-to-Talk (release to send),
// or quick-tap <380ms to toggle hands-free continuous listening.
let spaceHoldStart = 0;
let spaceOwnedSession = false;

window.addEventListener('keyup', (e) => {
  if (!(e.code === 'Space' || e.key === ' ') || !spaceOwnedSession) return;
  const heldMs = performance.now() - spaceHoldStart;
  spaceOwnedSession = false;
  if (!ears.listener) return;
  if (heldMs >= 380) {
    ears.stopSpeech(true);
  } else {
    ears.switchToHandsFree();
  }
});

window.addEventListener('blur', () => {
  if (spaceOwnedSession && ears.listener?.holdMode) {
    spaceOwnedSession = false;
    ears.stopSpeech(true);
  }
});

// Keyboard shortcuts (ignored while typing inside input or modals)
window.addEventListener('keydown', async (e) => {
  if (e.isComposing) return;
  if (e.key === 'Escape') {
    spaceOwnedSession = false;
    if (!micPopover.classList.contains('hidden')) {
      toggleMicPopover(false);
      return;
    }
    if (helpModal && !helpModal.classList.contains('hidden')) {
      closeHelpModal();
      return;
    }
    if (ears.listener || ears.commands.length) {
      ears.stopSpeech(false);
      return;
    }
    if (tutorials.isOpen) {
      tutorials.toggle(false);
      return;
    }
  }
  if (
    e.target?.closest?.('input, textarea, select, [contenteditable="true"]') ||
    !setupModal.classList.contains('hidden') ||
    (helpModal && !helpModal.classList.contains('hidden'))
  ) {
    if (e.key === 'Escape' && !setupModal.classList.contains('hidden')) {
      closeSetupModal();
    }
    return;
  }
  if (e.key === 'Enter' && ears.speechActive && voiceUi.speaking) {
    e.preventDefault();
    ears.flushSpeech();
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
    if (!e.shiftKey && e.target?.closest?.('#starter button, #btn-clear, #tutorial-panel button, #btn-tutorial')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.shiftKey) {
      btnPlay.click();
      return;
    }
    cancelVocalCountIn();
    if (ears.listener) {
      spaceOwnedSession = false;
      ears.stopSpeech(true);
      return;
    }
    if (ws?.readyState !== WebSocket.OPEN) {
      interimCaption.textContent = 'Wait for the studio to reconnect before listening.';
      return;
    }
    if (ears.humActive || ears.vocalActive) return;
    spaceHoldStart = performance.now();
    spaceOwnedSession = true;
    ensureAudioUnlocked().catch((err) => { interimCaption.textContent = err.message; });
    await ears.startSpeech({ holdMode: true });
  } else if (e.key === '?') {
    openHelpModal();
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
  } else if (e.key.toLowerCase() === 't') {
    tutorials.toggle();
  } else if (e.key.toLowerCase() === 'g') {
    toggleVisualsPanel();
  } else if (e.key === '-' || e.key === '_') {
    nudgeCameraZoom(0.2); // Zoom out
  } else if (e.key === '=' || e.key === '+') {
    nudgeCameraZoom(-0.2); // Zoom in
  }
});

// 60fps render loop + live clock
function animate() {
  requestAnimationFrame(animate);
  visualizer?.projectScore(performanceStudio.enabled ? audio.state : null, audio.transportBeat());
  visualizer?.render(audio.getAudioMetrics());
  streamClock.textContent = `${((performance.now() - bootTime) / 1000).toFixed(2)}s`;
}

connectWs();
loadStarterPresetsList();
animate();
// Check local agy CLI health shortly after load (gives agy ~2.5s to finish initial handshake)
setTimeout(refreshSetupStatus, 2600);
