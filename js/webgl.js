/**
 * webgl.js — WebGL Engine
 * Compiles shaders, manages persistent GPU buffers,
 * exposes draw(pointData, lineData, uniforms).
 */
const WebGLEngine = (() => {
  let gl = null;
  let pointProg = null;
  let lineProg  = null;

  // Persistent GPU buffers (avoid reallocation each frame)
  const buf = {
    pPos: null, pMag: null, pFreq: null, pPhase: null,
    lPos: null, lMag: null, lFreq: null,
  };

  // ── Shaders ───────────────────────────────────────────────────────────────
  const POINT_VS = `
precision highp float;
attribute vec3  a_pos;
attribute float a_mag;
attribute float a_freq;
attribute float a_phase;
uniform mat4  u_proj, u_view, u_model;
uniform float u_time, u_amp;
varying float v_mag, v_freq;
void main() {
  float pulse = 1.0 + a_mag * u_amp * 0.45
              * (0.5 + 0.5 * sin(u_time * 3.14 + a_phase));
  vec3 p = a_pos * pulse;
  float tw = a_mag * u_amp * 0.12 * sin(u_time * 0.8 + a_freq * 6.28);
  float c = cos(tw), s = sin(tw);
  p = vec3(p.x*c - p.y*s, p.x*s + p.y*c, p.z);
  gl_Position = u_proj * u_view * u_model * vec4(p, 1.0);
  gl_PointSize = max(1.5, 2.0 + a_mag * u_amp * 9.0);
  v_mag = a_mag; v_freq = a_freq;
}`;

  const POINT_FS = `
precision mediump float;
uniform vec3 u_colA, u_colB;
varying float v_mag, v_freq;
void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  if (d > 0.5) discard;
  float soft = 1.0 - smoothstep(0.15, 0.5, d);
  float glow = 1.0 - smoothstep(0.0, 0.3, d);
  vec3 col = mix(u_colA, u_colB, v_freq) * (1.0 + glow * 0.7)
           + vec3(v_mag * 0.25);
  gl_FragColor = vec4(col, (0.5 + v_mag * 0.5) * soft);
}`;

  const LINE_VS = `
precision highp float;
attribute vec3  a_pos;
attribute float a_mag;
attribute float a_freq;
uniform mat4  u_proj, u_view, u_model;
uniform float u_amp;
varying float v_mag, v_freq;
void main() {
  vec3 p = a_pos * (1.0 + a_mag * u_amp * 0.3);
  gl_Position = u_proj * u_view * u_model * vec4(p, 1.0);
  v_mag = a_mag; v_freq = a_freq;
}`;

  const LINE_FS = `
precision mediump float;
uniform vec3 u_colA, u_colB;
varying float v_mag, v_freq;
void main() {
  vec3 col = mix(u_colA, u_colB, v_freq);
  gl_FragColor = vec4(col, 0.22 + v_mag * 0.45);
}`;

  // ── Shader helpers ─────────────────────────────────────────────────────────
  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      console.error('Shader error:', gl.getShaderInfoLog(s));
    return s;
  }

  function makeProgram(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER,   vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      console.error('Link error:', gl.getProgramInfoLog(p));
    return p;
  }

  // ── Buffer helpers ─────────────────────────────────────────────────────────
  function allocBuf() { return gl.createBuffer(); }

  function upload(buf, arr) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, arr instanceof Float32Array ? arr : new Float32Array(arr), gl.DYNAMIC_DRAW);
  }

  function attr(prog, name, vbuf, size) {
    const loc = gl.getAttribLocation(prog, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }

  function uni1f(prog, name, v) { gl.uniform1f(gl.getUniformLocation(prog, name), v); }
  function uni3f(prog, name, a) { gl.uniform3fv(gl.getUniformLocation(prog, name), a); }
  function uniM4(prog, name, m) { gl.uniformMatrix4fv(gl.getUniformLocation(prog, name), false, m); }

  // ── Matrix math ────────────────────────────────────────────────────────────
  function I() { const m=new Float32Array(16); m[0]=m[5]=m[10]=m[15]=1; return m; }

  function mul(a, b) {
    const r = new Float32Array(16);
    for (let i=0;i<4;i++) for (let j=0;j<4;j++) {
      let s=0; for (let k=0;k<4;k++) s+=a[i*4+k]*b[k*4+j]; r[i*4+j]=s;
    }
    return r;
  }

  function perspective(fov, asp, n, f) {
    const m=new Float32Array(16), t=1/Math.tan(fov*.5);
    m[0]=t/asp; m[5]=t; m[10]=(f+n)/(n-f); m[11]=-1; m[14]=(2*f*n)/(n-f);
    return m;
  }

  function rotY(a) {
    const m=I(), c=Math.cos(a), s=Math.sin(a);
    m[0]=c; m[2]=s; m[8]=-s; m[10]=c; return m;
  }

  function rotX(a) {
    const m=I(), c=Math.cos(a), s=Math.sin(a);
    m[5]=c; m[6]=-s; m[9]=s; m[10]=c; return m;
  }

  function trans(x, y, z) { const m=I(); m[12]=x; m[13]=y; m[14]=z; return m; }

  // ── Public ─────────────────────────────────────────────────────────────────
  return {
    mul, perspective, rotY, rotX, trans,

    init(canvas) {
      gl = canvas.getContext('webgl', { antialias:true, alpha:true })
            || canvas.getContext('experimental-webgl');
      if (!gl) return false;
      pointProg = makeProgram(POINT_VS, POINT_FS);
      lineProg  = makeProgram(LINE_VS,  LINE_FS);
      buf.pPos  = allocBuf(); buf.pMag  = allocBuf();
      buf.pFreq = allocBuf(); buf.pPhase= allocBuf();
      buf.lPos  = allocBuf(); buf.lMag  = allocBuf(); buf.lFreq = allocBuf();
      return true;
    },

    resize(w, h) { if (gl) gl.viewport(0, 0, w, h); },

    draw(geo, uniforms) {
      if (!gl) return;
      const { proj, view, model, time, amp, palette } = uniforms;

      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);

      // Lines first (under points)
      if (geo.lPos.length > 0) {
        upload(buf.lPos,  geo.lPos);
        upload(buf.lMag,  geo.lMag);
        upload(buf.lFreq, geo.lFreq);
        gl.useProgram(lineProg);
        uniM4(lineProg,'u_proj',  proj);
        uniM4(lineProg,'u_view',  view);
        uniM4(lineProg,'u_model', model);
        uni1f(lineProg,'u_amp',   amp);
        uni3f(lineProg,'u_colA',  palette.a);
        uni3f(lineProg,'u_colB',  palette.b);
        attr(lineProg,'a_pos',  buf.lPos,  3);
        attr(lineProg,'a_mag',  buf.lMag,  1);
        attr(lineProg,'a_freq', buf.lFreq, 1);
        gl.drawArrays(gl.LINES, 0, geo.lPos.length / 3);
      }

      // Points on top
      if (geo.pPos.length > 0) {
        upload(buf.pPos,   geo.pPos);
        upload(buf.pMag,   geo.pMag);
        upload(buf.pFreq,  geo.pFreq);
        upload(buf.pPhase, geo.pPhase);
        gl.useProgram(pointProg);
        uniM4(pointProg,'u_proj',  proj);
        uniM4(pointProg,'u_view',  view);
        uniM4(pointProg,'u_model', model);
        uni1f(pointProg,'u_time',  time);
        uni1f(pointProg,'u_amp',   amp);
        uni3f(pointProg,'u_colA',  palette.a);
        uni3f(pointProg,'u_colB',  palette.b);
        attr(pointProg,'a_pos',   buf.pPos,   3);
        attr(pointProg,'a_mag',   buf.pMag,   1);
        attr(pointProg,'a_freq',  buf.pFreq,  1);
        attr(pointProg,'a_phase', buf.pPhase, 1);
        gl.drawArrays(gl.POINTS, 0, geo.pPos.length / 3);
      }
    }
  };
})();
