import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { generateWorld, colliders as getColliders, dayClock, DAY_MS, TIME_PRESETS } from './worldgen.js';

// Render scale vs. the screen: 1 = crisp, lower = chunkier pixels.
const RENDER_SCALE = Math.min(window.devicePixelRatio || 1, 1.5);

// ---------- materials ----------
const matCache = new Map();
export function toon(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02 }));
  return matCache.get(color);
}
// Things that light up at night: emissive materials and point lights, scaled by the day/night cycle.
const GLOWS = [];
const glowCache = new Map();
function glow(color) {
  if (!glowCache.has(color)) {
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.5 });
    glowCache.set(color, m); GLOWS.push({ m, k: 1.6 });
  }
  return glowCache.get(color);
}
const NIGHT_LIGHTS = [];
function nightLight(g, x, y, z, base, distance, color = 0xffc77a) {
  const l = new THREE.PointLight(color, 0, distance, 1.6);
  l.position.set(x, y, z);
  const entry = { l, base, on: true };
  g.add(l); NIGHT_LIGHTS.push(entry);
  (g.userData.lights ||= []).push(entry);
  return l;
}
// A glow material owned by one object, so it can be switched off on its own (lamps).
function ownGlow(g, color) {
  const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.5 });
  const entry = { m, k: 1.6, on: true };
  GLOWS.push(entry); (g.userData.glows ||= []).push(entry);
  return m;
}

// ---------- TV: an animated pixel-art "show" drawn on a tiny canvas ----------
const tvCanvas = document.createElement('canvas'); tvCanvas.width = 32; tvCanvas.height = 18;
const tvCtx = tvCanvas.getContext('2d');
const tvTex = new THREE.CanvasTexture(tvCanvas);
tvTex.magFilter = tvTex.minFilter = THREE.NearestFilter; tvTex.colorSpace = THREE.SRGBColorSpace;
let tvFrame = 0;
function drawTv() {
  tvFrame++;
  const f = tvFrame, c = tvCtx;
  const scene = Math.floor(f / 40) % 3;
  if (scene === 0) { // cartoon: a dog chasing a ball across a field
    c.fillStyle = '#7fd3ff'; c.fillRect(0, 0, 32, 12); c.fillStyle = '#5cbf4a'; c.fillRect(0, 12, 32, 6);
    c.fillStyle = '#ffe066'; c.fillRect(26, 2, 4, 4);
    const x = (f * 1.5) % 44 - 8; c.fillStyle = '#b5763c'; c.fillRect(x, 10, 6, 3); c.fillRect(x + 5, 8, 3, 3); c.fillRect(x, 13, 1, 2); c.fillRect(x + 4, 13, 1, 2);
    c.fillStyle = '#e63946'; c.fillRect(x + 10, 12 - Math.abs(Math.sin(f / 3)) * 4, 2, 2);
  } else if (scene === 1) { // nature doc: fish
    c.fillStyle = '#1d6fa3'; c.fillRect(0, 0, 32, 18);
    for (let i = 0; i < 4; i++) { const x = (f * (0.6 + i * 0.3) + i * 9) % 40 - 4, y = 3 + i * 4; c.fillStyle = ['#ff9f1c', '#ffbf69', '#cbf3f0', '#ff595e'][i]; c.fillRect(x, y, 4, 2); c.fillRect(x - 1, y - 1 + (f % 2), 1, 1); }
  } else { // news: colour bars + ticker
    ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * 4.6, 0, 4.6, 13); });
    c.fillStyle = '#111'; c.fillRect(0, 13, 32, 5); c.fillStyle = '#fff'; for (let i = 0; i < 6; i++) c.fillRect((i * 7 - f) % 36 + 2, 15, 4, 1);
  }
  tvTex.needsUpdate = true;
}
const glowBox = (w, h, d, color, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glow(color)); m.position.set(x, y, z); return m; };

// Building facade texture: a window grid, plus an emissive twin where some windows are lit at night.
let facade;
function facadeTextures() {
  if (facade) return facade;
  const mk = (lit) => {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d');
    x.fillStyle = lit ? '#000' : '#fff'; x.fillRect(0, 0, 32, 32);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      x.fillStyle = lit ? ((i * 7 + j * 3) % 5 < 2 ? '#fff' : '#000') : '#2b3445';
      x.fillRect(i * 8 + 2, j * 8 + 2, 4, 5);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter;
    if (!lit) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return (facade = { map: mk(false), emissive: mk(true) });
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// see-through things (water, glass) don't cast shadows
const shadowify = (obj) => obj.traverse((o) => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; } });
const box = (w, h, d, color, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), toon(color));
  m.position.set(x, y, z);
  return m;
};

