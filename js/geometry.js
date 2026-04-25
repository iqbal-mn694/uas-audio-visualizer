/**
 * geometry.js — Geometry Builders
 * Each builder reads `fft` Float32Array and returns { pPos, pMag, pFreq, pPhase, lPos, lMag, lFreq }
 * All arrays are plain JS arrays pushed inline — no allocation inside inner loops.
 */
const Geometry = (() => {

  // Reusable scratch arrays — cleared per frame (avoids GC pressure)
  const G = {
    pPos:[], pMag:[], pFreq:[], pPhase:[],
    lPos:[], lMag:[], lFreq:[]
  };

  function reset() {
    G.pPos.length = G.pMag.length = G.pFreq.length = G.pPhase.length = 0;
    G.lPos.length = G.lMag.length = G.lFreq.length = 0;
  }

  function pt(x,y,z,m,f,ph) {
    G.pPos.push(x,y,z); G.pMag.push(m); G.pFreq.push(f); G.pPhase.push(ph);
  }
  function ln(x0,y0,z0, x1,y1,z1, m0,m1, f) {
    G.lPos.push(x0,y0,z0, x1,y1,z1);
    G.lMag.push(m0,m1); G.lFreq.push(f,f);
  }

  // ── RADIAL: 3 concentric rings + spokes + outer burst ─────────────────────
  function radial(fft, t, amp) {
    reset();
    const N = fft.length;
    const rings = [
      { r:0.32, spd:0.40, dir: 1, zs:0.50 },
      { r:0.58, spd:0.25, dir:-1, zs:0.40 },
      { r:0.82, spd:0.14, dir: 1, zs:0.30 },
    ];

    // Store ring points so we can connect them with lines
    const ringPts = rings.map(() => []);

    rings.forEach((rng, ri) => {
      const off = rng.dir * t * rng.spd;
      for (let i = 0; i < N; i++) {
        const a = (i/N)*Math.PI*2 + off;
        const m = fft[i];
        const r = rng.r + m * amp * 0.27;
        const x = r * Math.cos(a);
        const y = r * Math.sin(a);
        const z = m * amp * rng.zs * Math.sin(t*0.9 + i*0.15 + ri*1.2);
        ringPts[ri].push(x,y,z);
        pt(x,y,z, m, i/N, i*0.25+ri*2.1);
      }
      // Ring lines
      for (let i = 0; i < N; i++) {
        const ni = (i+1)%N;
        const [ix,iy,iz] = [ringPts[ri][i*3], ringPts[ri][i*3+1], ringPts[ri][i*3+2]];
        const [nx,ny,nz] = [ringPts[ri][ni*3],ringPts[ri][ni*3+1],ringPts[ri][ni*3+2]];
        ln(ix,iy,iz, nx,ny,nz, fft[i], fft[ni], i/N);
      }
    });

    // Spokes
    for (let i = 0; i < N; i += 3) {
      const a = (i/N)*Math.PI*2 + t*0.14;
      const m = fft[i];
      const or = 0.88 + m*amp*0.24;
      ln(0,0,0, or*Math.cos(a), or*Math.sin(a), m*amp*0.4, 0, m, i/N);
    }

    // Outer burst
    for (let i = 0; i < N; i++) {
      const a = (i/N)*Math.PI*2 + t*0.07;
      const m = fft[i];
      const r2 = 1.08 + m*amp*0.38;
      pt(r2*Math.cos(a), r2*Math.sin(a), m*amp*0.18*Math.sin(t+i), m*0.7, i/N, i*0.1);
    }
    return G;
  }

  // ── SPHERE: Fibonacci sphere distribution ──────────────────────────────────
  function sphere(fft, t, amp) {
    reset();
    const N   = fft.length;
    const PHI = (1 + Math.sqrt(5)) / 2;
    for (let i = 0; i < N; i++) {
      const phi   = Math.acos(1 - 2*(i/N));
      const theta = 2*Math.PI*i/PHI + t*0.5;
      const m = fft[i];
      const r = 0.62 + m*amp*0.38;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const st = Math.sin(theta), ct = Math.cos(theta);
      const x = r*sp*ct, y = r*sp*st, z = r*cp;
      pt(x,y,z, m, i/N, i*0.3);
      const r0 = 0.62;
      ln(r0*sp*ct, r0*sp*st, r0*cp, x,y,z, 0,m, i/N);
    }
    return G;
  }

  // ── HELIX: 3-strand DNA-like helix ────────────────────────────────────────
  function helix(fft, t, amp) {
    reset();
    const N = fft.length;
    const STRANDS = 3;
    for (let s = 0; s < STRANDS; s++) {
      const off = (s/STRANDS)*Math.PI*2;
      let px,py,pz,pm;
      for (let i = 0; i < N; i++) {
        const frac = i/N;
        const th = frac*Math.PI*2*6 + t*1.2 + off;
        const m  = fft[i];
        const r  = 0.44 + m*amp*0.3;
        const x  = r*Math.cos(th), z = r*Math.sin(th);
        const y  = -0.84 + frac*1.68;
        pt(x,y,z, m, frac, frac*6+s);
        if (i > 0) ln(px,py,pz, x,y,z, pm,m, frac);
        px=x; py=y; pz=z; pm=m;
      }
    }
    return G;
  }

  // ── TORNADO: 4-layer expanding vortex ─────────────────────────────────────
  function tornado(fft, t, amp) {
    reset();
    const N = fft.length;
    const LAYERS = 4;
    for (let L = 0; L < LAYERS; L++) {
      const yOff = -0.78 + (L/LAYERS)*1.56;
      const lf   = L/LAYERS;
      const baseR = lf * 0.68;
      let px,py,pz,pm;
      for (let i = 0; i < N; i++) {
        const a = (i/N)*Math.PI*2 + t*(1.5-lf)*(L%2===0?1:-1);
        const m = fft[i];
        const r = baseR + m*amp*0.3*(0.3+lf);
        const x = r*Math.cos(a), z = r*Math.sin(a);
        const y = yOff + m*amp*0.1;
        pt(x,y,z, m, i/N, i*0.2+L);
        if (i > 0) ln(px,py,pz, x,y,z, pm,m, i/N);
        px=x; py=y; pz=z; pm=m;
      }
    }
    return G;
  }

  // ── WAVEFORM: circular waveform (great for music) ─────────────────────────
  function waveform(fft, t, amp) {
    reset();
    const N = fft.length;
    const RINGS = 2;
    for (let ring = 0; ring < RINGS; ring++) {
      const baseR = 0.5 + ring*0.32;
      const dir   = ring%2===0 ? 1 : -1;
      let px,py,pz,pm;
      for (let i = 0; i <= N; i++) {
        const ii = i % N;
        const a = (ii/N)*Math.PI*2 + t*0.12*dir;
        const m = fft[ii];
        // Waveform extrusion outward
        const r = baseR + m*amp*0.35 - 0.0;
        const x = r*Math.cos(a), y = r*Math.sin(a);
        const z = m*amp*0.3*Math.sin(t*2 + ii*0.2 + ring);
        pt(x,y,z, m, ii/N, ii*0.3+ring*1.5);
        if (i > 0) ln(px,py,pz, x,y,z, pm,m, ii/N);
        px=x; py=y; pz=z; pm=m;
      }
    }
    // Vertical bars inward
    for (let i = 0; i < N; i += 2) {
      const a = (i/N)*Math.PI*2;
      const m = fft[i];
      const r1 = 0.48, r2 = 0.48 + m*amp*0.35;
      ln(r1*Math.cos(a),r1*Math.sin(a),0, r2*Math.cos(a),r2*Math.sin(a),m*amp*0.2, 0,m, i/N);
    }
    return G;
  }

  return { radial, sphere, helix, tornado, waveform };
})();
