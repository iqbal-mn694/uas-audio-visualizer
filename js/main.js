/**
 * main.js — Entry Point
 * Wires AudioEngine + WebGLEngine + Geometry + UI into the render loop.
 */
(function () {
  const canvas = document.getElementById('gl');

  // ── Init WebGL ─────────────────────────────────────────────────────────────
  if (!WebGLEngine.init(canvas)) {
    document.body.innerHTML =
      '<div style="color:#00ff88;font-family:monospace;padding:40px;font-size:18px">' +
      'WebGL tidak tersedia di browser Anda.</div>';
    return;
  }

  function resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    WebGLEngine.resize(canvas.width, canvas.height);
  }
  resize();
  window.addEventListener('resize', resize);

  // ── Init UI ────────────────────────────────────────────────────────────────
  UI.init();

  // Gain slider → AudioEngine
  UI.wireSlider('c-gain', 'lv-gain', 'x', v => AudioEngine.setGain(v));
  UI.wireSlider('c-amp',  'lv-amp',  '');
  UI.wireSlider('c-rot',  'lv-rot',  '');
  UI.wireSlider('c-tilt', 'lv-tilt', '°');

  // Bin count change → rebuild analyser
  document.getElementById('c-bins').onchange =
    () => AudioEngine.rebuildAnalyser();

  // ── Mode buttons ──────────────────────────────────────────────────────────
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      UI.setMode(btn.dataset.mode);
    };
  });

  // ── Audio source buttons ───────────────────────────────────────────────────
  document.getElementById('btn-demo').onclick = () => AudioEngine.startDemo();
  document.getElementById('btn-mic').onclick  = () => AudioEngine.startMic();
  document.getElementById('btn-sys').onclick  = () => AudioEngine.startSystem();

  // File input (hidden)
  const fileInput = document.getElementById('file-input');
  document.getElementById('btn-file').onclick = () => fileInput.click();
  fileInput.onchange = e => {
    const f = e.target.files[0];
    if (f) AudioEngine.startFile(f);
    fileInput.value = '';
  };

  // ── Mouse camera interaction ───────────────────────────────────────────────
  let mouseX = 0, mouseY = 0;
  canvas.addEventListener('mousemove', e => {
    mouseX = (e.clientX / window.innerWidth  - 0.5) * 2;
    mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
  });

  // ── Render loop ────────────────────────────────────────────────────────────
  const sampleRate = 44100; // fallback; overridden by AudioContext if available
  let lastTime = 0;

  function render(now) {
    const dt  = Math.min((now - lastTime) / 1000, 0.1);
    lastTime  = now;
    const t   = now / 1000;

    // 1. Read FFT data
    const fft = AudioEngine.readFrame(t);

    // 2. Build geometry for current mode
    const amp  = UI.getAmp();
    const visMode = UI.getMode();
    let geo;
    switch (visMode) {
      case 'sphere':   geo = Geometry.sphere(fft, t, amp);   break;
      case 'helix':    geo = Geometry.helix(fft, t, amp);    break;
      case 'tornado':  geo = Geometry.tornado(fft, t, amp);  break;
      case 'waveform': geo = Geometry.waveform(fft, t, amp); break;
      default:         geo = Geometry.radial(fft, t, amp);
    }

    // 3. Build camera matrices
    const aspect   = canvas.width / canvas.height;
    const proj     = WebGLEngine.perspective(Math.PI/3.5, aspect, 0.1, 100);
    const view     = WebGLEngine.trans(0, 0, -2.5);
    const rotSpd   = UI.getRotSpeed();
    const tilt     = UI.getTilt();
    const autoRotY = WebGLEngine.rotY(t * rotSpd * 0.4);
    const tiltX    = WebGLEngine.rotX(tilt + mouseY * 0.28);
    const panY     = WebGLEngine.rotY(mouseX * 0.38);
    const model    = WebGLEngine.mul(panY, WebGLEngine.mul(tiltX, autoRotY));

    // 4. Draw
    WebGLEngine.draw(geo, {
      proj, view, model,
      time: t, amp,
      palette: UI.getPalette()
    });

    // 5. Update UI stats
    UI.update(fft, sampleRate, UI.getPalette(), dt);

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
})();