// ---------- post-processing (pixel upscale + vision filters) ----------
const postFrag = /* glsl */ `
uniform sampler2D tDiffuse; uniform int mode; uniform float time; uniform vec2 res;
varying vec2 vUv;
vec3 tex(vec2 uv) { return texture2D(tDiffuse, uv).rgb; }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec2 uv = vUv; vec2 px = 1.0 / res;
  vec3 c = tex(uv);
  if (mode == 1) { // dog: dichromat (blue/yellow) + slight blur
    c = (c + tex(uv + vec2(px.x, 0.)) + tex(uv - vec2(px.x, 0.)) + tex(uv + vec2(0., px.y)) + tex(uv - vec2(0., px.y))) / 5.0;
    float y = (c.r + c.g) * 0.5; c = vec3(y, y, c.b);
  } else if (mode == 2) { // cat: brighter shadows, soft focus away from center
    float d = distance(uv, vec2(.5));
    vec3 b = (tex(uv + vec2(2.*px.x, 0.)) + tex(uv - vec2(2.*px.x, 0.)) + tex(uv + vec2(0., 2.*px.y)) + tex(uv - vec2(0., 2.*px.y))) / 4.0;
    c = mix(c, b, smoothstep(.2, .5, d)); c = pow(c, vec3(.6)) * vec3(.9, 1., .95);
  } else if (mode == 3) { // bee: ultraviolet; saturated things (flowers) glow
    float l = lum(c); float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    vec3 uvTint = vec3(.55, .25, 1.) * (l + .15);
    c = mix(uvTint, vec3(1., .95, .4) * 1.4, smoothstep(.35, .6, sat));
  } else if (mode == 4) { // bird: fisheye + oversaturated
    vec2 p = uv * 2. - 1.; float r = length(p);
    p *= mix(1., .55 + .45 * r, .8) ; c = tex(clamp(p * .5 + .5, 0., 1.));
    float l = lum(c); c = clamp(mix(vec3(l), c, 1.9), 0., 1.);
  } else if (mode == 5) { // bat: darkness + sonar ping reveals edges
    float gx = lum(tex(uv + vec2(px.x, 0.))) - lum(tex(uv - vec2(px.x, 0.)));
    float gy = lum(tex(uv + vec2(0., px.y))) - lum(tex(uv - vec2(0., px.y)));
    float e = smoothstep(.05, .2, length(vec2(gx, gy)));
    float ping = fract(time / 2.2) * 1.2; float d = distance(uv * vec2(res.x / res.y, 1.), vec2(.5 * res.x / res.y, .5));
    float wave = smoothstep(.12, 0., abs(d - ping)) ;
    c = vec3(.02, .02, .05) + vec3(.6, .8, 1.) * e * (.08 + wave * 1.4);
  }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createWorld(container, layoutId) {
  const layout = generateWorld(layoutId);
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2b2d42);

  const hemi = new THREE.HemisphereLight(0xfff6e8, 0x8a7a66, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
  sun.position.set(8, 18, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.045; // kills shadow acne (speckles) on flat tops
  scene.add(sun);

  // ground outside the house, then per-room floors (+ optional checker tiles)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), toon(layout.ground));
  ground.rotation.x = -Math.PI / 2;
  ground.name = 'ground';
  ground.receiveShadow = true;
  scene.add(ground);
  layout.rooms.forEach((r, i) => {
    const y = 0.01 + i * 0.001; // later rooms (e.g. a bathroom inside a loft) draw on top
    const f = new THREE.Mesh(new THREE.PlaneGeometry(r.x2 - r.x1, r.z2 - r.z1), toon(r.floor));
    f.rotation.x = -Math.PI / 2;
    f.position.set((r.x1 + r.x2) / 2, y, (r.z1 + r.z2) / 2);
    f.receiveShadow = true;
    scene.add(f);
    if (!r.tiles) return;
    for (let x = r.x1; x < r.x2; x++) for (let z = r.z1; z < r.z2; z++) {
      if ((Math.floor(x) + Math.floor(z)) % 2 === 0) continue;
      const t = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(1, r.x2 - x), Math.min(1, r.z2 - z)), toon(r.tiles));
      t.rotation.x = -Math.PI / 2;
      t.position.set(x + Math.min(1, r.x2 - x) / 2, y + 0.002, z + Math.min(1, r.z2 - z) / 2);
      t.receiveShadow = true;
      scene.add(t);
    }
  });

  // props + furniture
  const props = layout.items;
  const interactables = [];
  let lastTvDraw = 0;
  for (const p of props) {
    const g = buildProp(p);
    g.position.set(p.x, 0, p.z);
    if (p.kind === 'tv' || p.kind === 'lamp' || p.kind === 'nightstand') interactables.push({ id: interactables.length, item: p, group: g, on: p.kind !== 'tv', type: 'switch' });
    if (p.kind === 'feeder') interactables.push({ id: interactables.length, item: { ...p, w: 0.6, d: 0.6 }, group: g, type: 'feeder' });
    const seats = seatsFor(p);
    if (seats) {
      const yaw = g.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
      interactables.push({ id: interactables.length, item: p, group: g, type: 'seat', seats: seats.map((st) => ({
        x: p.x + st.x * c + st.z * s, z: p.z - st.x * s + st.z * c, y: st.y, rotY: yaw + st.yaw, pose: st.pose,
      })) });
    }
    if (p.kind !== 'rug') shadowify(g);
    scene.add(g);
  }
  // the pool blocks pets (worker uses every solid) but players can swim in it
  const colliders = getColliders(props).filter((c) => !c.swim);
  const swimZones = props.filter((p) => p.swim);

  // themed scenery outside the house (no collision; you can't reach it)
  for (const d of layout.decor) {
    const g = buildProp(d);
    g.position.set(d.x, d.y ?? 0, d.z);
    if (Math.hypot(d.x, d.z) < 22) shadowify(g);
    scene.add(g);
  }
  ground.position.y = layout.groundY ?? 0;

  // a warm ceiling light per indoor room, on at night
  for (const r of layout.rooms) {
    if (r.outdoor) continue;
    const g = new THREE.Group();
    nightLight(g, (r.x1 + r.x2) / 2, 2.6, (r.z1 + r.z2) / 2, 7, Math.max(r.x2 - r.x1, r.z2 - r.z1) * 0.85, 0xffd9a0);
    scene.add(g);
  }

  // sky, fog, moon
  const daySky = new THREE.Color(layout.sky ?? 0x9fd4ff), nightSky = new THREE.Color(0x0a1028), duskSky = new THREE.Color(0xff9566);
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog(0x000000, 100, 200); // near/far are set per frame from the camera distance + weather
  const moon = new THREE.DirectionalLight(0x8fa8ff, 0);
  moon.position.set(-8, 16, -4);
  scene.add(moon);
  const sunWarm = new THREE.Color(0xffa560), sunNoon = new THREE.Color(0xfff1dc);
  let timeOverride = null;
  const tmp = new THREE.Color(), overcast = new THREE.Color(0x8b939e), white = new THREE.Color(0xffffff), dim = new THREE.Color();

  // ---------- weather ----------
  const WEATHER = {
    clear: { cloud: 0, fog: 1, rain: 0, snow: 0, storm: 0 },
    cloudy: { cloud: 0.6, fog: 0.85, rain: 0, snow: 0, storm: 0 },
    rain: { cloud: 0.75, fog: 0.6, rain: 1, snow: 0, storm: 0 },
    storm: { cloud: 0.92, fog: 0.5, rain: 1.6, snow: 0, storm: 1 },
    snow: { cloud: 0.55, fog: 0.55, rain: 0, snow: 1, storm: 0 },
    fog: { cloud: 0.5, fog: 0.22, rain: 0, snow: 0, storm: 0 },
  };
  let weather = WEATHER.clear;
  const wx = { cloud: 0, fog: 1 }; // eased values so switching weather fades
  const indoor = layout.rooms.filter((r) => !r.outdoor);
  const isIndoor = (x, z) => indoor.some((r) => x > r.x1 - 0.2 && x < r.x2 + 0.2 && z > r.z1 - 0.2 && z < r.z2 + 0.2);
  const PRECIP_N = 2200, AREA = 26, TOP = 16, BOTTOM = -30;
  const drops = new Float32Array(PRECIP_N * 3), dropSeed = new Float32Array(PRECIP_N);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PRECIP_N * 6), 3));
  const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xb8d8ff, transparent: true, opacity: 0.5 }));
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PRECIP_N * 3), 3));
  const snowPts = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.9 }));
  rainLines.frustumCulled = snowPts.frustumCulled = false;
  scene.add(rainLines, snowPts);
  function respawnDrop(i, anyHeight) {
    let x, z, n = 0;
    do { x = camTarget.x + (Math.random() - 0.5) * AREA * 2; z = camTarget.z + (Math.random() - 0.5) * AREA * 2; } while (isIndoor(x, z) && ++n < 8);
    if (isIndoor(x, z)) x += AREA * 3; // give up: park it off-screen
    drops[i * 3] = x; drops[i * 3 + 1] = anyHeight ? BOTTOM + Math.random() * (TOP - BOTTOM) : TOP; drops[i * 3 + 2] = z;
    dropSeed[i] = Math.random() * 6.28;
  }
  let flash = 0, nextBolt = 3, seeded = false;
  function updateWeather(dt, t) {
    if (!seeded) { for (let i = 0; i < PRECIP_N; i++) respawnDrop(i, true); seeded = true; } // camTarget exists by now
    wx.cloud += (weather.cloud - wx.cloud) * Math.min(1, dt * 1.5);
    wx.fog += (weather.fog - wx.fog) * Math.min(1, dt * 1.5);
    const rainN = Math.floor(PRECIP_N * Math.min(1, weather.rain * 0.6)), snowN = weather.snow ? PRECIP_N : 0;
    rainLines.visible = rainN > 0; snowPts.visible = snowN > 0;
    const rp = rainGeo.attributes.position.array, sp = snowGeo.attributes.position.array;
    const fall = weather.snow ? 1.4 : 16 * (0.8 + weather.rain * 0.3), wind = weather.storm ? 3 : 1;
    const n = Math.max(rainN, snowN);
    for (let i = 0; i < n; i++) {
      drops[i * 3 + 1] -= fall * dt;
      if (weather.snow) { drops[i * 3] += Math.sin(t * 1.3 + dropSeed[i]) * dt * 0.5; drops[i * 3 + 2] += Math.cos(t + dropSeed[i]) * dt * 0.3; }
      else drops[i * 3] -= wind * dt;
      const x = drops[i * 3], y = drops[i * 3 + 1], z = drops[i * 3 + 2];
      if (y < BOTTOM || (y < 3 && y > -0.5 && isIndoor(x, z)) || Math.abs(x - camTarget.x) > AREA * 1.2) respawnDrop(i, false);
      const nx = drops[i * 3], ny = drops[i * 3 + 1], nz = drops[i * 3 + 2];
      if (i < rainN) {
        rp[i * 6] = nx; rp[i * 6 + 1] = ny; rp[i * 6 + 2] = nz;
        rp[i * 6 + 3] = nx + wind * 0.03; rp[i * 6 + 4] = ny + 0.55; rp[i * 6 + 5] = nz;
      }
      if (i < snowN) { sp[i * 3] = nx; sp[i * 3 + 1] = ny; sp[i * 3 + 2] = nz; }
    }
    rainGeo.setDrawRange(0, rainN * 2); snowGeo.setDrawRange(0, snowN);
    rainGeo.attributes.position.needsUpdate = snowGeo.attributes.position.needsUpdate = true;
    nextBolt -= dt; flash = Math.max(0, flash - dt * 4);
    if (weather.storm && nextBolt < 0) { flash = 1; nextBolt = 3 + Math.random() * 7; }
  }

  function updateSky() {
    const c = dayClock(timeOverride === null ? Date.now() : timeOverride * DAY_MS);
    const day = smooth(-0.12, 0.3, c.elevation), night = 1 - day;
    const dusk = Math.exp(-(((c.elevation - 0.03) / 0.16) ** 2)) * (1 - wx.cloud);
    const gloom = Math.max(night, wx.cloud * 0.6); // lamps come on on dark rainy days too
    tmp.copy(nightSky).lerp(daySky, day).lerp(duskSky, dusk * 0.5);
    dim.copy(overcast).multiplyScalar(0.25 + 0.75 * day);
    tmp.lerp(dim, wx.cloud * 0.8);
    if (flash > 0) tmp.lerp(white, flash * 0.6);
    scene.background.copy(tmp); scene.fog.color.copy(tmp);
    const zf = Math.max(1, viewHalf / 6); // zoomed out → push the haze back so the whole city shows
    scene.fog.near = CAM_DIST + 22 * wx.fog * zf; scene.fog.far = CAM_DIST + (12 + 70 * wx.fog) * zf + (zf > 1 ? 120 : 0);
    const a = (c.t - 0.25) * Math.PI * 2;
    sun.position.set(Math.cos(a) * 18, Math.max(0.12, Math.sin(a)) * 20, 9);
    sun.intensity = 2.6 * day * (1 - 0.85 * wx.cloud);
    sun.color.copy(sunWarm).lerp(sunNoon, smooth(0.05, 0.45, c.elevation));
    hemi.intensity = (0.15 + 0.95 * day) * (1 - 0.3 * wx.cloud) + flash * 2.5;
    moon.intensity = 0.45 * night * (1 - 0.7 * wx.cloud);
    const lit = smooth(0.25, 0.75, gloom);
    for (const e of NIGHT_LIGHTS) e.l.intensity = e.on ? e.base * lit : 0;
    for (const e of GLOWS) e.m.emissiveIntensity = e.on === false ? 0 : e.k * lit;
    return c;
  }


  // camera
  // Orthographic, so distance doesn't change the picture: the camera sits far back along the same angle
  // so tall buildings never cross its near plane (that was the "clipping").
  const CAM_OFFSET = new THREE.Vector3(10, 13, 10).multiplyScalar(6);
  const CAM_DIST = CAM_OFFSET.length();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, CAM_DIST + 600);
  let viewHalf = 6;
  const camTarget = new THREE.Vector3();

  // render targets
  const rt = new THREE.WebGLRenderTarget(16, 16, { samples: 4, type: THREE.HalfFloatType });
  const postMat = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: rt.texture }, mode: { value: 0 }, time: { value: 0 }, res: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: postFrag,
    depthTest: false, depthWrite: false,
  });
  const postScene = new THREE.Scene();
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.style.position = 'fixed';
  labelRenderer.domElement.style.inset = '0';
  labelRenderer.domElement.style.pointerEvents = 'none';
  document.getElementById('labels').appendChild(labelRenderer.domElement);

  function resize() {
    const w = window.innerWidth, h = window.innerHeight, aspect = w / h;
    renderer.setSize(w, h, false);
    labelRenderer.setSize(w, h);
    const rw = Math.round(w * RENDER_SCALE), rh = Math.round(h * RENDER_SCALE);
    rt.setSize(rw, rh);
    postMat.uniforms.res.value.set(rw, rh);
    camera.left = -viewHalf * aspect; camera.right = viewHalf * aspect;
    camera.top = viewHalf; camera.bottom = -viewHalf;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  const clock = new THREE.Clock();
  let lastRenderS = 0;
  return {
    scene, camera, renderer, colliders, props, ground, layout, half: layout.half,
    inWater: (x, z) => swimZones.some((p) => Math.abs(x - p.x) < p.w / 2 - 0.15 && Math.abs(z - p.z) < p.d / 2 - 0.15),
    setView(half) { viewHalf = half; resize(); },
    zoom(factor) { viewHalf = Math.min(140, Math.max(3.5, viewHalf * factor)); resize(); return viewHalf; },
    setVision(mode) { postMat.uniforms.mode.value = mode; },
    // time: a preset name ('sunset'…), a 0..1 fraction of the day, or null/'live' for the shared 2-minute cycle
    setTime(t) { timeOverride = t in TIME_PRESETS ? TIME_PRESETS[t] : (t === null || t === 'live' || isNaN(parseFloat(t))) ? null : parseFloat(t); },
    setWeather(name) { weather = WEATHER[name] || WEATHER.clear; },
    interactables,
    // nearest switchable thing within reach of (x, z), with the label to show
    // isTaken(seat) → true when someone already sits/lies there (one person per seat)
    nearestInteractable(x, z, { reach = 1.3, isTaken = () => false } = {}) {
      let best = null, bd = reach;
      for (const it of interactables) {
        const { item } = it, hw = (item.w ?? 0.5) / 2, hd = (item.d ?? 0.5) / 2;
        const dx = Math.max(0, Math.abs(x - item.x) - hw), dz = Math.max(0, Math.abs(z - item.z) - hd), d = Math.hypot(dx, dz);
        if (d < bd) { bd = d; best = it; }
      }
      if (!best) return null;
      if (best.type === 'feeder') return { ...best, species: best.item.species, label: FEEDER_LABEL[best.item.species] };
      if (best.type === 'seat') {
        const free = best.seats.filter((st) => !isTaken(st));
        if (!free.length) return { ...best, type: 'full', label: `${SEAT_LABEL[best.item.kind]} (taken)` };
        const seat = free.reduce((a, b) => (Math.hypot(a.x - x, a.z - z) <= Math.hypot(b.x - x, b.z - z) ? a : b));
        return { ...best, seat, label: SEAT_LABEL[best.item.kind] };
      }
      const name = best.item.kind === 'tv' ? 'TV' : 'lamp';
      return { ...best, label: `${best.on ? 'turn off' : 'turn on'} ${name}` };
    },
    // toggle (or set) an interactable; returns new state. Multiplayer will broadcast this.
    setInteract(id, on) {
      const it = interactables[id];
      if (!it) return;
      it.on = on ?? !it.on;
      const { tv, lights = [], glows = [] } = it.group.userData;
      if (tv) { tv.on = it.on; tv.mat.emissiveIntensity = it.on ? 1.3 : 0; tv.light.intensity = it.on ? 3 : 0; }
      for (const e of lights) e.on = it.on;
      for (const e of glows) e.on = it.on;
      return it.on;
    }, // 0..1 fraction of the day, or null for the shared clock
    clock: () => dayClock(timeOverride === null ? Date.now() : timeOverride * DAY_MS),
    follow(x, z, smooth = 0.15) {
      camTarget.x += (x - camTarget.x) * smooth;
      camTarget.z += (z - camTarget.z) * smooth;
      camera.position.copy(camTarget).add(CAM_OFFSET);
      camera.lookAt(camTarget);
    },
    render() {
      postMat.uniforms.time.value = clock.getElapsedTime();
      const nowS = performance.now() / 1000, dtw = Math.min(0.05, nowS - (lastRenderS || nowS));
      lastRenderS = nowS;
      updateWeather(dtw, nowS);
      updateSky();
      const nowMs = performance.now();
      if (nowMs - lastTvDraw > 125 && interactables.some((i) => i.item.kind === 'tv' && i.on)) {
        lastTvDraw = nowMs;
        drawTv();
        for (const i of interactables) if (i.item.kind === 'tv' && i.on) i.group.userData.tv.light.intensity = 2.2 + Math.random() * 1.6; // flicker
      }
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCam);
      labelRenderer.render(scene, camera);
    },
    // ground point under a screen pixel (for admin "click to spawn")
    pick(clientX, clientY) {
      const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      // aim at the floor level (y = 0), not the ground mesh: in the highrise the street is 40 m below
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
      return hit ? { x: hit.x, z: hit.z } : null;
    },
  };
}

// collision lives in worldgen.js so the pet worker shares it
export { resolveMove } from './worldgen.js';

// ---------- furniture builders ----------
const WATER = new THREE.MeshStandardMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.72, roughness: 0.08, metalness: 0.1 });
const GLASS = new THREE.MeshStandardMaterial({ color: 0xa8d8f0, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.2, depthWrite: false });
const MIRROR = new THREE.MeshStandardMaterial({ color: 0xe8f4ff, roughness: 0.05, metalness: 0.85 });
const water = (w, h, d, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), WATER); m.position.set(x, y, z); m.receiveShadow = true; return m; };

// Tiny pixel drawings for the fridge (8x8, '.' = paper).
const ART = {
  heart: ['........', '.RR..RR.', 'RRRRRRRR', 'RRRRRRRR', '.RRRRRR.', '..RRRR..', '...RR...', '........'],
  cat: ['.K....K.', '.KK..KK.', '.KKKKKK.', '.KGKKGK.', '.KKKKKK.', '..KPPK..', '...KK...', '........'],
  sun: ['...Y....', '.Y.Y.Y..', '..YYY...', 'YYYYYYY.', '..YYY...', '.Y.Y.Y..', '...Y....', 'GGGGGGGG'],
  house: ['...RR...', '..RRRR..', '.RRRRRR.', '.WWWWWW.', '.WBWWBW.', '.WWDDWW.', '.WWDDWW.', 'GGGGGGGG'],
};
const ART_COLORS = { '.': '#fffdf5', R: '#e63946', K: '#3d3d3d', G: '#52b788', P: '#ff8fab', Y: '#ffb703', W: '#f1e3c6', B: '#4cc9f0', D: '#8d5a3b' };
const artCache = {};
function pixelArt(name) {
  if (artCache[name]) return artCache[name];
  const c = document.createElement('canvas'); c.width = c.height = 8;
  const ctx = c.getContext('2d');
  ART[name].forEach((row, y) => [...row].forEach((ch, x) => { ctx.fillStyle = ART_COLORS[ch]; ctx.fillRect(x, y, 1, 1); }));
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return (artCache[name] = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
}

const FLOWER_COLORS = [0xff4d6d, 0xffd23f, 0xb86bff, 0xffffff, 0xff8c42];
const cyl = (rt, rb, h, color, x = 0, y = 0, z = 0, seg = 16) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), toon(color));
  m.position.set(x, y, z);
  return m;
};
const ball = (r, color, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), toon(color));
  m.position.set(x, y, z);
  return m;
};
const FACE_ROT = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 };

// Where you can sit / lie, in the item's local space (front = +z). yaw is added to the item's facing.
function seatsFor(item) {
  const turned = item.face === 'e' || item.face === 'w';
  const w = turned ? item.d : item.w, d = turned ? item.w : item.d;
  switch (item.kind) {
    case 'couch': return [-w / 4, w / 4].map((x) => ({ x, y: 0.47, z: 0.08, yaw: 0, pose: 'sit' }));
    case 'armchair': return [{ x: 0, y: 0.47, z: 0.08, yaw: 0, pose: 'sit' }];
    case 'table': return [-0.45, 0.45].flatMap((x) => [{ x, y: 0.47, z: d / 2 + 0.25, yaw: Math.PI, pose: 'sit' }, { x, y: 0.47, z: -d / 2 - 0.25, yaw: 0, pose: 'sit' }]);
    case 'desk': return [{ x: 0, y: 0.48, z: 0.65, yaw: Math.PI, pose: 'sit' }];
    case 'toilet': return [{ x: 0, y: 0.42, z: 0.1, yaw: 0, pose: 'sit' }];
    case 'bed': return (w > 1.7 ? [-0.45, 0.45] : [0]).map((x) => ({ x, y: 0.62, z: d / 2 - 0.2, yaw: 0, pose: 'lie' }));
    case 'lounger': return [{ x: 0, y: 0.42, z: d / 2 - 0.15, yaw: 0, pose: 'lie' }];
  }
  return null;
}
const FEEDER_LABEL = { dog: 'refill dog bowl 🦴', cat: 'refill cat bowl 🐟', bird: 'fill bird feeder 🌻', bee: 'fill nectar dish 🍯', bat: 'hang fresh fruit 🍌' };
const SEAT_LABEL = { couch: 'sit on couch', armchair: 'sit in armchair', table: 'sit at table', desk: 'sit at desk', toilet: 'use toilet', bed: 'lie in bed', lounger: 'lie on lounger' };
function buildProp(item) {
  // Builders work in local space with the front facing +z; east/west items swap width and depth.
  const turned = item.face === 'e' || item.face === 'w';
  const p = turned ? { ...item, w: item.d, d: item.w } : item;
  const g = buildLocal(p);
  g.rotation.y += FACE_ROT[item.face] ?? 0;
  if (item.kind === 'tree' && item.s) g.scale.setScalar(item.s);
  return g;
}
function buildLocal(p) {
  const g = new THREE.Group();
  const add = (...a) => g.add(box(...a));
  const legs = (w, d, h, color, inset = 0.08, t = 0.06) => {
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(t, h, t, color, sx * (w / 2 - inset), h / 2, sz * (d / 2 - inset));
  };
  switch (p.kind) {
    case 'wall':
      add(p.w, 1.2, p.d, 0xf3ece0, 0, 0.6, 0);
      add(p.w + 0.02, 0.06, p.d + 0.02, 0x9c7656, 0, 1.23, 0);
      add(p.w + 0.03, 0.1, p.d + 0.03, 0xffffff, 0, 0.05, 0); // baseboard
      break;
    case 'fence':
      add(p.w, 0.08, p.d, 0xf7f7f2, 0, 0.75, 0);
      add(p.w, 0.08, p.d, 0xf7f7f2, 0, 0.35, 0);
      { const long = p.w > p.d, n = Math.floor(Math.max(p.w, p.d) / 0.6);
        for (let i = 0; i <= n; i++) { const o = -Math.max(p.w, p.d) / 2 + i * 0.6; add(0.1, 0.95, 0.1, 0xf7f7f2, long ? o : 0, 0.47, long ? 0 : o); } }
      break;
    case 'rug': add(p.w, 0.02, p.d, p.color, 0, 0.02, 0); add(p.w - 0.3, 0.022, p.d - 0.3, 0xf2e6c9, 0, 0.021, 0); add(p.w - 0.5, 0.024, p.d - 0.5, p.color, 0, 0.022, 0); break;
    case 'couch': {
      const cushion = new THREE.Color(p.color).offsetHSL(0, 0, 0.08).getHex();
      add(p.w, 0.42, p.d, p.color, 0, 0.25, 0);
      add(p.w, 0.5, 0.22, p.color, 0, 0.62, -p.d / 2 + 0.11); // backrest at the back (-z)
      add(0.22, 0.25, p.d, p.color, -p.w / 2 + 0.11, 0.55, 0);
      add(0.22, 0.25, p.d, p.color, p.w / 2 - 0.11, 0.55, 0);
      add(p.w / 2 - 0.3, 0.1, p.d - 0.3, cushion, -p.w / 4 + 0.05, 0.5, 0.05);
      add(p.w / 2 - 0.3, 0.1, p.d - 0.3, cushion, p.w / 4 - 0.05, 0.5, 0.05);
      add(0.35, 0.3, 0.12, 0xf2c14e, -p.w / 2 + 0.45, 0.65, -p.d / 2 + 0.3);
      break;
    }
    case 'armchair':
      add(p.w, 0.42, p.d, p.color, 0, 0.25, 0);
      add(p.w, 0.55, 0.2, p.color, 0, 0.6, -p.d / 2 + 0.1); // back
      add(0.18, 0.25, p.d, p.color, -p.w / 2 + 0.09, 0.55, 0); // arms
      add(0.18, 0.25, p.d, p.color, p.w / 2 - 0.09, 0.55, 0);
      add(p.w - 0.4, 0.08, p.d - 0.3, new THREE.Color(p.color).offsetHSL(0, 0, 0.08).getHex(), 0, 0.49, 0.05);
      break;
    case 'coffee_table': add(p.w, 0.05, p.d, 0x7a4f2a, 0, 0.42, 0); legs(p.w, p.d, 0.4, 0x5e3b1e); add(0.25, 0.06, 0.18, 0x3a6ea5, 0.2, 0.47, 0); break;
    case 'table':
      add(p.w, 0.05, p.d, 0xa0703f, 0, 0.75, 0); legs(p.w, p.d, 0.73, 0x7a4f2a);
      for (const sx of [-0.45, 0.45]) for (const sz of [-1, 1]) {
        add(0.42, 0.04, 0.42, 0x8a5a2b, sx, 0.45, sz * (p.d / 2 + 0.25)); legs(0.42, 0.42, 0.44, 0x6b4423, 0.04, 0.04);
        g.children.slice(-4).forEach((l) => { l.position.x += sx; l.position.z += sz * (p.d / 2 + 0.25); });
        add(0.42, 0.45, 0.04, 0x8a5a2b, sx, 0.68, sz * (p.d / 2 + 0.45));
      }
      g.add(cyl(0.12, 0.12, 0.02, 0xffffff, -0.45, 0.785, 0)); g.add(cyl(0.12, 0.12, 0.02, 0xffffff, 0.45, 0.785, 0));
      break;
    case 'tv':
      add(p.w, 0.5, p.d, 0x5e3b1e, 0, 0.25, 0);
      add(p.w - 0.5, 0.8, 0.06, 0x111111, 0, 0.95, 0);
      {
        const mat = new THREE.MeshStandardMaterial({ color: 0x0d1117, emissive: 0xffffff, emissiveMap: tvTex, emissiveIntensity: 0, roughness: 0.25 });
        const screen = new THREE.Mesh(new THREE.BoxGeometry(p.w - 0.58, 0.72, 0.02), mat); screen.position.set(0, 0.95, 0.035); g.add(screen);
        const light = new THREE.PointLight(0x9ec9ff, 0, 4.5, 1.6); light.position.set(0, 1, 0.8); g.add(light);
        g.userData.tv = { mat, light, on: false };
      }
      add(0.06, 0.06, 0.02, 0xff3b30, (p.w - 0.5) / 2 - 0.08, 0.6, 0.04); // standby LED
      break;
    case 'bookshelf': {
      // open-front shelf: back panel, sides, top, shelves, books facing +z
      add(p.w, 1.8, 0.05, 0x5a3a1c, 0, 0.9, -p.d / 2 + 0.025);
      add(0.05, 1.8, p.d, 0x6b4423, -p.w / 2 + 0.025, 0.9, 0); add(0.05, 1.8, p.d, 0x6b4423, p.w / 2 - 0.025, 0.9, 0);
      for (const y of [0.03, 0.6, 1.15, 1.78]) add(p.w, 0.04, p.d, 0x6b4423, 0, y, 0);
      const len = p.w - 0.15;
      for (let row = 0; row < 3; row++) for (let i = 0; i < Math.floor(len / 0.1); i++) {
        if ((i * 7 + row * 3) % 6 === 0) continue;
        const c = [0xa63d40, 0x3a6ea5, 0xe9b44c, 0x50a2a7, 0x9b5de5][(i + row) % 5];
        const h = 0.34 + ((i * 13) % 4) * 0.04;
        add(0.08, h, p.d - 0.12, c, -len / 2 + i * 0.1 + 0.05, [0.05, 0.62, 1.17][row] + h / 2, 0.02);
      }
      break;
    }
    case 'counter':
      add(p.w, 0.88, p.d, 0xf4f4f0, 0, 0.44, 0); add(p.w + 0.04, 0.05, p.d + 0.04, 0x4a4f5a, 0, 0.9, 0);
      if (p.w > p.d) { add(0.6, 0.02, 0.4, 0x9aa3ad, -0.8, 0.93, 0); g.add(cyl(0.12, 0.12, 0.15, 0xd94f4f, 1.0, 0.99, 0)); }
      break;
    case 'island': add(p.w, 0.88, p.d, 0x5f7f9f, 0, 0.44, 0); add(p.w + 0.1, 0.05, p.d + 0.1, 0xe6e2da, 0, 0.9, 0); g.add(ball(0.12, 0xe74c3c, 0.3, 1.0, 0)); g.add(ball(0.1, 0xf1c40f, 0.55, 0.98, 0.1)); break;
    case 'fridge': {
      add(p.w, 1.9, p.d, 0xdfe6ea, 0, 0.95, 0);
      add(p.w - 0.04, 0.02, 0.02, 0x9aa4aa, 0, 1.28, p.d / 2 + 0.005); // freezer/fridge door seam
      add(0.04, 0.4, 0.05, 0x8a9399, p.w / 2 - 0.1, 1.55, p.d / 2 + 0.03); // freezer handle
      add(0.04, 0.6, 0.05, 0x8a9399, p.w / 2 - 0.1, 0.85, p.d / 2 + 0.03); // fridge handle
      // pixel-art drawings held up by magnets
      [['heart', -0.15, 1.0], ['cat', 0.12, 0.65], ['sun', -0.18, 0.45], ['house', -0.1, 1.55]].forEach(([art, x, y], i) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), pixelArt(art));
        m.position.set(x, y, p.d / 2 + 0.011); m.rotation.z = (i % 2 ? 1 : -1) * 0.08; g.add(m);
        g.add(cyl(0.025, 0.025, 0.02, [0xe63946, 0x2a9d8f, 0xf4a261, 0x6a4c93][i], x, y + 0.11, p.d / 2 + 0.02, 10).rotateX(Math.PI / 2));
      });
      g.add(cyl(0.03, 0.03, 0.02, 0xffd166, 0.2, 1.15, p.d / 2 + 0.015, 10).rotateX(Math.PI / 2));
      g.add(cyl(0.03, 0.03, 0.02, 0x118ab2, 0.05, 0.3, p.d / 2 + 0.015, 10).rotateX(Math.PI / 2));
      break;
    }
    case 'bowl': g.add(cyl(0.2, 0.15, 0.1, p.color, 0, 0.05, 0)); g.add(cyl(0.17, 0.17, 0.02, p.color === 0x4fa3d9 ? 0x9fd8f5 : 0x8a5a2b, 0, 0.1, 0)); break;
    case 'feeder': // one station per species
      if (p.species === 'dog') { // red bowl of kibble + a bone
        g.add(cyl(0.22, 0.16, 0.11, 0xd94f4f, 0, 0.055, 0)); g.add(cyl(0.19, 0.19, 0.03, 0x8a5a2b, 0, 0.1, 0));
        add(0.28, 0.05, 0.06, 0xf4ecd8, 0.3, 0.03, 0.12); g.add(ball(0.04, 0xf4ecd8, 0.44, 0.04, 0.12)); g.add(ball(0.04, 0xf4ecd8, 0.16, 0.04, 0.12));
      } else if (p.species === 'cat') { // fish-print bowl on a little mat
        add(0.7, 0.01, 0.45, 0xf4a6c6, 0, 0.012, 0);
        g.add(cyl(0.16, 0.12, 0.08, 0x9b5de5, 0, 0.05, 0)); g.add(cyl(0.14, 0.14, 0.02, 0xf2a65a, 0, 0.085, 0));
        add(0.12, 0.04, 0.02, 0x4cc9f0, 0, 0.05, 0.155); // fish
      } else if (p.species === 'bird') { // hanging seed feeder on a pole
        g.add(cyl(0.03, 0.04, 1.4, 0x5c4a3a, 0, 0.7, 0, 8));
        g.add(cyl(0.22, 0.22, 0.04, 0x8a5a2b, 0, 1.12, 0, 12)); g.add(cyl(0.2, 0.2, 0.03, 0xe9c46a, 0, 1.15, 0, 12)); // seeds
        g.add(cyl(0.1, 0.1, 0.25, 0xcfefff, 0, 1.3, 0, 10));
        const roof = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.18, 6), toon(0xc0392b)); roof.position.y = 1.5; g.add(roof);
      } else if (p.species === 'bee') { // nectar dish with flowers + a honey pot
        g.add(cyl(0.03, 0.04, 0.8, 0x6b8f3a, 0, 0.4, 0, 8));
        g.add(cyl(0.2, 0.12, 0.06, 0xffd23f, 0, 0.83, 0, 12)); g.add(cyl(0.17, 0.17, 0.02, 0xffb703, 0, 0.86, 0, 12));
        for (let i = 0; i < 5; i++) g.add(ball(0.045, FLOWER_COLORS[i], Math.cos(i * 1.26) * 0.19, 0.9, Math.sin(i * 1.26) * 0.19));
        g.add(cyl(0.08, 0.1, 0.14, 0xd4a017, 0.3, 0.07, 0.1, 10)); add(0.1, 0.02, 0.1, 0xf4ecd8, 0.3, 0.15, 0.1);
      } else if (p.species === 'bat') { // fruit hanging from a hook
        g.add(cyl(0.03, 0.04, 1.9, 0x2b2d42, 0, 0.95, 0, 8)); add(0.45, 0.03, 0.03, 0x2b2d42, 0.2, 1.88, 0);
        g.add(cyl(0.005, 0.005, 0.3, 0x999999, 0.4, 1.73, 0, 4));
        g.add(ball(0.08, 0xff8c42, 0.4, 1.55, 0)); g.add(ball(0.07, 0x9b5de5, 0.36, 1.46, 0.05)); g.add(ball(0.07, 0xe63946, 0.45, 1.46, -0.04));
        const banana = cyl(0.03, 0.03, 0.22, 0xffe066, 0.5, 1.6, 0, 6); banana.rotation.z = 0.5; g.add(banana);
      }
      break;
    case 'bed':
      add(p.w, 0.35, p.d, 0x8a5a2b, 0, 0.18, 0);
      add(p.w - 0.1, 0.2, p.d - 0.1, p.color, 0, 0.45, 0);
      add(p.w - 0.06, 0.22, p.d * 0.6, 0x5577cc, 0, 0.47, p.d * 0.18);
      add(0.75, 0.14, 0.45, 0xffffff, -0.45, 0.62, -p.d / 2 + 0.4); add(0.75, 0.14, 0.45, 0xffffff, 0.45, 0.62, -p.d / 2 + 0.4);
      add(p.w, 0.9, 0.1, 0x6b4423, 0, 0.45, -p.d / 2);
      break;
    case 'nightstand': {
      add(p.w, 0.55, p.d, 0x7a4f2a, 0, 0.28, 0); g.add(cyl(0.06, 0.1, 0.25, 0x444444, 0, 0.68, 0));
      const shade = cyl(0.1, 0.16, 0.18, 0xffe08a, 0, 0.88, 0); shade.material = ownGlow(g, 0xffe08a); g.add(shade);
      nightLight(g, 0, 1.1, 0, 2.5, 4);
      break;
    }
    case 'dresser': add(p.w, 0.85, p.d, 0x7a4f2a, 0, 0.43, 0); for (const y of [0.2, 0.45, 0.7]) add(p.w - 0.1, 0.02, 0.01, 0x5e3b1e, 0, y, p.d / 2 + 0.005); break;
    case 'desk':
      add(p.w, 0.05, p.d, 0x5e3b1e, 0, 0.75, 0); legs(p.w, p.d, 0.73, 0x3f2814);
      add(0.6, 0.38, 0.04, 0x111111, 0, 1.05, -0.2); add(0.56, 0.34, 0.01, 0x66ffcc, 0, 1.05, -0.175);
      g.add(cyl(0.2, 0.2, 0.06, 0x333333, 0, 0.45, 0.65)); add(0.42, 0.5, 0.05, 0x333333, 0, 0.75, 0.85);
      break;
    case 'tub': { // hollow basin with water in it
      const t = 0.08, h = 0.55;
      add(p.w, 0.1, p.d, 0xffffff, 0, 0.05, 0);
      add(p.w, h, t, 0xffffff, 0, h / 2, -p.d / 2 + t / 2); add(p.w, h, t, 0xffffff, 0, h / 2, p.d / 2 - t / 2);
      add(t, h, p.d, 0xffffff, -p.w / 2 + t / 2, h / 2, 0); add(t, h, p.d, 0xffffff, p.w / 2 - t / 2, h / 2, 0);
      g.add(water(p.w - 2 * t, 0.36, p.d - 2 * t, 0, 0.28, 0));
      const long = p.d > p.w;
      add(0.05, 0.22, 0.05, 0xb8c2c8, long ? 0 : -p.w / 2 + 0.15, 0.62, long ? -p.d / 2 + 0.15 : 0); // faucet
      add(0.1, 0.1, 0.1, 0xffe066, long ? 0.1 : 0.3, 0.5, long ? 0.3 : 0.1); // rubber duck
      break;
    }
    case 'sink':
      add(p.w, 0.85, p.d, 0xffffff, 0, 0.43, 0);
      g.add(water(p.w - 0.25, 0.03, p.d - 0.35, 0, 0.84, 0.05));
      add(0.04, 0.15, 0.04, 0xb8c2c8, 0, 0.95, -p.d / 2 + 0.1);
      add(p.w * 0.8 + 0.06, 0.66, 0.03, 0x8a9399, 0, 1.35, -p.d / 2 + 0.015); // mirror frame
      { const m = new THREE.Mesh(new THREE.BoxGeometry(p.w * 0.8, 0.6, 0.02), MIRROR); m.position.set(0, 1.35, -p.d / 2 + 0.035); g.add(m); }
      break;
    case 'toilet': g.add(cyl(0.2, 0.16, 0.4, 0xffffff, 0, 0.2, 0.05)); add(0.42, 0.42, 0.18, 0xffffff, 0, 0.55, -0.22); break;
    case 'plant': g.add(cyl(0.18, 0.13, 0.35, 0xc0603a, 0, 0.18, 0)); g.add(ball(0.32, 0x3f9e4a, 0, 0.6, 0)); g.add(ball(0.22, 0x4fbf5a, 0.1, 0.8, 0.05)); break;
    case 'lamp': {
      g.add(cyl(0.15, 0.15, 0.03, 0x333333, 0, 0.02, 0)); g.add(cyl(0.025, 0.025, 1.4, 0x333333, 0, 0.7, 0));
      const shade = cyl(0.12, 0.22, 0.28, 0xfff1b8, 0, 1.45, 0); shade.material = ownGlow(g, 0xfff1b8); g.add(shade);
      nightLight(g, 0, 1.35, 0, 4, 6);
      break;
    }
    case 'tree':
      g.add(cyl(0.12, 0.18, 1.3, 0x7a4f2a, 0, 0.65, 0));
      g.add(ball(0.9, 0x3f8f3a, 0, 1.8, 0)); g.add(ball(0.65, 0x4fae4a, 0.35, 2.3, 0.2)); g.add(ball(0.55, 0x3a8a3a, -0.4, 2.15, -0.2));
      break;
    case 'doghouse':
      add(p.w, 0.8, p.d, 0xc0392b, 0, 0.4, 0);
      { const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, p.w * 0.78, 0.6, 4), toon(0x6d2a1f)); roof.position.y = 1.1; roof.rotation.y = Math.PI / 4; g.add(roof); }
      add(0.45, 0.55, 0.02, 0x1a1a1a, 0, 0.3, p.d / 2 + 0.01);
      break;
    case 'birdbath': g.add(cyl(0.08, 0.12, 0.7, 0xbbbbbb, 0, 0.35, 0)); g.add(cyl(0.4, 0.25, 0.12, 0xcccccc, 0, 0.75, 0)); { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 20), WATER); w.position.y = 0.81; g.add(w); } break;
    case 'fireplace':
      add(p.w, 1.1, p.d, 0x8d8d8d, 0, 0.55, 0); add(p.w + 0.2, 0.1, p.d + 0.1, 0x6b4423, 0, 1.15, 0);
      add(p.w * 0.55, 0.55, 0.05, 0x1a1a1a, 0, 0.35, p.d / 2 + 0.01);
      g.add(ball(0.14, 0xff7b00, -0.1, 0.18, p.d / 2 - 0.05)); g.add(ball(0.11, 0xffc300, 0.12, 0.16, p.d / 2 - 0.05));
      { const light = new THREE.PointLight(0xff8c3a, 3, 5); light.position.set(0, 0.5, p.d / 2 + 0.4); g.add(light); }
      break;
    case 'pond': g.add(cyl(p.radius + 0.15, p.radius + 0.2, 0.08, 0x8d8d8d, 0, 0.04, 0, 24)); { const w = new THREE.Mesh(new THREE.CylinderGeometry(p.radius, p.radius, 0.04, 28), WATER); w.position.y = 0.08; g.add(w); } g.add(ball(0.15, 0x2e7d32, 0.4, 0.1, 0.3)); break;
    case 'pool':
      add(p.w + 0.4, 0.12, 0.2, 0xe6e2da, 0, 0.06, -p.d / 2 - 0.1); add(p.w + 0.4, 0.12, 0.2, 0xe6e2da, 0, 0.06, p.d / 2 + 0.1);
      add(0.2, 0.12, p.d, 0xe6e2da, -p.w / 2 - 0.1, 0.06, 0); add(0.2, 0.12, p.d, 0xe6e2da, p.w / 2 + 0.1, 0.06, 0);
      add(p.w, 0.02, p.d, 0x1f8fbf, 0, 0.01, 0); // pool floor
      g.add(water(p.w, 0.1, p.d, 0, 0.06, 0));
      add(0.6, 0.03, 0.6, 0xffffff, p.w / 2 - 0.6, 0.15, -p.d / 2 + 0.6);
      break;
    case 'lounger': { // reclining pool chair: legs, slatted frame, flat cushion, tilted backrest (back toward -z)
      legs(p.w, p.d, 0.28, 0xd9d9d9, 0.06, 0.05);
      add(p.w, 0.05, p.d, 0xf4f4f4, 0, 0.3, 0);
      add(p.w - 0.08, 0.07, p.d * 0.62, 0x2a9d8f, 0, 0.36, p.d * 0.17);
      const back = new THREE.Group(); back.position.set(0, 0.33, -p.d / 2 + 0.62); back.rotation.x = 0.75;
      back.add(box(p.w, 0.05, 0.75, 0xf4f4f4, 0, 0, -0.375)); back.add(box(p.w - 0.08, 0.07, 0.7, 0x2a9d8f, 0, 0.05, -0.36));
      g.add(back);
      add(p.w - 0.2, 0.04, 0.22, 0xffffff, 0, 0.42, p.d / 2 - 0.2); // folded towel
      break;
    }
    case 'umbrella':
      g.add(cyl(0.22, 0.28, 0.08, 0x444444, 0, 0.04, 0));
      g.add(cyl(0.025, 0.025, 2.2, 0xdddddd, 0, 1.1, 0));
      for (let i = 0; i < 8; i++) { // striped canopy wedges
        const wedge = new THREE.Mesh(new THREE.ConeGeometry(1.1, 0.4, 2, 1, true, (i / 8) * Math.PI * 2, Math.PI / 4), toon(i % 2 ? 0xffffff : 0xe63946));
        wedge.material = wedge.material.clone(); wedge.material.side = THREE.DoubleSide;
        wedge.position.y = 2.15; g.add(wedge);
      }
      g.add(ball(0.06, 0xe63946, 0, 2.37, 0));
      break;
    case 'veggies':
      add(p.w, 0.12, p.d, 0x6b4423, 0, 0.06, 0);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) g.add(ball(0.13, (i + j) % 3 ? 0x4caf50 : 0xff7043, -p.w / 2 + 0.3 + j * (p.w - 0.6) / 6, 0.2, -p.d / 2 + 0.3 + i * (p.d - 0.6) / 3));
      break;
    // ---------- outdoor scenery ----------
    case 'river': { const r = new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.05, p.d), toon(0x2a6f9e)); r.position.y = 0.03; g.add(r); break; }
    case 'river_boat':
      add(4, 0.8, 1.4, 0xf4f1de, 0, 0.45, 0); add(2, 0.8, 1.2, 0xe63946, -0.4, 1.2, 0); add(0.3, 0.8, 0.3, 0x333333, 0.6, 1.8, 0);
      g.add(glowBox(0.15, 0.15, 0.15, 0xfff1c1, 1.9, 1, 0));
      break;
    case 'park': { // Central Park: lawn, paths, the Reservoir, the Lake, Bethesda-style fountain, lots of trees
      const rng = (() => { let a = p.seed || 1; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
      add(p.w, 0.06, p.d, 0x5c9e46, 0, 0.03, 0);
      add(p.w + 1.2, 0.5, 0.6, 0x7a6a55, 0, 0.25, p.d / 2 + 0.3); add(p.w + 1.2, 0.5, 0.6, 0x7a6a55, 0, 0.25, -p.d / 2 - 0.3); // stone walls
      add(0.6, 0.5, p.d, 0x7a6a55, p.w / 2 + 0.3, 0.25, 0); add(0.6, 0.5, p.d, 0x7a6a55, -p.w / 2 - 0.3, 0.25, 0);
      const water = (rx, rz, x, z) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.08, 40), toon(0x3d8fc4)); m.scale.set(rx, 1, rz); m.position.set(x, 0.08, z); g.add(m); };
      water(16, 11, 2, -p.d / 2 + 22); // the Reservoir
      water(10, 5, -12, 14); // the Lake
      add(p.w - 6, 0.07, 2, 0xd9c7a0, 0, 0.04, 26); add(2, 0.07, p.d - 6, 0xd9c7a0, 14, 0.04, 0); // paths
      add(2, 0.07, p.d * 0.6, 0xd9c7a0, -26, 0.04, -6); add(p.w * 0.5, 0.07, 2, 0xd9c7a0, -10, 0.04, -2);
      g.add(cyl(2.2, 2.4, 0.4, 0xc8b28a, -10, 0.2, 22, 20)); g.add(cyl(0.4, 0.6, 1.6, 0xc8b28a, -10, 0.8, 22, 10)); // fountain
      add(14, 0.08, 10, 0x7cc45a, 18, 0.05, 26); // Sheep Meadow
      // trees as two InstancedMeshes (hundreds of trees, two draw calls)
      const N = 260, trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.22, 1.4, 6), toon(0x6b4423), N);
      const crowns = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), toon(0x3f8f3a), N);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
      const inWater = (x, z) => ((x - 2) / 17) ** 2 + ((z + p.d / 2 - 22) / 12) ** 2 < 1 || ((x + 12) / 11) ** 2 + ((z - 14) / 6) ** 2 < 1;
      let n = 0;
      while (n < N) {
        const x = (rng() - 0.5) * (p.w - 3), z = (rng() - 0.5) * (p.d - 3);
        if (inWater(x, z) || (Math.abs(x - 18) < 8 && Math.abs(z - 26) < 6)) continue;
        const k = 0.8 + rng() * 0.9;
        trunks.setMatrixAt(n, m.compose(v.set(x, 0.7 * k, z), q, sc.set(k, k, k)));
        crowns.setMatrixAt(n, m.compose(v.set(x, 1.9 * k, z), q, sc.set(1.2 * k, 1.1 * k, 1.2 * k)));
        crowns.setColorAt(n, new THREE.Color().setHSL(0.27 + rng() * 0.08, 0.5, 0.32 + rng() * 0.12));
        n++;
      }
      g.add(trunks, crowns);
      break;
    }
    case 'empire': { // Empire State Building: stepped Art Deco tower, mast + spire, coloured crown lights
      const { map, emissive } = facadeTextures();
      const tier = (w, h, y) => {
        const mat = new THREE.MeshStandardMaterial({ color: 0xd8cfbf, map: map.clone(), emissive: 0xffd480, emissiveMap: emissive.clone(), emissiveIntensity: 0, roughness: 0.85 });
        mat.map.repeat.set(Math.round(w / 2), Math.round(h / 2.5)); mat.emissiveMap.repeat.copy(mat.map.repeat);
        GLOWS.push({ m: mat, k: 1.2 });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat); b.position.y = y + h / 2; g.add(b);
      };
      tier(12, 6, 0); tier(10, 8, 6); tier(7.5, 50, 14); tier(5.5, 6, 64); tier(4, 4, 70);
      g.add(cyl(1.2, 1.6, 5, 0xd8cfbf, 0, 76.5, 0, 12));
      g.add(glowBox(2.2, 2, 2.2, 0x4cc9f0, 0, 75, 0));
      g.add(cyl(0.12, 0.3, 9, 0xbbbbbb, 0, 83.5, 0, 8));
      g.add(glowBox(0.3, 0.3, 0.3, 0xff4d4d, 0, 88.2, 0));
      break;
    }
    case 'bridge': { // Brooklyn Bridge along x: stone towers with twin gothic arches, deck, cables, suspenders
      const L = p.w, deckY = 11, tx = L * 0.24, topY = 34;
      add(L + 16, 0.7, 7, 0x6d6257, 0, deckY, 0); // deck incl. approaches
      add(L + 16, 0.4, 0.3, 0x4a4038, 0, deckY + 0.5, 3.4); add(L + 16, 0.4, 0.3, 0x4a4038, 0, deckY + 0.5, -3.4);
      for (const x of [-tx, tx]) {
        add(4, topY, 9, 0xb89f7a, x, topY / 2, 0);
        for (const z of [-2.1, 2.1]) add(4.05, 9, 1.8, 0x2a2622, x, deckY + 5.2, z); // arches
        add(4.4, 1, 9.4, 0x9c8564, x, topY - 2, 0);
        add(4, 18, 9, 0xa28b67, x, -9, 0); // pier down into the river
      }
      for (const x of [-L / 2 - 6, L / 2 + 6]) add(8, deckY + 4, 10, 0x9c8564, x, (deckY + 4) / 2, 0); // anchorages
      const cableMat = new THREE.LineBasicMaterial({ color: 0x2b2b2b });
      const sag = (x0, y0, x1, y1, dip) => (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - dip * 4 * t * (1 - t)];
      const spans = [sag(-L / 2 - 6, deckY + 4, -tx, topY - 1, 3), sag(-tx, topY - 1, tx, topY - 1, 19), sag(tx, topY - 1, L / 2 + 6, deckY + 4, 3)];
      for (const z of [-3.2, 3.2]) {
        const pts = [], hangers = [];
        for (const f of spans) for (let i = 0; i <= 30; i++) {
          const [x, y] = f(i / 30); pts.push(new THREE.Vector3(x, y, z));
          if (i % 2 === 0 && y > deckY + 1) hangers.push(new THREE.Vector3(x, y, z), new THREE.Vector3(x, deckY + 0.4, z));
        }
        // diagonal stays fanning down from each tower: the bridge's signature web
        for (const x of [-tx, tx]) for (let k = 1; k <= 7; k++) for (const sgn of [-1, 1]) hangers.push(new THREE.Vector3(x, topY - 4, z), new THREE.Vector3(x + sgn * k * 2.4, deckY + 0.4, z));
        g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cableMat));
        g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(hangers), cableMat));
      }
      for (let x = -L / 2 - 4; x <= L / 2 + 4; x += 4) for (const z of [-3.4, 3.4]) g.add(glowBox(0.25, 0.25, 0.25, 0xfff1c1, x, deckY + 0.9, z));
      break;
    }
    case 'liberty': { // Statue of Liberty: island, star fort, pedestal, robed figure, crown, torch held high, tablet
      const S = p.s || 1, patina = 0x6fb59b, stone = 0xc8b28a;
      g.add(cyl(14 * S, 15 * S, 1.6, 0x5c9e46, 0, 0.8, 0, 28));
      for (const r of [0, Math.PI / 4]) { const b = box(14 * S, 2 * S, 14 * S, 0xa89878, 0, 2.6 * S, 0); b.rotation.y = r; g.add(b); } // star fort
      add(6 * S, 3 * S, 6 * S, stone, 0, 5 * S, 0);
      g.add(cyl(2.4 * S, 3 * S, 9 * S, stone, 0, 11 * S, 0, 4).rotateY(Math.PI / 4)); // pedestal
      add(5 * S, 1 * S, 5 * S, 0xb5a079, 0, 15.8 * S, 0);
      g.add(cyl(1.3 * S, 2.1 * S, 9 * S, patina, 0, 20.8 * S, 0, 14)); // robe
      g.add(cyl(0.7 * S, 1.2 * S, 1.2 * S, patina, 0, 25.6 * S, 0, 10)); // shoulders
      g.add(ball(0.75 * S, patina, 0, 26.9 * S, 0.1 * S)); // head
      for (let i = 0; i < 7; i++) { // crown rays
        const ray = cyl(0.02 * S, 0.12 * S, 1.2 * S, patina, 0, 0, 0, 5);
        const a = -Math.PI / 2 + (i - 3) * 0.32;
        ray.position.set(Math.cos(a + Math.PI / 2) * 0.8 * S, 27.5 * S, Math.sin(a + Math.PI / 2) * 0.8 * S);
        ray.rotation.set(Math.sin(a + Math.PI / 2) * 0.9, 0, -Math.cos(a + Math.PI / 2) * 0.9); g.add(ray);
      }
      const arm = cyl(0.3 * S, 0.38 * S, 5 * S, patina, 0.9 * S, 28.4 * S, 0, 8); arm.rotation.z = -0.18; g.add(arm); // raised right arm
      g.add(cyl(0.35 * S, 0.2 * S, 0.8 * S, 0xd4a017, 1.4 * S, 31.2 * S, 0, 8)); // torch
      g.add(glowBox(0.6 * S, 0.9 * S, 0.6 * S, 0xffb703, 1.4 * S, 32 * S, 0)); // flame
      add(1.4 * S, 1.9 * S, 0.35 * S, patina, -1.4 * S, 23 * S, 0.6 * S); // tablet
      break;
    }
    case 'sidewalk': add(p.w, 0.06, p.d, 0xc2bfb8, 0, 0.03, 0); break;
    case 'road': { // lane dashes run along the long side
      add(p.w, 0.04, p.d, 0x3a3a40, 0, 0.02, 0);
      const alongX = p.w >= p.d, len = Math.max(p.w, p.d);
      for (let o = -len / 2 + 1; o < len / 2; o += 3) add(alongX ? 1.4 : 0.14, 0.01, alongX ? 0.14 : 1.4, 0xf2e8cf, alongX ? o : 0, 0.045, alongX ? 0 : o);
      break;
    }
    case 'path': add(p.w, 0.03, p.d, 0xa47e55, 0, 0.015, 0); break;
    case 'slab': add(p.w, 0.1, p.d, p.color, 0, -0.045, 0); break;
    case 'parapet': add(p.w, 0.6, p.d, 0xb0aaa2, 0, 0.3, 0); add(p.w + 0.05, 0.06, p.d + 0.05, 0x8d8780, 0, 0.62, 0); break;
    case 'sand': add(p.w, 0.03, p.d, 0xf0d9a5, 0, 0.0, 0); break;
    case 'ocean': { const o = new THREE.Mesh(new THREE.BoxGeometry(p.w, 0.05, p.d), toon(0x1f7fbf)); o.position.y = 0.0; g.add(o); add(p.w, 0.06, 1.2, 0xeaf6ff, 0, 0.01, -p.d / 2 + 0.3); break; }
    case 'hedge': add(p.w, 0.9, p.d, 0x2f7d32, 0, 0.45, 0); add(p.w - 0.1, 0.12, p.d - 0.1, 0x3f9d42, 0, 0.94, 0); break;
    case 'bush': { const k = p.s ?? 1; g.add(ball(0.4 * k, 0x3f8f3a, 0, 0.3 * k, 0)); g.add(ball(0.3 * k, 0x4fae4a, 0.25 * k, 0.4 * k, 0.1 * k)); g.add(ball(0.28 * k, 0x3a8a3a, -0.25 * k, 0.35 * k, -0.1 * k)); break; }
    case 'pine': {
      const k = p.s ?? 1;
      g.add(cyl(0.12 * k, 0.16 * k, 1 * k, 0x6b4423, 0, 0.5 * k, 0, 8));
      [[1.3, 1.4, 1.1], [1.0, 1.2, 1.9], [0.65, 1.0, 2.6]].forEach(([r, h, y]) => {
        const c = new THREE.Mesh(new THREE.ConeGeometry(r * k, h * k, 10), toon(0x2d6a4f)); c.position.y = y * k; g.add(c);
      });
      break;
    }
    case 'palm': {
      const k = p.s ?? 1, lean = 0.12 + (p.hue ?? 0) * 0.1;
      let y = 0, x = 0;
      for (let i = 0; i < 6; i++) { const seg = cyl(0.13 * k, 0.16 * k, 0.6 * k, 0x9c7a4f, x, y + 0.3 * k, 0, 8); g.add(seg); y += 0.58 * k; x += lean * i * 0.12 * k; }
      for (let i = 0; i < 7; i++) {
        const leaf = new THREE.Group(); leaf.position.set(x, y, 0); leaf.rotation.y = (i / 7) * Math.PI * 2;
        const blade = box(0.35 * k, 0.04, 1.5 * k, i % 2 ? 0x3a9d23 : 0x2d8a1e, 0, 0, 0.7 * k); blade.rotation.x = 0.45; leaf.add(blade); g.add(leaf);
      }
      g.add(ball(0.1 * k, 0x6b4423, x + 0.12, y - 0.12, 0.05)); g.add(ball(0.1 * k, 0x6b4423, x - 0.08, y - 0.14, -0.1));
      break;
    }
    case 'hill': { const h = ball(p.s, 0x5f9e4a, 0, -p.s * 0.55, 0); h.scale.y = 0.55; g.add(h); break; }
    case 'rock': { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(p.s ?? 0.6, 0), toon(0x9a9a9f)); r.position.y = (p.s ?? 0.6) * 0.4; r.scale.y = 0.7; g.add(r); break; }
    case 'haybale': { const h = cyl(0.6, 0.6, 1.1, 0xe0c068, 0, 0.6, 0, 18); h.rotation.x = Math.PI / 2; g.add(h); break; }
    case 'water_tank': legs(1.4, 1.4, 1.4, 0x5c4a3a, 0.15, 0.1); g.add(cyl(0.8, 0.8, 1.6, 0x8a6a4a, 0, 2.2, 0)); { const c = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.5, 16), toon(0x5c4a3a)); c.position.y = 3.25; g.add(c); } break;
    case 'ac_unit': add(1.0, 0.8, 0.8, 0xd0d0d0, 0, 0.4, 0); g.add(cyl(0.3, 0.3, 0.03, 0x555555, 0, 0.82, 0)); break;
    case 'hydrant': g.add(cyl(0.14, 0.16, 0.55, 0xd62828, 0, 0.28, 0, 10)); g.add(ball(0.14, 0xd62828, 0, 0.56, 0)); add(0.42, 0.1, 0.1, 0xd62828, 0, 0.38, 0); break;
    case 'subway': // stairs down with green railings and the two globe lamps
      add(2.2, 0.05, 3, 0x555555, 0, 0.03, 0);
      for (let i = 0; i < 5; i++) add(1.8, 0.05, 0.4, 0x777777, 0, 0.06 - i * 0.002, -1.2 + i * 0.5);
      add(0.06, 0.9, 3, 0x1b5e20, -1.05, 0.45, 0); add(0.06, 0.9, 3, 0x1b5e20, 1.05, 0.45, 0); add(2.16, 0.9, 0.06, 0x1b5e20, 0, 0.45, 1.5);
      for (const x of [-1.05, 1.05]) { add(0.06, 1.4, 0.06, 0x1b5e20, x, 0.7, -1.5); g.add(glowBox(0.24, 0.24, 0.24, 0x7cff8a, x, 1.5, -1.5)); }
      nightLight(g, 0, 1.4, -1.5, 4, 5, 0x9dffb0);
      break;
    case 'mailbox': add(0.06, 1.0, 0.06, 0x5c4a3a, 0, 0.5, 0); add(0.25, 0.25, 0.45, 0x1d3557, 0, 1.1, 0); add(0.03, 0.15, 0.08, 0xe63946, 0.14, 1.2, 0.1); break;
    case 'streetlamp':
      g.add(cyl(0.06, 0.09, 3.2, 0x2b2d42, 0, 1.6, 0, 8));
      add(0.06, 0.06, 0.7, 0x2b2d42, 0, 3.15, 0.35);
      g.add(glowBox(0.3, 0.1, 0.3, 0xfff1c1, 0, 3.07, 0.65));
      nightLight(g, 0, 2.8, 0.65, 18, 10);
      break;
    case 'lantern':
      g.add(cyl(0.05, 0.06, 1.0, 0x2b2d42, 0, 0.5, 0, 8));
      g.add(glowBox(0.2, 0.26, 0.2, 0xffd27a, 0, 1.13, 0)); add(0.26, 0.05, 0.26, 0x2b2d42, 0, 1.28, 0);
      nightLight(g, 0, 1.1, 0, 5, 6);
      break;
    case 'car':
      add(2, 0.5, 0.95, p.color, 0, 0.42, 0);
      add(1.1, 0.42, 0.85, p.color, -0.1, 0.86, 0);
      add(1.12, 0.28, 0.87, 0x9ad0ec, -0.1, 0.88, 0);
      for (const [x, z] of [[-0.65, 0.45], [0.65, 0.45], [-0.65, -0.45], [0.65, -0.45]]) { const w = cyl(0.2, 0.2, 0.14, 0x1a1a1a, x, 0.2, z, 12); w.rotation.x = Math.PI / 2; g.add(w); }
      g.add(glowBox(0.04, 0.1, 0.18, 0xfffbe6, 1.0, 0.5, 0.3)); g.add(glowBox(0.04, 0.1, 0.18, 0xfffbe6, 1.0, 0.5, -0.3));
      break;
    case 'neighbor_house': {
      add(p.w, p.h, p.d, p.color, 0, p.h / 2, 0);
      const slope = 0.6, panel = (p.d / 2) / Math.cos(slope) + 0.3, ridge = p.h + (p.d / 4) * Math.tan(slope);
      for (const side of [-1, 1]) { const r = box(p.w + 0.5, 0.15, panel, p.roof, 0, ridge, side * p.d / 4); r.rotation.x = side * slope; g.add(r); }
      for (const x of [-p.w / 4 - 0.6, p.w / 4 + 0.6]) g.add(glowBox(1.1, 0.9, 0.05, 0xffd27a, x, p.h * 0.55, p.d / 2 + 0.03));
      add(0.9, 1.7, 0.06, 0x6b4423, 0, 0.85, p.d / 2 + 0.03);
      g.add(glowBox(0.16, 0.16, 0.16, 0xfff1c1, 0.7, 1.9, p.d / 2 + 0.1)); // porch light
      break;
    }
    case 'building': {
      const { map, emissive } = facadeTextures();
      const m = new THREE.MeshStandardMaterial({ color: p.color, map: map.clone(), emissive: 0xffd480, emissiveMap: emissive.clone(), emissiveIntensity: 0, roughness: 0.9 });
      m.map.repeat.set(Math.max(1, Math.round(p.w / 3)), Math.max(1, Math.round(p.h / 3)));
      m.emissiveMap.repeat.copy(m.map.repeat);
      GLOWS.push({ m, k: 1.2 });
      const b = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.d), m); b.position.y = p.h / 2; g.add(b);
      if (!p.noCap) add(p.w + 0.2, 0.3, p.d + 0.2, 0x555b66, 0, p.h + 0.15, 0);
      break;
    }
    case 'glass_rail': { // balcony railing: steel posts + top rail + see-through glass
      const long = p.w > p.d, len = Math.max(p.w, p.d);
      add(long ? p.w : 0.1, 0.08, long ? 0.1 : p.d, 0x5c636a, 0, 1.06, 0); // handrail
      add(long ? p.w : 0.08, 0.06, long ? 0.08 : p.d, 0x5c636a, 0, 0.1, 0); // bottom rail
      const glass = new THREE.Mesh(new THREE.BoxGeometry(long ? p.w : 0.03, 0.9, long ? 0.03 : p.d), GLASS);
      glass.position.y = 0.58; g.add(glass);
      for (let o = -len / 2; o <= len / 2 + 0.01; o += 1.2) add(0.08, 1.1, 0.08, 0x5c636a, long ? o : 0, 0.55, long ? 0 : o);
      break;
    }
    case 'flower': {
      const c = FLOWER_COLORS[Math.floor(p.hue * FLOWER_COLORS.length)];
      g.add(cyl(0.015, 0.015, 0.3, 0x2e7d32, 0, 0.15, 0, 5));
      g.add(ball(0.07, c, 0, 0.32, 0)); g.add(ball(0.03, 0xffe066, 0, 0.37, 0.03));
      add(0.12, 0.02, 0.05, 0x3fae4a, 0.05, 0.12, 0);
      break;
    }
  }
  return g;
}

// ---------- pet messes ----------
export function buildMess(kind) {
  const g = new THREE.Group();
  if (kind === 'pee') {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.01, 18), new THREE.MeshStandardMaterial({ color: 0xf2d335, transparent: true, opacity: 0.75, roughness: 0.1 }));
    m.scale.set(1, 1, 0.7); m.position.y = 0.025; g.add(m);
  } else {
    const brown = toon(0x5b3a1e);
    [[0.16, 0.08], [0.12, 0.17], [0.07, 0.25]].forEach(([r, y]) => { const b = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), brown); b.position.y = y; b.scale.y = 0.7; g.add(b); });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.08, 8), brown); tip.position.y = 0.31; g.add(tip);
  }
  return g;
}

// ---------- actors (players + pets) ----------
function hashColor(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return new THREE.Color().setHSL((h % 360) / 360, 0.65, 0.55).getHex();
}

// A limb hangs from a pivot (hip/shoulder) so rotating the pivot swings it naturally.
function limb(w, h, d, color, x, yTop, z, extra) {
  const pivot = new THREE.Group();
  pivot.position.set(x, yTop, z);
  pivot.add(box(w, h, d, color, 0, -h / 2, 0));
  if (extra) extra(pivot);
  return pivot;
}

function makeAvatar(id) {
  const g = new THREE.Group();
  const shirt = hashColor(id);
  const pants = new THREE.Color(shirt).offsetHSL(0.5, -0.3, -0.3).getHex();
  const skin = 0xf2c79b;
  // proportions: shorter legs (0.55) so the character reads chunkier and less stilt-like
  const shoe = (p) => p.add(box(0.21, 0.09, 0.25, 0x2b2b2b, 0, -0.53, 0.02));
  const legL = limb(0.2, 0.55, 0.22, pants, -0.12, 0.58, 0, shoe);
  const legR = limb(0.2, 0.55, 0.22, pants, 0.12, 0.58, 0, shoe);
  const hand = (p) => p.add(box(0.13, 0.12, 0.13, skin, 0, -0.58, 0));
  const armL = limb(0.15, 0.52, 0.15, shirt, -0.335, 1.13, 0, hand);
  const armR = limb(0.15, 0.52, 0.15, shirt, 0.335, 1.13, 0, hand);
  const body = new THREE.Group();
  body.add(box(0.52, 0.6, 0.28, shirt, 0, 0.87, 0));
  body.add(box(0.38, 0.38, 0.36, skin, 0, 1.38, 0));
  body.add(box(0.06, 0.07, 0.02, 0x1a1a1a, -0.08, 1.4, 0.185));
  body.add(box(0.06, 0.07, 0.02, 0x1a1a1a, 0.08, 1.4, 0.185));
  body.add(box(0.1, 0.03, 0.02, 0xc77b6b, 0, 1.29, 0.185));
  body.add(box(0.4, 0.12, 0.4, shirt, 0, 1.6, 0)); // cap
  body.add(box(0.38, 0.04, 0.2, shirt, 0, 1.55, 0.26)); // brim
  body.add(armL, armR);
  g.add(body, legL, legR);
  g.userData.rig = { body, legs: [legL, legR], arms: [armL, armR] };
  return g;
}

function quadruped(g, { color, legColor, len, legH, w }) {
  const legs = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sz]) =>
    limb(0.11, legH, 0.11, legColor, sx * (w / 2 - 0.06), legH + 0.02, sz * (len / 2 - 0.1)));
  g.add(...legs);
  g.userData.rig = { legs: [legs[0], legs[1], legs[3], legs[2]], quad: true }; // diagonal pairs
}
function flyer(g, b, wingL, wingR, speed) {
  b.add(wingL, wingR);
  g.add(b);
  g.userData.rig = { wings: [wingL, wingR], flap: speed };
}
const wing = (w, h, d, color, side, y = 0.05) => {
  const p = new THREE.Group();
  p.position.set(side * 0.1, y, 0);
  p.add(box(w, h, d, color, side * w / 2, 0, 0));
  return p;
};

const SPECIES = {
  dog: (g) => {
    g.add(box(0.46, 0.34, 0.8, 0xb5763c, 0, 0.48, 0));
    g.add(box(0.38, 0.34, 0.34, 0xb5763c, 0, 0.74, 0.44));
    g.add(box(0.2, 0.16, 0.18, 0xd9a066, 0, 0.66, 0.66));
    g.add(box(0.1, 0.08, 0.06, 0x222222, 0, 0.72, 0.76));
    g.add(box(0.06, 0.06, 0.02, 0x111111, -0.1, 0.82, 0.615));
    g.add(box(0.06, 0.06, 0.02, 0x111111, 0.1, 0.82, 0.615));
    g.add(box(0.1, 0.22, 0.1, 0x6b3f1d, -0.17, 0.86, 0.4));
    g.add(box(0.1, 0.22, 0.1, 0x6b3f1d, 0.17, 0.86, 0.4));
    const tail = box(0.07, 0.07, 0.32, 0xb5763c, 0, 0.62, -0.5); tail.rotation.x = 0.6; tail.userData.wag = true; g.add(tail);
    quadruped(g, { legColor: 0x8a5a2b, len: 0.8, legH: 0.32, w: 0.46 });
  },
  cat: (g) => {
    g.add(box(0.34, 0.28, 0.66, 0x8c8c99, 0, 0.42, 0));
    g.add(box(0.32, 0.3, 0.3, 0x8c8c99, 0, 0.64, 0.38));
    g.add(box(0.09, 0.14, 0.07, 0x5e5e6b, -0.1, 0.84, 0.38));
    g.add(box(0.09, 0.14, 0.07, 0x5e5e6b, 0.1, 0.84, 0.38));
    g.add(box(0.06, 0.06, 0.02, 0x8fff6a, -0.07, 0.67, 0.535));
    g.add(box(0.06, 0.06, 0.02, 0x8fff6a, 0.07, 0.67, 0.535));
    const tail = box(0.06, 0.5, 0.06, 0x8c8c99, 0, 0.7, -0.36); tail.rotation.x = -0.3; tail.userData.wag = true; g.add(tail);
    quadruped(g, { legColor: 0x6e6e7a, len: 0.66, legH: 0.28, w: 0.34 });
  },
  bee: (g) => {
    const b = new THREE.Group(); b.position.y = 1.1; b.userData.hover = true;
    b.add(box(0.3, 0.3, 0.2, 0xffd23f, 0, 0, 0.12));
    b.add(box(0.3, 0.3, 0.12, 0x222222, 0, 0, -0.04));
    b.add(box(0.28, 0.28, 0.14, 0xffd23f, 0, 0, -0.17));
    b.add(box(0.05, 0.05, 0.02, 0x111111, -0.07, 0.05, 0.225)); b.add(box(0.05, 0.05, 0.02, 0x111111, 0.07, 0.05, 0.225));
    flyer(g, b, wing(0.3, 0.03, 0.2, 0xeaf6ff, -1, 0.17), wing(0.3, 0.03, 0.2, 0xeaf6ff, 1, 0.17), 38);
  },
  bird: (g) => {
    const b = new THREE.Group(); b.position.y = 1.4; b.userData.hover = true;
    b.add(box(0.32, 0.28, 0.48, 0x3a86ff, 0, 0, 0));
    b.add(box(0.24, 0.24, 0.24, 0x3a86ff, 0, 0.18, 0.24));
    b.add(box(0.08, 0.07, 0.14, 0xffa62b, 0, 0.15, 0.42));
    b.add(box(0.2, 0.05, 0.2, 0x2a5fc4, 0, 0.05, -0.3));
    flyer(g, b, wing(0.42, 0.04, 0.3, 0x2a5fc4, -1), wing(0.42, 0.04, 0.3, 0x2a5fc4, 1), 12);
  },
  bat: (g) => {
    const b = new THREE.Group(); b.position.y = 1.6; b.userData.hover = true;
    b.add(box(0.24, 0.28, 0.22, 0x3b2f4a, 0, 0, 0));
    b.add(box(0.07, 0.12, 0.05, 0x3b2f4a, -0.07, 0.19, 0));
    b.add(box(0.07, 0.12, 0.05, 0x3b2f4a, 0.07, 0.19, 0));
    b.add(box(0.05, 0.05, 0.02, 0xff4d4d, -0.05, 0.04, 0.115)); b.add(box(0.05, 0.05, 0.02, 0xff4d4d, 0.05, 0.04, 0.115));
    flyer(g, b, wing(0.48, 0.24, 0.03, 0x241b30, -1), wing(0.48, 0.24, 0.03, 0x241b30, 1), 9);
  },
};

export class Actor {
  constructor(world, { id, label, kind = 'player', species }) {
    this.id = id;
    this.kind = kind;
    this.species = species;
    this.group = new THREE.Group();
    if (kind === 'pet') (SPECIES[species] || SPECIES.dog)(this.group);
    else this.group.add(makeAvatar(id));
    this.rig = this.group.userData.rig || this.group.children[0]?.userData.rig || {};
    shadowify(this.group);
    world.scene.add(this.group);
    this.world = world;
    this.x = 0; this.z = 0; this.rotY = 0;
    this.tx = 0; this.tz = 0; this.tRot = 0; // interpolation targets
    this.lastX = 0; this.lastZ = 0; this.speed = 0; this.phase = Math.random() * 6;
    this.pose = null; this.poseY = 0; // 'sit' | 'lie' | 'swim' | null
    this.jumpY = 0; this.tJump = 0; // jump height (local physics for me, interpolated for others)
    this.group.rotation.order = 'YXZ'; // facing (Y) applied after the lie-down tilt (X)

    this.tagEl = document.createElement('div');
    this.tagEl.className = 'nametag';
    this.nameEl = document.createElement('span');
    this.nameEl.textContent = label;
    this.tagEl.appendChild(this.nameEl);
    const tag = new CSS2DObject(this.tagEl);
    this.group.add(tag);

    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'bubble hidden';
    this.bubble = new CSS2DObject(this.bubbleEl);
    this.bubble.position.set(0, kind === 'pet' ? 2.1 : 2.2, 0);
    this.group.add(this.bubble);
    this.bubbleTimer = null;
  }
  setLabel(t) { this.nameEl.textContent = t; }
  // pets: a small fullness bar under the name (green = fed, red = starving) + 🍖 when hungry
  setHunger(h) {
    if (!this.barEl) {
      this.barEl = document.createElement('div'); this.barEl.className = 'hbar';
      this.barFill = document.createElement('i'); this.barEl.appendChild(this.barFill);
      this.tagEl.appendChild(this.barEl);
    }
    const full = Math.max(0, Math.min(100, 100 - h));
    this.barFill.style.width = `${full}%`;
    this.barFill.style.background = `hsl(${full * 1.2}, 80%, 50%)`;
    this.tagEl.classList.toggle('hungry', h >= 70);
  }
  // seatY = height of the seat / mattress surface
  setPose(pose, seatY = 0) {
    this.pose = pose || null;
    this.poseY = pose === 'sit' ? seatY - 0.56 : pose === 'lie' ? seatY + 0.16 : pose === 'swim' ? -0.74 : 0;
  }
  say(text, kind = 'speech', ms = 6000) {
    this.bubbleEl.textContent = text;
    this.bubbleEl.className = `bubble ${kind}`;
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => this.bubbleEl.classList.add('hidden'), ms);
  }
  setVisibleBubble(v) { this.bubble.visible = v; }
  place(x, z, rotY = this.rotY) { this.x = this.tx = this.lastX = x; this.z = this.tz = this.lastZ = z; this.rotY = this.tRot = rotY; this.update(0); }
  target(x, z, rotY) { this.tx = x; this.tz = z; if (rotY !== undefined) this.tRot = rotY; }
  // move toward network target (remote actors)
  interpolate(dt, rate = 10) {
    const k = 1 - Math.exp(-rate * dt);
    this.jumpY += (this.tJump - this.jumpY) * Math.min(1, k * 1.8);
    this.x += (this.tx - this.x) * k;
    this.z += (this.tz - this.z) * k;
    let d = this.tRot - this.rotY;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.rotY += d * k;
    this.update(dt);
  }
  // position + procedural animation; speed is measured from actual movement so it works for remote actors too
  update(dt) {
    const t = performance.now() / 1000;
    if (dt > 0) {
      const v = Math.hypot(this.x - this.lastX, this.z - this.lastZ) / dt;
      this.speed += (v - this.speed) * Math.min(1, dt * 12);
    }
    this.lastX = this.x; this.lastZ = this.z;
    this.group.position.set(this.x, this.poseY + this.jumpY, this.z);
    this.group.rotation.y = this.rotY;
    this.group.rotation.x += ((this.pose === 'lie' ? -Math.PI / 2 : 0) - this.group.rotation.x) * Math.min(1, dt * 12);

    const r0 = this.rig;
    if (this.pose === 'swim' && r0.arms) { // front crawl: arms windmill, legs hidden under the water line
      const k = Math.min(1, dt * 10), stroke = performance.now() / 1000 * (this.speed > 0.2 ? 6 : 2.5);
      r0.arms[0].rotation.x = -stroke; r0.arms[1].rotation.x = -stroke - Math.PI;
      for (const l of r0.legs) l.rotation.x += (0 - l.rotation.x) * k;
      if (r0.body) { r0.body.position.y = Math.sin(stroke * 2) * 0.03; r0.body.rotation.x += (0.25 - r0.body.rotation.x) * k; }
      return;
    }
    if (this.pose && r0.legs && !r0.quad) { // seated / lying: hold the pose, no walk cycle
      const k = Math.min(1, dt * 12), legT = this.pose === 'sit' ? -Math.PI / 2 : 0, armT = this.pose === 'sit' ? -0.35 : 0;
      for (const l of r0.legs) l.rotation.x += (legT - l.rotation.x) * k;
      for (const a of r0.arms) a.rotation.x += (armT - a.rotation.x) * k;
      if (r0.body) { r0.body.position.y = 0; r0.body.rotation.x += (0 - r0.body.rotation.x) * k; }
      return;
    }
    const sp = this.speed, moving = sp > 0.2, running = sp > 4.5;
    this.phase += dt * (moving ? 3 + sp * 1.9 : 0);
    const amp = moving ? Math.min(1, sp / 3.5) * (running ? 0.95 : 0.6) : 0;
    const sw = Math.sin(this.phase);
    const r = this.rig;
    const ease = (o, target) => { o.rotation.x += (target - o.rotation.x) * Math.min(1, dt * 14); };
    if (r.legs) {
      if (r.quad) { ease(r.legs[0], sw * amp); ease(r.legs[1], sw * amp); ease(r.legs[2], -sw * amp); ease(r.legs[3], -sw * amp); }
      else { ease(r.legs[0], sw * amp); ease(r.legs[1], -sw * amp); }
    }
    if (r.arms) { ease(r.arms[0], -sw * amp * 0.9); ease(r.arms[1], sw * amp * 0.9); }
    if (r.body) {
      r.body.position.y = moving ? Math.abs(Math.cos(this.phase)) * 0.05 * amp : 0;
      r.body.rotation.x += ((running ? 0.18 : moving ? 0.05 : 0) - r.body.rotation.x) * Math.min(1, dt * 8);
    }
    if (r.wings) { const f = Math.sin(t * r.flap) * 0.7; r.wings[0].rotation.z = f; r.wings[1].rotation.z = -f; }
    for (const c of this.group.children) {
      if (c.userData.wag) c.rotation.z = Math.sin(t * (moving ? 14 : 6)) * 0.4;
      if (!c.userData.hover) continue;
      if (c.userData.baseY === undefined) c.userData.baseY = c.position.y;
      c.position.y = c.userData.baseY + Math.sin(t * 4 + this.id.length) * 0.12;
    }
  }
  dispose() { this.world.scene.remove(this.group); this.tagEl.remove(); this.bubbleEl.remove(); }
}
