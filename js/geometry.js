/**
 * geometry.js
 * Builds CPU-side geometry (point and line arrays) for each visualization mode.
 * Each builder reads the current FFT data and returns typed arrays ready for
 * upload to the GPU via WebGLEngine.draw().
 */

const Geometry = (() => {
  /* ─── Shared Geometry Buffer ────────────────────────────────────── */

  // All builders write into these shared arrays (reset each frame).
  const G = {
    pPos: [], pMag: [], pFreq: [], pPhase: [],
    lPos: [], lMag: [], lFreq: [],
  };

  /** Clears all geometry arrays for the next frame. */
  function reset() {
    G.pPos.length = G.pMag.length = G.pFreq.length = G.pPhase.length = 0;
    G.lPos.length = G.lMag.length = G.lFreq.length = 0;
  }

  /* ─── Primitive Helpers ─────────────────────────────────────────── */

  /**
   * Pushes a single point vertex.
   * @param {number} x, y, z  - Position.
   * @param {number} mag       - Normalized magnitude [0, 1].
   * @param {number} freq      - Normalized frequency [0, 1].
   * @param {number} phase     - Per-vertex phase offset for animation.
   */
  function pushPoint(x, y, z, mag, freq, phase) {
    G.pPos.push(x, y, z);
    G.pMag.push(mag);
    G.pFreq.push(freq);
    G.pPhase.push(phase);
  }

  /**
   * Pushes a line segment (two vertices).
   * @param {number} x0, y0, z0 - Start position.
   * @param {number} x1, y1, z1 - End position.
   * @param {number} mag0        - Magnitude at start vertex.
   * @param {number} mag1        - Magnitude at end vertex.
   * @param {number} freq        - Shared frequency for both vertices.
   */
  function pushLine(x0, y0, z0, x1, y1, z1, mag0, mag1, freq) {
    G.lPos.push(x0, y0, z0, x1, y1, z1);
    G.lMag.push(mag0, mag1);
    G.lFreq.push(freq, freq);
  }

  /* ─── Visualization Modes ───────────────────────────────────────── */

  /**
   * Radial mode: three concentric rotating rings with radial spoke lines
   * and a sparse outer ring of points.
   *
   * @param {Float32Array} fft - Normalized FFT magnitudes.
   * @param {number}       t   - Current time in seconds.
   * @param {number}       amp - Amplitude multiplier from UI.
   * @returns {Object}         - Geometry buffer G.
   */
  function buildRadial(fft, t, amp) {
    reset();
    const N = fft.length;

    const RINGS = [
      { r: 0.32, speed: 0.40, dir:  1, zScale: 0.50 },
      { r: 0.58, speed: 0.25, dir: -1, zScale: 0.40 },
      { r: 0.82, speed: 0.14, dir:  1, zScale: 0.30 },
    ];

    // Build each ring — store vertex positions so we can connect them with lines.
    const ringPositions = RINGS.map(() => []);

    RINGS.forEach((ring, ringIdx) => {
      const angleOffset = ring.dir * t * ring.speed;

      for (let i = 0; i < N; i++) {
        const angle = (i / N) * Math.PI * 2 + angleOffset;
        const mag   = fft[i];
        const r     = ring.r + mag * amp * 0.27;
        const x     = r * Math.cos(angle);
        const y     = r * Math.sin(angle);
        const z     = mag * amp * ring.zScale * Math.sin(t * 0.9 + i * 0.15 + ringIdx * 1.2);

        ringPositions[ringIdx].push(x, y, z);
        pushPoint(x, y, z, mag, i / N, i * 0.25 + ringIdx * 2.1);
      }

      // Connect ring vertices with line segments (wraps around).
      for (let i = 0; i < N; i++) {
        const next  = (i + 1) % N;
        const base  = i    * 3;
        const baseN = next * 3;
        const pos   = ringPositions[ringIdx];
        pushLine(
          pos[base],  pos[base + 1],  pos[base + 2],
          pos[baseN], pos[baseN + 1], pos[baseN + 2],
          fft[i], fft[next], i / N
        );
      }
    });

    // Sparse radial spokes from origin outward.
    for (let i = 0; i < N; i += 3) {
      const angle    = (i / N) * Math.PI * 2 + t * 0.14;
      const mag      = fft[i];
      const outerR   = 0.88 + mag * amp * 0.24;
      pushLine(
        0, 0, 0,
        outerR * Math.cos(angle), outerR * Math.sin(angle), mag * amp * 0.4,
        0, mag, i / N
      );
    }

    // Outer halo points.
    for (let i = 0; i < N; i++) {
      const angle = (i / N) * Math.PI * 2 + t * 0.07;
      const mag   = fft[i];
      const r     = 1.08 + mag * amp * 0.38;
      pushPoint(
        r * Math.cos(angle), r * Math.sin(angle),
        mag * amp * 0.18 * Math.sin(t + i),
        mag * 0.7, i / N, i * 0.1
      );
    }

    return G;
  }

  /**
   * Sphere mode: Fibonacci-distributed points on a sphere surface,
   * with radial lines from the base sphere to each displaced point.
   *
   * @param {Float32Array} fft - Normalized FFT magnitudes.
   * @param {number}       t   - Current time in seconds.
   * @param {number}       amp - Amplitude multiplier from UI.
   * @returns {Object}         - Geometry buffer G.
   */
  function buildSphere(fft, t, amp) {
    reset();
    const N   = fft.length;
    const PHI = (1 + Math.sqrt(5)) / 2; // Golden ratio for Fibonacci spiral.

    for (let i = 0; i < N; i++) {
      const phi   = Math.acos(1 - 2 * (i / N));           // Polar angle.
      const theta = 2 * Math.PI * i / PHI + t * 0.5;      // Azimuthal angle.
      const mag   = fft[i];
      const r     = 0.62 + mag * amp * 0.38;

      const sinPhi = Math.sin(phi), cosPhi = Math.cos(phi);
      const sinTht = Math.sin(theta), cosTht = Math.cos(theta);

      const x = r * sinPhi * cosTht;
      const y = r * sinPhi * sinTht;
      const z = r * cosPhi;

      pushPoint(x, y, z, mag, i / N, i * 0.3);

      // Radial line from base sphere to displaced point.
      const baseR = 0.62;
      pushLine(
        baseR * sinPhi * cosTht, baseR * sinPhi * sinTht, baseR * cosPhi,
        x, y, z,
        0, mag, i / N
      );
    }

    return G;
  }

  /**
   * Helix mode: three interleaved helical strands rising along the Y axis.
   *
   * @param {Float32Array} fft - Normalized FFT magnitudes.
   * @param {number}       t   - Current time in seconds.
   * @param {number}       amp - Amplitude multiplier from UI.
   * @returns {Object}         - Geometry buffer G.
   */
  function buildHelix(fft, t, amp) {
    reset();
    const N       = fft.length;
    const STRANDS = 3;

    for (let strand = 0; strand < STRANDS; strand++) {
      const strandOffset = (strand / STRANDS) * Math.PI * 2;
      let prevX, prevY, prevZ, prevMag;

      for (let i = 0; i < N; i++) {
        const frac  = i / N;
        const angle = frac * Math.PI * 2 * 6 + t * 1.2 + strandOffset;
        const mag   = fft[i];
        const r     = 0.44 + mag * amp * 0.3;

        const x = r * Math.cos(angle);
        const z = r * Math.sin(angle);
        const y = -0.84 + frac * 1.68;   // Evenly spaced along Y axis.

        pushPoint(x, y, z, mag, frac, frac * 6 + strand);

        if (i > 0) pushLine(prevX, prevY, prevZ, x, y, z, prevMag, mag, frac);

        prevX = x; prevY = y; prevZ = z; prevMag = mag;
      }
    }

    return G;
  }

  /**
   * Tornado mode: layered horizontal rings that narrow toward the top,
   * alternating rotation direction per layer.
   *
   * @param {Float32Array} fft - Normalized FFT magnitudes.
   * @param {number}       t   - Current time in seconds.
   * @param {number}       amp - Amplitude multiplier from UI.
   * @returns {Object}         - Geometry buffer G.
   */
  function buildTornado(fft, t, amp) {
    reset();
    const N      = fft.length;
    const LAYERS = 4;

    for (let layer = 0; layer < LAYERS; layer++) {
      const layerFrac  = layer / LAYERS;
      const yOffset    = -0.78 + layerFrac * 1.56;
      const baseRadius = layerFrac * 0.68;
      const rotDir     = layer % 2 === 0 ? 1 : -1;
      let prevX, prevY, prevZ, prevMag;

      for (let i = 0; i < N; i++) {
        const angle = (i / N) * Math.PI * 2 + t * (1.5 - layerFrac) * rotDir;
        const mag   = fft[i];
        const r     = baseRadius + mag * amp * 0.3 * (0.3 + layerFrac);
        const x     = r * Math.cos(angle);
        const z     = r * Math.sin(angle);
        const y     = yOffset + mag * amp * 0.1;

        pushPoint(x, y, z, mag, i / N, i * 0.2 + layer);

        if (i > 0) pushLine(prevX, prevY, prevZ, x, y, z, prevMag, mag, i / N);

        prevX = x; prevY = y; prevZ = z; prevMag = mag;
      }
    }

    return G;
  }

  /**
   * Waveform mode: two concentric waveform rings with radial tick lines.
   *
   * @param {Float32Array} fft - Normalized FFT magnitudes.
   * @param {number}       t   - Current time in seconds.
   * @param {number}       amp - Amplitude multiplier from UI.
   * @returns {Object}         - Geometry buffer G.
   */
  function buildWaveform(fft, t, amp) {
    reset();
    const N     = fft.length;
    const RINGS = 2;

    for (let ring = 0; ring < RINGS; ring++) {
      const baseRadius = 0.5 + ring * 0.32;
      const rotDir     = ring % 2 === 0 ? 1 : -1;
      let prevX, prevY, prevZ, prevMag;

      for (let i = 0; i <= N; i++) {
        const ii    = i % N;
        const angle = (ii / N) * Math.PI * 2 + t * 0.12 * rotDir;
        const mag   = fft[ii];
        const r     = baseRadius + mag * amp * 0.35;
        const x     = r * Math.cos(angle);
        const y     = r * Math.sin(angle);
        const z     = mag * amp * 0.3 * Math.sin(t * 2 + ii * 0.2 + ring);

        pushPoint(x, y, z, mag, ii / N, ii * 0.3 + ring * 1.5);

        if (i > 0) pushLine(prevX, prevY, prevZ, x, y, z, prevMag, mag, ii / N);

        prevX = x; prevY = y; prevZ = z; prevMag = mag;
      }
    }

    // Radial tick lines between inner and outer waveform rings.
    for (let i = 0; i < N; i += 2) {
      const angle  = (i / N) * Math.PI * 2;
      const mag    = fft[i];
      const innerR = 0.48;
      const outerR = 0.48 + mag * amp * 0.35;
      pushLine(
        innerR * Math.cos(angle), innerR * Math.sin(angle), 0,
        outerR * Math.cos(angle), outerR * Math.sin(angle), mag * amp * 0.2,
        0, mag, i / N
      );
    }

    return G;
  }

  /* ─── Public API ────────────────────────────────────────────────── */
  return {
    radial:   buildRadial,
    sphere:   buildSphere,
    helix:    buildHelix,
    tornado:  buildTornado,
    waveform: buildWaveform,
  };
})();