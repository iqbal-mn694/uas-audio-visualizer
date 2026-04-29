/**
 * main.js
 * Application entry point. Wires up UI event listeners, handles canvas
 * resizing, and drives the main animation loop via requestAnimationFrame.
 *
 * Depends on: AudioEngine (audio.js), WebGLEngine (webgl.js),
 *             Geometry (geometry.js), UI (ui.js).
 */

(function () {
  /* ─── Canvas Setup ──────────────────────────────────────────────── */

  const canvas = document.getElementById('gl');

  if (!WebGLEngine.init(canvas)) {
    document.body.innerHTML =
      '<div style="color:#00ff88;font-family:monospace;padding:40px;font-size:18px">' +
      'WebGL tidak tersedia di browser Anda.</div>';
    return;
  }

  function resizeCanvas() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
    WebGLEngine.resize(canvas.width, canvas.height);
  }

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  /* ─── UI Initialization ─────────────────────────────────────────── */

  UI.init();

  // Wire sliders to their display labels (and optional callbacks).
  UI.wireSlider('c-gain', 'lv-gain', 'x', value => AudioEngine.setGain(value));
  UI.wireSlider('c-amp',  'lv-amp',  '');
  UI.wireSlider('c-rot',  'lv-rot',  '');
  UI.wireSlider('c-tilt', 'lv-tilt', '°');

  // Rebuild the analyser when the FFT bin count changes.
  document.getElementById('c-bins').onchange = () => AudioEngine.rebuildAnalyser();

  /* ─── Visualization Mode Buttons ────────────────────────────────── */

  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      UI.setMode(btn.dataset.mode);
    });
  });

  /* ─── Audio Source Buttons ──────────────────────────────────────── */

  document.getElementById('btn-demo').addEventListener('click', () => AudioEngine.startDemo());
  document.getElementById('btn-mic').addEventListener('click',  () => AudioEngine.startMic());
  document.getElementById('btn-sys').addEventListener('click',  () => AudioEngine.startSystem());

  const fileInput = document.getElementById('file-input');

  document.getElementById('btn-file').addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', event => {
    const file = event.target.files[0];
    if (file) AudioEngine.startFile(file);
    fileInput.value = ''; // Allow re-selecting the same file.
  });

  /* ─── Mouse-Driven Camera Control ──────────────────────────────── */

  let mouseNormX = 0;
  let mouseNormY = 0;

  canvas.addEventListener('mousemove', event => {
    mouseNormX = (event.clientX / window.innerWidth  - 0.5) * 2;
    mouseNormY = (event.clientY / window.innerHeight - 0.5) * 2;
  });

  /* ─── Render Loop ───────────────────────────────────────────────── */

  let lastTimestamp = 0;

  /**
   * Main animation loop — called every frame by requestAnimationFrame.
   * @param {number} now - Current timestamp in milliseconds.
   */
  function render(now) {
    const dt = Math.min((now - lastTimestamp) / 1000, 0.1); // Cap at 100 ms.
    lastTimestamp = now;
    const t = now / 1000; // Time in seconds.

    // 1. Read current FFT frame.
    const fft = AudioEngine.readFrame(t);

    // 2. Build geometry for the active visualization mode.
    const amp     = UI.getAmp();
    const visMode = UI.getMode();
    let geo;

    switch (visMode) {
      case 'sphere':   geo = Geometry.sphere(fft, t, amp);   break;
      case 'helix':    geo = Geometry.helix(fft, t, amp);    break;
      case 'tornado':  geo = Geometry.tornado(fft, t, amp);  break;
      case 'waveform': geo = Geometry.waveform(fft, t, amp); break;
      default:         geo = Geometry.radial(fft, t, amp);
    }

    // 3. Build camera / model matrices.
    const aspect       = canvas.width / canvas.height;
    const proj         = WebGLEngine.perspective(Math.PI / 3.5, aspect, 0.1, 100);
    const view         = WebGLEngine.translate(0, 0, -2.5);
    const rotationSpeed = UI.getRotationSpeed();
    const tilt         = UI.getTilt();

    const autoRotY = WebGLEngine.rotateY(t * rotationSpeed * 0.4);
    const tiltRotX = WebGLEngine.rotateX(tilt + mouseNormY * 0.28);
    const panRotY  = WebGLEngine.rotateY(mouseNormX * 0.38);

    // Combine: pan → tilt → auto-rotation.
    const model = WebGLEngine.multiply(
      panRotY,
      WebGLEngine.multiply(tiltRotX, autoRotY)
    );

    // 4. Submit draw call.
    WebGLEngine.draw(geo, {
      proj,
      view,
      model,
      time:    t,
      amp,
      palette: UI.getPalette(),
    });

    // 5. Update HUD stats.
    UI.update(fft, AudioEngine.sampleRate, UI.getPalette(), dt);

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
})();