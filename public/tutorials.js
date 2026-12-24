// Step-by-step interactive song tutorials for Helium · 3D Composer Studio
// 6 distinct genres with speakable/clickable prompts tailored to the helium-daw MCP tools.

export const TUTORIAL_SONGS = [
  {
    id: 'mirrorball-disco',
    title: 'Mirrorball Disco',
    genre: 'Disco',
    style: 'disco',
    bpm: 122,
    key: 'D minor',
    accent: '#ffd166',
    secondary: '#ff2bd6',
    description: 'Four-on-the-floor glitter groove with Dm7 → Fmaj7 → G → F/G, organ chords, octave bass, and sparkling arp.',
    steps: [
      {
        title: 'Start with warm chords',
        prompt: 'Add some disco piano chords in D minor at 122 BPM.',
        tip: 'Lays down the rhythmic foundation in D minor so every layer locks together.',
      },
      {
        title: 'Set the disco groove & drums',
        prompt: 'Set the style to disco with four-on-the-floor acoustic disco drums and a drum fill at bar 4.',
        tip: 'Brings in the kick, snare, open hats, and Disco Gold visual vibe.',
      },
      {
        title: 'Build the classic chord loop',
        prompt: 'Set the progression to D minor 7 for 2 bars, into F major 7 for 1 bar, into G over F for 1 bar.',
        tip: 'That suspended slash chord creates the uplifting disco tension before it loops.',
      },
      {
        title: 'Bring in the octave bassline',
        prompt: 'Add a groovy disco bassline locked to the chords.',
        tip: 'Classic bouncing octaves drive the low end right under the four-on-the-floor kick.',
      },
      {
        title: 'Switch chords to a lush organ',
        prompt: 'Change the harmony track to an organ sound with open voicings and a little chorus.',
        tip: 'Try wider voicings to give the bass plenty of breathing room.',
      },
      {
        title: 'Top with a sparkling arpeggiator',
        prompt: 'Add a sparkling arpeggiator on top of everything with reverb and delay.',
        tip: 'Upper-register motion adds shimmer and instant dancefloor lift.',
      },
      {
        title: 'Polish the visuals & save',
        prompt: 'Switch the visual palette to disco gold with gold discs enabled, and save this as Mirrorball Disco.',
        tip: 'You can restore this named Take anytime from the Takes dropdown.',
      },
    ],
  },
  {
    id: 'afterhours-acid-techno',
    title: 'Afterhours Acid Techno',
    genre: 'Techno',
    style: 'techno',
    bpm: 128,
    key: 'E minor',
    accent: '#10b981',
    secondary: '#06b6d4',
    description: 'Driving 128 BPM warehouse loop with 909 drums, hypnotic acid bass, dark Juno pads, and a breakdown drop.',
    steps: [
      {
        title: 'Dial in the techno tempo & key',
        prompt: 'Set the key to E minor and the tempo to 128 BPM, style techno.',
        tip: 'Tighter quantization and a darker emerald palette set the late-night mood.',
      },
      {
        title: 'Drop heavy 909 drums',
        prompt: 'Add a techno drum beat using the 909 kit with tight swing.',
        tip: 'The punchy 909 kick and crisp hats anchor the entire mix.',
      },
      {
        title: 'Add a hypnotic acid bass',
        prompt: 'Generate an acid bassline with a bit of drive and sidechain pumping.',
        tip: 'Sidechain ducks the bass briefly on every kick so the groove breathes.',
      },
      {
        title: 'Layer dark Juno pads',
        prompt: 'Add harmony with a juno pad using a 2-chord loop: E minor 7 for 2 bars into C major 7 for 2 bars.',
        tip: 'Minimal chord movement keeps the hypnotic warehouse tension intact.',
      },
      {
        title: 'Add a pulsing top sequence',
        prompt: 'Add a sparkle arpeggiator on top with high delay and filter cutoff around 4200.',
        tip: 'Gives the hypnotic rolling motion heard in peak-hour techno sets.',
      },
      {
        title: 'Build a breakdown & chorus',
        prompt: 'Create an 4-bar Breakdown section without drums, then create a Chorus section with all tracks and switch to arrangement mode.',
        tip: 'Watch the song cycle automatically between Breakdown and full drop!',
      },
      {
        title: 'Go full wireframe cyber tunnel',
        prompt: 'Switch tunnel ring shape to hexagon, turn on wireframe mode, set palette to neon emerald, and speed to 1.8.',
        tip: 'Press F anytime for full-screen Projection Mode.',
      },
    ],
  },
  {
    id: 'midnight-synthwave',
    title: 'Midnight Synthwave',
    genre: 'Synthwave',
    style: 'synthwave',
    bpm: 104,
    key: 'A minor',
    accent: '#8b5cf6',
    secondary: '#38bdf8',
    description: 'Neon 80s highway drive with gated-style 707 drums, pulsing synth bass, lush chorus pads, and crystal visuals.',
    steps: [
      {
        title: 'Set the late-night cruise',
        prompt: 'Set the key to A minor, tempo to 104 BPM, and style to synthwave.',
        tip: 'Mid-tempo 104 BPM gives the nostalgic retro-cinema weight.',
      },
      {
        title: 'Lay down the iconic 80s chords',
        prompt: 'Set the progression to A minor, F major, C major, G major, one bar each.',
        tip: 'The classic vi–IV–I–V progression instantly evokes sunset highways.',
      },
      {
        title: 'Play wide Juno synth pads',
        prompt: 'Generate harmony with a juno pad using open voicings, heavy chorus, and long reverb.',
        tip: 'Chorus and reverb turn simple triads into a wide analog wash.',
      },
      {
        title: 'Add a rolling 8th-note synth bass',
        prompt: 'Add a synth bassline with sidechain pumping locked to the kick.',
        tip: 'Pulsing bass drives forward momentum without crowding the pads.',
      },
      {
        title: 'Add vintage 707 drums',
        prompt: 'Generate synthwave drums with the 707 kit and turn on bar 4 drum fills.',
        tip: 'Classic 707 claps and crisp snares nail the authentic 80s drum machine feel.',
      },
      {
        title: 'Crown it with a neon arp',
        prompt: 'Add a sparkling arpeggiator with lead synth patch one octave up and dotted-eighth delay.',
        tip: 'Try humming a melody afterwards with H to layer your own lead hook.',
      },
      {
        title: 'Style the sunset horizon',
        prompt: 'Set the visual palette to sunset vaporwave, note shape to diamonds, core shape to crystal, and tunnel speed to 0.7.',
        tip: 'Slowing the tunnel makes the 80s highway feel cinematic and expansive.',
      },
    ],
  },
  {
    id: 'rainy-lofi-beats',
    title: 'Rainy Lo-Fi Beats',
    genre: 'Lo-Fi',
    style: 'lofi',
    bpm: 84,
    key: 'F major',
    accent: '#7dd3fc',
    secondary: '#c084fc',
    description: 'Warm, swung study beat with jazzy FM Rhodes drop-2 voicings, relaxed humanization, and soft arctic glow.',
    steps: [
      {
        title: 'Slow down into lo-fi territory',
        prompt: 'Set the key to F major, tempo to 84 BPM, and style to lofi with extra swing and humanization.',
        tip: 'Swing and loose timing give that head-nodding J Dilla / bedroom producer feel.',
      },
      {
        title: 'Write jazzy extended chords',
        prompt: 'Set the progression to F major 9, E minor 7, D minor 9, C major 9, one bar each.',
        tip: '9th extensions immediately add mellow late-night jazz warmth.',
      },
      {
        title: 'Play warm FM Rhodes keys',
        prompt: 'Generate harmony with fm rhodes using drop2 voicings and roll off the filter cutoff to 2400.',
        tip: 'A gentler low-pass filter softens bright highs for a cozy tape sound.',
      },
      {
        title: 'Add a dusty, laid-back drum groove',
        prompt: 'Add lofi drums with soft velocity, turn off drum fills, and keep the reverb subtle.',
        tip: 'Keeping fills off keeps the beat calm and hypnotic for studying or writing.',
      },
      {
        title: 'Bring in a soft, round bass',
        prompt: 'Add a disco bassline with low filter cutoff around 800 so it sits warm and deep under the Rhodes.',
        tip: 'Subtle low-end warmth glues the chords and kick together.',
      },
      {
        title: 'Add gentle drifting top notes',
        prompt: 'Add an electric piano arpeggiator quietly in the background with extra reverb and delay.',
        tip: 'Lower gain makes it feel like distant raindrops over the keys.',
      },
      {
        title: 'Set a calm icy mood',
        prompt: 'Change the visual palette to arctic ice, note shape to orbs, and tunnel speed to 0.35.',
        tip: 'Save it as a Take or export the WAV mixdown from the Export menu.',
      },
    ],
  },
  {
    id: 'basement-funk-pocket',
    title: 'Basement Funk Pocket',
    genre: 'Funk',
    style: 'funk',
    bpm: 108,
    key: 'G minor',
    accent: '#fb8500',
    secondary: '#ffd166',
    description: 'Syncopated rubbery pocket with slap bass, tight electric piano comping, ghost-note drums, and solar flare energy.',
    steps: [
      {
        title: 'Lock in the funk tempo & key',
        prompt: 'Set the key to G minor, tempo to 108 BPM, and style to funk with tight swing.',
        tip: 'Funk sits right around 104–112 BPM — fast enough to strut, loose enough to groove.',
      },
      {
        title: 'Establish a two-chord vamp',
        prompt: 'Set the progression to G minor 7 for 2 bars into C9 for 2 bars.',
        tip: 'Classic Dorian i7–IV9 vamp leaves huge room for rhythmic bounce.',
      },
      {
        title: 'Drop the slap bassline',
        prompt: 'Add a slap bassline with a touch of drive and a punchy mid EQ boost.',
        tip: 'Slap bass is the star of the show in any basement funk jam.',
      },
      {
        title: 'Add tight pocket drums',
        prompt: 'Generate funk drums with acoustic disco kit and turnaround drum fills at bar 4.',
        tip: 'Listen for the ghost snares and snare/tom turnaround at the end of bar 4.',
      },
      {
        title: 'Add choppy electric piano stabs',
        prompt: 'Generate harmony with electric piano using close voicings.',
        tip: 'Crisp mid-range chords interlock with the bass without muddying the pocket.',
      },
      {
        title: 'Swap or layer brighter organ feel',
        prompt: 'Change the harmony track to an organ sound and boost the high EQ slightly.',
        tip: 'Try muting and unmuting the bass from the right rail to feel the pocket.',
      },
      {
        title: 'Turn up the warm stage lights',
        prompt: 'Switch the visual palette to solar flare, ring shape to octagon, and turn on color cycling.',
        tip: 'Press D to open the Studio Mixer and tweak the bass drive and pan live.',
      },
    ],
  },
  {
    id: 'electric-hip-hop-bounce',
    title: 'Electric Hip-Hop Bounce',
    genre: 'Hip-Hop',
    style: 'hip-hop',
    bpm: 94,
    key: 'F minor',
    accent: '#ff5e7e',
    secondary: '#feca57',
    description: 'Swung 94 BPM beat with booming 909 kit, dark Fm9 → Dbmaj7 chords, deep synth bass, and a lead hook.',
    steps: [
      {
        title: 'Set the head-nod groove',
        prompt: 'Set the key to F minor, tempo to 94 BPM, and style to hip-hop with swing around 0.25.',
        tip: '94 BPM with swung 16ths delivers that unmistakable modern bounce.',
      },
      {
        title: 'Hit hard with 909 drums',
        prompt: 'Generate hip-hop drums using the 909 kit with a drum fill on bar 4.',
        tip: 'The crisp 909 snare and syncopated kicks give an immediate beat to vibe to.',
      },
      {
        title: 'Add dark moody Rhodes chords',
        prompt: 'Set the progression to F minor 9, D flat major 7, E flat 6, C7#9, one bar each.',
        tip: 'That C7#9 altered dominant pulls dramatically back into F minor.',
      },
      {
        title: 'Voice the harmony with FM Rhodes',
        prompt: 'Generate harmony with fm rhodes using drop2 voicings and warm reverb.',
        tip: 'Spreading the chord tones creates cinematic space for vocals or a lead.',
      },
      {
        title: 'Bring in a deep synth bass',
        prompt: 'Add a synth bassline with low EQ boost and slight sidechain ducking.',
        tip: 'Heavy sub presence anchors the beat on headphones and speakers alike.',
      },
      {
        title: 'Add a sparkling top-line arp',
        prompt: 'Add an arpeggiator with the lead synth instrument and moderate delay.',
        tip: 'Or press V to record a 4-bar vocal loop right over your new beat!',
      },
      {
        title: 'Finish with sleek monochrome visuals',
        prompt: 'Switch the visual palette to monochrome noir, note shape to pyramids, and save this as Electric Bounce.',
        tip: 'Use Export → MIDI or WAV Stems to bring your beat into any DAW.',
      },
    ],
  },
];

