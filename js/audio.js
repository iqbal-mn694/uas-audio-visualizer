/**
 * audio.js — Audio Engine
 * Modes: DEMO | MIC | SYSTEM | FILE
 *
 * Exports a singleton `Audio` object consumed by main.js
 */
const AudioEngine = (() => {
  // ── State ──────────────────────────────────────────────────────────────────
  let ctx       = null;   // AudioContext
  let analyser  = null;   // AnalyserNode
  let gainNode  = null;   // GainNode (boost)
  let source    = null;   // current MediaStreamSource / BufferSource / etc.
  let stream    = null;   // MediaStream (mic / screen)
  let mode      = 'DEMO'; // DEMO | MIC | SYSTEM | FILE

  let bins      = 128;
  let fftRaw    = new Uint8Array(bins);
  let fftSmooth = new Float32Array(bins);
  let fftOut    = new Float32Array(bins); // consumed by geometry

  // ── Helpers ───────────────────────────────────────────────────────────────
  function showToast(msg, duration = 3000) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg; el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), duration);
  }

  function setStatus(text, color = '#00ff88') {
    const el = document.getElementById('src-status');
    if (el) { el.textContent = text; el.style.color = color; }
  }

  function markBtn(id) {
    document.querySelectorAll('.src-btn').forEach(b => b.classList.remove('active'));
    const el = document.getElementById(id);
    if (el) el.classList.add('active');
  }

  // ── Core: build analyser ──────────────────────────────────────────────────
  function buildAnalyser(targetBins) {
    bins = targetBins;
    if (analyser) analyser.disconnect();
    analyser = ctx.createAnalyser();
    analyser.fftSize              = bins * 2;
    analyser.smoothingTimeConstant = 0.0;   // manual smoothing below
    analyser.minDecibels          = -90;
    analyser.maxDecibels          = -10;
    gainNode.connect(analyser);
    fftRaw    = new Uint8Array(bins);
    fftSmooth = new Float32Array(bins);
    fftOut    = new Float32Array(bins);
  }

  function createCtx() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    gainNode = ctx.createGain();
    gainNode.gain.value = parseFloat(
      document.getElementById('c-gain')?.value || 3
    );
  }

  function teardown() {
    if (source)  { try { source.disconnect(); } catch(_) {} source = null; }
    if (stream)  { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (analyser){ analyser.disconnect(); analyser = null; }
    if (ctx)     { ctx.close(); ctx = null; gainNode = null; }
    fftSmooth.fill(0); fftOut.fill(0);
  }

  // ── Mode: DEMO ─────────────────────────────────────────────────────────────
  function startDemo() {
    teardown();
    mode = 'DEMO';
    markBtn('btn-demo');
    setStatus('MODE: DEMO', '#336655');
    bins = parseInt(document.getElementById('c-bins')?.value || 128);
    fftSmooth = new Float32Array(bins);
    fftOut    = new Float32Array(bins);
  }

  // ── Mode: MIC ──────────────────────────────────────────────────────────────
  function startMic() {
    if (!navigator.mediaDevices?.getUserMedia)
      return showToast('getUserMedia tidak didukung browser ini');

    navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation:false, noiseSuppression:false, autoGainControl:false },
      video: false
    }).then(s => {
      teardown();
      stream = s;
      createCtx();
      if (ctx.state === 'suspended') ctx.resume();
      source = ctx.createMediaStreamSource(stream);
      source.connect(gainNode);
      buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128));
      mode = 'MIC';
      markBtn('btn-mic');
      setStatus('● MIC LIVE', '#00ff88');
      showToast('Mikrofon aktif — bicara atau putar musik!');
    }).catch(e => showToast('Mikrofon gagal: ' + e.message));
  }

  // ── Mode: SYSTEM (screen capture audio) ───────────────────────────────────
  // Menangkap audio dari tab/window lain yang sedang diputar.
  // Catatan: user harus centang "Share tab audio" saat dialog muncul.
  function startSystem() {
    if (!navigator.mediaDevices?.getDisplayMedia)
      return showToast('getDisplayMedia tidak didukung. Gunakan Chrome 74+');

    navigator.mediaDevices.getDisplayMedia({
      video: true,   // wajib ada video agar dialog muncul
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        sampleRate: 44100
      }
    }).then(s => {
      // Cek apakah audio track tersedia
      const audioTracks = s.getAudioTracks();
      if (audioTracks.length === 0) {
        s.getTracks().forEach(t => t.stop());
        return showToast('Tidak ada audio — centang "Share tab audio" saat memilih tab!', 5000);
      }
      teardown();
      stream = s;
      // Hentikan video track (tidak perlu, hanya butuh audio)
      s.getVideoTracks().forEach(t => t.stop());
      createCtx();
      if (ctx.state === 'suspended') ctx.resume();
      source = ctx.createMediaStreamSource(stream);
      source.connect(gainNode);
      buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128));
      mode = 'SYSTEM';
      markBtn('btn-sys');
      setStatus('● SYSTEM LIVE', '#00ccff');
      showToast('Audio sistem terdeteksi! Putar lagu di tab lain.', 4000);

      // Handle bila user stop share
      s.getAudioTracks()[0].onended = () => startDemo();
    }).catch(e => {
      if (e.name === 'NotAllowedError')
        showToast('Akses dibatalkan. Coba lagi & centang "Share tab audio"', 5000);
      else
        showToast('Error: ' + e.message);
    });
  }

  // ── Mode: FILE ─────────────────────────────────────────────────────────────
  function startFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      teardown();
      createCtx();
      ctx.decodeAudioData(e.target.result).then(buffer => {
        if (ctx.state === 'suspended') ctx.resume();
        source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop   = true;
        source.connect(gainNode);
        buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128));
        source.start(0);
        mode = 'FILE';
        markBtn('btn-file');
        setStatus('● FILE: ' + file.name.slice(0,14), '#ffaa00');
        showToast('Memutar: ' + file.name, 3000);
        source.onended = () => startDemo();
      }).catch(() => showToast('Gagal decode audio. Gunakan MP3/WAV/OGG.'));
    };
    reader.readAsArrayBuffer(file);
  }

  // ── FFT read — called every frame ─────────────────────────────────────────
  function readFrame(t) {
    if (mode === 'DEMO') {
      const N = parseInt(document.getElementById('c-bins')?.value || 128);
      if (fftSmooth.length !== N) {
        bins = N;
        fftSmooth = new Float32Array(N);
        fftOut    = new Float32Array(N);
      }
      for (let i = 0; i < N; i++) {
        const f = i / N;
        const bass  = i < N*0.08 ? 0.7*Math.pow(Math.abs(Math.sin(t*2.1 + i*0.6)),1.5) : 0;
        const mid   = 0.35*Math.pow(Math.abs(Math.sin(t*1.7 + f*10)),2);
        const high  = 0.2 *Math.pow(Math.abs(Math.sin(t*4.3 + f*22)),2);
        const beat  = i < 4 ? 0.6*Math.pow(Math.abs(Math.sin(t*2.0)),3) : 0;
        fftOut[i] = Math.min(1, bass + mid + high + beat + 0.02*Math.random());
      }
      return fftOut;
    }

    if (!analyser) return fftOut;

    analyser.getByteFrequencyData(fftRaw);
    for (let i = 0; i < bins; i++) {
      const raw  = fftRaw[i] / 255.0;
      const prev = fftSmooth[i];
      // Fast attack, slow decay
      fftSmooth[i] = raw > prev
        ? prev * 0.25 + raw * 0.75
        : prev * 0.82 + raw * 0.18;
      fftOut[i] = fftSmooth[i];
    }
    return fftOut;
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  return {
    get mode()  { return mode;  },
    get bins()  { return fftOut.length; },
    get data()  { return fftOut; },
    readFrame,
    startDemo,
    startMic,
    startSystem,
    startFile,
    setGain(v) { if (gainNode) gainNode.gain.value = v; },
    rebuildAnalyser() {
      if (mode !== 'DEMO' && ctx)
        buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128));
    }
  };
})();
