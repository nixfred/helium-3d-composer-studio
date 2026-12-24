// Toggleable Studio Drawer (#13) + Song Arrangement Strip (#6):
// Visual per-track Mixer (faders, pan, solo/mute, Filter/Reverb/Delay/Sidechain macros),
// Live Chord Strip synced to playback, and compact Piano Roll Inspector.

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function midiToLabel(midi) {
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  return `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export class StudioDrawer {
  constructor(rootEl, { onDirectTool, onLoadDrumSample, onToggle }) {
    this.root = rootEl;
    this.onToggle = onToggle || (() => {});
    this.onDirectTool = onDirectTool || (() => {});
    this.onLoadDrumSample = onLoadDrumSample || (() => {});

    this.state = null;
    this.isOpen = false;
    this.activeTab = 'mixer'; // 'mixer' | 'pianoroll'
    this.selectedTrack = null;
    this.selectedNoteIdx = -1;
    this.activeChordIdx = -1;
    this.patchDebounce = new Map();

    this.chordStripEl = rootEl.querySelector('#drawer-chord-strip');
    this.sectionBarEl = rootEl.querySelector('#drawer-section-bar');
    this.mixerEl = rootEl.querySelector('#drawer-mixer');
    this.pianoWrapEl = rootEl.querySelector('#drawer-pianoroll');
    this.pianoTrackSelect = rootEl.querySelector('#pr-track-select');
    this.pianoGridEl = rootEl.querySelector('#pr-grid');
    this.pianoSelectedLabel = rootEl.querySelector('#pr-selected-label');

    this._bindTabs();
    this._bindPianoActions();
  }

  _bindTabs() {
    this.root.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.getAttribute('data-drawer-tab');
        this.root.querySelectorAll('[data-drawer-tab]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.mixerEl.classList.toggle('hidden', this.activeTab !== 'mixer');
        this.pianoWrapEl.classList.toggle('hidden', this.activeTab !== 'pianoroll');
        if (this.activeTab === 'pianoroll') this.renderPianoRoll();
      });
    });

    this.root.querySelector('#drawer-close-btn')?.addEventListener('click', () => this.toggle(false));
  }

  _bindPianoActions() {
    this.pianoTrackSelect?.addEventListener('change', () => {
      this.selectedTrack = this.pianoTrackSelect.value;
      this.selectedNoteIdx = -1;
      this.renderPianoRoll();
    });

    const mutateSelected = (fn) => {
      const tr = this.state?.tracks?.[this.selectedTrack];
      if (!tr || !Array.isArray(tr.notes)) return;
      if (this.selectedNoteIdx < 0 || this.selectedNoteIdx >= tr.notes.length) return;
      const next = structuredClone(tr.notes);
      fn(next, this.selectedNoteIdx);
      this.onDirectTool('compose_edit_notes', { track: tr.name, notes: next });
    };

    this.root.querySelector('#pr-pitch-up')?.addEventListener('click', () => {
      mutateSelected((notes, idx) => {
        notes[idx].midi = Math.min(108, (notes[idx].midi || 60) + 1);
        notes[idx].note = midiToLabel(notes[idx].midi);
      });
    });

    this.root.querySelector('#pr-pitch-down')?.addEventListener('click', () => {
      mutateSelected((notes, idx) => {
        notes[idx].midi = Math.max(24, (notes[idx].midi || 60) - 1);
        notes[idx].note = midiToLabel(notes[idx].midi);
      });
    });

    this.root.querySelector('#pr-len-plus')?.addEventListener('click', () => {
      mutateSelected((notes, idx) => {
        notes[idx].durationBeats = Math.min(8, Number((notes[idx].durationBeats + 0.25).toFixed(3)));
      });
    });

    this.root.querySelector('#pr-len-minus')?.addEventListener('click', () => {
      mutateSelected((notes, idx) => {
        notes[idx].durationBeats = Math.max(0.25, Number((notes[idx].durationBeats - 0.25).toFixed(3)));
      });
    });

    this.root.querySelector('#pr-delete-note')?.addEventListener('click', () => {
      mutateSelected((notes, idx) => {
        notes.splice(idx, 1);
        this.selectedNoteIdx = -1;
      });
    });
  }

  toggle(forceState = null) {
    this.isOpen = forceState !== null ? Boolean(forceState) : !this.isOpen;
    this.root.classList.toggle('hidden', !this.isOpen);
    this.onToggle(this.isOpen);
    if (this.isOpen && this.state) {
      this.render();
    }
    return this.isOpen;
  }

  updateState(state) {
    this.state = state;
    if (this.isOpen) {
      this.render();
    }
  }

  highlightPlaybackPosition(pos) {
    if (!this.isOpen || !pos) return;
    if (pos.activeChordIndex !== this.activeChordIdx) {
      this.activeChordIdx = pos.activeChordIndex;
      this.chordStripEl?.querySelectorAll('.chord-cell').forEach((cell, i) => {
        cell.classList.toggle('playing', i === this.activeChordIdx);
      });
    }
  }

  render() {
    if (!this.state) return;
    this.renderChordStrip();
    this.renderSectionBar();
    this.renderMixer();
    this.renderPianoRoll();
  }

  renderChordStrip() {
    if (!this.chordStripEl) return;
    const prog = this.state.progression || [];
    if (prog.length === 0) {
      this.chordStripEl.innerHTML = '<div class="chord-empty">No chord progression yet — ask Helium for chords or load a starter preset.</div>';
      return;
    }
    this.chordStripEl.innerHTML = prog
      .map(
        (p, i) => `
          <div class="chord-cell${i === this.activeChordIdx ? ' playing' : ''}" style="flex:${Math.max(1, Number(p.bars) || 1)}">
            <span class="chord-name">${escapeHtml(p.chord)}</span>
            <span class="chord-bars">${p.bars || 1}b</span>
          </div>
        `,
      )
      .join('');
  }

  renderSectionBar() {
    if (!this.sectionBarEl) return;
    const sections = Object.keys(this.state.sections || {});
    const arrangement = this.state.arrangement || [];
    const active = this.state.activeSection || 'Main';
    const playMode = this.state.playMode || 'loop';

    const list = arrangement.length > 0 ? arrangement : sections;
    const current = list[this.state.arrangementIndex] === active ? this.state.arrangementIndex : list.indexOf(active);
    const pillsHtml =
      list.length > 0
        ? list
            .map(
              (name, index) =>
                `<button class="sec-pill${index === current ? ' active' : ''}" data-sec-name="${escapeHtml(name)}">${escapeHtml(name)}</button>`,
            )
            .join('<span class="sec-arrow">→</span>')
        : `<span class="sec-hint">${this.state.bars || 4} bar loop · Say “Build a song” to arrange it</span>`;

    this.sectionBarEl.innerHTML = `
      <div class="sec-pills">${pillsHtml}</div>
      <div class="sec-actions">
        <button class="sec-pill${playMode === 'loop' ? ' active' : ''}" data-play-mode="loop">Loop</button>
        <button class="sec-pill${playMode === 'arrangement' ? ' active' : ''}" data-play-mode="arrangement">${list.length ? 'Song' : 'Build song'}</button>
      </div>
    `;

    this.sectionBarEl.querySelectorAll('[data-sec-name]').forEach((btn, arrangementIndex) => {
      btn.addEventListener('click', () => {
        this.onDirectTool('compose_switch_section', { name: btn.getAttribute('data-sec-name'), arrangementIndex });
      });
    });
    this.sectionBarEl.querySelectorAll('[data-play-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-play-mode');
        if (mode === 'arrangement' && !list.length) {
          this.onDirectTool('compose_set_arrangement', { fromLoop: true });
        } else if (mode === 'arrangement' && !arrangement.length) {
          this.onDirectTool('compose_set_arrangement', { sequence: list, playMode: mode });
        } else {
          this.onDirectTool('compose_switch_section', { playMode: mode });
        }
      });
    });
  }

  _debouncedPatch(trackName, patch) {
    const key = `${trackName}:${Object.keys(patch).join(',')}`;
    if (this.patchDebounce.has(key)) clearTimeout(this.patchDebounce.get(key));
    this.patchDebounce.set(
      key,
      setTimeout(() => {
        this.patchDebounce.delete(key);
        this.onDirectTool('compose_set_patch', { track: trackName, ...patch });
      }, 90),
    );
  }

  renderMixer() {
    if (!this.mixerEl) return;
    const tracks = Object.values(this.state.tracks || {});
    if (tracks.length === 0) {
      this.mixerEl.innerHTML = '<div class="chord-empty">No tracks in mixer yet.</div>';
      return;
    }

    this.mixerEl.innerHTML = '';
    for (const tr of tracks) {
      const fx = tr.fx || {};
      const strip = document.createElement('div');
      strip.className = `mixer-strip${tr.muted ? ' muted' : ''}${tr.solo ? ' solo' : ''}`;
      strip.innerHTML = `
        <div class="mixer-head">
          <span class="mixer-name">${escapeHtml(tr.name)}</span>
          <span class="mixer-inst">${escapeHtml(tr.inst)}</span>
        </div>
        <div class="mixer-btns">
          <button class="ms-btn mute${tr.muted ? ' active' : ''}">M</button>
          <button class="ms-btn solo${tr.solo ? ' active' : ''}">S</button>
        </div>
        <label class="mixer-ctrl">
          <span>Vol ${Math.round((tr.gain ?? 0.75) * 100)}%</span>
          <input type="range" min="0" max="120" value="${Math.round((tr.gain ?? 0.75) * 100)}" data-param="gain" />
        </label>
        <label class="mixer-ctrl">
          <span>Pan ${Math.round((tr.pan ?? 0) * 100)}</span>
          <input type="range" min="-100" max="100" value="${Math.round((tr.pan ?? 0) * 100)}" data-param="pan" />
        </label>
        <label class="mixer-ctrl">
          <span>Cutoff ${Math.round(fx.filterCutoff ?? 3600)}Hz</span>
          <input type="range" min="200" max="10000" step="100" value="${Math.round(fx.filterCutoff ?? 3600)}" data-fx="filterCutoff" />
        </label>
        <label class="mixer-ctrl">
          <span>Rev ${Math.round((fx.reverb ?? 0.25) * 100)}%</span>
          <input type="range" min="0" max="100" value="${Math.round((fx.reverb ?? 0.25) * 100)}" data-fx="reverb" />
        </label>
        <label class="mixer-ctrl">
          <span>Del ${Math.round((fx.delay ?? 0.15) * 100)}%</span>
          <input type="range" min="0" max="100" value="${Math.round((fx.delay ?? 0.15) * 100)}" data-fx="delay" />
        </label>
        <label class="mixer-ctrl">
          <span>Pump ${Math.round((fx.sidechain ?? 0.25) * 100)}%</span>
          <input type="range" min="0" max="90" value="${Math.round((fx.sidechain ?? 0.25) * 100)}" data-fx="sidechain" />
        </label>
      `;

      if (['harmony', 'bass', 'lead', 'arp'].includes(tr.role)) {
        const select = document.createElement('select');
        select.className = 'mixer-inst';
        select.setAttribute('aria-label', 'Instrument for ' + tr.name);
        const patches = tr.role === 'bass'
          ? ['upright_bass', 'disco_bass', 'slap_bass', 'synth_bass', 'acid_bass']
          : tr.role === 'lead' || tr.role === 'arp'
          ? ['grand_piano', 'nylon_guitar', 'studio_strings', 'fm_rhodes', 'lead_synth', 'sparkle_arp']
          : ['grand_piano', 'nylon_guitar', 'studio_strings', 'organ', 'juno_pad', 'fm_rhodes', 'warm_pad'];
        for (const name of new Set([tr.inst, ...patches])) {
          if (typeof name !== 'string' || !name) continue;
          select.add(new Option(name.replaceAll('_', ' '), name));
        }
        select.value = tr.inst;
        select.addEventListener('change', () => {
          this.onDirectTool('compose_set_patch', { track: tr.name, instrument: select.value });
        });
        strip.querySelector('.mixer-inst').replaceWith(select);
      }
      strip.querySelector('.ms-btn.mute').addEventListener('click', () => {
        this.onDirectTool('compose_set_patch', { track: tr.name, muted: !tr.muted });
      });
      strip.querySelector('.ms-btn.solo').addEventListener('click', () => {
        this.onDirectTool('compose_set_patch', { track: tr.name, solo: !tr.solo });
      });

      strip.querySelectorAll('input[data-param]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const p = inp.getAttribute('data-param');
          const val = Number(inp.value) / 100;
          this._debouncedPatch(tr.name, { [p]: val });
        });
      });

      strip.querySelectorAll('input[data-fx]').forEach((inp) => {
        inp.addEventListener('input', () => {
          const k = inp.getAttribute('data-fx');
          const val = k === 'filterCutoff' ? Number(inp.value) : Number(inp.value) / 100;
          this._debouncedPatch(tr.name, { fx: { [k]: val } });
        });
      });

      this.mixerEl.appendChild(strip);
    }
    if (tracks.some((t) => t.role === 'drums' || t.inst === 'disco_drums')) {
      // Reuse the controls so session updates never interrupt an active file picker.
      this.sampleStrip ??= this._makeSampleStrip();
      this.mixerEl.appendChild(this.sampleStrip);
    }
  }

  _makeSampleStrip() {
    const strip = document.createElement('div');
    strip.className = 'mixer-strip sample-strip';
    strip.innerHTML = `
      <div class="mixer-head"><span class="mixer-name">Drum samples</span><span class="mixer-inst">Local</span></div>
      <span class="pr-hint">Click a pad or drop a WAV to replace its sound.</span>
      <span class="pr-hint" role="status">Shared by drums in this tab.</span>
    `;
    const status = strip.querySelector('[role="status"]');
    const pads = [[36, 'Kick'], [38, 'Snare'], [39, 'Clap'], [42, 'Closed hat'], [46, 'Open hat'], [45, 'Low tom'], [48, 'High tom']];
    for (const [midi, label] of pads) {
      const row = document.createElement('div');
      row.className = 'mixer-btns';
      row.innerHTML = `
        <input type="file" hidden accept=".wav,audio/wav,audio/x-wav" aria-label="${label} WAV">
        <button type="button" class="ms-btn sample-pad">${label}</button>
        <button type="button" class="ms-btn reset-pad" aria-label="Reset ${label}" title="Use synthesized drum" disabled>↺</button>
      `;
      const input = row.querySelector('input');
      const pad = row.querySelector('.sample-pad');
      const reset = row.querySelector('.reset-pad');
      const load = async (file) => {
        if (pad.disabled) return;
        pad.disabled = reset.disabled = true;
        try {
          await this.onLoadDrumSample(midi, file ? await file.arrayBuffer() : null);
          pad.textContent = file ? `${label} · ${file.name}` : label;
          pad.title = pad.textContent;
          pad.classList.toggle('loaded', Boolean(file));
          status.textContent = file ? `${label} loaded in this tab.` : `${label} reset to synth.`;
        } catch {
          status.textContent = `Could not load ${label} audio.`;
        } finally {
          pad.disabled = false;
          reset.disabled = !pad.classList.contains('loaded');
        }
      };
      pad.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        if (input.files[0]) load(input.files[0]);
        input.value = '';
      });
      pad.addEventListener('dragover', (e) => e.preventDefault());
      pad.addEventListener('drop', (e) => {
        e.preventDefault();
        if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
      });
      reset.addEventListener('click', () => load(null));
      strip.insertBefore(row, status);
    }
    return strip;
  }

  renderPianoRoll() {
    if (!this.pianoTrackSelect || !this.pianoGridEl) return;
    const tracks = Object.values(this.state.tracks || {}).filter((t) => Array.isArray(t.notes));
    if (tracks.length === 0) {
      this.pianoTrackSelect.innerHTML = '<option value="">No MIDI tracks</option>';
      this.pianoGridEl.innerHTML = '<div class="chord-empty">Generate a track or hum a melody to inspect notes here.</div>';
      return;
    }

    if (!this.selectedTrack || !this.state.tracks[this.selectedTrack]) {
      this.selectedTrack = this.state.tracks.topLine ? 'topLine' : tracks[0].name;
    }

    this.pianoTrackSelect.innerHTML = tracks
      .map(
        (t) =>
          `<option value="${escapeHtml(t.name)}"${t.name === this.selectedTrack ? ' selected' : ''}>${escapeHtml(t.name)} (${t.notes.length} notes)</option>`,
      )
      .join('');

    const tr = this.state.tracks[this.selectedTrack];
    const notes = tr?.notes || [];
    if (notes.length === 0) {
      this.pianoGridEl.innerHTML = '<div class="chord-empty">This track has no notes yet.</div>';
      return;
    }

    const totalBeats = Math.max(4, (this.state.bars || 4) * 4);
    const midis = notes.map((n) => n.midi || 60);
    const minMidi = Math.max(24, Math.min(...midis) - 2);
    const maxMidi = Math.min(108, Math.max(...midis) + 2);
    const span = Math.max(8, maxMidi - minMidi + 1);

    this.pianoGridEl.innerHTML = '';
    const canvas = document.createElement('div');
    canvas.className = 'pr-canvas';

    // Bar divider lines
    for (let b = 0; b < totalBeats; b += 4) {
      const line = document.createElement('div');
      line.className = 'pr-bar-line';
      line.style.left = `${(b / totalBeats) * 100}%`;
      line.textContent = `Bar ${b / 4 + 1}`;
      canvas.appendChild(line);
    }

    notes.forEach((n, idx) => {
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = `pr-note${idx === this.selectedNoteIdx ? ' selected' : ''}`;
      const leftPct = Math.min(98, ((n.startBeat || 0) / totalBeats) * 100);
      const widthPct = Math.max(1.8, ((n.durationBeats || 0.25) / totalBeats) * 100);
      const topPct = ((maxMidi - (n.midi || 60)) / span) * 100;
      bar.style.left = `${leftPct}%`;
      bar.style.width = `${widthPct}%`;
      bar.style.top = `${topPct}%`;
      bar.title = `${midiToLabel(n.midi)} · beat ${(n.startBeat || 0).toFixed(2)} · len ${n.durationBeats}b`;
      bar.textContent = midiToLabel(n.midi);
      bar.addEventListener('click', () => {
        this.selectedNoteIdx = idx;
        this.renderPianoRoll();
      });
      canvas.appendChild(bar);
    });

    this.pianoGridEl.appendChild(canvas);

    if (this.pianoSelectedLabel) {
      const sel = notes[this.selectedNoteIdx];
      this.pianoSelectedLabel.textContent = sel
        ? `Selected: ${midiToLabel(sel.midi)} @ beat ${(sel.startBeat || 0).toFixed(2)} (${sel.durationBeats}b)`
        : 'Click any note bar to shift pitch, resize, or delete';
    }
  }
}
