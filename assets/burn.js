/* The Gather: the black paper slowly burns away (Lane, 2026-12-26).

   - Starts very faintly at two random spots: one right in a corner of the
     paper, the other somewhere in the opposite half and burns the whole card away in 5 minutes of time on the page.
   - Burned areas are painted pure black (the page colour), so they read as
     holes; the words, church, form, and footer sit above this layer and stay.
   - Edge, from the hole outward: a thin flickering orange ember line, a dark
     charred rim, and an uneven brown scorch stain, like real burnt paper.
   - One to four tall, curved flames stand on the burning edge at a time, follow
     it as it moves, and die down; the edge beside them glows brightest. The rest
     of the edge is a sooty, curled char band (Lane's burning paper photos).
   - Bits of ash and a few sparks lift off the edge, drift, and fade (their own
     canvas, .ash, behind the words).
   - Remembered on the visitor's own device (localStorage "gather-burn": the two
     spots and the seconds burned). Nothing is sent anywhere.
   - Off for Reduce Motion and when WebGL2 is missing (the paper simply stays).
   - Test switches in the address: ?burn=fast (whole burn in 30 s, not saved),
     ?burn=reset (clear this device's saved burn).
   - Reusable on other pages (see the burning-paper skill in Lane OS). Optional
     settings on the canvas: data-seconds, data-key, data-paper (CSS selector).

   How it draws: the ragged burn pattern never changes, so it is worked out once
   (a coarse "how soon each point burns" map on the CPU, plus fine tearing noise
   on the GPU) and kept in a texture. Each frame then only moves the burn line
   and flickers the embers, which keeps phones cool.
*/
(function () {
  var canvas = document.querySelector('.burn');
  if (!canvas) return;
  var root = document.documentElement;
  var KEY = canvas.dataset.key || 'gather-burn';
  var params = new URLSearchParams(location.search);
  var mode = params.get('burn');
  var FAST = mode === 'fast';
  var FULL = +canvas.dataset.seconds || 300;   /* seconds for the whole burn (5 minutes) */
  var TOTAL = FAST ? 30 : FULL;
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
    return { v: 3, s: [a, b], k: [0.88 + r() * 0.24, 0.88 + r() * 0.24], lag: r() * 0.006,
             seed: Math.floor(r() * 1e9), t: 0 };
  }
  var state = null;
  if (!FAST) state = store(function (ls) {
    var x = JSON.parse(ls.getItem(KEY) || 'null');
    if (x && x.v === 2 && x.s) { x.t *= FULL / 420; x.v = 3; }   /* saved when the burn took 7 minutes: keep the same point */
    return x && x.v === 3 && x.s ? x : null;
  });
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
  /* every frame: the burning edge from the stored burn order and the current burn line, then the tall flames over it */
  var FS_MAIN = ['#version 300 es',
    'precision highp float;',
    'in vec2 vUv; out vec4 o;',
    'uniform sampler2D uDetail; uniform vec2 uView; uniform vec2 uOff; uniform vec2 uSize; uniform float uLo; uniform float uSpan;',
    'uniform float uFront; uniform float uTime; uniform float uIntro; uniform float uPx;',
    'uniform vec4 uFire[4]; uniform float uSeed[4];      // x, y of the base, height, strength',
    NOISE,
    'vec4 cell(vec2 p){ return texelFetch(uDetail, clamp(ivec2(p.x * uPx, (uSize.y - p.y) * uPx), ivec2(0), textureSize(uDetail, 0) - 1), 0); }',
    'float dist(vec4 t){ return (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0 * uSpan + uLo - uFront; }',
    'void main(){',
    '  vec2 px = vUv * uView - uOff;                     // CSS px on the paper',
    '  vec3 col = vec3(0.0); float a = 0.0;',
    '',
    '  // the tall flames: a tapering tongue on a curving spine, waves travelling up it',
    '  vec3 fcol = vec3(0.0); float fa = 0.0, lit = 0.0, warm = 0.0;',
    '  for (int i = 0; i < 4; i++) {',
    '    vec4 F = uFire[i];',
    '    if (F.w <= 0.0) continue;',
    '    vec2 q = px - F.xy;',
    '    lit = max(lit, F.w * exp(-dot(q, q) / 2200.0));',
    '    vec2 hq = (q + vec2(0.0, F.z * 0.4)) / vec2(F.z * 0.6, F.z * 0.8);',
    '    warm += F.w * exp(-dot(hq, hq) * 2.2);',
    '    float up = -q.y / F.z;',
    '    if (up < -0.1 || up > 1.05 || abs(q.x) > F.z * 0.6) continue;',
    '    float s = uSeed[i], u = clamp(up, 0.0, 1.0);',
    '    float cx = F.z * (u * (0.17 * sin(u * 3.6 - uTime * 2.0 + s) + 0.05 * sin(u * 8.0 - uTime * 4.1 + s * 1.7)) + 0.12 * sin(s * 3.1) * u * u);',
    '    float wd = F.z * 0.125 * smoothstep(-0.10, 0.26, up) * pow(1.0 - u, 0.8) + 0.5;',
    '    float x = (q.x - cx) / wd + (vn(vec2(q.x / 10.0 + s, (q.y + uTime * 58.0) / 24.0)) - 0.5) * 0.55;',
    '    float body = 1.0 - smoothstep(0.30, 1.0, abs(x));',
    '    body *= mix(1.0, smoothstep(0.20, 0.52, vn(vec2(s * 7.0, up * 3.2 - uTime * 1.5))), smoothstep(0.48, 0.74, up));   // the tip breaks off now and then',
    '    float f = body * (1.0 - smoothstep(0.62, 1.03, up)) * smoothstep(-0.10, 0.08, up) * F.w;',
    '    float heat = body * (1.0 - 0.78 * u);',
    '    vec3 c = mix(vec3(0.78, 0.15, 0.02), vec3(1.0, 0.44, 0.07), smoothstep(0.08, 0.50, heat));',
    '    c = mix(c, vec3(1.0, 0.80, 0.42), smoothstep(0.55, 0.98, heat));',
    '    f *= 0.92; fcol = c * f + fcol * (1.0 - f); fa = f + fa * (1.0 - f);',
    '  }',
    '',
    '  if (px.x >= -1.5 && px.y >= -1.5 && px.x <= uSize.x + 1.5 && px.y <= uSize.y + 1.5) {   // a hair past the paper, so no sliver of its edge is left',
    '    vec4 t = cell(px);',
    '    float v = dist(t);                              // CSS px from the burning edge; below 0 = burned',
    '    if (v < -40.0) { a = 1.0; }',
    '    else if (v < 62.0) {',
    '      float n = t.b;',
    '      // brown scorch stain spreading ahead of the edge',
    '      float sc = 1.0 - smoothstep(2.5, 18.0 + 42.0 * n, v); sc = sc * sc * (0.75 + 0.5 * t.a);',
    '      col = vec3(0.34, 0.185, 0.075) * (0.62 * sc); a = 0.62 * sc;',
    '      // sooty char band, curling up at the lip: a lit lip, then its own shadow',
    '      float cw = 5.0 + 30.0 * n * n;',
    '      float band = (1.0 - smoothstep(cw * 0.72, cw, v)) * 0.88;',
    '      float grain = 0.62 * vn(px / 1.5) + 0.38 * t.a;',
    '      float lip = exp(-(v - 2.6) * (v - 2.6) / 6.0);',
    '      vec3 soot = vec3(0.250, 0.215, 0.185) * (0.30 + 0.62 * grain) * (0.62 + 0.95 * lip - 0.42 * smoothstep(cw * 0.35, cw * 0.85, v));',
    '      col = soot * band + col * (1.0 - band); a = band + a * (1.0 - band);',
    '      float rim = 1.0 - smoothstep(0.6, 1.9, v);    // burnt-black outer line',
    '      col *= 1.0 - 0.8 * rim; a = max(a, 0.8 * rim);',
    '      // the hole: pure black',
    '      float b = 1.0 - smoothstep(-0.7, 0.5, v);',
    '      col *= 1.0 - b; a = b + a * (1.0 - b);',
    '      // ember line: hot beside a flame, smouldering in slow patches elsewhere',
    '      float smoulder = smoothstep(0.42, 0.72, vn(px / 48.0 + vec2(uTime * 0.09, -uTime * 0.06)));',
    '      float hot = max(lit, 0.18 + 0.55 * smoulder);',
    '      float fl = (0.55 + 0.45 * vn(px / 22.0 + vec2(uTime * 0.7, -uTime * 0.45))) * hot;',
    '      float e = exp(-abs(v - 0.6) / 1.1) * fl * (1.0 - b * 0.85);',
    '      float g = exp(-max(v, 0.0) / 7.0) * 0.18 * fl * (1.0 - b);',
    '      vec3 ember = mix(vec3(0.95, 0.30, 0.05), vec3(1.0, 0.72, 0.32), clamp(e * 1.3, 0.0, 1.0));',
    '      col += ember * e + vec3(0.9, 0.35, 0.08) * g; a = max(a, clamp(e + g, 0.0, 1.0));',
    '      // low fire along the edge at the foot of each flame: look down for the edge just below',
    '      if (lit > 0.03) {',
    '        float tongue = 0.7 * vn(vec2(px.x / 7.0, (px.y + uTime * 44.0) / 24.0)) + 0.3 * vn(vec2(px.x / 3.0 + 9.0, (px.y + uTime * 60.0) / 12.0));',
    '        float hgt = (3.0 + 40.0 * tongue * tongue) * lit;',
    '        float sway = (vn(vec2(px.x / 14.0, (px.y + uTime * 34.0) / 13.0)) - 0.5) * 0.9;',
    '        float fire = 0.0, w0 = v;',
    '        for (int i = 1; i <= 16; i++) {',
    '          float dy = float(i) * 2.0;',
    '          if (dy - 2.0 > hgt) break;',
    '          float w = dist(cell(px + vec2(sway * dy, dy)));',
    '          if (w * w0 <= 0.0) { fire = max(0.0, 1.0 - (dy - 2.0 + 2.0 * abs(w0) / max(abs(w0) + abs(w), 0.001)) / hgt); break; }',
    '          w0 = w;',
    '        }',
    '        float k = smoothstep(0.0, 0.8, fire) * 0.75 * min(1.0, lit * 1.6);',
    '        vec3 c = mix(mix(vec3(0.72, 0.13, 0.02), vec3(1.0, 0.42, 0.08), smoothstep(0.05, 0.5, fire)), vec3(1.0, 0.76, 0.36), smoothstep(0.55, 1.0, fire));',
    '        col = c * k + col * (1.0 - k); a = k + a * (1.0 - k);',
    '      }',
    '    }',
    '  }',
    '  // warm light the flames throw on the paper and the dark',
    '  float wl = min(warm, 1.3) * 0.11;',
    '  col += vec3(0.95, 0.40, 0.11) * wl * (1.0 - 0.45 * a); a = max(a, wl);',
    '  col = fcol + col * (1.0 - fa); a = fa + a * (1.0 - fa);',
    '  o = vec4(min(col, vec3(a)), a) * uIntro;',
    '}'
  ].join('\n');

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
    progM = program(FS_MAIN, ['uDetail', 'uView', 'uOff', 'uSize', 'uLo', 'uSpan', 'uFront', 'uTime', 'uIntro', 'uPx', 'uFire', 'uSeed'], UM);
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

  var paper = document.querySelector(canvas.dataset.paper || '.card'), VW = 0, VH = 0, OX = 0, OY = 0, PX = 1;   /* the paper, and where it sits on the canvas */
  var EW = 0, EH = 0, order = null;             /* burn order in px, every 3 px */
  function lohi() { var maxPx = H * range; return [-80, maxPx + 120]; }   /* packed range for the burn order */

  /* ---------- size: rebuild the burn pattern when the card changes size ---------- */
  function fit() {
    if (lost) return false;
    var r = paper.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || c.width < 2) return false;
    OX = r.left - c.left; OY = r.top - c.top;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    if (!ready || Math.abs(c.width - VW) >= 2 || Math.abs(c.height - VH) >= 2) {
      VW = c.width; VH = c.height;
      canvas.width = Math.round(VW * dpr); canvas.height = Math.round(VH * dpr);
    }
    if (ready && Math.abs(r.width - W) < 2 && Math.abs(r.height - H) < 2) return true;
    W = r.width; H = r.height; PX = dpr;
    var tw = Math.round(W * dpr), th = Math.round(H * dpr);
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);        /* not bound while it is being drawn into */

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, detailTex, 0);
    gl.viewport(0, 0, tw, th);
    gl.useProgram(progD);
    var lh = lohi();
    gl.uniform1i(UD.uField, 0);
    gl.uniform2f(UD.uGrid, GW, GH);
    gl.uniform2f(UD.uSize, W, H);
    gl.uniform1f(UD.uMaxPx, H * range);
    gl.uniform1f(UD.uLo, lh[0]); gl.uniform1f(UD.uSpan, lh[1] - lh[0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    /* read it back once, thinned to every 3 px, so flames and ash start on the real ragged edge */
    var raw = new Uint8Array(tw * th * 4);
    gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    EW = Math.floor(W / 3); EH = Math.floor(H / 3); order = new Float32Array(EW * EH);
    for (var y = 0; y < EH; y++) for (var x = 0; x < EW; x++) {
      var q = ((th - 1 - Math.min(th - 1, Math.round(y * 3 * dpr))) * tw + Math.min(tw - 1, Math.round(x * 3 * dpr))) * 4;
      order[y * EW + x] = (raw[q] * 256 + raw[q + 1]) / 65535 * (lh[1] - lh[0]) + lh[0];
    }
    ready = true;
    return true;
  }

  /* the front: starts 24 px short of the spots and eases in, so the first 20 to 30 s is only a
     faint brown scorch (fading in over the first 8 s); then a pinhole opens. Passes the last corner at 5:00 */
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
    gl.uniform1f(UM.uPx, PX);
    gl.uniform2f(UM.uView, VW, VH); gl.uniform2f(UM.uOff, OX, OY);
    var F = new Float32Array(16), S = new Float32Array(4);
    fires.forEach(function (f, i) {
      var k = Math.min(1, f.age / 1.4) * Math.min(1, Math.max(0, f.life - f.age) / 1.6);
      F[i * 4] = f.x; F[i * 4 + 1] = f.y; F[i * 4 + 3] = k;
      F[i * 4 + 2] = f.h * (0.45 + 0.55 * k) * (0.90 + 0.07 * Math.sin(now / 310 + f.seed) + 0.05 * Math.sin(now / 127 + f.seed * 2));
      S[i] = f.seed;
    });
    gl.uniform4fv(UM.uFire, F); gl.uniform1fv(UM.uSeed, S);
    gl.uniform1f(UM.uTime, (now / 1000) % 1000);
    gl.uniform1f(UM.uIntro, Math.min(1, p * FULL / 8));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- ash: flakes and a few sparks lift off the burning edge, drift, and fade ---------- */
  var ash = document.querySelector('.ash'), ax = ash && ash.getContext('2d');
  var AW = 0, AH = 0, offX = 0, offY = 0, bits = [], edge = [], lastScan = -1e9, owed = 0;
  function rand(a, b) { return a + Math.random() * (b - a); }
  function fitAsh() {
    var r = ash.getBoundingClientRect(), c = paper.getBoundingClientRect();
    if (c.width > 2) { offX = c.left - r.left; offY = c.top - r.top; }   /* where the paper sits on the ash canvas */
    if (Math.abs(r.width - AW) < 2 && Math.abs(r.height - AH) < 2) return;
    AW = r.width; AH = r.height;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    ash.width = Math.round(AW * dpr); ash.height = Math.round(AH * dpr);
    ax.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function findEdge() {                         /* which points of the paper are burning right now */
    var f = frontPx(progress());
    edge.length = 0;
    for (var i = 0; i < order.length; i++) if (Math.abs(order[i] - f) < 2) edge.push(i);
  }
  /* the tall flames: a few at a time, standing on the edge and following it as it burns */
  var fires = [], nextFire = 0;
  function tend(dt, now) {
    if (now - lastScan > 400) {
      findEdge(); lastScan = now;
      fires.forEach(function (f) {
        var best = 1e9;
        for (var n = 0; n < edge.length; n++) {
          var x = (edge[n] % EW) * 3, y = Math.floor(edge[n] / EW) * 3, d = (x - f.x) * (x - f.x) + (y - f.y) * (y - f.y);
          if (d < best) { best = d; f.tx = x; f.ty = y; }
        }
        if (best > 1600) f.life = Math.min(f.life, f.age + 1.2);     /* its bit of paper is gone: die down */
      });
    }
    for (var i = fires.length - 1; i >= 0; i--) {
      var f = fires[i], k = Math.min(1, dt * 2.5);
      f.age += dt; f.x += (f.tx - f.x) * k; f.y += (f.ty - f.y) * k;
      if (f.age >= f.life) fires.splice(i, 1);
    }
    var want = progress() > 0.985 || edge.length < 8 ? 0 : Math.min(W < 500 ? 3 : 4, 1 + Math.floor(edge.length / 230));
    if (fires.length >= want || now < nextFire) return;
    nextFire = now + rand(700, 2600);
    var line = frontPx(progress()), pick = null, top = -1e9;
    for (var t = 0; t < 14; t++) {
      var e = edge[Math.floor(Math.random() * edge.length)], up = order[e - 5 * EW], down = order[e + 5 * EW];
      var open = up === undefined || up < line, solid = down !== undefined && down > line;
      if (!open && !(down < line)) continue;                         /* skip the tiny holes ahead of the edge */
      var px = (e % EW) * 3, py = Math.floor(e / EW) * 3, near = 400;
      fires.forEach(function (g) { near = Math.min(near, Math.hypot(g.x - px, g.y - py)); });
      if (near < 70) continue;
      var score = near * 0.25 + (open && solid ? 90 : 0) + rand(0, 90);   /* best where the flame rises into the dark */
      if (score > top) { top = score; pick = [px, py]; }
    }
    if (!pick) return;
    var tall = Math.min(Math.max(82, Math.min(125, W * 0.22)), 18 + edge.length * 0.2) * rand(0.7, 1.15);
    fires.push({ x: pick[0], y: pick[1], tx: pick[0], ty: pick[1], h: tall, seed: rand(0, 60), age: 0, life: rand(7, 16) });
  }
  function lift() {
    var i = edge[Math.floor(Math.random() * edge.length)], spark = Math.random() < 0.28, shape = [];
    for (var n = 0; n < 5; n++) shape.push(rand(0.45, 1));
    bits.push({
      x: offX + (i % EW) * 3, y: offY + Math.floor(i / EW) * 3,
      vx: rand(-6, 6), vy: spark ? -rand(28, 62) : -rand(14, 38), fall: rand(8, 16),
      size: spark ? rand(0.6, 1.1) : rand(1.2, 3.8), spark: spark, shape: shape, grey: rand(95, 165),
      rot: rand(0, 6.28), spin: rand(-1.2, 1.2), flip: rand(0, 6.28), flips: rand(0.8, 2.4), sway: rand(0, 6.28),
      hot: rand(0.8, 2.2), age: 0, life: spark ? rand(0.8, 1.8) : rand(5, 9)
    });
  }
  function drawAsh(dt, now, burning) {
    if (!ax) return;
    fitAsh();
    if (burning) {
      var small = W < 500, most = small ? 55 : 90;
      if (edge.length) owed = Math.min(3, owed + dt * Math.min(small ? 7 : 12, 0.5 + edge.length * 0.016));
      while (owed >= 1) { owed--; if (edge.length && bits.length < most) lift(); }
    }
    ax.clearRect(0, 0, AW, AH);
    for (var i = bits.length - 1; i >= 0; i--) {
      var b = bits[i];
      b.age += dt;
      if (b.age >= b.life) { bits.splice(i, 1); continue; }
      if (!b.spark) b.vy += (b.fall - b.vy) * 0.35 * dt;            /* heat lifts it, then it flutters down */
      b.x += (b.vx + Math.sin(b.sway + b.age * 1.7) * 8) * dt; b.y += b.vy * dt;
      b.rot += b.spin * dt; b.flip += b.flips * dt;
      var room = Math.min(b.x, AW - b.x, b.y, AH - b.y) / 20;       /* fades before the canvas ends */
      var al = Math.min(1, b.age / 0.2) * Math.min(1, (b.life - b.age) / (b.spark ? 0.6 : 1.5)) * Math.max(0, Math.min(1, room));
      if (al <= 0) continue;
      var heat = b.spark ? 1 : Math.max(0, 1 - b.age / b.hot);      /* leaves the edge glowing, cools to grey */
      ax.globalAlpha = al * (b.spark ? 0.95 : 0.8);
      ax.fillStyle = 'rgb(' + Math.round(b.grey + (255 - b.grey) * heat) + ',' + Math.round(b.grey + (138 - b.grey) * heat) + ',' + Math.round(b.grey + (48 - b.grey) * heat) + ')';
      var c = Math.cos(b.rot), s = Math.sin(b.rot), sq = 0.3 + 0.7 * Math.abs(Math.cos(b.flip));
      ax.beginPath();
      for (var n = 0; n < 5; n++) {
        var an = n * 1.2566, q = b.size * b.shape[n], X = Math.cos(an) * q, Y = Math.sin(an) * q * sq;
        ax.lineTo(b.x + X * c - Y * s, b.y + X * s + Y * c);
      }
      ax.fill();
    }
    ax.globalAlpha = 1;
  }

  /* ---------- run: about 30 frames a second, only while visible ---------- */
  var raf = 0, last = 0, lastDraw = 0, lastSave = 0, hold = false, done = false;
  function running() { return root.dataset.motion === 'on' && !reduce.matches && !document.hidden && !lost; }
  function frame(now) {
    raf = 0;
    if (!running()) return;
    var dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
    if (!hold && !done) state.t += dt;
    if (!done && progress() >= 1) { done = true; save(); finish(); }
    if (!done && now - lastSave > 5000) { save(); lastSave = now; }
    if (now - lastDraw >= 32) {
      var step = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : 0;
      if (!done && fit()) { tend(step, now); draw(now); }
      drawAsh(step, now, !done);
      lastDraw = now;
      if (done && !bits.length) return;         /* the last ash has faded: plain black, nothing left to draw */
    }
    raf = requestAnimationFrame(frame);
  }
  function update() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    last = lastDraw = 0;
    if (done) { if (running() && bits.length) raf = requestAnimationFrame(frame); return; }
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
    set: function (p, freeze) { if (done) { done = false; delete root.dataset.burnt; } lastScan = -1e9; fires.length = 0; state.t = p * TOTAL; hold = !!freeze; fit(); draw(performance.now()); if (!raf) update(); },
    bits: bits, fires: fires,
    spots: function (s, seed) { state.s = s; if (seed) state.seed = seed; ready = false; fit(); draw(performance.now()); },
    lose: function () { var x = gl.getExtension('WEBGL_lose_context'); if (x) { x.loseContext(); setTimeout(function () { x.restoreContext(); }, 400); } },
    state: state
  };

  update();
})();
