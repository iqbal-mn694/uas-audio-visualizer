/**
 * audio.js
 * Manages the Web Audio API context, analyser node, and all audio source modes:
 * Demo (synthetic), Microphone, System (display capture), and File playback.
 */

const AudioEngine = (() => {
  /* ─── Private State ─────────────────────────────────────────────── */
  let audioCtx  = null;
  let analyser  = null;
  let gainNode  = null;
  let source    = null;
  let stream    = null;
  let mode      = 'DEMO';

  let bins      = 128;
  let fftRaw    = new Uint8Array(bins);
  let fftSmooth = new Float32Array(bins);
  let fftOut    = new Float32Array(bins);

  /* ─── UI Helpers ────────────────────────────────────────────────── */

  function showToast(msg, duration = 3000) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), duration);
  }

  function setStatus(text, color = '#00ff88') {
    const el = document.getElementById('src-status');
    if (!el) return;
    el.textContent  = text;
    el.style.color  = color;
  }

  function setActiveSourceButton(id) {
    document.querySelectorAll('.src-btn').forEach(btn => btn.classList.remove('active'));
    const el = document.getElementById(id);
    if (el) el.classList.add('active');
  }

  /* ─── Audio Graph Helpers ───────────────────────────────────────── */

  /**
   * Builds (or rebuilds) the AnalyserNode and connects it to the gain node.
   * Audio is forwarded to speakers only in FILE mode to prevent feedback loops
   * when using microphone or system capture.
   *
   * @param {number}  targetBins        - FFT bin count (half of fftSize).
   * @param {boolean} connectToSpeaker  - Whether to route output to destination.
   */
  function buildAnalyser(targetBins, connectToSpeaker = false) {
    bins = targetBins;

    if (analyser) analyser.disconnect();

    analyser = audioCtx.createAnalyser();
    analyser.fftSize               = bins * 2;
    analyser.smoothingTimeConstant = 0.75;
    analyser.minDecibels           = -90;
    analyser.maxDecibels           = -10;

    gainNode.connect(analyser);

    // Only route to speakers for file playback — mic/system would cause feedback.
    if (connectToSpeaker) analyser.connect(audioCtx.destination);

    fftRaw    = new Uint8Array(bins);
    fftSmooth = new Float32Array(bins);
    fftOut    = new Float32Array(bins);
  }

  /**
   * Creates the AudioContext and GainNode if they do not already exist.
   * The gain value is read from the #c-gain slider at creation time.
   */
  function createAudioContext() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    gainNode  = audioCtx.createGain();
    gainNode.gain.value = parseFloat(
      document.getElementById('c-gain')?.value || 3
    );
    // Note: gainNode is NOT connected to destination here.
    // Each mode's buildAnalyser() decides whether to forward audio to speakers.
  }

  /**
   * Stops and disconnects all active sources, tracks, and nodes,
   * then closes the AudioContext entirely.
   */
  function teardown() {
    if (source) {
      try { source.stop();       } catch (_) {}
      try { source.disconnect(); } catch (_) {}
      source = null;
    }

    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      stream = null;
    }

    if (analyser) {
      try { analyser.disconnect(); } catch (_) {}
      analyser = null;
    }

    if (gainNode) {
      try { gainNode.disconnect(); } catch (_) {}
    }

    if (audioCtx) {
      try { audioCtx.close(); } catch (_) {}
      audioCtx = null;
      gainNode  = null;
    }

    fftSmooth = new Float32Array(bins);
    fftOut    = new Float32Array(bins);

    const fileControls = document.getElementById('file-controls');
    if (fileControls) fileControls.style.display = 'none';
  }

  /* ─── Source Modes ──────────────────────────────────────────────── */

  /** Switches to synthetic demo mode; no real audio context is needed. */
  function startDemo() {
    teardown();
    mode = 'DEMO';

    setActiveSourceButton('btn-demo');
    setStatus('MODE: DEMO', '#336655');

    bins      = parseInt(document.getElementById('c-bins')?.value || 128);
    fftSmooth = new Float32Array(bins);
    fftOut    = new Float32Array(bins);
  }

  /** Requests microphone access and routes it through the audio graph. */
  function startMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      return showToast('Browser tidak mendukung pengambilan mikrofon.');
    }

    const constraints = {
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    };

    navigator.mediaDevices.getUserMedia(constraints)
      .then(capturedStream => {
        teardown();
        stream = capturedStream;

        createAudioContext();
        audioCtx.resume().then(() => {
          source = audioCtx.createMediaStreamSource(stream);
          source.connect(gainNode);

          // Do NOT route mic audio to speakers — would cause feedback / Larsen effect.
          buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128), false);

          mode = 'MIC';
          setActiveSourceButton('btn-mic');
          setStatus('● MIC LIVE', '#00ff88');
          showToast('Mikrofon aktif — bicara atau putar musik!');
        });
      })
      .catch(err => showToast('Mikrofon gagal: ' + err.message));
  }

  /** Requests display (screen/tab) capture and extracts its audio track. */
  function startSystem() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return showToast('Browser tidak mendukung pengambilan layar. Gunakan Chrome/Edge terbaru.');
    }

    const constraints = {
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    };

    navigator.mediaDevices.getDisplayMedia(constraints)
      .then(capturedStream => {
        const audioTracks = capturedStream.getAudioTracks();

        if (audioTracks.length === 0) {
          capturedStream.getTracks().forEach(t => t.stop());
          return showToast(
            'TIDAK ADA AUDIO: Pilih "Tab Chrome" lalu pastikan toggle "Bagikan audio tab" menyala!',
            8000
          );
        }

        teardown();
        stream = capturedStream;

        createAudioContext();
        audioCtx.resume().then(() => {
          source = audioCtx.createMediaStreamSource(stream);
          source.connect(gainNode);

          // Do NOT route system audio back to speakers — would create echo/feedback.
          buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128), false);

          mode = 'SYSTEM';
          setActiveSourceButton('btn-sys');
          setStatus('● SYSTEM LIVE', '#00ccff');
          showToast('Audio sistem terdeteksi! Visualisasi berjalan.', 4000);

          // Stop capturing when the user ends the screen share.
          const videoTracks = capturedStream.getVideoTracks();
          if (videoTracks.length > 0) {
            videoTracks[0].onended = () => startDemo();
          }
        });
      })
      .catch(err => {
        if (err.name === 'NotAllowedError') {
          showToast('Akses dibatalkan. Coba lagi dan pastikan memilih tab yang memutar musik.', 5000);
        } else {
          showToast('Error: ' + err.message);
        }
      });
  }

  /**
   * Decodes an audio File, creates a looping BufferSourceNode,
   * and wires up the play/pause button.
   *
   * @param {File} file - The audio file selected by the user.
   */
  function startFile(file) {
    const reader = new FileReader();

    reader.onload = event => {
      teardown();
      createAudioContext();

      audioCtx.suspend().then(() => {
        // Slice the buffer to create a detached copy safe for decoding.
        audioCtx.decodeAudioData(event.target.result.slice(0))
          .then(audioBuffer => {
            source        = audioCtx.createBufferSource();
            source.buffer = audioBuffer;
            source.loop   = true;
            source.connect(gainNode);

            // Route file audio to speakers so the user can hear it.
            buildAnalyser(parseInt(document.getElementById('c-bins')?.value || 128), true);

            source.start(0);

            mode = 'FILE';
            setActiveSourceButton('btn-file');
            setStatus('● FILE: ' + file.name.slice(0, 16), '#ffaa00');
            showToast('Audio siap. Tekan tombol Play untuk memutar.', 4000);

            setupPlayPauseButton();
          })
          .catch(err => {
            console.error(err);
            showToast('Gagal decode audio. Gunakan MP3/WAV/OGG.');
          });
      });
    };

    reader.readAsArrayBuffer(file);
  }

  /** Shows the file play/pause button and wires its click handler. */
  function setupPlayPauseButton() {
    const fileControls = document.getElementById('file-controls');
    const btnPlayPause = document.getElementById('btn-play-pause');
    if (!fileControls || !btnPlayPause) return;

    fileControls.style.display = 'block';
    setPlayPauseAppearance(btnPlayPause, false); // starts suspended

    btnPlayPause.onclick = () => {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
        setPlayPauseAppearance(btnPlayPause, true);
      } else {
        audioCtx.suspend();
        setPlayPauseAppearance(btnPlayPause, false);
      }
    };
  }

  /**
   * Updates the play/pause button label and color to reflect playback state.
   *
   * @param {HTMLElement} btn      - The button element.
   * @param {boolean}     isPlaying - True when audio is playing.
   */
  function setPlayPauseAppearance(btn, isPlaying) {
    if (isPlaying) {
      btn.innerHTML          = '⏸ PAUSE AUDIO';
      btn.style.borderColor  = '#ffaa00';
      btn.style.color        = '#ffaa00';
    } else {
      btn.innerHTML          = '▶ PLAY AUDIO';
      btn.style.borderColor  = 'var(--green)';
      btn.style.color        = 'var(--green)';
    }
  }

  /* ─── Frame Read ────────────────────────────────────────────────── */

  /**
   * Reads one frame of FFT data. In DEMO mode, synthesizes a fake signal.
   * In all other modes, reads from the AnalyserNode.
   *
   * @param  {number}       t   - Current time in seconds.
   * @returns {Float32Array}    - Normalized FFT magnitudes in [0, 1].
   */
  function readFrame(t) {
    if (mode === 'DEMO') return readDemoFrame(t);
    if (!analyser)       return fftOut;

    analyser.getByteFrequencyData(fftRaw);
    for (let i = 0; i < bins; i++) {
      fftOut[i] = fftRaw[i] / 255.0;
    }
    return fftOut;
  }

  /**
   * Generates a synthetic FFT signal with bass, mid, high, and beat components.
   *
   * @param  {number}       t   - Current time in seconds.
   * @returns {Float32Array}    - Synthesized magnitudes in [0, 1].
   */
  function readDemoFrame(t) {
    const N = parseInt(document.getElementById('c-bins')?.value || 128);

    if (fftSmooth.length !== N) {
      bins      = N;
      fftSmooth = new Float32Array(N);
      fftOut    = new Float32Array(N);
    }

    for (let i = 0; i < N; i++) {
      const f    = i / N;
      const bass = i < N * 0.08
        ? 0.7 * Math.pow(Math.abs(Math.sin(t * 2.1 + i * 0.6)), 1.5)
        : 0;
      const mid  = 0.35 * Math.pow(Math.abs(Math.sin(t * 1.7 + f * 10)),  2);
      const high = 0.20 * Math.pow(Math.abs(Math.sin(t * 4.3 + f * 22)),  2);
      const beat = i < 4  ? 0.6 * Math.pow(Math.abs(Math.sin(t * 2.0)), 3) : 0;

      fftOut[i] = Math.min(1, bass + mid + high + beat + 0.02 * Math.random());
    }

    return fftOut;
  }

  /* ─── Public API ────────────────────────────────────────────────── */
  return {
    get mode()       { return mode; },
    get bins()       { return fftOut.length; },
    get sampleRate() { return audioCtx ? audioCtx.sampleRate : 44100; },
    get data()       { return fftOut; },

    readFrame,
    startDemo,
    startMic,
    startSystem,
    startFile,

    /** Updates the gain node's value in real time. */
    setGain(value) {
      if (gainNode) gainNode.gain.setTargetAtTime(value, audioCtx.currentTime, 0.01);
    },

    /** Rebuilds the analyser when the FFT bin count changes. */
    rebuildAnalyser() {
      if (mode !== 'DEMO' && audioCtx && analyser) {
        buildAnalyser(
          parseInt(document.getElementById('c-bins')?.value || 128),
          mode === 'FILE'
        );
      }
    },
  };
})();