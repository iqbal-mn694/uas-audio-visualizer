/**
 * webgl.js
 * Manages the WebGL context, GLSL shaders, GPU buffers, and draw calls.
 * Exposes a thin public API: init, resize, draw, and matrix utilities.
 */

const WebGLEngine = (() => {
  /* ─── Private State ─────────────────────────────────────────────── */
  let gl         = null;
  let pointProg  = null;
  let lineProg   = null;

  // GPU buffers — one per attribute for both point and line geometry.
  const buf = {
    pPos:  null, pMag:  null, pFreq:  null, pPhase: null,
    lPos:  null, lMag:  null, lFreq:  null,
  };

  /* ─── GLSL Shaders ──────────────────────────────────────────────── */

  // Point: oscillating pulse + twist deformation per-vertex.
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
      // Scale the point outward by its magnitude (pulsing effect).
      float pulse = 1.0 + a_mag * u_amp * 0.45
                  * (0.5 + 0.5 * sin(u_time * 3.14 + a_phase));
      vec3 p = a_pos * pulse;

      // Apply a small rotation twist based on magnitude and time.
      float tw = a_mag * u_amp * 0.12 * sin(u_time * 0.8 + a_freq * 6.28);
      float c  = cos(tw), s = sin(tw);
      p = vec3(p.x * c - p.y * s,
               p.x * s + p.y * c,
               p.z);

      gl_Position  = u_proj * u_view * u_model * vec4(p, 1.0);
      gl_PointSize = max(1.5, 2.0 + a_mag * u_amp * 9.0);
      v_mag  = a_mag;
      v_freq = a_freq;
    }
  `;

  // Point: soft circular disc with inner glow, blended by magnitude.
  const POINT_FS = `
    precision mediump float;
    uniform vec3  u_colA, u_colB;
    varying float v_mag, v_freq;

    void main() {
      vec2  uv   = gl_PointCoord - 0.5;
      float d    = length(uv);
      if (d > 0.5) discard;

      float soft = 1.0 - smoothstep(0.15, 0.5, d);
      float glow = 1.0 - smoothstep(0.0,  0.3, d);
      vec3  col  = mix(u_colA, u_colB, v_freq) * (1.0 + glow * 0.7)
                 + vec3(v_mag * 0.25);

      gl_FragColor = vec4(col, (0.5 + v_mag * 0.5) * soft);
    }
  `;

  // Line: vertex displaced radially by magnitude.
  const LINE_VS = `
    precision highp float;
    attribute vec3  a_pos;
    attribute float a_mag;
    attribute float a_freq;
    uniform mat4  u_proj, u_view, u_model;
    uniform float u_amp;
    varying float v_mag, v_freq;

    void main() {
      vec3 p      = a_pos * (1.0 + a_mag * u_amp * 0.3);
      gl_Position = u_proj * u_view * u_model * vec4(p, 1.0);
      v_mag  = a_mag;
      v_freq = a_freq;
    }
  `;

  // Line: color interpolated between palette colors, alpha driven by magnitude.
  const LINE_FS = `
    precision mediump float;
    uniform vec3  u_colA, u_colB;
    varying float v_mag, v_freq;

    void main() {
      vec3 col     = mix(u_colA, u_colB, v_freq);
      gl_FragColor = vec4(col, 0.22 + v_mag * 0.45);
    }
  `;

  /* ─── Shader / Program Helpers ──────────────────────────────────── */

  /**
   * Compiles a single GLSL shader stage.
   * @param {number} type  - gl.VERTEX_SHADER or gl.FRAGMENT_SHADER.
   * @param {string} src   - GLSL source code.
   * @returns {WebGLShader}
   */
  function compileShader(type, src) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  /**
   * Links a vertex + fragment shader into a program.
   * @param {string} vsSrc - Vertex shader source.
   * @param {string} fsSrc - Fragment shader source.
   * @returns {WebGLProgram}
   */
  function createProgram(vsSrc, fsSrc) {
    const program = gl.createProgram();
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER,   vsSrc));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Program link error:', gl.getProgramInfoLog(program));
    }
    return program;
  }

  /* ─── Buffer / Attribute Helpers ────────────────────────────────── */

  function createBuffer() { return gl.createBuffer(); }

  /**
   * Uploads a Float32Array (or plain array) to a buffer with DYNAMIC_DRAW.
   * @param {WebGLBuffer} buffer
   * @param {Float32Array|number[]} data
   */
  function uploadBuffer(buffer, data) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      data instanceof Float32Array ? data : new Float32Array(data),
      gl.DYNAMIC_DRAW
    );
  }

  /**
   * Enables and points a vertex attribute to a buffer.
   * @param {WebGLProgram} program
   * @param {string}       name    - Attribute name in GLSL.
   * @param {WebGLBuffer}  buffer
   * @param {number}       size    - Components per vertex (1, 2, 3, or 4).
   */
  function bindAttribute(program, name, buffer, size) {
    const loc = gl.getAttribLocation(program, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  }

  /* ─── Uniform Setters ───────────────────────────────────────────── */

  function setUniform1f(program, name, value) {
    gl.uniform1f(gl.getUniformLocation(program, name), value);
  }

  function setUniform3fv(program, name, array) {
    gl.uniform3fv(gl.getUniformLocation(program, name), array);
  }

  function setUniformMatrix4fv(program, name, matrix) {
    gl.uniformMatrix4fv(gl.getUniformLocation(program, name), false, matrix);
  }

  /* ─── Matrix Math ───────────────────────────────────────────────── */

  /** Returns a 4×4 identity matrix. */
  function identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  /**
   * Multiplies two column-major 4×4 matrices.
   * @param {Float32Array} a
   * @param {Float32Array} b
   * @returns {Float32Array}
   */
  function multiply(a, b) {
    const result = new Float32Array(16);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += a[row * 4 + k] * b[k * 4 + col];
        result[row * 4 + col] = sum;
      }
    }
    return result;
  }

  /**
   * Creates a perspective projection matrix.
   * @param {number} fovY   - Vertical field of view in radians.
   * @param {number} aspect - Viewport width / height.
   * @param {number} near   - Near clip plane.
   * @param {number} far    - Far clip plane.
   * @returns {Float32Array}
   */
  function perspective(fovY, aspect, near, far) {
    const m = new Float32Array(16);
    const t = 1 / Math.tan(fovY * 0.5);
    m[0]  = t / aspect;
    m[5]  = t;
    m[10] = (far + near) / (near - far);
    m[11] = -1;
    m[14] = (2 * far * near) / (near - far);
    return m;
  }

  /**
   * Creates a rotation matrix around the Y axis.
   * @param {number} angle - Angle in radians.
   * @returns {Float32Array}
   */
  function rotateY(angle) {
    const m = identity();
    const c = Math.cos(angle), s = Math.sin(angle);
    m[0] = c; m[2] = s; m[8] = -s; m[10] = c;
    return m;
  }

  /**
   * Creates a rotation matrix around the X axis.
   * @param {number} angle - Angle in radians.
   * @returns {Float32Array}
   */
  function rotateX(angle) {
    const m = identity();
    const c = Math.cos(angle), s = Math.sin(angle);
    m[5] = c; m[6] = -s; m[9] = s; m[10] = c;
    return m;
  }

  /**
   * Creates a translation matrix.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @returns {Float32Array}
   */
  function translate(x, y, z) {
    const m = identity();
    m[12] = x; m[13] = y; m[14] = z;
    return m;
  }

  /* ─── Public API ────────────────────────────────────────────────── */
  return {
    // Matrix utilities exposed to main.js
    multiply,
    perspective,
    rotateY,
    rotateX,
    translate,

    /**
     * Initializes WebGL on the given canvas element.
     * @param {HTMLCanvasElement} canvas
     * @returns {boolean} True if WebGL is available.
     */
    init(canvas) {
      gl = canvas.getContext('webgl', { antialias: true, alpha: true })
        || canvas.getContext('experimental-webgl');
      if (!gl) return false;

      pointProg = createProgram(POINT_VS, POINT_FS);
      lineProg  = createProgram(LINE_VS,  LINE_FS);

      buf.pPos   = createBuffer(); buf.pMag   = createBuffer();
      buf.pFreq  = createBuffer(); buf.pPhase = createBuffer();
      buf.lPos   = createBuffer(); buf.lMag   = createBuffer();
      buf.lFreq  = createBuffer();

      return true;
    },

    /** Updates the WebGL viewport to match canvas dimensions. */
    resize(width, height) {
      if (gl) gl.viewport(0, 0, width, height);
    },

    /**
     * Clears the framebuffer and draws one frame of geometry.
     *
     * @param {Object} geo       - Geometry arrays: { pPos, pMag, pFreq, pPhase, lPos, lMag, lFreq }.
     * @param {Object} uniforms  - Shader uniforms: { proj, view, model, time, amp, palette }.
     */
    draw(geo, uniforms) {
      if (!gl) return;
      const { proj, view, model, time, amp, palette } = uniforms;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);

      // Draw lines first (behind points).
      if (geo.lPos.length > 0) {
        uploadBuffer(buf.lPos,  geo.lPos);
        uploadBuffer(buf.lMag,  geo.lMag);
        uploadBuffer(buf.lFreq, geo.lFreq);

        gl.useProgram(lineProg);
        setUniformMatrix4fv(lineProg, 'u_proj',  proj);
        setUniformMatrix4fv(lineProg, 'u_view',  view);
        setUniformMatrix4fv(lineProg, 'u_model', model);
        setUniform1f(lineProg, 'u_amp',  amp);
        setUniform3fv(lineProg, 'u_colA', palette.a);
        setUniform3fv(lineProg, 'u_colB', palette.b);
        bindAttribute(lineProg, 'a_pos',  buf.lPos,  3);
        bindAttribute(lineProg, 'a_mag',  buf.lMag,  1);
        bindAttribute(lineProg, 'a_freq', buf.lFreq, 1);

        gl.drawArrays(gl.LINES, 0, geo.lPos.length / 3);
      }

      // Draw points on top.
      if (geo.pPos.length > 0) {
        uploadBuffer(buf.pPos,   geo.pPos);
        uploadBuffer(buf.pMag,   geo.pMag);
        uploadBuffer(buf.pFreq,  geo.pFreq);
        uploadBuffer(buf.pPhase, geo.pPhase);

        gl.useProgram(pointProg);
        setUniformMatrix4fv(pointProg, 'u_proj',  proj);
        setUniformMatrix4fv(pointProg, 'u_view',  view);
        setUniformMatrix4fv(pointProg, 'u_model', model);
        setUniform1f(pointProg, 'u_time', time);
        setUniform1f(pointProg, 'u_amp',  amp);
        setUniform3fv(pointProg, 'u_colA', palette.a);
        setUniform3fv(pointProg, 'u_colB', palette.b);
        bindAttribute(pointProg, 'a_pos',   buf.pPos,   3);
        bindAttribute(pointProg, 'a_mag',   buf.pMag,   1);
        bindAttribute(pointProg, 'a_freq',  buf.pFreq,  1);
        bindAttribute(pointProg, 'a_phase', buf.pPhase, 1);

        gl.drawArrays(gl.POINTS, 0, geo.pPos.length / 3);
      }
    },
  };
})();