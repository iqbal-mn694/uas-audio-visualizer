/**
 * ui.js — UI Module
 * Manages stats panel, mini-FFT bars, control wiring.
 * Does NOT touch WebGL or audio directly.
 */
const UI = (() => {
  const BAR_COUNT = 20;
  let miniBars = [];

  const PALETTES = {
    green:  { a:[0.0,1.0,0.53], b:[0.0,0.55,0.35] },
    cyan:   { a:[0.0,0.85,1.0], b:[0.0,0.35,0.85] },
    amber:  { a:[1.0,0.72,0.0], b:[1.0,0.30,0.0]  },
    plasma: { a:[1.0,0.0,0.55], b:[0.0,0.55,1.0]  },
    white:  { a:[0.9,0.95,1.0], b:[0.6,0.7,0.8]   },
  };

  // ── FPS counter ────────────────────────────────────────────────────────────
  let fpsFrames = 0, fpsAccum = 0;

  function tickFPS(dt) {
    fpsFrames++; fpsAccum += dt;
    if (fpsAccum >= 0.5) {
      const fps = Math.round(fpsFrames / fpsAccum);
      document.getElementById('sv-fps').innerHTML = fps + '<span class="unit">fps</span>';
      fpsFrames = 0; fpsAccum = 0;
    }
  }

  // ── Init mini FFT bars ────────────────────────────────────────────────────
  function initBars() {
    const wrap = document.getElementById('mini-fft');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (let i = 0; i < BAR_COUNT; i++) {
      const b = document.createElement('div');
      b.className = 'fft-bar';
      wrap.appendChild(b);
    }
    miniBars = wrap.querySelectorAll('.fft-bar');
  }

  // ── Update stats each frame ────────────────────────────────────────────────
  function update(fft, sampleRate, palette, dt) {
    tickFPS(dt);
    const N = fft.length;

    // Peak & RMS
    let peakIdx=0, peakVal=0, rms=0;
    for (let i=0; i<N; i++) {
      if (fft[i]>peakVal) { peakVal=fft[i]; peakIdx=i; }
      rms += fft[i]*fft[i];
    }
    const hz = Math.round(peakIdx * sampleRate / (N*2));
    document.getElementById('sv-freq').innerHTML = hz + '<span class="unit">Hz</span>';
    document.getElementById('sv-amp').textContent  = peakVal.toFixed(2);
    document.getElementById('sv-rms').textContent  = Math.sqrt(rms/N).toFixed(2);

    // Level bar
    const lb = document.getElementById('level-bar');
    if (lb) lb.style.width = Math.min(100, Math.round(peakVal*100)) + '%';

    // Mini bars
    const step = Math.max(1, Math.floor(N / BAR_COUNT));
    const [ra,ga,ba] = palette.a.map(v=>Math.round(v*255));
    const [rb,gb,bb] = palette.b.map(v=>Math.round(v*255));
    miniBars.forEach((bar, bi) => {
      const idx = Math.min(bi*step, N-1);
      bar.style.height = Math.max(1, Math.round(fft[idx]*26)) + 'px';
      const pct = bi / BAR_COUNT;
      const r = Math.round(ra+(rb-ra)*pct);
      const g = Math.round(ga+(gb-ga)*pct);
      const b2= Math.round(ba+(bb-ba)*pct);
      bar.style.background = `rgb(${r},${g},${b2})`;
    });
  }

  // ── Wire slider with live label ───────────────────────────────────────────
  function wireSlider(id, labelId, suffix='', cb=null) {
    const el = document.getElementById(id);
    const lb = document.getElementById(labelId);
    if (!el||!lb) return el;
    const fmt = v => parseFloat(v).toFixed(1) + suffix;
    lb.textContent = fmt(el.value);
    el.oninput = () => { lb.textContent = fmt(el.value); if(cb) cb(parseFloat(el.value)); };
    return el;
  }

  return {
    PALETTES,
    init() { initBars(); },
    update,
    wireSlider,
    getPalette()  { return PALETTES[document.getElementById('c-color')?.value] || PALETTES.green; },
    getAmp()      { return parseFloat(document.getElementById('c-amp')?.value  || 2); },
    getRotSpeed() { return parseFloat(document.getElementById('c-rot')?.value  || 1); },
    getTilt()     { return parseFloat(document.getElementById('c-tilt')?.value || 30) * Math.PI/180; },
    getMode()     { return document.getElementById('current-mode')?.value || 'radial'; },
    setMode(m)    { const el=document.getElementById('current-mode'); if(el) el.value=m; },
  };
})();
