/* The Gather: the black paper slowly burns away (Lane, 2026-12-26).

   - Starts very faintly at two random spots: one right in a corner of the
     paper, the other somewhere in the opposite half and burns the whole card away in 7 minutes of time on the page.
   - Burned areas are painted pure black (the page colour), so they read as
     holes; the words, church, form, and footer sit above this layer and stay.
   - Edge, from the hole outward: a thin flickering orange ember line, a dark
     charred rim, and an uneven brown scorch stain, like real burnt paper.
   - Remembered on the visitor's own device (localStorage "gather-burn": the two
     spots and the seconds burned). Nothing is sent anywhere.
   - Off for Reduce Motion and when WebGL2 is missing (the paper simply stays).
   - Test switches in the address: ?burn=fast (whole burn in 30 s, not saved),
     ?burn=reset (clear this device's saved burn).

   How it draws: the ragged burn pattern never changes, so it is worked out once
   (a coarse "how soon each point burns" map on the CPU, plus fine tearing noise
   on the GPU) and kept in a texture. Each frame then only moves the burn line
   and flickers the embers, which keeps phones cool.
*/
(function () {
  var canvas = document.querySelector('.burn');
  if (!canvas) return;
  var root = document.documentElement;
  var KEY = 'gather-burn';
  var params = new URLSearchParams(location.search);
  var mode = params.get('burn');
  var FAST = mode === 'fast';
  var TOTAL = FAST ? 30 : 420;              /* seconds for the whole burn */
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  function store(fn) { try { return fn(window.localStorage); } catch (e) { return null; } }
  if (mode === 'reset') store(function (ls) { ls.removeItem(KEY); });
  if (reduce.matches) return;                 /* Reduce Motion: no burn, the paper stays */

  /* ---------- saved state: two spots, their speeds, a noise seed, seconds burned ---------- */
  function fresh() {
    var r = Math.random, top = r() < 0.5, left = r() < 0.5;
    /* one spot starts right in a corner of the paper (Lane), the other somewhere in the opposite half */
    var a = [left ? 0.015 + r() * 0.03 : 0.955 + r() * 0.03, top ? 0.01 + r() * 0.025 : 0.965 + r() * 0.025];
    var b = [0.15 + r() * 0.7, top ? 0.55 + r() * 0.35 : 0.1 + r() * 0.35];
    return { v: 2, s: [a, b], k: [0.88 + r() * 0.24, 0.88 + r() * 0.24], lag: r() * 0.006,
             seed: Math.floor(r() * 1e9), t: 0 };
  }
  var state = null;
  if (!FAST) state = store(function (ls) { var x = JSON.parse(ls.getItem(KEY) || 'null'); return x && x.v === 2 && x.s ? x : null; });
  if (!state) state = fresh();
  function save() { if (!FAST) store(function (ls) { ls.setItem(KEY, JSON.stringify(state)); }); }
  save();

  function progress() { return Math.min(1, state.t / TOTAL); }
  function finish() {
    root.dataset.burnt = '1';                   /* CSS hides the card, dust, and this canvas: plain black */
    document.dispatchEvent(new Event('gather:burnt'));
  }
  if (progress() >= 1) { finish(); return; }

  var gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return;                              /* no WebGL2: the paper just stays */

  /* ---------- seeded value noise (for the coarse burn map) ---------- */
  function noiseFn(seed) {
    var s = seed >>> 0;
    function rnd() { s = (s + 0x6D2B79F5) >>> 0; var t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
    var perm = new Uint8Array(512), vals = new Float32Array(256), i;
    for (i = 0; i < 256; i++) { perm[i] = i; vals[i] = rnd(); }
    for (i = 255; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)); var t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (i = 0; i < 256; i++) perm[i + 256] = perm[i];
    function lat(x, y) { return vals[perm[(perm[x & 255] + y) & 255]]; }
    function vn(x, y) {
      var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      var a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    }
    return function fbm(x, y) {                 /* about -0.5 .. 0.5 */
      var sum = 0, amp = 0.5, f = 1;
      for (var o = 0; o < 4; o++) { sum += amp * (vn(x * f, y * f) - 0.5); f *= 2.03; amp *= 0.5; }
      return sum / 0.9375;
    };
  }

  /* ---------- coarse burn map: how soon each point burns (0 = first, 1 = last) ---------- */
  var W = 0, H = 0, GW = 0, GH = 0, range = 1, field = null;
  function computeField() {
    var fbm = noiseFn(state.seed), asp = W / H;
    GW = Math.max(8, Math.ceil(W / 4) + 1); GH = Math.max(8, Math.ceil(H / 4) + 1);
    var data = new Float32Array(GW * GH), lo = 1e9, hi = -1e9;
    function warp(X, Y) {                                                        /* uneven lobes */
      return [X + 0.22 * fbm(X * 1.9 + 11.3, Y * 1.9) + 0.07 * fbm(X * 5.3 + 3.1, Y * 5.3),
              Y + 0.22 * fbm(X * 1.9, Y * 1.9 + 37.9) + 0.07 * fbm(X * 5.3, Y * 5.3 + 8.4)];
    }
    /* each spot is measured in warped space from its own warped position, so the burn starts right at the spot */
    var S = state.s.map(function (p) { return warp(p[0] * asp, p[1]); });
    for (var gy = 0; gy < GH; gy++) {
      for (var gx = 0; gx < GW; gx++) {
        var X = gx / (GW - 1) * asp, Y = gy / (GH - 1);
        var w = warp(X, Y), wx = w[0], wy = w[1];
        var d1 = Math.hypot(wx - S[0][0], wy - S[0][1]) * state.k[0];
        var d2 = Math.hypot(wx - S[1][0], wy - S[1][1]) * state.k[1] + state.lag;
        var d = Math.min(d1, d2) + 0.05 * fbm(X * 7.3 + 5.1, Y * 7.3 + 2.7);
        data[gy * GW + gx] = d;
        if (d < lo) lo = d; if (d > hi) hi = d;
      }
    }
    range = hi - lo;
    for (var i = 0; i < data.length; i++) data[i] = (data[i] - lo) / range;
    field = data;
  }

  /* ---------- shaders ---------- */
  var VS = '#version 300 es\n' +
    'in vec2 p; out vec2 vUv;\n' +
    'void main(){ vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }';
  var NOISE =
    'float h(vec2 q){ q = fract(q * vec2(123.34, 456.21)); q += dot(q, q + 45.32); return fract(q.x * q.y); }\n' +
    'float vn(vec2 q){ vec2 i = floor(q), f = fract(q); vec2 u = f * f * (3.0 - 2.0 * f);\n' +
    '  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }\n' +
    'float fbm(vec2 q){ float s = 0.0, a = 0.5; for (int k = 0; k < 4; k++){ s += a * (vn(q) - 0.5); q *= 2.03; a *= 0.5; } return s / 0.9375; }\n';
  /* once per size: the exact burn order of every pixel (ragged edge, torn points, small holes ahead), packed into a texture */
  var FS_DETAIL = '#version 300 es\n' +
    'precision highp float;\n' +
    'in vec2 vUv; out vec4 o;\n' +
    'uniform sampler2D uField; uniform vec2 uGrid; uniform vec2 uSize; uniform float uMaxPx; uniform float uLo; uniform float uSpan;\n' +
    NOISE +
    'void main(){\n' +
    '  vec2 px = vUv * uSize;\n' +
    '  vec2 tc = (vUv * (uGrid - 1.0) + 0.5) / uGrid;\n' +
    '  float d = texture(uField, tc).r * uMaxPx;\n' +
    '  d += fbm(px / 30.0) * 18.0 + fbm(px / 10.0) * 7.0 + fbm(px / 3.6) * 2.6 + (vn(px / 1.3) - 0.5) * 1.2;\n' +
    '  float rid = 1.0 - abs(fbm(px / 13.0 + 4.2) * 2.0); d -= pow(rid, 4.0) * 7.0;      /* sharp torn points */\n' +
    '  float spot = vn(px / 9.0 + 31.7); d -= pow(max(spot - 0.74, 0.0) / 0.26, 2.0) * 24.0;   /* small holes ahead */\n' +
    '  float x = floor(clamp((d - uLo) / uSpan, 0.0, 1.0) * 65535.0 + 0.5);\n' +
    '  float hi = floor(x / 256.0);\n' +
    '  o = vec4(hi / 255.0, (x - hi * 256.0) / 255.0, vn(px / 28.0 + 7.3), vn(px / 11.0 + 2.0));\n' +
    '}';
  /* every frame: char, scorch, embers, and holes from the stored burn order and the current burn line */
  var FS_MAIN = '#version 300 es\n' +
    'precision highp float;\n' +
    'in vec2 vUv; out vec4 o;\n' +
    'uniform sampler2D uDetail; uniform vec2 uSize; uniform float uLo; uniform float uSpan;\n' +
    'uniform float uFront; uniform float uTime; uniform float uIntro;\n' +
    NOISE +
    'void main(){\n' +
    '  vec4 t = texelFetch(uDetail, ivec2(gl_FragCoord.xy), 0);\n' +
    '  float d = (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0 * uSpan + uLo;\n' +
    '  float v = d - uFront;                       /* CSS px from the burning edge; below 0 = burned */\n' +
    '  if (v > 60.0) { o = vec4(0.0); return; }    /* untouched paper */\n' +
    '  if (v < -8.0) { o = vec4(0.0, 0.0, 0.0, uIntro); return; }   /* deep in a hole */\n' +
    '  float n = t.b;\n' +
    /* brown scorch stain spreading ahead of the edge */
    '  float reach = 16.0 + 42.0 * n;\n' +
    '  float sc = 1.0 - smoothstep(2.5, reach, v); sc = sc * sc * (0.75 + 0.5 * t.a);\n' +
    '  vec3 col = vec3(0.36, 0.20, 0.08) * (0.66 * sc); float a = 0.66 * sc;\n' +
    /* dark charred rim */
    '  float ch = 1.0 - smoothstep(1.2, 3.8 + 2.2 * n, v);\n' +
    '  col = vec3(0.03, 0.022, 0.016) * (0.94 * ch) + col * (1.0 - 0.94 * ch); a = 0.94 * ch + a * (1.0 - 0.94 * ch);\n' +
    /* the hole: pure black */
    '  float b = 1.0 - smoothstep(-0.7, 0.5, v);\n' +
    '  col *= (1.0 - b); a = b + a * (1.0 - b);\n' +
    /* thin flickering ember line, with a faint warm glow */
    '  vec2 px = vUv * uSize;\n' +
    '  float fl = 0.55 + 0.45 * vn(px / 22.0 + vec2(uTime * 0.7, -uTime * 0.45));\n' +
    '  float e = exp(-abs(v - 0.6) / 1.1) * fl * (1.0 - b * 0.85);\n' +
    '  float g = exp(-max(v, 0.0) / 7.0) * 0.16 * fl * (1.0 - b);\n' +
    '  vec3 ember = mix(vec3(0.95, 0.30, 0.05), vec3(1.0, 0.72, 0.32), clamp(e * 1.3, 0.0, 1.0));\n' +
    '  col += ember * (e * 0.95) + vec3(0.9, 0.35, 0.08) * g; a = max(a, clamp(e * 0.95 + g, 0.0, 1.0));\n' +
    '  o = vec4(col, a) * uIntro;\n' +
    '}';

  /* ---------- GL setup (again after a phone drops the graphics context) ---------- */
  var progD, progM, UD = {}, UM = {}, fieldTex, detailTex, fbo, ready = false, lost = false;
  function sh(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) { console.warn('burn shader:', gl.getShaderInfoLog(s)); return null; }
    return s;
  }
  function program(fsrc, names, U) {
    var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, fsrc);
    if (!vs || !fs) return null;
    var pr = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs);
    gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn('burn link:', gl.getProgramInfoLog(pr)); return null; }
    names.forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
    return pr;
  }
  function setup() {
    progD = program(FS_DETAIL, ['uField', 'uGrid', 'uSize', 'uMaxPx', 'uLo', 'uSpan'], UD);
    progM = program(FS_MAIN, ['uDetail', 'uSize', 'uLo', 'uSpan', 'uFront', 'uTime', 'uIntro'], UM);
    if (!progD || !progM) return false;
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    fieldTex = gl.createTexture(); detailTex = gl.createTexture(); fbo = gl.createFramebuffer();
    gl.clearColor(0, 0, 0, 0);
    W = H = 0;                                  /* forces the burn pattern to be rebuilt */
    return true;
  }
  if (!setup()) return;

  function lohi() { var maxPx = H * range; return [-80, maxPx + 120]; }   /* packed range for the burn order */

  /* ---------- size: rebuild the burn pattern when the card changes size ---------- */
  function fit() {
    if (lost) return false;
    var r = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (ready && Math.abs(r.width - W) < 2 && Math.abs(r.height - H) < 2) return true;
    W = r.width; H = r.height;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    computeField();

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, GW, GH, 0, gl.RED, gl.FLOAT, field);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, detailTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);        /* not bound while it is being drawn into */

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, detailTex, 0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(progD);
    var lh = lohi();
    gl.uniform1i(UD.uField, 0);
    gl.uniform2f(UD.uGrid, GW, GH);
    gl.uniform2f(UD.uSize, W, H);
    gl.uniform1f(UD.uMaxPx, H * range);
    gl.uniform1f(UD.uLo, lh[0]); gl.uniform1f(UD.uSpan, lh[1] - lh[0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    ready = true;
    return true;
  }

  /* the front: starts 24 px short of the spots and eases in, so the first 25 to 40 s is only a
     faint brown scorch (fading in over the first 8 s); then a pinhole opens. Passes the last corner at 7:00 */
  function frontPx(p) { var maxPx = H * range; return -24 + (maxPx + 24 + 14) * Math.pow(p, 1.45); }

  function draw(now) {
    if (!ready || lost) return;
    var p = progress(), lh = lohi();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(progM);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, detailTex);
    gl.uniform1i(UM.uDetail, 1);
    gl.uniform2f(UM.uSize, W, H);
    gl.uniform1f(UM.uLo, lh[0]); gl.uniform1f(UM.uSpan, lh[1] - lh[0]);
    gl.uniform1f(UM.uFront, frontPx(p));
    gl.uniform1f(UM.uTime, (now / 1000) % 1000);
    gl.uniform1f(UM.uIntro, Math.min(1, p * 420 / 8));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- run: about 30 frames a second, only while visible ---------- */
  var raf = 0, last = 0, lastDraw = 0, lastSave = 0, hold = false;
  function running() { return root.dataset.motion === 'on' && !reduce.matches && !document.hidden && !lost; }
  function frame(now) {
    raf = 0;
    if (!running()) return;
    var dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
    if (!hold) state.t += dt;
    if (progress() >= 1) { save(); finish(); return; }
    if (now - lastSave > 5000) { save(); lastSave = now; }
    if (now - lastDraw >= 32) { fit(); draw(now); lastDraw = now; }
    raf = requestAnimationFrame(frame);
  }
  function update() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    last = 0;
    if (!fit()) return;
    if (running()) raf = requestAnimationFrame(frame);
    else { save(); draw(performance.now()); }     /* paused: show where it is */
  }
  document.addEventListener('visibilitychange', update);
  window.addEventListener('pagehide', save);
  window.addEventListener('resize', function () { if (fit()) draw(performance.now()); });
  if (reduce.addEventListener) reduce.addEventListener('change', update);
  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault(); lost = true; ready = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    save();
  });
  canvas.addEventListener('webglcontextrestored', function () {
    lost = false;
    if (setup()) update();
  });

  /* test hook, only with ?burn=fast: jump to a point in the burn (0 to 1) */
  if (FAST) window.gatherBurn = {
    set: function (p, freeze) { state.t = p * TOTAL; hold = !!freeze; fit(); draw(performance.now()); },
    spots: function (s, seed) { state.s = s; if (seed) state.seed = seed; ready = false; fit(); draw(performance.now()); },
    lose: function () { var x = gl.getExtension('WEBGL_lose_context'); if (x) { x.loseContext(); setTimeout(function () { x.restoreContext(); }, 400); } },
    state: state
  };

  update();
})();