const STORAGE_KEY = 'helium.tutorialProgress.v1';

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveProgress(progress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Optional in private browsing
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class StudioTutorials {
  constructor(panelEl, { onToggle, onSendPrompt, onClearSession, onFeedback } = {}) {
    this.panel = panelEl;
    this.onToggle = onToggle || (() => {});
    this.onSendPrompt = onSendPrompt || (() => {});
    this.onClearSession = onClearSession || (() => {});
    this.onFeedback = onFeedback || (() => {});

    this.isOpen = false;
    this.activeSongId = null;
    this.stepIndex = 0;
    this.progress = loadProgress(); // { [songId]: { completed: number[] } }

    this.bodyEl = panelEl.querySelector('#tutorial-body');
    this.titleEl = panelEl.querySelector('#tutorial-title');
    this.backBtn = panelEl.querySelector('#tutorial-back-btn');
    this.closeBtn = panelEl.querySelector('#tutorial-close-btn');

    this.backBtn?.addEventListener('click', () => {
      this.activeSongId = null;
      this.toggle(true);
    });
    this.closeBtn?.addEventListener('click', () => this.toggle(false));
  }

  getActiveSong() {
    return TUTORIAL_SONGS.find((s) => s.id === this.activeSongId) || null;
  }

  _getCompletedSet(songId) {
    const arr = this.progress[songId]?.completed;
    return new Set(Array.isArray(arr) ? arr : []);
  }

  _markStepDone(songId, idx) {
    const set = this._getCompletedSet(songId);
    set.add(idx);
    this.progress[songId] = { completed: Array.from(set).sort((a, b) => a - b) };
    saveProgress(this.progress);
  }

  _resetSongProgress(songId) {
    delete this.progress[songId];
    saveProgress(this.progress);
  }

  toggle(forceState = null) {
    this.isOpen = forceState !== null ? Boolean(forceState) : !this.isOpen;
    this.panel.classList.toggle('hidden', !this.isOpen);
    this.onToggle(this.isOpen);
    if (this.isOpen) this.render();
    return this.isOpen;
  }

  selectSong(songId) {
    const song = TUTORIAL_SONGS.find((s) => s.id === songId);
    if (!song) return;
    if (this.onClearSession(song) === false) return;
    this.activeSongId = song.id;
    // Retain completion badges without skipping the opening instruction.
    this.stepIndex = 0;
    this.render();
  }

  render() {
    const song = this.getActiveSong();
    if (!song) {
      this._renderSongPicker();
    } else {
      this._renderSongStep(song);
    }
  }

  _renderSongPicker() {
    if (this.titleEl) this.titleEl.textContent = '🎓 SONG TUTORIALS';
    if (this.backBtn) this.backBtn.classList.add('hidden');

    const cardsHtml = TUTORIAL_SONGS.map((song) => {
      const doneCount = this._getCompletedSet(song.id).size;
      const total = song.steps.length;
      const isComplete = doneCount >= total;
      const statusText = isComplete ? '✓ Done' : doneCount > 0 ? `${doneCount}/${total}` : `${total} steps`;
      return `
        <button type="button" class="tut-song-card" data-song-id="${escapeHtml(song.id)}" style="--tut-a: ${song.accent}; --tut-b: ${song.secondary};">
          <div class="tut-song-top">
            <span class="tut-song-dot" aria-hidden="true"></span>
            <span class="tut-song-title">${escapeHtml(song.title)}</span>
            <span class="tut-song-badge${isComplete ? ' done' : ''}">${escapeHtml(statusText)}</span>
          </div>
          <div class="tut-song-meta">${escapeHtml(song.genre)} · ${song.bpm} BPM · ${escapeHtml(song.key)}</div>
          <div class="tut-song-desc">${escapeHtml(song.description)}</div>
        </button>
      `;
    }).join('');

    this.bodyEl.innerHTML = `
      <p class="tut-intro">
        Pick one of 6 songs. Follow the prompts step by step — <strong>hold Space</strong> to say them aloud, or click <strong>Send Prompt</strong> to build it live.
      </p>
      <div class="tut-song-list">${cardsHtml}</div>
    `;

    this.bodyEl.querySelectorAll('[data-song-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectSong(btn.getAttribute('data-song-id'));
      });
    });
  }

  _renderSongStep(song) {
    if (this.titleEl) this.titleEl.textContent = `🎓 ${song.title.toUpperCase()}`;
    if (this.backBtn) this.backBtn.classList.remove('hidden');

    const total = song.steps.length;
    const idx = Math.max(0, Math.min(total - 1, this.stepIndex));
    this.stepIndex = idx;
    const step = song.steps[idx];
    const completed = this._getCompletedSet(song.id);
    const pct = Math.round(((idx + 1) / total) * 100);
    const doneAll = completed.size >= total;

    const dotsHtml = song.steps
      .map(
        (_, i) =>
          `<button type="button" class="tut-step-dot${i === idx ? ' current' : ''}${completed.has(i) ? ' done' : ''}" data-step-dot="${i}" title="Step ${i + 1}: ${escapeHtml(song.steps[i].title)}">${i + 1}</button>`,
      )
      .join('');

    this.bodyEl.innerHTML = `
      <div class="tut-song-header" style="--tut-a: ${song.accent}; --tut-b: ${song.secondary};">
        <div class="tut-song-header-meta">
          <span class="tut-genre-pill">${escapeHtml(song.genre)}</span>
          <span>${song.bpm} BPM</span>
          <span>${escapeHtml(song.key)}</span>
        </div>
        <button type="button" id="tut-fresh-btn" class="sec-pill" title="Clear all tracks and reset this tutorial to Step 1">Start Fresh</button>
      </div>

      <div class="tut-progress-bar" aria-hidden="true">
        <div class="tut-progress-fill" style="width: ${pct}%; background: linear-gradient(90deg, ${song.accent}, ${song.secondary});"></div>
      </div>

      <div class="tut-step-dots" role="tablist" aria-label="Tutorial steps">${dotsHtml}</div>

      <div class="tut-step-card">
        <div class="tut-step-kicker">STEP ${idx + 1} OF ${total}${completed.has(idx) ? ' · ✓ DONE' : ''}</div>
        <h3 class="tut-step-title">${escapeHtml(step.title)}</h3>
        <div class="tut-prompt-box">
          <div class="tut-prompt-label">Say (hold Space) or send this prompt:</div>
          <p class="tut-prompt-text">“${escapeHtml(step.prompt)}”</p>
        </div>
        <p class="tut-step-tip">💡 ${escapeHtml(step.tip)}</p>
        <div class="tut-prompt-actions">
          <button type="button" id="tut-send-btn" class="send-btn">⚡ Send Prompt</button>
          <button type="button" id="tut-copy-btn" class="pill-btn">Copy</button>
          <button type="button" id="tut-done-btn" class="pill-btn">${completed.has(idx) ? '✓ Done' : 'Mark Done'}</button>
        </div>
      </div>

      <div class="tut-nav-row">
        <button type="button" id="tut-prev-btn" class="pill-btn" ${idx === 0 ? 'disabled' : ''}>← Back</button>
        <button type="button" id="tut-next-btn" class="pill-btn${idx < total - 1 ? ' active' : ''}">${idx < total - 1 ? 'Next Step →' : doneAll ? 'Pick Another Song' : 'Finish Song ✓'}</button>
      </div>
    `;

    this.bodyEl.querySelectorAll('[data-step-dot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.stepIndex = Number(btn.getAttribute('data-step-dot'));
        this.render();
      });
    });

    this.bodyEl.querySelector('#tut-fresh-btn')?.addEventListener('click', () => {
      if (this.onClearSession(song) === false) return;
      this._resetSongProgress(song.id);
      this.stepIndex = 0;
      this.onFeedback(`${song.title} is ready. Send the first prompt to begin.`);
      this.render();
    });

    this.bodyEl.querySelector('#tut-send-btn')?.addEventListener('click', async () => {
      if (await this.onSendPrompt(step.prompt) === false || this.activeSongId !== song.id) return;
      this._markStepDone(song.id, idx);
      if (idx < total - 1) {
        this.stepIndex = idx + 1;
      }
      this.render();
    });

    this.bodyEl.querySelector('#tut-copy-btn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(step.prompt);
        this.onFeedback('Copied tutorial prompt to clipboard.');
      } catch {
        this.onFeedback('Copy unavailable — click Send Prompt or read it aloud.');
      }
    });

    this.bodyEl.querySelector('#tut-done-btn')?.addEventListener('click', () => {
      this._markStepDone(song.id, idx);
      this.render();
    });

    this.bodyEl.querySelector('#tut-prev-btn')?.addEventListener('click', () => {
      if (this.stepIndex > 0) {
        this.stepIndex--;
        this.render();
      }
    });

    this.bodyEl.querySelector('#tut-next-btn')?.addEventListener('click', () => {
      if (idx < total - 1) {
        this.stepIndex = idx + 1;
        this.render();
      } else {
        this._markStepDone(song.id, idx);
        this.activeSongId = null;
        this.toggle(true);
      }
    });
  }
}
