(() => {
  const TAU = Math.PI * 2;
  const root = document.documentElement;
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d');
  const hudTime = document.getElementById('hudTime');
  const hudWx = document.getElementById('hudWx');
  const metaTheme = document.querySelector('meta[name="theme-color"]');

  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  let reduce = reduceMQ.matches;
  if (reduceMQ.addEventListener) reduceMQ.addEventListener('change', e => { reduce = e.matches; });
  const coarse = matchMedia('(pointer: coarse)').matches;

  /* ---------- helpers ---------- */
  let seed = 20260925;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.round(clamp(a, 0, 1) * 100) / 100})`;
  const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const toHex = c => '#' + c.map(v => clamp(v | 0, 0, 255).toString(16).padStart(2, '0')).join('');

  const fmt = h => {
    const total = Math.round((((h % 24) + 24) % 24) * 60);
    const H24 = Math.floor(total / 60) % 24, mm = total % 60;
    return `${H24 % 12 || 12}:${String(mm).padStart(2, '0')} ${H24 < 12 ? 'am' : 'pm'}`;
  };

  /* ---------- the day ---------- */
  // hour: [zenith, middle, horizon]
  const SKY = [
    [4.5,  '#070b1f', '#141a3d', '#2a2c5c'],
    [5.4,  '#121a45', '#2d3170', '#6b4a82'],
    [6.1,  '#2a3a7e', '#7a5f9e', '#f19a78'],
    [6.8,  '#4a78c2', '#9fb6dd', '#ffd3a0'],
    [8.0,  '#3f8ad8', '#86bfe9', '#d6ecf5'],
    [12.0, '#2a7fdc', '#5ea8ea', '#b6e0f7'],
    [15.5, '#3486d4', '#6fb0e3', '#cfe6ef'],
    [17.3, '#4d7cc4', '#98aee0', '#ffd9a0'],
    [18.3, '#3d4a94', '#b0709a', '#ff9a62'],
    [18.9, '#2a2a6a', '#6a3f7c', '#ff6f5a'],
    [19.6, '#161a48', '#3a2a62', '#7a3f6a'],
    [20.6, '#0a0f2c', '#161c44', '#2a2550'],
    [23.6, '#04060f', '#0a0e22', '#141a36'],
  ].map(([h, a, b, c]) => ({ h, c: [hex(a), hex(b), hex(c)] }));

  function sampleSky(h) {
    if (h <= SKY[0].h) return SKY[0].c;
    for (let i = 1; i < SKY.length; i++) {
      if (h <= SKY[i].h) {
        const A = SKY[i - 1], B = SKY[i], t = smooth(A.h, B.h, h);
        return A.c.map((col, k) => mix(col, B.c[k], t));
      }
    }
    return SKY[SKY.length - 1].c;
  }

  // accent hue drifts through the day (values unwrap past 360 on purpose)
  const HUE = [[4.5, 255], [6, 335], [7.3, 380], [9.5, 520], [12, 570], [15, 545], [17.5, 385], [18.8, 345], [20, 275], [23.6, 225]];
  function sample1(arr, h) {
    if (h <= arr[0][0]) return arr[0][1];
    for (let i = 1; i < arr.length; i++) {
      if (h <= arr[i][0]) return lerp(arr[i - 1][1], arr[i][1], (h - arr[i - 1][0]) / (arr[i][0] - arr[i - 1][0]));
    }
    return arr[arr.length - 1][1];
  }

  const SUNRISE = 6.1, SUNSET = 18.9;
  const sunP = h => (h - SUNRISE) / (SUNSET - SUNRISE);
  const elevOf = h => Math.sin(Math.PI * sunP(h));

  /* ---------- scene pieces ---------- */
  let W = 0, H = 0, DPR = 1;

  const stars = Array.from({ length: 280 }, () => {
    const big = rnd() < 0.08;
    const tint = rnd();
    return {
      x: rnd(), y: Math.pow(rnd(), 1.3) * 0.82,
      r: big ? 1.3 + rnd() * 0.9 : 0.4 + rnd() * 0.8,
      tw: 0.6 + rnd() * 2.2, ph: rnd() * TAU,
      c: tint < 0.15 ? [255, 222, 190] : tint < 0.35 ? [195, 212, 255] : [255, 255, 255],
    };
  });
  let shooters = [];

  // The beach, seen from the dunes: open sea to the horizon, surf breaking on a strip of sand,
  // sea grape and sea oats across the dune in front, and coconut palms.
  // Heights are fractions of the screen height; u runs 0..1 across it.
  const HORIZON = 0.76;
  const waves = (n, amp) => Array.from({ length: n }, (_, k) => ({ f: 1 + k * 1.7 + rnd(), p: rnd() * TAU, a: amp / (k + 1) }));
  const waveY = (ws, u) => { let y = 0; for (const w of ws) y += Math.sin(u * w.f * Math.PI + w.p) * w.a; return y; };
  const shoreline = waves(3, 0.004);
  const dune = {
    ws: waves(4, 0.008),
    lumps: Array.from({ length: 72 }, () => ({ u: rnd() * 1.04 - 0.02, r: 0.01 + rnd() * 0.024, back: rnd() < 0.4 })),
    tufts: Array.from({ length: 40 }, () => ({ u: rnd(), h: 0.014 + rnd() * 0.02, ph: rnd() * TAU })),
  };
  // palms stand in the dune, rooted below the bottom of the screen: a bushy one mid-way, two big ones on the right
  const palmsUp = [
    { u: 0.6, base: 1.02, h: 0.26, lean: 0.06, ph: 4.2 },
    { u: 0.935, base: 1.07, h: 0.6, lean: -0.32, ph: 0 },
    { u: 1.01, base: 1.05, h: 0.44, lean: 0.14, ph: 2.1 },
  ];
  // light through gaps in the clouds, fanning from a low sun
  const beams = Array.from({ length: 12 }, (_, k) => ({ a: (k + rnd() * 0.6) / 12 * TAU, w: 0.03 + rnd() * 0.045, ph: rnd() * TAU }));

  function makeCloud(i) {
    const puffs = [];
    const n = 5 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1), hump = Math.sin(t * Math.PI);
      puffs.push({ dx: ((t - 0.5) * 1.9 + (rnd() - 0.5) * 0.25) * 90, dy: (0.25 - hump * 0.55 + (rnd() - 0.5) * 0.2) * 90, r: 30 + hump * 38 + rnd() * 14 });
    }
    for (let k = 0; k < 3; k++) puffs.push({ dx: (rnd() - 0.5) * 150, dy: 22 + rnd() * 8, r: 30 + rnd() * 12 });
    puffs.sort((a, b) => b.dy - a.dy);
    return { x: rnd() * 1.6 - 0.3, y: 0.05 + rnd() * 0.5, s: 0.55 + rnd() * 0.9, puffs, v: 6 + rnd() * 10, th: i < 3 ? 0 : (i - 2) / 10 };
  }
  const clouds = Array.from({ length: 13 }, (_, i) => makeCloud(i));

  // Shader clouds: noise on a deck overhead, so they're big above you and small at the horizon,
  // lit by marching a few steps toward the sun or moon. Three soft exponentials stand in for light
  // bouncing around inside, which is what makes a cloud white instead of gray smoke. Drawn small
  // and scaled up, since clouds are soft anyway. Without WebGL (or with ?puffs) the painted puffs draw instead.
  const CLOUD_SPAN = HORIZON + 0.02; // how far down the screen the cloud layer reaches
  const CLOUD_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes, uDrift, uEvo, uSun;
uniform float uSpan, uAspect, uHorizon, uCover, uGlowAmt, uAlpha;
uniform vec3 uLit, uShade, uGlow;

float hash(vec2 p) { vec3 q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// value noise on a lattice that repeats every 289, so the wind can wrap without a seam
float noise(vec2 p) {
  vec2 i = mod(floor(p), 289.0), j = mod(i + 1.0, 289.0), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(vec2(j.x, i.y)), f.x), mix(hash(vec2(i.x, j.y)), hash(j), f.x), f.y);
}
float fbm3(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.0 + 17.1; a *= 0.5; } return v / 0.875; }
float fbm5(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.0 + 17.1; a *= 0.5; } return v / 0.969; }

// where a ray through this point on screen meets the cloud deck
vec2 deck(vec2 uv) { float z = 1.0 / (uHorizon - uv.y + 0.06); return vec2((uv.x - 0.5) * uAspect * z, z) * 0.55 + uDrift; }
float thr() { return mix(0.58, 0.3, uCover); }
float body(vec2 uv) { return smoothstep(thr(), thr() + 0.14, fbm3(deck(uv))); }

void main() {
  vec2 uv = vec2(gl_FragCoord.x / uRes.x, (1.0 - gl_FragCoord.y / uRes.y) * uSpan);
  float up = uHorizon - uv.y;
  if (up <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 p = deck(uv);
  float core = smoothstep(thr(), thr() + 0.14, fbm5(p));
  // billowy detail eats the thin parts only: solid cores, ragged edges
  float d = clamp(core - (1.0 - core) * fbm3(p * 3.0 + uEvo) * 0.9, 0.0, 1.0) * smoothstep(0.0, 0.1, up);
  if (d < 0.003) { gl_FragColor = vec4(0.0); return; }

  // optical depth toward the light, measured on the cheap version of the same field
  vec2 toLight = (uSun - uv) * vec2(uAspect, 1.0);
  vec2 dir = normalize(toLight) / vec2(uAspect, 1.0);
  float tau = 0.0;
  vec2 s = uv;
  for (int i = 0; i < 5; i++) {
    s += dir * (0.012 + 0.01 * float(i));
    if (s.y < uHorizon) tau += body(s) * 1.6;
  }
  float bounce = (exp(-tau * 1.4) + 0.55 * exp(-tau * 0.5) + 0.28 * exp(-tau * 0.16)) / 1.83;

  // read the shape as a height field, so the sides facing the light catch it: that's the puff
  float e = 0.006;
  vec2 g = vec2(body(uv + vec2(e, 0.0)) - body(uv - vec2(e, 0.0)), body(uv + vec2(0.0, e)) - body(uv - vec2(0.0, e)));
  vec3 nrm = normalize(vec3(-g * 1.4, 1.0));
  float facing = dot(nrm, normalize(vec3(toLight, 0.5))) * 0.5 + 0.5;
  vec3 col = mix(uShade, uLit, clamp(bounce * mix(0.7, 1.45, facing), 0.0, 1.0));

  // the silver lining: thin edges close to the light glow
  col += uGlow * pow(max(0.0, 1.0 - length(toLight) * 1.8), 3.0) * uGlowAmt * (1.0 - d) * 1.6;

  float a = d * uAlpha;
  gl_FragColor = vec4(col * a, a);
}`;
  let cloudGL; // made the first time the painting needs it
  const makeCloudGL = () => {
    if (new URLSearchParams(location.search).has('puffs')) return null;
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl', { premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    const shader = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
      console.warn('Cloud shader failed, using painted clouds:', gl.getShaderInfoLog(s));
      return null;
    };
    const vs = shader(gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }');
    const fs = shader(gl.FRAGMENT_SHADER, CLOUD_FS);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = {};
    for (const k of ['uRes', 'uDrift', 'uEvo', 'uSun', 'uSpan', 'uAspect', 'uHorizon', 'uCover', 'uGlowAmt', 'uAlpha', 'uLit', 'uShade', 'uGlow']) u[k] = gl.getUniformLocation(prog, k);
    return { c, gl, u, drift: Math.random() * 289, evo: 0 };
  };
  const sizeCloudGL = () => {
    if (!cloudGL || !W) return;
    cloudGL.c.width = Math.round(clamp(W * 0.4, 160, 560));
    cloudGL.c.height = Math.round(cloudGL.c.width * H * CLOUD_SPAN / W);
  };
  const paintedClouds = () => {
    if (cloudGL === undefined) { cloudGL = makeCloudGL(); sizeCloudGL(); }
    return cloudGL;
  };

  const flies = Array.from({ length: 28 }, () => ({ x: rnd(), y: 0.8 + rnd() * 0.18, a: rnd() * TAU, sp: 0.01 + rnd() * 0.02, ph: rnd() * TAU, f: 0.6 + rnd() * 1.2 }));
  const flySprite = document.createElement('canvas');
  flySprite.width = flySprite.height = 48;
  {
    const g = flySprite.getContext('2d');
    const r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    r.addColorStop(0, 'rgba(250,255,190,1)');
    r.addColorStop(0.18, 'rgba(220,255,130,.85)');
    r.addColorStop(1, 'rgba(180,255,90,0)');
    g.fillStyle = r; g.fillRect(0, 0, 48, 48);
  }

  // the sea runs from the horizon down to the sand; the dune covers everything below
  const WATER = HORIZON + 0.004, SHORE = 0.918;
  const shoreY = u => SHORE + waveY(shoreline, u);
  const duneY = u => 0.952 + waveY(dune.ws, u);
  let flock = null, flockT = 10, wet = 0;
  const boat = { u: Math.random() };
  const glints = Array.from({ length: 240 }, () => ({ u: (rnd() + rnd() + rnd() - 1.5) / 1.5, v: rnd(), f: 1.5 + rnd() * 4, ph: rnd() * TAU, w: 0.5 + rnd() }));
  const specks = Array.from({ length: 150 }, () => ({ u: rnd(), v: rnd(), f: 2 + rnd() * 5, ph: rnd() * TAU }));
  const swells = Array.from({ length: 70 }, () => ({ u: rnd(), v: rnd(), len: 0.02 + rnd() * 0.06, sp: 0.004 + rnd() * 0.01 }));
  const caps = Array.from({ length: 90 }, () => ({ u: rnd(), v: rnd(), f: 0.8 + rnd() * 1.6, ph: rnd() * TAU }));
  let rings = [], refl = null, reflCtx = null;

  let moonSprite = null, moonR = 20;
  function buildMoon() {
    moonR = clamp(Math.min(W, H) * 0.03, 16, 32);
    const size = moonR * 2 + 4, px = Math.ceil(size * DPR);
    const c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d');
    g.scale(px / size, px / size);
    const cx = moonR + 2;
    const grd = g.createRadialGradient(cx - moonR * 0.3, cx - moonR * 0.3, moonR * 0.1, cx, cx, moonR);
    grd.addColorStop(0, '#fffbea'); grd.addColorStop(1, '#e6dcbc');
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cx, moonR, 0, TAU); g.fill();
    g.fillStyle = 'rgba(150,140,115,.2)';
    [[-0.3, -0.2, 0.28], [0.2, 0.15, 0.22], [-0.05, 0.42, 0.16], [0.35, -0.3, 0.12]].forEach(([dx, dy, r]) => {
      g.beginPath(); g.arc(cx + dx * moonR, cx + dy * moonR, r * moonR, 0, TAU); g.fill();
    });
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,.93)';
    g.beginPath(); g.arc(cx + moonR * 0.58, cx - moonR * 0.2, moonR * 0.88, 0, TAU); g.fill();
    moonSprite = c;
  }

  let drops = [];
  function newDrop(scatter) {
    const z = 0.35 + Math.random() * 0.65;
    return { x: Math.random() * (W + 300) - 150, y: scatter ? Math.random() * H : -Math.random() * 60, z, len: (10 + Math.random() * 16) * z, v: (650 + Math.random() * 450) * z };
  }
  function buildDrops() {
    const max = Math.round(520 * clamp(W / 1200, 0.45, 1.4));
    drops = Array.from({ length: max }, () => newDrop(true));
  }

  /* ---------- weather ---------- */
  const STATES = {
    clear:  { cover: 0.06, rain: 0,   storm: 0,   wind: 0.12, label: 'Clear',  dur: [16, 32] },
    cloudy: { cover: 0.52, rain: 0,   storm: 0,   wind: 0.3,  label: 'Cloudy', dur: [10, 20] },
    rain:   { cover: 0.8,  rain: 0.5, storm: 0.1, wind: 0.4,  label: 'Rain',   dur: [12, 24] },
    storm:  { cover: 1,    rain: 1,   storm: 1,   wind: 0.85, label: 'Storm',  dur: [9, 18] },
  };
  const NEXT = {
    clear:  { clear: 0.25, cloudy: 0.45, rain: 0.2, storm: 0.1 },
    cloudy: { clear: 0.35, cloudy: 0.15, rain: 0.32, storm: 0.18 },
    rain:   { clear: 0.15, cloudy: 0.3, rain: 0.2, storm: 0.35 },
    storm:  { clear: 0.15, cloudy: 0.3, rain: 0.55 },
  };
  const MODES = ['auto', 'clear', 'cloudy', 'rain', 'storm'];
  let mode = 'auto', autoState = 'clear', autoTimer = rand(9, 14);
  const wx = { cover: 0.06, rain: 0, storm: 0, wind: 0.12 };

  // weather carries across pages in the same tab
  const WX_KEY = 'daybook-weather';
  try {
    const saved = JSON.parse(sessionStorage.getItem(WX_KEY) || 'null');
    if (saved && MODES.includes(saved.mode) && STATES[saved.autoState]) {
      mode = saved.mode; autoState = saved.autoState;
      autoTimer = clamp(+saved.autoTimer || 10, 2, 40);
      for (const k in wx) if (Number.isFinite(saved.wx?.[k])) wx[k] = clamp(saved.wx[k], 0, 1);
    }
  } catch (e) { /* storage unavailable: start fresh */ }
  addEventListener('pagehide', () => {
    try { sessionStorage.setItem(WX_KEY, JSON.stringify({ mode, autoState, autoTimer, wx })); } catch (e) { /* ignore */ }
  });

  function pick(from) {
    const w = NEXT[from]; const r = Math.random(); let acc = 0;
    for (const k in w) { acc += w[k]; if (r <= acc) return k; }
    return 'clear';
  }
  function stepWeather(dt) {
    if (mode === 'auto') {
      autoTimer -= dt;
      if (autoTimer <= 0) { autoState = pick(autoState); autoTimer = rand(...STATES[autoState].dur); }
    }
    const s = STATES[mode === 'auto' ? autoState : mode];
    const k = 1 - Math.exp(-dt / 3.2);
    wx.cover += (s.cover - wx.cover) * k;
    wx.storm += (s.storm - wx.storm) * k;
    wx.wind += (s.wind - wx.wind) * k;
    const rainTarget = s.rain * smooth(0.55, 0.8, wx.cover); // rain only falls once the clouds are in
    wx.rain += (rainTarget - wx.rain) * (1 - Math.exp(-dt / (rainTarget > wx.rain ? 3 : 2)));
  }

  let flash = 0, flicker = 0, bolt = null, strikeT = rand(2, 5);
  function strike() {
    // in the world a strike is a light in the cloud some way off, not a line on the screen
    if (worldLive) { world.strike(rand(1.2, 9), rand(0.5, 1)); return; }
    let x = rand(W * 0.15, W * 0.9), y = H * rand(0.04, 0.12);
    const pts = [[x, y]], yEnd = H * rand(0.55, 0.78);
    while (y < yEnd) { y += rand(12, 34); x += rand(-22, 22); pts.push([x, y]); }
    const branches = [];
    for (let b = 0; b < 2; b++) {
      const start = pts[Math.floor(rand(2, Math.max(3, pts.length * 0.6)))] || pts[0];
      let bx = start[0], by = start[1];
      const bp = [[bx, by]], dir = Math.random() < 0.5 ? -1 : 1, n = Math.floor(rand(4, 8));
      for (let k = 0; k < n; k++) { by += rand(10, 26); bx += dir * rand(6, 24); bp.push([bx, by]); }
      branches.push(bp);
    }
    bolt = { pts, branches, life: 0.22 };
    flash = 1;
    flicker = Math.random() < 0.55 ? 0.13 : 0; // at most two flashes per strike
  }
  function stepLightning(dt) {
    if (!reduce && wx.storm > 0.55) {
      strikeT -= dt;
      if (strikeT <= 0) { strike(); strikeT = rand(3.2, 9); }
    }
    flash = Math.max(0, flash - dt * 4.5);
    if (flicker > 0) { flicker -= dt; if (flicker <= 0) flash = 0.75; }
    if (bolt) { bolt.life -= dt; if (bolt.life <= 0) bolt = null; }
  }

  /* ---------- scroll → hour ---------- */
  let anchors = [];
  function measure() {
    const sy = scrollY;
    anchors = [...document.querySelectorAll('[data-hour]')].map(el => {
      const r = el.getBoundingClientRect();
      return { y: r.top + sy + r.height / 2, h: parseFloat(el.dataset.hour) };
    }).sort((a, b) => a.y - b.y);
  }
  function targetHour() {
    if (!anchors.length) return 12;
    const line = scrollY + innerHeight / 2;
    if (line <= anchors[0].y) return anchors[0].h;
    for (let i = 1; i < anchors.length; i++) {
      if (line <= anchors[i].y) {
        const A = anchors[i - 1], B = anchors[i];
        return lerp(A.h, B.h, (line - A.y) / (B.y - A.y));
      }
    }
    return anchors[anchors.length - 1].h;
  }

  /* ---------- theme ---------- */
  const cache = {};
  const setVar = (k, v) => { if (cache[k] !== v) { root.style.setProperty(k, v); cache[k] = v; } };
  let themeTick = 0;

  // Text is light-on-dark or dark-on-light, never halfway: blending both toward the middle
  // leaves gray text on a gray pane (or a gray sky). Each flip has some slack so it can't
  // flicker at the threshold, and it fades over time rather than following the scroll.
  const inks = { pane: { on: -1, d: 0 }, sky: { on: -1, d: 0 }, top: { on: -1, d: 0 } };
  function polarity(p, v, lo, hi, dt) {
    if (p.on < 0) p.d = p.on = v > (lo + hi) / 2 ? 1 : 0;
    else if (v > hi) p.on = 1;
    else if (v < lo) p.on = 0;
    p.d += (p.on - p.d) * (1 - Math.exp(-dt / (reduce ? 0.04 : 0.2)));
    return p.d;
  }

  function applyTheme(h, sky, L, light, dt) {
    const Le = L * (1 - 0.4 * smooth(0.35, 1, wx.cover) - 0.15 * wx.storm);
    const d = polarity(inks.pane, Le, 0.38, 0.46, dt);
    const ink = mix([234, 236, 248], [20, 27, 44], d);
    const pane = mix(mix([11, 15, 36], [255, 255, 255], d), sky[1], 0.1);
    setVar('--ink', rgba(ink));
    setVar('--muted', rgba(ink, 0.7));
    setVar('--rule', rgba(ink, 0.14));
    setVar('--pane', rgba(pane, lerp(0.56, 0.64, d)));
    setVar('--pane-edge', rgba(mix([150, 165, 230], [255, 255, 255], d), lerp(0.16, 0.6, d)));
    const hue = ((sample1(HUE, h) % 360) + 360) % 360;
    setVar('--accent', `hsl(${hue | 0} ${Math.round(lerp(75, 64, d))}% ${Math.round(lerp(78, 34, d))}%)`);
    const sd = polarity(inks.sky, lum(sky[1]), 0.46, 0.54, dt);
    setVar('--sky-ink', rgba(mix([246, 244, 255], [14, 22, 42], sd)));
    setVar('--sky-halo', rgba(mix([4, 6, 18], [255, 255, 255], sd), lerp(0.62, 0.5, sd)));
    const st = polarity(inks.top, lum(sky[0]), 0.46, 0.54, dt); // the top bar sits against the zenith, not the middle of the sky
    setVar('--sky-ink-top', rgba(mix([246, 244, 255], [14, 22, 42], st)));
    setVar('--sky-halo-top', rgba(mix([4, 6, 18], [255, 255, 255], st), lerp(0.62, 0.5, st)));
    setVar('--bg', rgba(sky[2]));
    setVar('--glow', light.c);
    setVar('--light-angle', Math.round(light.angle) + 'deg');
    themeTick += dt;
    if (themeTick > 0.4 && metaTheme) { themeTick = 0; const tc = toHex(sky[0]); if (metaTheme.content !== tc) metaTheme.content = tc; }
  }

  /* ---------- HUD ---------- */
  const CLOUD = '<path d="M6.5 19H17A4 4 0 0 0 17.6 11.05A5.5 5.5 0 0 0 7.3 9.6A4.75 4.75 0 0 0 6.5 19Z" fill="currentColor"/>';
  const ICON = {
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4A9 9 0 0 0 20 14.5Z" fill="currentColor"/></svg>',
    cloudy: `<svg viewBox="0 0 24 24" aria-hidden="true">${CLOUD}</svg>`,
    rain: `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(0 -3)">${CLOUD}</g><path d="M9 18.5l-1 3M13 18.5l-1 3M17 18.5l-1 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
    storm: `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(0 -3)">${CLOUD}</g><path d="M12.8 16.5l-2.3 3.4h2.7l-1.7 3.1" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  };
  let lastLabel = '', lastTime = '', isNight = true;
  function updateHud(h) {
    const t = fmt(h);
    if (t !== lastTime) { hudTime.textContent = t; lastTime = t; }
    const st = mode === 'auto' ? autoState : mode;
    const icon = st === 'clear' ? (isNight ? ICON.moon : ICON.sun) : ICON[st];
    const text = STATES[st].label + (mode === 'auto' ? '' : ' (held)');
    const key = st + isNight + text;
    if (key === lastLabel) return;
    lastLabel = key;
    hudWx.innerHTML = icon + '<span>' + text + '</span>';
    hudWx.setAttribute('aria-label', mode === 'auto'
      ? `Weather: ${STATES[st].label}, changing on its own. Change the weather.`
      : `Weather held at ${STATES[st].label}. Change the weather.`);
  }
  hudWx.addEventListener('click', () => {
    const cur = mode === 'auto' ? autoState : mode;
    mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    if (mode === 'auto') { autoState = cur; autoTimer = rand(8, 14); }
    updateHud(hour);
  });

  /* ---------- drawing ---------- */
  function strokePts(pts) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
  }

  function drawLake(sky, L, N, gray, sunAt, moonAt, dt, T) {
    const top = Math.round(WATER * H), hw = H - top, sea = Math.max(1, Math.min(hw, SHORE * H - top)); // sea: the part not behind the sand
    const calm = reduce ? 0.2 : 1;

    // mirror the band above the waterline, a strip at a time, each nudged sideways by the swell
    if (refl && refl.height) {
      reflCtx.clearRect(0, 0, refl.width, refl.height);
      reflCtx.drawImage(canvas, 0, (top - hw) * DPR, refl.width, refl.height, 0, 0, refl.width, refl.height);
      const sh = 3, n = Math.ceil((sea + 6) / sh), amp = 1.5 + wx.wind * 4 + wx.storm * 3;
      for (let k = 0; k < n; k++) {
        // each strip runs 1px long so neighbors overlap instead of leaving antialiased seams
        const srcY = Math.max(0, (hw - (k + 1) * sh - 1) * DPR), srcH = Math.min((sh + 1) * DPR, refl.height - srcY);
        if (srcH <= 0) continue;
        const dx = Math.sin(k * 0.8 + T * 1.7 * calm) * amp * (0.4 + 1.6 * k / n);
        ctx.drawImage(refl, 0, srcY, refl.width, srcH, dx - amp * 2, top + k * sh, W + amp * 4, srcH / DPR);
      }
    }

    // the nearer the water, the more it shows the sky overhead; then deeper and darker toward you
    const sg = ctx.createLinearGradient(0, top, 0, H);
    sg.addColorStop(0, rgba(sky[2], 0)); sg.addColorStop(1, rgba(sky[1], 0.3 * (1 - gray * 0.5)));
    ctx.fillStyle = sg; ctx.fillRect(0, top, W, hw);
    const deep = mix(mix([4, 8, 20], [18, 58, 72], L), [30, 34, 42], gray * 0.6);
    const wg = ctx.createLinearGradient(0, top, 0, H);
    wg.addColorStop(0, rgba(deep, 0.18)); wg.addColorStop(1, rgba(deep, 0.6));
    ctx.fillStyle = wg; ctx.fillRect(0, top, W, hw);
    ctx.fillStyle = rgba(mix(sky[2], [255, 255, 255], 0.3), 0.18 + 0.2 * L);
    ctx.fillRect(0, top, W, 1);

    // long swells sliding with the wind, bunched up toward the far shore
    ctx.fillStyle = rgba(mix(sky[1], [255, 255, 255], 0.35), (0.05 + 0.12 * L) * (1 - wx.rain * 0.5));
    for (const s of swells) {
      s.u += s.sp * (0.4 + wx.wind * 2) * dt * calm;
      if (s.u > 1.1) s.u -= 1.2;
      const v = s.v * s.v, len = s.len * W * (0.25 + v * 1.4);
      ctx.fillRect(s.u * W - len / 2, top + v * sea, len, v > 0.5 ? 1.5 : 1);
    }

    // the glitter path: sharp little flashes in a bell curve under the sun or moon
    const path = (at, col, strength) => {
      if (!at || strength < 0.02 || at.x < -W * 0.2 || at.x > W * 1.2) return;
      const gw = W * 0.045;
      const cg = ctx.createLinearGradient(at.x - gw, 0, at.x + gw, 0);
      cg.addColorStop(0, rgba(col, 0)); cg.addColorStop(0.5, rgba(col, strength * 0.16)); cg.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = cg; ctx.fillRect(at.x - gw, top, gw * 2, hw);
      for (const g of glints) {
        const tw = reduce ? 0.45 : Math.pow(Math.max(0, Math.sin(T * g.f + g.ph)), 6);
        const a = strength * tw * Math.exp(-g.u * g.u * 2.5);
        if (a < 0.02) continue;
        const v = g.v, w = (1.5 + v * 7) * g.w;
        ctx.fillStyle = rgba(col, a);
        ctx.fillRect(at.x + g.u * W * (0.01 + 0.07 * v) - w / 2, top + Math.pow(v, 1.4) * sea, w, 1 + v);
      }
    };
    if (sunAt) path(sunAt, mix(sunAt.c, [255, 255, 255], 0.35), sunAt.a * L * (1 - 0.45 * sunAt.hi));
    if (moonAt) path(moonAt, [225, 232, 255], moonAt.a * 0.7);

    // and the sparkle everywhere else when the sun is out; the brightest flashes get a little cross
    const sp = L * (1 - smooth(0.3, 0.9, wx.cover)) * 0.85;
    if (sp > 0.02) {
      for (const s of specks) {
        const tw = reduce ? 0.3 : Math.pow(Math.max(0, Math.sin(T * s.f + s.ph)), 16);
        if (tw < 0.03) { if (!reduce && Math.random() < dt * 1.5) { s.u = Math.random(); s.v = Math.random(); } continue; }
        const v = s.v, x = s.u * W, y = top + Math.pow(v, 1.2) * sea, r = 1 + v * 3;
        ctx.fillStyle = rgba([255, 252, 240], sp * tw);
        ctx.fillRect(x - r, y, r * 2, 1);
        if (tw > 0.6) { ctx.fillRect(x - r * 1.8, y, r * 3.6, 1); ctx.fillRect(x - 0.5, y - r * 0.8, 1, r * 1.6 + 1); }
      }
    }

    // whitecaps once the wind picks up: short white crests that break and fade
    const capped = smooth(0.35, 0.8, wx.wind);
    if (capped > 0.02) {
      for (const c of caps) {
        const tw = reduce ? 0.4 : Math.pow(Math.max(0, Math.sin(T * c.f + c.ph)), 4);
        if (tw < 0.03) { if (!reduce && Math.random() < dt) { c.u = Math.random(); c.v = Math.random(); } continue; }
        const v = c.v, w = (2 + v * 12) * (0.6 + tw * 0.4);
        ctx.fillStyle = rgba([240, 245, 250], capped * tw * (0.45 + 0.35 * L));
        ctx.fillRect(c.u * W - w / 2, top + Math.pow(v, 1.3) * sea, w, 1 + v * 1.5);
      }
    }

    // rain lands in rings
    if (!reduce && wx.rain > 0.02 && rings.length < 140) {
      for (let spawn = wx.rain * 45 * dt; spawn > 0; spawn--) {
        if (Math.random() < spawn) rings.push({ x: Math.random() * W, v: Math.random(), life: 0, max: 0.55 + Math.random() * 0.5 });
      }
    }
    if (rings.length) {
      ctx.strokeStyle = rgba(mix(sky[1], [255, 255, 255], 0.45));
      ctx.lineWidth = 1;
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.life += dt;
        if (r.life > r.max) { rings.splice(i, 1); continue; }
        const p = r.life / r.max, rx = (2 + r.v * 16) * p;
        ctx.globalAlpha = (1 - p) * 0.45 * (0.5 + 0.5 * (1 - N * 0.5));
        ctx.beginPath(); ctx.ellipse(r.x, top + Math.pow(r.v, 1.3) * sea, rx, rx * 0.3, 0, 0, TAU); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // A palm, added to the current path: a bowed, tapering trunk and a fan of fronds that droop
  // more the farther out they point. bend is the wind, positive pushing right. Big palms also
  // get leaflets hanging off each frond, added to the feathers path for stroking.
  function palm(x, y, h, lean, unit, bend, big, T, feathers) {
    const cx = x + lean + bend * h * 0.12, cy = y - h;
    const kx = x + lean * 0.15, ky = y - h * 0.6; // where the trunk bows
    const w0 = h * 0.04, w1 = h * 0.022, left = [], right = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      const px = a * x + b * kx + c * cx, py = a * y + b * ky + c * cy;
      const tx = 2 * (1 - t) * (kx - x) + 2 * t * (cx - kx), ty = 2 * (1 - t) * (ky - y) + 2 * t * (cy - ky);
      const len = Math.hypot(tx, ty) || 1, w = lerp(w0, w1, t) / 2;
      left.push([px - ty / len * w, py + tx / len * w]); right.push([px + ty / len * w, py - tx / len * w]);
    }
    // everything winds clockwise, like the land it's filled with, so overlaps add instead of cutting holes
    ctx.moveTo(right[0][0], right[0][1]);
    for (const p of right) ctx.lineTo(p[0], p[1]);
    for (let i = left.length - 1; i >= 0; i--) ctx.lineTo(left[i][0], left[i][1]);
    ctx.closePath();

    const len = Math.min(h * 0.34, unit * 0.18), n = big ? 11 : 7;
    for (let i = 0; i < n; i++) {
      const s = i / (n - 1);
      let a = -Math.PI / 2 + (s - 0.5) * (Math.PI + 0.7); // from left and a little down, over the top, to right
      if (big && !reduce) a += Math.sin(T * 1.3 + i * 1.7) * (0.03 + wx.wind * 0.08);
      const dx = Math.cos(a), dy = Math.sin(a), droop = len * (0.36 + 0.44 * Math.abs(dx));
      const tipX = cx + dx * len + bend * len * 0.6, tipY = cy + dy * len + droop;
      const mx = cx + dx * len * 0.5 + bend * len * 0.25, my = cy + dy * len * 0.5 - len * 0.12;
      const nx = -(tipY - cy), ny = tipX - cx, nl = Math.hypot(nx, ny) || 1, w = len * (big ? 0.05 : 0.13);
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(mx - nx / nl * w, my - ny / nl * w, tipX, tipY);
      ctx.quadraticCurveTo(mx + nx / nl * w * 0.35, my + ny / nl * w * 0.35, cx, cy);
      if (!feathers) continue;
      // leaflets both sides of the rib, shorter toward the tip, pulled down by gravity
      for (let t = 0.16; t < 0.99; t += 0.055) {
        const u = 1 - t, bx = u * u * cx + 2 * u * t * mx + t * t * tipX, by = u * u * cy + 2 * u * t * my + t * t * tipY;
        let tx = 2 * u * (mx - cx) + 2 * t * (tipX - mx), ty = 2 * u * (my - cy) + 2 * t * (tipY - my);
        const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        const ll = len * 0.22 * (1 - 0.55 * t);
        for (const s of [-1, 1]) {
          let lx = tx * 0.5 - s * ty * 0.8 + bend * 0.2, ly = ty * 0.5 + s * tx * 0.8 + 0.85;
          const l = Math.hypot(lx, ly) || 1; lx /= l; ly /= l;
          feathers.moveTo(bx, by); feathers.lineTo(bx + lx * ll, by + ly * ll);
        }
      }
    }
    if (big) for (let i = 0; i < 3; i++) { // coconuts
      const r = len * 0.045, ox = (i - 1) * r * 1.6, oy = r * (i === 1 ? 1.6 : 1);
      ctx.moveTo(cx + ox + r, cy + oy); ctx.arc(cx + ox, cy + oy, r, 0, TAU);
    }
  }

  // a pelican gliding, as a shallow m; flap lifts the wings
  function bird(x, y, w, flap) {
    ctx.moveTo(x - w, y + w * 0.1);
    ctx.quadraticCurveTo(x - w * 0.5, y - w * (0.25 + flap * 0.4), x, y);
    ctx.quadraticCurveTo(x + w * 0.5, y - w * (0.25 + flap * 0.4), x + w, y + w * 0.1);
  }

  function shaderClouds(cLit, cShade, cA, drift, sunAt, moonAt, dt) {
    const { c, gl, u } = cloudGL;
    cloudGL.drift = (cloudGL.drift + 0.009 * drift * dt) % 289;
    cloudGL.evo = (cloudGL.evo + 0.006 * (reduce ? 0.3 : 1) * dt) % 289;
    const src = sunAt || moonAt; // with neither, the light comes from high overhead
    const glow = sunAt ? mix(sunAt.c, [255, 255, 255], 0.2) : [215, 222, 255];
    const glowAmt = sunAt ? sunAt.a * (0.5 + 0.5 * (1 - sunAt.hi)) : moonAt ? moonAt.a * 0.5 : 0;
    gl.viewport(0, 0, c.width, c.height);
    gl.uniform2f(u.uRes, c.width, c.height);
    gl.uniform2f(u.uDrift, -cloudGL.drift, 0); // the field slides left under the samples, so the clouds sail right
    gl.uniform2f(u.uEvo, cloudGL.evo, cloudGL.evo * 0.7);
    gl.uniform2f(u.uSun, src ? src.x / W : 0.5, src ? src.y / H : -0.6);
    gl.uniform1f(u.uSpan, CLOUD_SPAN);
    gl.uniform1f(u.uAspect, W / H);
    gl.uniform1f(u.uHorizon, HORIZON);
    gl.uniform1f(u.uCover, wx.cover);
    gl.uniform1f(u.uGlowAmt, glowAmt);
    gl.uniform1f(u.uAlpha, cA);
    gl.uniform3f(u.uLit, cLit[0] / 255, cLit[1] / 255, cLit[2] / 255);
    gl.uniform3f(u.uShade, cShade[0] / 255, cShade[1] / 255, cShade[2] / 255);
    gl.uniform3f(u.uGlow, glow[0] / 255, glow[1] / 255, glow[2] / 255);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ctx.drawImage(c, 0, 0, W, H * CLOUD_SPAN);
  }

  // The same day worked out in three dimensions (world.js), where the graphics chip is up to it.
  // It takes over the sky and the sea; the beach in front stays painted, on this canvas, over it.
  // Until it's ready, and wherever it can't be done, everything below is painted as it always was.
  const world = window.Daybook3D ? window.Daybook3D.create(canvas) : null;
  let three = 0;        // how far the painted sky has given way to it, 0..1
  let painted = false;  // the painted sky has been on screen
  let worldLive = false;

  // stars that fall, for whoever has the sky
  function shootingStars(starVis, dt) {
    if (!reduce && starVis > 0.7 && Math.random() < dt / 6) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      shooters.push({ x: rand(0.1, 0.9) * W, y: rand(0.05, 0.4) * H, vx: dir * rand(500, 800), vy: rand(180, 320), life: 0, max: rand(0.5, 0.9) });
    }
    for (let i = shooters.length - 1; i >= 0; i--) {
      const s = shooters[i];
      s.life += dt;
      if (s.life > s.max) { shooters.splice(i, 1); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt;
      const a = Math.sin(Math.PI * s.life / s.max) * starVis;
      const sp = Math.hypot(s.vx, s.vy), tx = s.x - s.vx / sp * 90, ty = s.y - s.vy / sp * 90;
      const g = ctx.createLinearGradient(s.x, s.y, tx, ty);
      g.addColorStop(0, `rgba(255,255,255,${a.toFixed(2)})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(tx, ty); ctx.stroke();
    }
  }

  // a sailboat working along the horizon; after dark, just its masthead light
  function sailboat(shade, unit, L, N, gray) {
    const bx = boat.u * W, by = WATER * H, s = unit * 0.018;
    ctx.fillStyle = rgba(shade(0.5));
    ctx.beginPath();
    ctx.moveTo(bx - s * 0.6, by - s * 0.14); ctx.lineTo(bx + s * 0.6, by - s * 0.14); ctx.lineTo(bx + s * 0.42, by + 1); ctx.lineTo(bx - s * 0.42, by + 1); ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgba(mix(shade(0.5), [255, 255, 255], 0.55 * L * (1 - gray * 0.5)));
    ctx.beginPath();
    ctx.moveTo(bx, by - s * 1.3); ctx.lineTo(bx + s * 0.5, by - s * 0.22); ctx.lineTo(bx, by - s * 0.22); ctx.closePath();
    ctx.moveTo(bx - s * 0.07, by - s * 1.1); ctx.lineTo(bx - s * 0.07, by - s * 0.22); ctx.lineTo(bx - s * 0.46, by - s * 0.22); ctx.closePath();
    ctx.fill();
    if (N > 0.3) { ctx.fillStyle = rgba([255, 214, 150], N * 0.9); ctx.beginPath(); ctx.arc(bx, by - s * 1.32, 1.3, 0, TAU); ctx.fill(); }
  }

  function render(h, dt, T, now, ms) {
    const elev = elevOf(h);
    const L = smooth(-0.12, 0.3, elev);
    const N = 1 - smooth(-0.3, 0.02, elev);
    isNight = N > 0.6;
    const overcast = smooth(0.35, 1, wx.cover) * 0.72;
    const sky = sampleSky(h).map(c => { const y = lum(c) * 255 * 0.62; return mix(c, [y, y, y * 1.06], overcast); });
    const horizon = H * HORIZON;

    // First, the day itself: where the sun and moon stand, what colour the clouds are, whether
    // there are sunbeams or a rainbow. Whoever draws the sky starts from this.
    let light = { angle: 180, c: 'rgba(0,0,0,0)' };
    let sunAt = null, moonAt = null;
    const hide = smooth(0.3, 0.95, wx.cover);

    const mh = h < 12 ? h + 24 : h;
    const m = (mh - 19.3) / (29.2 - 19.3), me = Math.sin(Math.PI * m);
    if (m > -0.05 && m < 1.05 && me > -0.2) {
      const mA = (1 - L * 0.85) * (1 - hide * 0.9);
      if (mA > 0.02) {
        const mx = W * (0.08 + 0.84 * m), my = horizon - me * (horizon - H * 0.16);
        moonAt = { x: mx, y: my, a: mA * N, v: mA, R: moonR };
        if (L < 0.05) light = { angle: lerp(90, 270, clamp(mx / W, 0, 1)), c: rgba([205, 215, 255], 0.16 * mA * N) };
      }
    }
    if (elev > -0.2) {
      const p = sunP(h);
      const sx = W * (0.06 + 0.88 * p), sy = horizon - elev * (horizon - H * 0.14);
      const hi = smooth(0, 0.45, elev);
      const core = mix([255, 146, 84], [255, 247, 222], hi);
      const vis = 1 - hide * 0.92;
      sunAt = { x: sx, y: sy, c: core, a: vis, hi, R: clamp(Math.min(W, H) * 0.04, 20, 44) };
      if (L > 0.02) light = { angle: lerp(90, 270, clamp(sx / W, 0, 1)), c: rgba(core, 0.3 * L * vis) };
    }

    const deck = smooth(0.45, 1, wx.cover);
    const gray = clamp(smooth(0.4, 1, wx.cover) * 0.65 + wx.storm * 0.35, 0, 1);
    const stormC = mix([126, 134, 148], [28, 32, 44], N);
    const warm = clamp(1 - Math.abs(elev - 0.06) / 0.24, 0, 1) * (1 - N);
    let cLit = mix(mix([255, 255, 255], [255, 190, 160], warm), [70, 78, 112], N);
    cLit = mix(cLit, stormC, gray);
    const cShade = mix(cLit, mix(sky[1], [20, 24, 40], 0.55), 0.38);

    // crepuscular rays: a low sun behind broken cloud throws beams across the sky
    const rays = sunAt ? smooth(0.2, 0.5, wx.cover) * (1 - smooth(0.85, 1, wx.cover)) * (1 - smooth(0.25, 0.55, elev)) * smooth(-0.04, 0.04, elev) * (1 - wx.storm * 0.6) : 0;

    // a rainbow, when the sun comes back out while the air is still wet. The air dries slowly, so
    // it lingers for a while after the rain moves on. It stands opposite the sun, and it's tallest
    // when the sun is low.
    wet += (wx.rain - wet) * (1 - Math.exp(-dt / (wx.rain > wet ? 2 : 40)));
    const bow = sunAt ? smooth(0.1, 0.4, wet) * (1 - smooth(0.3, 0.7, wx.rain)) * sunAt.a * smooth(0.02, 0.12, elev) * (1 - smooth(0.6, 0.8, elev)) : 0;
    const bowAt = sunAt ? { x: W - sunAt.x, y: horizon + elev * H * 0.45, R: H * 0.6 } : null;

    // Hand the day to the world, if there is one. The first time it draws, the painted sky fades
    // out over it; if it ever stops, the painting is simply back.
    const live = !!world && !world.dead && world.draw({
      W, H, horizon: HORIZON, shore: SHORE, reduce,
      zen: sky[0], mid: sky[1], hor: sky[2], lit: cLit, shade: cShade,
      sun: sunAt, moon: moonAt, L, N, elev,
      cover: wx.cover, rain: wx.rain, storm: wx.storm, wind: wx.wind,
      rays, bow, bowAt,
    }, dt, now, ms);
    three = live ? Math.min(1, three + dt / 0.9) : 0;
    worldLive = live;
    const shown = three * three * (3 - 2 * three);
    // where it worked last time, give it a moment to arrive before painting anything
    const waiting = !painted && !!world && !world.dead && !world.ready && world.expected && T < 0.7;
    const paint = shown < 1 && !waiting;
    if (world && !world.dead) {
      // under a painted sky it can simply be there; otherwise it fades up out of the page's own colour
      const o = painted ? (live ? '1' : '0') : String(Math.round(shown * 100) / 100);
      if (world.cv.style.opacity !== o) world.cv.style.opacity = o;
    }
    const fl = reduce ? 0 : live ? world.flash : flash;
    const starVis = N * (1 - smooth(0.2, 0.85, wx.cover));

    if (paint) {
      painted = true;

      // sky
      const sg = ctx.createLinearGradient(0, 0, 0, H);
      sg.addColorStop(0, rgba(sky[0])); sg.addColorStop(0.55, rgba(sky[1])); sg.addColorStop(0.86, rgba(sky[2])); sg.addColorStop(1, rgba(sky[2]));
      ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);

      // stars
      if (starVis > 0.01) {
        for (const s of stars) {
          const tw = reduce ? 0.85 : 0.55 + 0.45 * Math.sin(T * s.tw + s.ph);
          ctx.fillStyle = rgba(s.c, starVis * tw * (s.r > 1.2 ? 1 : 0.8));
          const x = s.x * W, y = s.y * H;
          if (s.r < 1) ctx.fillRect(x, y, s.r * 1.6, s.r * 1.6);
          else { ctx.beginPath(); ctx.arc(x, y, s.r, 0, TAU); ctx.fill(); }
        }
        shootingStars(starVis, dt);
      }

      // moon
      if (moonAt && moonSprite) {
        const { x: mx, y: my, v: mA } = moonAt;
        const gR = moonR * 5;
        const g = ctx.createRadialGradient(mx, my, moonR * 0.8, mx, my, gR);
        g.addColorStop(0, `rgba(215,222,255,${(0.22 * mA).toFixed(2)})`); g.addColorStop(1, 'rgba(215,222,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mx, my, gR, 0, TAU); ctx.fill();
        ctx.globalAlpha = mA;
        ctx.drawImage(moonSprite, mx - moonR - 2, my - moonR - 2, moonR * 2 + 4, moonR * 2 + 4);
        ctx.globalAlpha = 1;
      }

      // sun
      if (sunAt) {
        const { x: sx, y: sy, c: core, a: vis, hi, R } = sunAt;
        const gR = R * lerp(7, 4.5, hi);
        const g = ctx.createRadialGradient(sx, sy, R * 0.6, sx, sy, gR);
        g.addColorStop(0, rgba(core, 0.5 * vis)); g.addColorStop(0.35, rgba(core, 0.16 * vis)); g.addColorStop(1, rgba(core, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, gR, 0, TAU); ctx.fill();
        ctx.fillStyle = rgba(core, vis); ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
      }

      // overcast deck
      if (deck > 0.01) {
        const dc = mix([96, 104, 120], [14, 16, 26], N);
        const dg = ctx.createLinearGradient(0, 0, 0, H * 0.7);
        dg.addColorStop(0, rgba(dc, 0.85 * deck)); dg.addColorStop(1, rgba(dc, 0));
        ctx.fillStyle = dg; ctx.fillRect(0, 0, W, H * 0.7);
      }

      // clouds
      let pLit = cLit, pShade = cShade;
      if (fl > 0) { pLit = mix(pLit, [235, 240, 255], fl * 0.6); pShade = mix(pShade, [200, 210, 240], fl * 0.5); }
      const cA = lerp(0.95, 0.8, N);
      const drift = (1 + wx.wind * 3) * (reduce ? 0.4 : 1);
      const cg = paintedClouds();
      if (cg && !cg.gl.isContextLost()) shaderClouds(pLit, pShade, cA, drift, L > 0.05 ? sunAt : null, moonAt, dt);
      else {
        const scaleBase = clamp(W / 1100, 0.55, 1.25);
        const coverVis = 0.22 + 0.78 * wx.cover;
        for (const c of clouds) {
          c.x += c.v * drift * dt / W;
          if (c.x > 1.35) { c.x = -0.35 - Math.random() * 0.15; c.y = 0.05 + Math.random() * 0.5; }
          const vis = smooth(c.th - 0.08, c.th + 0.12, coverVis);
          if (vis < 0.01) continue;
          const s = c.s * scaleBase * (1 + wx.storm * 0.25);
          const cx = c.x * W, cy = c.y * H;
          for (const p of c.puffs) {
            const x = cx + p.dx * s, y = cy + p.dy * s, r = p.r * s;
            const col = mix(pLit, pShade, clamp((p.dy + 20) / 50, 0, 1));
            const g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
            g.addColorStop(0, rgba(col, vis * cA)); g.addColorStop(0.55, rgba(col, vis * cA * 0.8)); g.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
          }
        }
      }

      // lightning
      if (bolt && !reduce) {
        ctx.save();
        ctx.globalAlpha = clamp(bolt.life / 0.22, 0, 1);
        ctx.strokeStyle = '#f4f7ff'; ctx.shadowColor = 'rgba(170,190,255,.95)'; ctx.shadowBlur = 16;
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.lineWidth = 2.4; strokePts(bolt.pts);
        ctx.lineWidth = 1.2; bolt.branches.forEach(strokePts);
        ctx.restore();
      }
      if (fl > 0.01) { ctx.fillStyle = rgba([225, 232, 255], fl * 0.22); ctx.fillRect(0, 0, W, H); }

      // the sunbeams
      if (rays > 0.02) {
        const reach = Math.hypot(W, H);
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, W, horizon + 2); ctx.clip();
        ctx.globalCompositeOperation = 'screen';
        const g = ctx.createRadialGradient(sunAt.x, sunAt.y, 0, sunAt.x, sunAt.y, reach);
        g.addColorStop(0, rgba(sunAt.c, 0)); g.addColorStop(0.05, rgba(sunAt.c, 0.13 * rays));
        g.addColorStop(0.2, rgba(sunAt.c, 0.06 * rays)); g.addColorStop(0.45, rgba(sunAt.c, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        for (const b of beams) {
          const a = b.a + (reduce ? 0 : Math.sin(T * 0.05 + b.ph) * 0.03), w = b.w * (0.6 + 0.4 * Math.sin(T * 0.3 + b.ph * 2));
          ctx.moveTo(sunAt.x, sunAt.y);
          ctx.lineTo(sunAt.x + Math.cos(a - w) * reach, sunAt.y + Math.sin(a - w) * reach);
          ctx.lineTo(sunAt.x + Math.cos(a + w) * reach, sunAt.y + Math.sin(a + w) * reach);
          ctx.closePath();
        }
        ctx.fill();
        ctx.restore();
      }

      // the rainbow
      if (bow > 0.02) {
        const { x: cx, y: cy, R } = bowAt;
        const band = (r0, r1, cols, a) => {
          const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
          cols.forEach((c, i) => g.addColorStop(i / (cols.length - 1), rgba(c, i === 0 || i === cols.length - 1 ? 0 : a)));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(cx, cy, r1, 0, TAU); ctx.arc(cx, cy, r0, 0, TAU, true); ctx.fill();
        };
        const spectrum = [[130, 70, 210], [130, 70, 210], [70, 110, 255], [60, 200, 120], [255, 232, 80], [255, 150, 50], [235, 60, 55], [235, 60, 55]];
        ctx.save();
        ctx.beginPath(); ctx.rect(0, 0, W, horizon); ctx.clip();
        ctx.globalCompositeOperation = 'screen';
        band(R * 0.93, R, spectrum, 0.42 * bow);                    // violet inside, red outside
        band(R * 1.2, R * 1.3, [...spectrum].reverse(), 0.14 * bow); // the fainter second bow, colors flipped
        const inner = ctx.createRadialGradient(cx, cy, R * 0.5, cx, cy, R * 0.93); // the sky inside a bow is brighter
        inner.addColorStop(0, rgba([255, 255, 255], 0)); inner.addColorStop(1, rgba([255, 255, 255], 0.07 * bow));
        ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(cx, cy, R * 0.93, 0, TAU); ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.clearRect(0, 0, W, H);
      if (starVis > 0.01) shootingStars(starVis, dt);
    }

    // the beach: the sea, surf on the sand, the dune in front, and palms
    let base = mix([4, 6, 14], [34, 58, 52], L * 0.95);
    base = mix(base, mix([40, 44, 52], [4, 5, 10], N), gray * 0.5);
    const unit = Math.min(W, H), step = Math.max(6, W / 160);
    const shade = t => { const col = mix(sky[2], base, t); return fl > 0 ? mix(col, [150, 160, 190], fl * 0.25) : col; };
    const bend = (wx.wind * 0.9 + wx.storm * 0.5) * (reduce ? 0.5 : 1) + (reduce ? 0 : Math.sin(T * 0.7) * 0.05);

    boat.u += 0.003 * (0.5 + wx.wind) * dt * (reduce ? 0.3 : 1);
    if (boat.u > 1.08) boat.u = -0.08;
    if (paint) {
      sailboat(shade, unit, L, N, gray); // before the water, so it shows in the reflection
      drawLake(sky, L, N, gray, sunAt, moonAt, dt, T);
      if (shown > 0) { // thin the painted sky and sea out, and let the world through
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = `rgba(0,0,0,${shown.toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    if (!paint || shown > 0) sailboat(shade, unit, L, N, gray);

    // now and then, pelicans gliding low over the water in daylight
    if (!flock) {
      flockT -= dt;
      if (flockT <= 0 && L > 0.35 && wx.storm < 0.4 && !reduce) {
        const dir = Math.random() < 0.5 ? 1 : -1;
        flock = { x: dir > 0 ? -0.08 : 1.08, y: rand(0.56, 0.7), dir, v: rand(0.02, 0.032), n: 3 + Math.floor(Math.random() * 3), ph: Math.random() * TAU };
      }
    } else {
      flock.x += flock.dir * flock.v * dt;
      const w = unit * 0.011;
      ctx.strokeStyle = rgba(shade(0.8)); ctx.lineWidth = Math.max(1.2, unit * 0.0022); ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < flock.n; k++) {
        const flap = Math.max(0, Math.sin(T * 5 + k * 0.6)) * (Math.sin(T * 0.8 + flock.ph) > 0.6 ? 1 : 0); // mostly gliding
        bird((flock.x - flock.dir * k * 0.022) * W, (flock.y + k * 0.009) * H + Math.sin(T * 0.6 + k) * 2, w, flap);
      }
      ctx.stroke();
      if (flock.x < -0.2 || flock.x > 1.2) { flock = null; flockT = rand(25, 70); }
    }

    // surf: breakers rolling in to the sand, bigger when the wind is up
    // (painted ones, that is: the world's sea breaks on the sand by itself)
    const surf = 0.3 + 0.7 * smooth(0.1, 0.9, wx.wind);
    const foam = mix([255, 255, 255], sky[1], 0.2);
    ctx.lineCap = 'round';
    for (let k = 0; k < 3 && shown < 1; k++) {
      const p = ((reduce ? 0.3 : T * (0.06 + wx.wind * 0.05)) + k / 3) % 1; // 0 far out, 1 on the sand
      ctx.strokeStyle = rgba(foam, Math.sin(p * Math.PI) * surf * (0.3 + 0.4 * L + 0.15 * N) * (1 - shown));
      ctx.lineWidth = (0.8 + surf * 2.2) * (0.5 + p);
      ctx.beginPath();
      let on = false;
      for (let x = -step; x <= W + step; x += step) {
        const u = x / W, y = (shoreY(u) - (1 - p) * 0.032) * H + Math.sin(u * 37 + k * 2.1 + T * 0.4) * 1.3 * surf;
        const breaking = Math.sin(u * 23 + k * 5.3 + T * 0.13) + Math.sin(u * 51 - k * 2.7 - T * 0.21) > 0.9 - surf * 1.6; // foam comes in runs
        if (breaking) { if (on) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
        on = breaking;
      }
      ctx.stroke();
    }

    // the sand, darker and shinier where the last wave just ran up it
    const sand = mix(shade(0.86), [222, 199, 152], 0.62 * L * (1 - gray * 0.4));
    ctx.fillStyle = rgba(sand);
    ctx.beginPath(); ctx.moveTo(-step, H);
    for (let x = -step; x <= W + step; x += step) ctx.lineTo(x, shoreY(x / W) * H);
    ctx.lineTo(W + step, H); ctx.closePath(); ctx.fill();
    const wash = reduce ? 0.5 : 0.5 + 0.5 * Math.sin(T * 0.9);
    const wg = ctx.createLinearGradient(0, SHORE * H, 0, (SHORE + 0.012) * H);
    wg.addColorStop(0, rgba(mix(sand, sky[1], 0.5), 0.55)); wg.addColorStop(1, rgba(mix(sand, sky[1], 0.5), 0));
    ctx.fillStyle = wg; ctx.fillRect(0, SHORE * H - 6, W, 0.012 * H + 6);
    ctx.strokeStyle = rgba(foam, (0.15 + 0.3 * L) * (0.5 + 0.5 * surf)); ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = -step; x <= W + step; x += step) ctx.lineTo(x, shoreY(x / W) * H + wash * 3);
    ctx.stroke();

    // the dune: sea grape in lumps, sea oats leaning with the wind
    const green = mix(shade(0.9), [58, 90, 52], 0.55 * L * (1 - gray * 0.4));
    ctx.fillStyle = rgba(mix(green, shade(0.95), 0.35)); // a darker row of bushes behind the first
    ctx.beginPath();
    for (const l of dune.lumps) if (l.back) { const r = l.r * H * 0.6, x = l.u * W, y = duneY(l.u) * H - r * 0.1; ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
    ctx.fill();
    ctx.fillStyle = rgba(green);
    ctx.beginPath(); ctx.moveTo(-step, H);
    for (let x = -step; x <= W + step; x += step) ctx.lineTo(x, duneY(x / W) * H);
    ctx.lineTo(W + step, H); ctx.closePath();
    for (const l of dune.lumps) if (!l.back) { const r = l.r * H * 0.7, x = l.u * W, y = duneY(l.u) * H + r * 0.35; ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
    ctx.fill();
    ctx.strokeStyle = rgba(mix(green, sand, 0.35)); ctx.lineWidth = Math.max(1, unit * 0.0016);
    ctx.beginPath();
    for (const g of dune.tufts) {
      const x = g.u * W, y = duneY(g.u) * H - g.h * H * 0.2, h = g.h * H, sw = bend * 0.5 + (reduce ? 0 : Math.sin(T * 1.4 + g.ph) * 0.12);
      for (let b = -1; b <= 1; b++) {
        const tx = x + b * h * 0.35 + sw * h * 0.6, ty = y - h * (1 - Math.abs(b) * 0.2);
        ctx.moveTo(x + b * 1.5, y); ctx.quadraticCurveTo(x + b * h * 0.1, y - h * 0.6, tx, ty);
      }
    }
    ctx.stroke();

    // and the palms
    const feathers = new Path2D();
    ctx.fillStyle = ctx.strokeStyle = rgba(shade(0.93));
    ctx.beginPath();
    for (const p of palmsUp) palm(p.u * W, p.base * H, p.h * H, p.lean * Math.min(p.h * H, unit * 0.6), unit, bend, true, T + p.ph, feathers);
    ctx.fill();
    ctx.lineWidth = Math.max(1, unit * 0.0024); ctx.lineCap = 'round';
    ctx.stroke(feathers);

    // fireflies after dusk, only when it's dry, over the dune rather than the open water
    const ff = smooth(0.35, 0.85, N) * (1 - smooth(0.02, 0.25, wx.rain));
    if (ff > 0.01) {
      for (const f of flies) {
        if (!reduce) {
          f.a += (Math.random() - 0.5) * dt * 2.5;
          f.x += Math.cos(f.a) * f.sp * dt; f.y += Math.sin(f.a) * f.sp * dt * 0.5;
          if (f.x < 0 || f.x > 1) { f.a = Math.PI - f.a; f.x = clamp(f.x, 0, 1); }
          if (f.y < 0.8 || f.y > 0.985) { f.a = -f.a; f.y = clamp(f.y, 0.8, 0.985); }
        }
        const a = ff * Math.pow(Math.max(0, Math.sin(T * f.f + f.ph)), 3);
        if (a < 0.02) continue;
        ctx.globalAlpha = a;
        ctx.drawImage(flySprite, f.x * W - 12, (0.9 + (f.y - 0.8) * 0.5) * H - 12, 24, 24);
      }
      ctx.globalAlpha = 1;
    }

    // rain (the world brings its own, so this goes as the painted sky does)
    const nDrops = paint ? Math.floor(drops.length * wx.rain * (reduce ? 0.5 : 1)) : 0;
    if (nDrops > 0) {
      ctx.globalAlpha = 1 - shown;
      ctx.fillStyle = rgba(mix(sky[2], [128, 136, 150], 0.5), 0.1 * wx.rain);
      ctx.fillRect(0, 0, W, H);
      const slant = 0.1 + wx.wind * 0.28, sp = reduce ? 0.35 : 1, stretch = 1 + wx.storm * 0.5;
      const rc = mix([215, 228, 242], [165, 180, 210], N);
      const rA = 0.2 + 0.25 * wx.rain + fl * 0.3;
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let i = 0; i < nDrops; i++) {
          const d = drops[i];
          if ((d.z > 0.7) !== (pass === 1)) continue;
          d.y += d.v * dt * sp; d.x += d.v * slant * dt * sp;
          const len = d.len * stretch;
          if (d.y - len > H) { d.y = -Math.random() * 60; d.x = Math.random() * (W + H * slant) - H * slant; }
          ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - len * slant, d.y - len);
        }
        ctx.strokeStyle = rgba(rc, pass ? rA : rA * 0.6);
        ctx.lineWidth = pass ? 1.3 : 0.8;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    applyTheme(h, sky, L, light, dt);
  }

  /* ---------- sizing + loop ---------- */
  function resize() {
    const w = canvas.clientWidth, hh = canvas.clientHeight;
    if (!w || !hh) return;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = w; H = hh;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.imageSmoothingQuality = 'high'; // the cloud layer is drawn small and scaled up
    sizeCloudGL();
    if (world) world.resize();
    if (!refl) { refl = document.createElement('canvas'); reflCtx = refl.getContext('2d'); }
    refl.width = canvas.width; refl.height = Math.ceil(H * (1 - WATER) * DPR);
    buildMoon(); buildDrops();
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(resize).observe(canvas);
    new ResizeObserver(measure).observe(document.body);
  }
  addEventListener('resize', () => { resize(); measure(); });
  addEventListener('load', measure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  resize(); measure();

  let hour = targetHour(), last = performance.now(), T = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const ms = now - last;
    let dt = ms / 1000;
    // the world is drawn 30 times a second, which is plenty for it; the painting ~38 on phones, to save battery
    if (dt < (worldLive ? 0.031 : coarse ? 0.026 : 0)) return;
    last = now; dt = Math.min(dt, 0.05); T += dt;
    hour += (targetHour() - hour) * (1 - Math.exp(-dt * (reduce ? 12 : 5)));
    stepWeather(dt);
    stepLightning(dt);
    if (W && H) render(hour, dt, T, now, ms);
    updateHud(hour);
  }
  requestAnimationFrame(frame);
})();
