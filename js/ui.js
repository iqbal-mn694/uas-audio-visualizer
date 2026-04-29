/**
 * ui.js
 * Handles all DOM interactions: reading slider/select values, updating
 * the stats panel, mini FFT bars, FPS counter, and palette definitions.
 */

const UI = (() => {
  /* ─── Constants ─────────────────────────────────────────────────── */

  const MINI_BAR_COUNT = 20;

  /** Color palettes — each has two RGB triplets (a = base, b = accent). */
  const PALETTES = {
    green:  { a: [0.0, 1.0, 0.53], b: [0.0, 0.55, 0.35] },
    cyan:   { a: [0.0, 0.85, 1.0], b: [0.0, 0.35, 0.85] },
    amber:  { a: [1.0, 0.72, 0.0], b: [1.0, 0.30, 0.0]  },
    plasma: { a: [1.0, 0.0, 0.55], b: [0.0, 0.55, 1.0]  },
    white:  { a: [0.9, 0.95, 1.0], b: [0.6, 0.7,  0.8]  },
  };

  /* ─── Private State ─────────────────────────────────────────────── */

  let miniBars   = [];
  let fpsFrames  = 0;
  let fpsAccum   = 0;

  /* ─── FPS Counter ───────────────────────────────────────────────── */

  /**
   * Accumulates frame deltas and updates the FPS display twice per second.
   * @param {number} dt - Frame delta time in seconds.
   */
  function tickFPS(dt) {
    fpsFrames++;
    fpsAccum += dt;

    if (fpsAccum >= 0.5) {
      const fps = Math.round(fpsFrames / fpsAccum);
      document.getElementById('sv-fps').innerHTML = fps + '<span class="unit">fps</span>';
      fpsFrames = 0;
      fpsAccum  = 0;
    }
  }

  /* ─── Mini FFT Bars ─────────────────────────────────────────────── */

  /** Creates the mini spectrum bar elements inside #mini-fft. */
  function initMiniBars() {
    const wrap = document.getElementById('mini-fft');
    if (!wrap) return;

    wrap.innerHTML = '';
    for (let i = 0; i < MINI_BAR_COUNT; i++) {
      const bar = document.createElement('div');
      bar.className = 'fft-bar';
      wrap.appendChild(bar);
    }
    miniBars = wrap.querySelectorAll('.fft-bar');
  }

  /* ─── Stats Panel Update ────────────────────────────────────────── */

  /**
   * Updates all live stats: FPS, peak frequency, amplitude, RMS, level bar,
   * and mini spectrum bars.
   *
   * @param {Float32Array} fft        - Current FFT magnitudes [0, 1].
   * @param {number}       sampleRate - Audio sample rate in Hz.
   * @param {Object}       palette    - Active color palette { a, b }.
   * @param {number}       dt         - Frame delta time in seconds.
   */
  function updateStats(fft, sampleRate, palette, dt) {
    tickFPS(dt);

    const N = fft.length;
    let peakIdx = 0, peakVal = 0, rmsSum = 0;

    for (let i = 0; i < N; i++) {
      if (fft[i] > peakVal) { peakVal = fft[i]; peakIdx = i; }
      rmsSum += fft[i] * fft[i];
    }

    const peakHz = Math.round(peakIdx * sampleRate / (N * 2));
    const rms    = Math.sqrt(rmsSum / N);

    document.getElementById('sv-freq').innerHTML = peakHz + '<span class="unit">Hz</span>';
    document.getElementById('sv-amp').textContent = peakVal.toFixed(2);
    document.getElementById('sv-rms').textContent = rms.toFixed(2);

    const levelBar = document.getElementById('level-bar');
    if (levelBar) levelBar.style.width = Math.min(100, Math.round(peakVal * 100)) + '%';

    updateMiniBars(fft, palette);
  }

  /**
   * Updates height and color of each mini spectrum bar.
   *
   * @param {Float32Array} fft     - Current FFT magnitudes.
   * @param {Object}       palette - Active palette { a: [r,g,b], b: [r,g,b] }.
   */
  function updateMiniBars(fft, palette) {
    const N    = fft.length;
    const step = Math.max(1, Math.floor(N / MINI_BAR_COUNT));

    // Convert normalized [0, 1] palette RGB to 0–255 integers.
    const [rA, gA, bA] = palette.a.map(v => Math.round(v * 255));
    const [rB, gB, bB] = palette.b.map(v => Math.round(v * 255));

    miniBars.forEach((bar, barIdx) => {
      const fftIdx = Math.min(barIdx * step, N - 1);
      bar.style.height = Math.max(1, Math.round(fft[fftIdx] * 26)) + 'px';

      // Interpolate color from palette.a to palette.b across the bar range.
      const pct = barIdx / MINI_BAR_COUNT;
      const r   = Math.round(rA + (rB - rA) * pct);
      const g   = Math.round(gA + (gB - gA) * pct);
      const b   = Math.round(bA + (bB - bA) * pct);
      bar.style.background = `rgb(${r},${g},${b})`;
    });
  }

  /* ─── Slider Wiring ─────────────────────────────────────────────── */

  /**
   * Wires a range slider to its display label, with optional change callback.
   *
   * @param {string}   sliderId - ID of the <input type="range"> element.
   * @param {string}   labelId  - ID of the label element showing the value.
   * @param {string}   suffix   - Unit suffix appended to the displayed value (e.g. 'x', '°').
   * @param {Function} callback - Called with the numeric value on input (optional).
   * @returns {HTMLInputElement|null}
   */
  function wireSlider(sliderId, labelId, suffix = '', callback = null) {
    const slider = document.getElementById(sliderId);
    const label  = document.getElementById(labelId);
    if (!slider || !label) return slider;

    const format = value => parseFloat(value).toFixed(1) + suffix;

    label.textContent = format(slider.value);
    slider.oninput    = () => {
      label.textContent = format(slider.value);
      if (callback) callback(parseFloat(slider.value));
    };

    return slider;
  }

  /* ─── Public API ────────────────────────────────────────────────── */
  return {
    PALETTES,

    /** Initializes UI components (call once on startup). */
    init() {
      initMiniBars();
    },

    /** Updates the stats panel and mini bars each frame. */
    update: updateStats,

    /** Wires a slider input to its value label. */
    wireSlider,

    /** Returns the currently selected color palette. */
    getPalette() {
      return PALETTES[document.getElementById('c-color')?.value] || PALETTES.green;
    },

    /** Returns the current amplitude multiplier from the slider. */
    getAmp() {
      return parseFloat(document.getElementById('c-amp')?.value || 2);
    },

    /** Returns the current rotation speed multiplier from the slider. */
    getRotationSpeed() {
      return parseFloat(document.getElementById('c-rot')?.value || 1);
    },

    /** Returns the current tilt angle in radians from the slider. */
    getTilt() {
      return parseFloat(document.getElementById('c-tilt')?.value || 30) * (Math.PI / 180);
    },

    /** Returns the active visualization mode string (e.g. 'radial'). */
    getMode() {
      return document.getElementById('current-mode')?.value || 'radial';
    },

    /** Sets the active visualization mode in the hidden input. */
    setMode(mode) {
      const el = document.getElementById('current-mode');
      if (el) el.value = mode;
    },
  };
})();