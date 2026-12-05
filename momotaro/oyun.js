// Momotaro: Peach Ninja — a ninja remix of the Japanese folk tale of the Peach Boy.
// three.js (render) + Rapier (physics). Ninja, katana, oni king and oni bombs were made with Meshy;
// fruit models are CC0 Meshy community models. Runs from a static folder (relative paths only).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import RAPIER from './lib/rapier/rapier.es.js';

// ---------------------------------------------------------------- config
const Q = new URLSearchParams(location.search);
const CAPTURE = Q.has('capture');
let PILOT = Q.has('pilot');
const SEED = +(Q.get('seed') ?? 7);
const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(innerWidth, innerHeight) < 820);
if (CAPTURE) document.body.classList.add('capture');
const DT = 1 / 60;
const LIFT_IN_DRAW = Q.has('liftInDraw');
const BPM = 120, BEAT = 60 / BPM;           // every arrival / slash lands on this grid
const PW = 2.55, PZ = 0.8;                  // pile box half sizes (x, z)
const NINJA_H = 2.0;                        // ninja height in metres
const KATANA_L = 1.18;
const MAX_PIECES = MOBILE ? 200 : 320;
const G_PIECE = -14, G_FALL = 3.4, G_NINJA = -17;
const STAGES = [
  { n: 1, name: 'PEACH ORCHARD', sub: 'slice the peach rain', goal: 22 },
  { n: 2, name: 'HEAVY HARVEST', sub: 'big fruit · slice it again and again', goal: 34 },
  { n: 3, name: 'ONI RAID', sub: 'beat the oni king · never slice a bomb', goal: 0 },
];
const BOSS_HP = 60;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let R = rng(SEED);

// ---------------------------------------------------------------- renderer / scene
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: CAPTURE, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, 9 / 16, 0.1, 400);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const view = { D: 12, halfV: 5, baseY: 3.8, lift: 0, shake: 0 };

function resize() {
  const w = CAPTURE ? 1080 : innerWidth, h = CAPTURE ? 1920 : innerHeight;
  renderer.setPixelRatio(CAPTURE ? 1 : Math.min(devicePixelRatio, MOBILE ? 1.75 : 2));
  renderer.setSize(w, h, !CAPTURE);
  if (CAPTURE) { canvas.style.width = '1080px'; canvas.style.height = '1920px'; }
  camera.aspect = w / h;
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  view.D = Math.max(2.72 / (t * camera.aspect), 4.4 / t);
  view.halfV = view.D * t;
  view.baseY = view.halfV - 1.05;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// lights
const hemi = new THREE.HemisphereLight(0xd6e6ff, 0x5d7d3c, 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 2.7);
sun.position.set(4, 13, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 12, bottom: -3, near: 1, far: 45 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
const flashLight = new THREE.PointLight(0xffc36b, 0, 14, 1.6);
scene.add(flashLight);

// ---------------------------------------------------------------- sky & scenery (procedural, low poly)
const skyU = { top: { value: new THREE.Color('#2a63e8') }, mid: { value: new THREE.Color('#62a0ff') }, bot: { value: new THREE.Color('#cfe6ff') } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
  vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vp; void main(){ float h = normalize(vp).y; vec3 c = h > 0.08 ? mix(mid, top, smoothstep(0.08, 0.55, h)) : mix(bot, mid, smoothstep(-0.05, 0.08, h)); gl_FragColor = vec4(c, 1.0); }',
}));
scene.add(sky);
scene.fog = new THREE.Fog('#a9cdfa', 40, 170);
const SKY_DAY = ['#2a63e8', '#62a0ff', '#cfe6ff', '#b4d4fb'], SKY_ONI = ['#1a0f4a', '#7a2a7a', '#ff8a6b', '#c47a9a'];

const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0, flatShading: true, ...o });
function scenery() {
  const g = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.CircleGeometry(160, 48), M('#6fbf4e', { flatShading: false }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; g.add(ground);
  const dirt = new THREE.Mesh(new THREE.BoxGeometry(PW * 2 + 0.5, 0.05, PZ * 2 + 0.5), M('#d9b47a', { flatShading: false }));
  dirt.position.y = 0.02; dirt.receiveShadow = true; g.add(dirt);
  // bamboo harvest frame
  const bam = M('#9cc24a', { roughness: 0.6 }), bamD = M('#6f9a2c');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.075, sz < 0 ? 1.5 : 0.55, 8), bam);
    p.position.set(sx * (PW + 0.12), (sz < 0 ? 1.5 : 0.55) / 2, sz * (PZ + 0.12)); p.castShadow = true; g.add(p);
  }
  for (const y of [0.55, 1.35]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, PW * 2 + 0.4, 8), bamD);
    r.rotation.z = Math.PI / 2; r.position.set(0, y, -(PZ + 0.12)); r.castShadow = true; g.add(r);
  }
  const fr = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, PW * 2 + 0.4, 8), bamD);
  fr.rotation.z = Math.PI / 2; fr.position.set(0, 0.32, PZ + 0.12); g.add(fr);
  // torii
  const red = M('#d8432f', { roughness: 0.55 }), blk = M('#2a2230');
  const tor = new THREE.Group();
  for (const sx of [-1, 1]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 5.4, 10), red); c.position.set(sx * 2.4, 2.7, 0); tor.add(c); }
  const kas = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.42, 0.55), blk); kas.position.y = 5.55; tor.add(kas);
  const kas2 = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.32, 0.45), red); kas2.position.y = 5.2; tor.add(kas2);
  const nuki = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.26, 0.3), red); nuki.position.y = 4.25; tor.add(nuki);
  tor.position.set(0, 0, -19); tor.scale.setScalar(1.35); tor.traverse((o) => { o.castShadow = true; }); g.add(tor);
  // mountains
  const fuji = new THREE.Mesh(new THREE.ConeGeometry(55, 34, 9), M('#5b78c6')); fuji.position.set(-18, 16, -150); g.add(fuji);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(16.5, 10.3, 9), M('#f4f7ff')); cap.position.set(-18, 28.9, -149.5); g.add(cap);
  for (const [x, z, s, c] of [[-40, -60, 22, '#4f9a45'], [30, -55, 26, '#3f8a3f'], [70, -80, 30, '#4a9450'], [-75, -85, 28, '#468c48'], [8, -70, 18, '#58a24e']]) {
    const h = new THREE.Mesh(new THREE.SphereGeometry(s, 12, 8), M(c)); h.scale.y = 0.42; h.position.set(x, 0, z); g.add(h);
  }
  // peach trees
  const bark = M('#7a4a2c'), leaf = M('#5fae46'), leaf2 = M('#79c257'), bloom = M('#ffb3c7'), peachM = M('#ff9f80', { flatShading: false, roughness: 0.5 });
  const tr = rng(99);
  for (const [x, z, s] of [[-4.2, -3.2, 1.0], [4.3, -3.6, 1.1], [-7.5, -6.5, 1.3], [7.6, -7.2, 1.25], [-2.6, -15, 1.5], [3.4, -17, 1.6], [-11, -13, 1.6], [11.5, -14, 1.7]]) {
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 2.2, 7), bark); trunk.position.y = 1.1; t.add(trunk);
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75 + tr() * 0.45, 0), i % 3 === 0 ? bloom : i % 2 ? leaf : leaf2);
      b.position.set((tr() - 0.5) * 1.6, 2.4 + tr() * 0.9, (tr() - 0.5) * 1.2); t.add(b);
    }
    for (let i = 0; i < 7; i++) { const p = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), peachM); p.position.set((tr() - 0.5) * 2, 1.9 + tr() * 1.3, 0.4 + tr() * 0.6); t.add(p); }
    t.scale.setScalar(s); t.position.set(x, 0, z); t.traverse((o) => { o.castShadow = true; }); g.add(t);
  }
  scene.add(g);
  return g;
}
scenery();
// oni rock (stage 3)
const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.6, 0), M('#4a4458'));
rock.scale.set(1.8, 0.9, 1.1); rock.position.set(0, -2, -7.4); rock.receiveShadow = true; rock.castShadow = true;
scene.add(rock);

// drifting petals
const PET_N = 140;
const petGeo = new THREE.BufferGeometry();
const petPos = new Float32Array(PET_N * 3);
petGeo.setAttribute('position', new THREE.BufferAttribute(petPos, 3));
const petals = new THREE.Points(petGeo, new THREE.PointsMaterial({ color: '#ffc2d4', size: 0.09, transparent: true, opacity: 0.9, depthWrite: false }));
const petR = rng(5);
for (let i = 0; i < PET_N; i++) petPos.set([(petR() - 0.5) * 16, petR() * 12, -6 + petR() * 8], i * 3);
scene.add(petals);

// ---------------------------------------------------------------- assets
const loader = new GLTFLoader();
const load = (f) => loader.loadAsync('./modeller/' + f);
const capMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0, envMapIntensity: 0.7 });

const FRUITS = {
  peach: { file: 'seftali.glb', size: 0.52, name: 'PEACH', juice: '#ffc46b', rings: [[1, '#d4573b'], [0.93, '#ffb13d'], [0.5, '#ff9a22'], [0.2, '#f07f1c'], [0.14, '#8a3c18'], [0, '#5e2a12']] },
  apple: { file: 'elma.glb', size: 0.47, name: 'APPLE', juice: '#fff3cf', rings: [[1, '#b3121f'], [0.95, '#fbf1cf'], [0.35, '#f3e3a8'], [0, '#e2cc80']] },
  plum: { file: 'erik.glb', size: 0.42, name: 'PLUM', juice: '#d04a7a', rings: [[1, '#4d0f33'], [0.92, '#f0c23b'], [0.3, '#e6a92a'], [0, '#8b4a22']] },
  pear: { file: 'armut.glb', size: 0.56, name: 'PEAR', juice: '#f6f2cf', rings: [[1, '#b9b042'], [0.95, '#f8f4d8'], [0.3, '#ece4b4'], [0, '#d9cc8c']] },
  watermelon: { file: 'karpuz.glb', size: 1.1, name: 'WATERMELON', heavy: true, juice: '#ff4b5c', rings: [[1, '#1f5a1a'], [0.95, '#e9f2c4'], [0.89, '#f2464f'], [0, '#ff7a7a']] },
  cabbage: { file: 'lahana.glb', size: 0.9, name: 'CABBAGE', heavy: true, juice: '#d8f0a8', rings: [[1, '#5f9e3a'], [0.9, '#cfe8a0'], [0.78, '#f2f8dc'], [0.6, '#c6e294'], [0.4, '#eef6d6'], [0, '#fbfdf0']] },
  pumpkin: { file: 'balkabagi.glb', size: 1.0, name: 'PUMPKIN', heavy: true, juice: '#ffb347', rings: [[1, '#d9651c'], [0.9, '#ffb347'], [0.45, '#f7c873'], [0, '#f1dd9b']] },
};
const SMALL = ['peach', 'apple', 'plum', 'pear'], HEAVY = ['watermelon', 'pumpkin', 'cabbage'];

const ATTR = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]];
const K = 11;
function prepGeo(g) {
  g = g.index ? g.toNonIndexed() : g.clone();
  const n = g.attributes.position.count;
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  for (const k of Object.keys(g.attributes)) if (!ATTR.some((a) => a[0] === k)) g.deleteAttribute(k);
  for (const k of Object.keys(g.morphAttributes)) delete g.morphAttributes[k];
  if (g.attributes.color.itemSize === 4) { // RGBA -> RGB
    const c4 = g.attributes.color.array, c3 = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c3[i * 3] = c4[i * 4]; c3[i * 3 + 1] = c4[i * 4 + 1]; c3[i * 3 + 2] = c4[i * 4 + 2]; }
    g.setAttribute('color', new THREE.Float32BufferAttribute(c3, 3));
  }
  for (const [k] of ATTR) if (!(g.attributes[k].array instanceof Float32Array)) g.setAttribute(k, new THREE.Float32BufferAttribute(Float32Array.from(g.attributes[k].array), g.attributes[k].itemSize));
  return g;
}
/** glTF scene -> parts centred on the bbox centre, longest side = size */
function bakeParts(root, size) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const dim = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const s = size / Math.max(dim.x, dim.y, dim.z);
  const Mx = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = prepGeo(o.geometry);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(Mx, o.matrixWorld));
    const m = o.material.clone(); m.vertexColors = false;
    if (m.map) m.map.anisotropy = 4;
    m.roughness = Math.min(m.roughness ?? 0.6, 0.6);
    parts.push({ geo: g, mat: m });
  });
  return parts;
}

// ---------------------------------------------------------------- slicing
function toGeo(arr) {
  if (!arr.length) return null;
  const n = arr.length / K, g = new THREE.BufferGeometry();
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), C = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const o = i * K; P.set(arr.slice(o, o + 3), i * 3); N.set(arr.slice(o + 3, o + 6), i * 3); U.set(arr.slice(o + 6, o + 8), i * 2); C.set(arr.slice(o + 8, o + 11), i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  return g;
}
/** split by plane n·p = d; A keeps n·p >= d */
function splitGeo(g, nx, ny, nz, d, cut) {
  const pa = g.attributes.position.array, na = g.attributes.normal.array, ua = g.attributes.uv.array, ca = g.attributes.color.array;
  const A = [], B = [];
  const v = [new Float32Array(K), new Float32Array(K), new Float32Array(K)], s = [0, 0, 0];
  const push = (arr, x) => { for (let k = 0; k < K; k++) arr.push(x[k]); };
  const fan = (arr, poly) => { for (let k = 1; k + 1 < poly.length; k++) { push(arr, poly[0]); push(arr, poly[k]); push(arr, poly[k + 1]); } };
  const cnt = pa.length / 3;
  for (let t = 0; t < cnt; t += 3) {
    let pos = 0;
    for (let j = 0; j < 3; j++) {
      const i = t + j, x = v[j];
      x[0] = pa[i * 3]; x[1] = pa[i * 3 + 1]; x[2] = pa[i * 3 + 2]; x[3] = na[i * 3]; x[4] = na[i * 3 + 1]; x[5] = na[i * 3 + 2];
      x[6] = ua[i * 2]; x[7] = ua[i * 2 + 1]; x[8] = ca[i * 3]; x[9] = ca[i * 3 + 1]; x[10] = ca[i * 3 + 2];
      s[j] = nx * x[0] + ny * x[1] + nz * x[2] - d; if (s[j] >= 0) pos++;
    }
    if (pos === 3) { push(A, v[0]); push(A, v[1]); push(A, v[2]); continue; }
    if (pos === 0) { push(B, v[0]); push(B, v[1]); push(B, v[2]); continue; }
    const pA = [], pB = [];
    for (let j = 0; j < 3; j++) {
      const a = v[j], b = v[(j + 1) % 3], sa = s[j], sb = s[(j + 1) % 3];
      if (sa >= 0) pA.push(a); else pB.push(a);
      if ((sa >= 0) !== (sb >= 0)) {
        const tt = sa / (sa - sb), m = new Float32Array(K);
        for (let k = 0; k < K; k++) m[k] = a[k] + (b[k] - a[k]) * tt;
        pA.push(m); pB.push(m); cut.push(m[0], m[1], m[2]);
      }
    }
    fan(A, pA); fan(B, pB);
  }
  return { A: toGeo(A), B: toGeo(B) };
}
function hull2(p) {
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-9) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 1e-9) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const _u = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3();
/** flesh-coloured cap on the cut plane; facePos: normal = +n */
function capGeo(cut, n, d, rings, facePos) {
  if (cut.length < 9) return null;
  _n.copy(n);
  _u.set(1, 0, 0); if (Math.abs(_n.x) > 0.8) _u.set(0, 1, 0);
  _u.addScaledVector(_n, -_u.dot(_n)).normalize(); _w.crossVectors(_n, _u);
  const pts = [];
  for (let i = 0; i < cut.length; i += 3) pts.push([cut[i] * _u.x + cut[i + 1] * _u.y + cut[i + 2] * _u.z, cut[i] * _w.x + cut[i + 1] * _w.y + cut[i + 2] * _w.z]);
  const h = hull2(pts);
  if (h.length < 3) return null;
  let cx = 0, cy = 0; for (const [x, y] of h) { cx += x; cy += y; } cx /= h.length; cy /= h.length;
  const cols = rings.map(([, c]) => new THREE.Color(c));
  const P = [], C = [];
  const to3 = (x, y) => [_u.x * x + _w.x * y + _n.x * d, _u.y * x + _w.y * y + _n.y * d, _u.z * x + _w.z * y + _n.z * d];
  const ring = (f) => h.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f]);
  const RS = rings.map(([f]) => ring(f));
  const tri = (a, ca, b, cb, c, cc) => {
    if (facePos) { P.push(...to3(...a), ...to3(...b), ...to3(...c)); C.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b); }
    else { P.push(...to3(...a), ...to3(...c), ...to3(...b)); C.push(ca.r, ca.g, ca.b, cc.r, cc.g, cc.b, cb.r, cb.g, cb.b); }
  };
  for (let r = 0; r + 1 < RS.length; r++) {
    const A = RS[r], B = RS[r + 1], ca = cols[r], cb = cols[r + 1], m = A.length;
    for (let i = 0; i < m; i++) { const j = (i + 1) % m; tri(A[i], ca, A[j], ca, B[j], cb); if (rings[r + 1][0] > 0) tri(A[i], ca, B[j], cb, B[i], cb); }
  }
  const nV = P.length / 3, g = new THREE.BufferGeometry();
  const N = new Float32Array(nV * 3); const sg = facePos ? 1 : -1;
  for (let i = 0; i < nV; i++) { N[i * 3] = _n.x * sg; N[i * 3 + 1] = _n.y * sg; N[i * 3 + 2] = _n.z * sg; }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nV * 2), 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  return g;
}
function splitParts(parts, n, d, rings) {
  const cut = [], A = [], B = [];
  for (const p of parts) {
    const s = splitGeo(p.geo, n.x, n.y, n.z, d, cut);
    if (s.A) A.push({ geo: s.A, mat: p.mat });
    if (s.B) B.push({ geo: s.B, mat: p.mat });
  }
  if (A.length && B.length) {
    const ca = capGeo(cut, n, d, rings, false), cb = capGeo(cut, n, d, rings, true);
    if (ca) A.push({ geo: ca, mat: capMat });
    if (cb) B.push({ geo: cb, mat: capMat });
  }
  return { A, B };
}
function partsMesh(parts) {
  const mats = [], geos = [];
  const byMat = new Map();
  for (const p of parts) { if (!byMat.has(p.mat)) byMat.set(p.mat, []); byMat.get(p.mat).push(p.geo); }
  for (const [m, gs] of byMat) { geos.push(gs.length > 1 ? mergeGeometries(gs, false) : gs[0]); mats.push(m); }
  const geo = geos.length > 1 ? mergeGeometries(geos, true) : geos[0];
  const mesh = new THREE.Mesh(geo, geos.length > 1 ? mats : mats[0]);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
function partsStats(parts) {
  let n = 0; const c = new THREE.Vector3();
  for (const p of parts) { const a = p.geo.attributes.position.array; for (let i = 0; i < a.length; i += 3) { c.x += a[i]; c.y += a[i + 1]; c.z += a[i + 2]; n++; } }
  c.multiplyScalar(1 / Math.max(n, 1));
  let r = 0; const pts = [];
  const total = n, stride = Math.max(1, Math.floor(total / 40)); let k = 0;
  for (const p of parts) { const a = p.geo.attributes.position.array; for (let i = 0; i < a.length; i += 3, k++) { const dx = a[i] - c.x, dy = a[i + 1] - c.y, dz = a[i + 2] - c.z; r = Math.max(r, Math.hypot(dx, dy, dz)); if (k % stride === 0) pts.push(dx, dy, dz); } }
  return { c, r, pts: new Float32Array(pts), n };
}

// ---------------------------------------------------------------- physics
await RAPIER.init();
const world = new RAPIER.World({ x: 0, y: G_PIECE, z: 0 });
world.timestep = DT;
{
  const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.5, 30).setTranslation(0, -0.5, 0).setFriction(1.0), gb);
  for (const sx of [-1, 1]) world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 40, PZ + 1).setTranslation(sx * (PW + 0.25), 40, 0).setFriction(0.4), gb);
  for (const sz of [-1, 1]) world.createCollider(RAPIER.ColliderDesc.cuboid(PW + 1, 40, 0.25).setTranslation(0, 40, sz * (PZ + 0.25)).setFriction(0.4), gb);
}
const ninjaBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 1, 0));
world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3).setFriction(0.2), ninjaBody);
const down = { x: 0, y: -1, z: 0 };
const settled = (c) => { const b = c.parent(); if (!b || !b.isDynamic()) return true; const v = b.linvel(); return v.x * v.x + v.y * v.y + v.z * v.z < 4; };
function surfaceAt(x, z = 0, top = 60) {
  const hit = world.castRay(new RAPIER.Ray({ x, y: top, z }, down), top + 1, true, undefined, undefined, undefined, ninjaBody, settled);
  return hit ? top - (hit.timeOfImpact ?? hit.toi) : 0;
}

// ---------------------------------------------------------------- game state
const G = {
  tick: 0, time: 0, mode: 'title', stage: 0, stageT: 0, stageBeat0: 0, sliced: 0, combo: 0, comboT: -9, best: 0,
  hearts: 5, bossHP: BOSS_HP, events: [], pops: [], banner: null, nextArrive: 0, lastX: 0, won: false, pile: 0,
};
const fallers = [], pieces = [], bombsLive = [];
const ev = (kind, o = {}) => { const e = { tick: G.tick, t: G.time, kind, ...o }; G.events.push(e); audio.play(e); return e; };

// ---------------------------------------------------------------- juice particles
const PMAX = 900;
const partMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0 }), PMAX);
partMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
partMesh.frustumCulled = false; partMesh.count = 0;
scene.add(partMesh);
const parts = [];
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _s = new THREE.Vector3(), _col = new THREE.Color();
function burst(pos, color, n, sp = 4, size = 0.05, life = 0.7, up = 2.5) {
  const c = new THREE.Color(color);
  for (let i = 0; i < n && parts.length < PMAX; i++) {
    const a = R() * Math.PI * 2, e = (R() - 0.3) * Math.PI;
    parts.push({ p: pos.clone(), v: new THREE.Vector3(Math.cos(a) * Math.cos(e) * sp * (0.4 + R()), Math.sin(e) * sp * (0.4 + R()) + up, Math.sin(a) * sp * 0.5 * R()), c: c.clone().offsetHSL(0, 0, (R() - 0.5) * 0.12), s: size * (0.5 + R()), life: life * (0.6 + R() * 0.6), age: 0 });
  }
}
function stepParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const q = parts[i]; q.age += dt; q.v.y -= 9 * dt; q.p.addScaledVector(q.v, dt);
    if (q.age > q.life || q.p.y < 0.02) parts.splice(i, 1);
  }
}
function drawParts() {
  partMesh.count = parts.length;
  for (let i = 0; i < parts.length; i++) {
    const q = parts[i], k = 1 - smooth((q.age / q.life - 0.6) / 0.4);
    _m4.compose(q.p, _q.identity(), _s.setScalar(q.s * k)); partMesh.setMatrixAt(i, _m4); partMesh.setColorAt(i, q.c);
  }
  partMesh.instanceMatrix.needsUpdate = true; if (partMesh.instanceColor) partMesh.instanceColor.needsUpdate = true;
}

// slash trail
const trailMat = new THREE.MeshBasicMaterial({ color: '#fff6c2', transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
const trail = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.55, 40, 1, 0, Math.PI * 0.9), trailMat);
scene.add(trail);
let trailT = -9, trailA = 0, trailX = 0, trailY = 0, trailFlip = 1;

// ---------------------------------------------------------------- load models
const loadEl = document.getElementById('load');
let ninja, oni, katanaProto, bombProto;
const defs = {};
async function loadAll() {
  const [nj, on, kt, bm, ...fr] = await Promise.all([load('ninja.glb'), load('oni.glb'), load('katana.glb'), load('oni-bomba.glb'), ...Object.values(FRUITS).map((f) => load(f.file))]);
  Object.keys(FRUITS).forEach((k, i) => {
    const cfg = FRUITS[k], p = bakeParts(fr[i].scene, cfg.size), st = partsStats(p);
    defs[k] = { key: k, cfg, parts: p, r: st.r, pts: st.pts };
  });
  { const cfg = FRUITS.peach, p = bakeParts(fr[0].scene.clone(true), 1.75), st = partsStats(p); defs.giant = { key: 'giant', cfg: { ...cfg, name: 'GIANT PEACH' }, parts: p, r: st.r, pts: st.pts }; }
  // bomb
  { const s = bm.scene; s.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(s), dim = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const sc = 0.62 / Math.max(dim.x, dim.y, dim.z); s.scale.setScalar(sc); s.position.copy(c).multiplyScalar(-sc);
    const g = new THREE.Group(); g.add(s); s.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffe36b' }));
    spark.position.set(0, 0.33, 0); spark.name = 'spark'; g.add(spark);
    const eye = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
    for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), eye); e.scale.set(1.2, 0.7, 0.5); e.position.set(sx * 0.1, 0.02, 0.29); e.rotation.z = sx * 0.4; g.add(e); }
    bombProto = g; }
  katanaProto = buildKatana(kt.scene);
  ninja = buildNinja(nj);
  oni = buildOni(on);
}

function buildKatana(root) {
  // principal axis (PCA) -> +Y from handle to tip, grip point at origin
  root.updateMatrixWorld(true);
  const pts = [];
  root.traverse((o) => { if (!o.isMesh) return; const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i += 3) pts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld)); });
  const c = new THREE.Vector3(); pts.forEach((p) => c.add(p)); c.multiplyScalar(1 / pts.length);
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) { const d = [p.x - c.x, p.y - c.y, p.z - c.z]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] += d[i] * d[j]; }
  let ax = new THREE.Vector3(1, 1, 1).normalize();
  for (let it = 0; it < 50; it++) { ax = new THREE.Vector3(C[0] * ax.x + C[1] * ax.y + C[2] * ax.z, C[3] * ax.x + C[4] * ax.y + C[5] * ax.z, C[6] * ax.x + C[7] * ax.y + C[8] * ax.z).normalize(); }
  let mn = Infinity, mx = -Infinity; for (const p of pts) { const t = _v.subVectors(p, c).dot(ax); mn = Math.min(mn, t); mx = Math.max(mx, t); }
  const NB = 40, wid = new Array(NB).fill(0);
  for (const p of pts) { const d = _v.subVectors(p, c), t = d.dot(ax), b = clamp(Math.floor((t - mn) / (mx - mn) * NB), 0, NB - 1); wid[b] = Math.max(wid[b], d.addScaledVector(ax, -t).length()); }
  let tb = 0; for (let b = 0; b < NB; b++) if (wid[b] > wid[tb]) tb = b; // tsuba = widest section
  const tTs = mn + (tb + 0.5) / NB * (mx - mn);
  const handleAtMin = (tTs - mn) < (mx - tTs);
  if (!handleAtMin) ax.negate();
  const tsuba = c.clone().addScaledVector(ax, handleAtMin ? tTs : -tTs);
  const hEnd = handleAtMin ? mn : -mx;
  const grip = c.clone().addScaledVector(ax, ((handleAtMin ? tTs : -tTs) + hEnd) / 2);
  const len = mx - mn, s = KATANA_L / len;
  const q = new THREE.Quaternion().setFromUnitVectors(ax, new THREE.Vector3(0, 1, 0));
  const inner = new THREE.Group(); inner.add(root);
  root.position.sub(grip); // grip -> origin (before rotation, root has identity transform from loader)
  inner.quaternion.copy(q); inner.scale.setScalar(s);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; if (o.material.map) o.material.map.anisotropy = 4; } });
  const g = new THREE.Group(); g.add(inner);
  g.userData.tsubaY = (tsuba.clone().sub(grip)).dot(ax) * s;
  return g;
}

function stripRoot(clip, keepY = true) {
  for (const t of clip.tracks) {
    if (!/hips\.position$/i.test(t.name)) continue;
    const v = t.values, x0 = v[0], y0 = v[1], z0 = v[2];
    for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; if (!keepY) v[i + 1] = y0; }
  }
}
function subclip(clip, t0, t1, name) {
  const c = clip.clone(); c.name = name;
  c.tracks = c.tracks.map((tr) => {
    const times = tr.times, vs = tr.getValueSize(), T = [], V = [];
    const interp = tr.createInterpolant(new tr.ValueBufferType(vs));
    const push = (t) => { T.push(t - t0); V.push(...interp.evaluate(t)); };
    push(t0); for (let i = 0; i < times.length; i++) if (times[i] > t0 && times[i] < t1) push(times[i]); push(t1);
    return new tr.constructor(tr.name, T, V);
  });
  c.duration = t1 - t0; return c;
}
function findBone(root, re) { let b = null; root.traverse((o) => { if (!b && (o.isBone || o.type === 'Object3D') && re.test(o.name)) b = o; }); return b; }
/** time (s) in clip where bone's world speed peaks (search window fraction) */
function peakTime(model, mixer, clip, bone, f0 = 0, f1 = 1, mode = 'speed') {
  const a = mixer.clipAction(clip); a.reset().play(); a.setEffectiveWeight(1);
  let best = 0, bt = 0; const prev = new THREE.Vector3(), cur = new THREE.Vector3(); let first = true;
  for (let t = clip.duration * f0; t <= clip.duration * f1; t += 1 / 60) {
    mixer.setTime(t); model.updateMatrixWorld(true); bone.getWorldPosition(cur);
    const val = mode === 'high' ? cur.y : (first ? 0 : cur.distanceTo(prev));
    if (val > best) { best = val; bt = t; }
    prev.copy(cur); first = false;
  }
  a.stop(); return bt;
}

function buildNinja(gltf) {
  const model = gltf.scene;
  model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; if (o.material.map) o.material.map.anisotropy = 4; } });
  const box = new THREE.Box3().setFromObject(model), h = box.getSize(new THREE.Vector3()).y;
  const sc = NINJA_H / h; model.scale.setScalar(sc); model.position.y = -box.min.y * sc;
  const root = new THREE.Group(); root.add(model); scene.add(root);
  const mixer = new THREE.AnimationMixer(model);
  const clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
  for (const c of gltf.animations) stripRoot(c, !/jump/i.test(c.name));
  const hand = findBone(model, /RightHand$/i), spine = findBone(model, /Spine2$/i) || findBone(model, /Spine1$/i);
  // slash windows around the hand-speed peak
  const slashNames = ['Left_Slash', 'Right_Hand_Sword_Slash', 'Charged_Upward_Slash'].filter((n) => clips[n]);
  const slashes = slashNames.map((n) => {
    const c = clips[n], tp = peakTime(model, mixer, c, hand, 0.15, 0.85);
    const t0 = Math.max(0, tp - 0.3), t1 = Math.min(c.duration, tp + 0.36);
    return { clip: subclip(c, t0, t1, n + '_w'), hit: tp - t0 };
  });
  let draw = null;
  if (clips.Draw_Katana) { const c = clips.Draw_Katana; draw = { clip: c, grab: peakTime(model, mixer, c, hand, 0.05, 0.7, 'high') }; }
  let jump = null;
  const jc = clips.Basic_Jump || clips.Jump_Attack;
  if (jc) { const tp = peakTime(model, mixer, jc, hand, 0.2, 0.8); jump = { clip: subclip(jc, Math.max(0, tp - 0.55), Math.min(jc.duration, tp + 0.35), 'jump_w'), hit: Math.min(0.55, tp) }; }
  mixer.stopAllAction(); mixer.setTime(0);
  const A = {};
  const mk = (clip, loop) => { const a = mixer.clipAction(clip); a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !loop; return a; };
  A.idle = mk(clips.Combat_Stance || clips.Combat_Idle || gltf.animations[0], true);
  A.run = mk(clips.Running, true);
  A.slash = slashes.map((s) => ({ a: mk(s.clip, false), hit: s.hit, dur: s.clip.duration }));
  if (draw) A.draw = { a: mk(draw.clip, false), grab: draw.grab, dur: draw.clip.duration };
  if (jump) A.jump = { a: mk(jump.clip, false), hit: jump.hit, dur: jump.clip.duration };
  if (clips.Hit_Reaction) A.hit = { a: mk(clips.Hit_Reaction, false), dur: clips.Hit_Reaction.duration };
  if (clips.Victory_Cheer) A.win = { a: mk(clips.Victory_Cheer, true), dur: clips.Victory_Cheer.duration };
  A.idle.play(); A.run.play(); A.run.setEffectiveWeight(0);
  // katana + scabbard
  const kat = katanaProto.clone(true);
  const hs = new THREE.Vector3(); model.updateMatrixWorld(true);
  const scab = new THREE.Group();
  const sm = new THREE.MeshStandardMaterial({ color: '#1d1a2a', roughness: 0.35, metalness: 0.2 }), gm = new THREE.MeshStandardMaterial({ color: '#d9a84a', roughness: 0.3, metalness: 0.8 });
  const sl = KATANA_L * 0.74;
  const sb = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.03, sl, 10), sm); sb.scale.z = 0.62; sb.position.y = -sl / 2; scab.add(sb);
  for (const y of [-0.04, -sl * 0.35, -sl + 0.05]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.035, 10), gm); r.scale.z = 0.66; r.position.y = y; scab.add(r); }
  scab.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const N = {
    root, model, mixer, A, hand, spine, kat, scab, sc,
    x: 0, y: 0, vy: 0, vx: 0, ground: true, yaw: 0, act: null, actT: 0, actDur: 0, actHit: -1, hitDone: true, slashI: 0, cd: 0, drawn: false, hurtT: -9, visible: true,
    loco: 0,
  };
  // katana placement computed once in the bind pose, in character space, then stored bone-local
  const skinned = []; model.traverse((o) => { if (o.isSkinnedMesh) skinned.push(o); });
  skinned.forEach((m) => m.skeleton.pose()); model.updateMatrixWorld(true);
  const W = (b) => b.getWorldPosition(new THREE.Vector3());
  const basis = (y, zHint, pos) => { const Y = y.clone().normalize(), Z = zHint.clone().addScaledVector(Y, -zHint.dot(Y)).normalize(), X = new THREE.Vector3().crossVectors(Y, Z); return new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(pos); };
  const toLocal = (bone, Mw) => new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(Mw);
  const sp = W(spine);
  // back surface depth near spine2 height
  let backZ = sp.z - 0.12;
  { let mz = Infinity; const v = new THREE.Vector3(); for (const m of skinned) { const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i += 2) { v.fromBufferAttribute(a, i); m.applyBoneTransform(i, v); v.applyMatrix4(m.matrixWorld); if (Math.abs(v.y - sp.y) < 0.12 && Math.abs(v.x - sp.x) < 0.16) mz = Math.min(mz, v.z); } } if (mz < Infinity) backZ = mz; }
  const dir = new THREE.Vector3(0.36, -0.93, 0).normalize();          // toward the left hip
  const mouth = new THREE.Vector3(sp.x - 0.13, sp.y + 0.3, backZ - 0.045); // over the right shoulder (character right = -X)
  const back = new THREE.Vector3(0, 0, -1);
  const scabW = basis(dir.clone().negate(), back, mouth);
  const tsY = katanaProto.userData.tsubaY;
  const katBackW = basis(dir, back, mouth.clone().addScaledVector(dir, -(tsY + 0.012)));
  // fist grip: blade leaves the fist on the thumb side, slightly tilted toward the fingers
  const hb = (re) => findBone(model, re);
  const hp = W(hand), mid = hb(/RightHandMiddle1$/i), idx = hb(/RightHandIndex1$/i), pin = hb(/RightHandPinky1$/i);
  const fing = mid ? W(mid).sub(hp).normalize() : new THREE.Vector3(-1, 0, 0);
  let thumb = idx && pin ? W(idx).sub(W(pin)) : new THREE.Vector3(0, 0, 1);
  thumb.addScaledVector(fing, -thumb.dot(fing)).normalize();
  const palm = new THREE.Vector3().crossVectors(fing, thumb).normalize();
  const tilt = (+(Q.get('tilt') ?? 18)) * deg;
  const blade = thumb.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(fing, Math.sin(tilt)).normalize();
  const gripOff = +(Q.get('grip') ?? 0.075) * (NINJA_H / 2);
  const katHandW = basis(blade, palm, hp.clone().addScaledVector(fing, gripOff).addScaledVector(palm, +(Q.get('palm') ?? 0) ));
  const L = { scab: toLocal(spine, scabW), katBack: toLocal(spine, katBackW), katHand: toLocal(hand, katHandW) };
  const apply = (o, m) => { m.decompose(o.position, o.quaternion, o.scale); };
  N.mountBack = () => { spine.add(scab); apply(scab, L.scab); kat.removeFromParent(); spine.add(kat); apply(kat, L.katBack); N.drawn = false; };
  N.toHand = () => { kat.removeFromParent(); hand.add(kat); apply(kat, L.katHand); N.drawn = true; };
  N.mountBack();
  return N;
}
const deg = Math.PI / 180;

function buildOni(gltf) {
  const model = gltf.scene;
  model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const box = new THREE.Box3().setFromObject(model), h = box.getSize(new THREE.Vector3()).y;
  const sc = 5.0 / h; model.scale.setScalar(sc); model.position.y = -box.min.y * sc;
  const root = new THREE.Group(); root.add(model); root.visible = false; scene.add(root);
  root.position.set(0, -6, -7.4);
  const mixer = new THREE.AnimationMixer(model);
  for (const c of gltf.animations) stripRoot(c, true);
  const clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
  const hand = findBone(model, /right.?hand$/i) || findBone(model, /hand.?r$/i) || findBone(model, /RightHand/i);
  const pick = (re) => gltf.animations.find((c) => re.test(c.name));
  const throwC = pick(/throw/i), idleC = pick(/combat|idle|stance/i), tauntC = pick(/taunt|pound/i), hitC = pick(/hit/i), dieC = pick(/dying|death|die/i);
  const rel = throwC && hand ? peakTime(model, mixer, throwC, hand, 0.3, 0.85) : 1.2;
  mixer.stopAllAction(); mixer.setTime(0);
  const mk = (clip, loop) => { const a = mixer.clipAction(clip); a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = !loop; return a; };
  const A = { idle: mk(idleC, true), throw: throwC && mk(throwC, false), taunt: tauntC && mk(tauntC, false), hit: hitC && mk(hitC, false), die: dieC && mk(dieC, false) };
  A.idle.play();
  return { root, model, mixer, A, hand, rel, throwDur: throwC?.duration ?? 2, act: null, actT: 0, state: 'away', t: 0, queue: [] };
}

// ---------------------------------------------------------------- audio (WebAudio synth; same code renders the video soundtrack offline)
const NOTE = { D3: 146.83, F3: 174.61, G3: 196, A3: 220, Bb3: 233.08, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392, A4: 440, Bb4: 466.16, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, A5: 880 };
const SYN = (() => {
  const noiseCache = new WeakMap();
  const noise = (ctx) => { if (!noiseCache.has(ctx)) { const b = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate), d = b.getChannelData(0); const r = rng(1234); for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1; noiseCache.set(ctx, b); } return noiseCache.get(ctx); };
  const env = (ctx, t, a, d, v) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); return g; };
  const nz = (ctx, o, t, dur, type, f0, f1, q, v, a = 0.002) => {
    const s = ctx.createBufferSource(); s.buffer = noise(ctx); const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = env(ctx, t, a, dur, v); s.connect(f).connect(g).connect(o); s.start(t, R() * 0.5); s.stop(t + dur + a + 0.05);
  };
  const tone = (ctx, o, t, type, f0, f1, dur, v, a = 0.003) => {
    const s = ctx.createOscillator(); s.type = type; s.frequency.setValueAtTime(f0, t); s.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    const g = env(ctx, t, a, dur, v); s.connect(g).connect(o); s.start(t); s.stop(t + dur + a + 0.05);
  };
  return {
    kick: (c, o, t, v = 1) => { tone(c, o, t, 'sine', 160, 42, 0.32, 0.95 * v, 0.002); nz(c, o, t, 0.02, 'lowpass', 3000, 800, 0.7, 0.25 * v); },
    snare: (c, o, t, v = 1) => { nz(c, o, t, 0.16, 'highpass', 1800, 1200, 0.6, 0.42 * v); tone(c, o, t, 'triangle', 210, 160, 0.08, 0.25 * v); },
    clap: (c, o, t, v = 1) => { for (const dt of [0, 0.012, 0.024]) nz(c, o, t + dt, 0.09, 'bandpass', 1500, 1100, 1.2, 0.38 * v); },
    hat: (c, o, t, v = 1) => nz(c, o, t, 0.04, 'highpass', 8000, 7000, 0.7, 0.16 * v),
    taiko: (c, o, t, v = 1) => { tone(c, o, t, 'sine', 110, 58, 0.45, 0.8 * v); nz(c, o, t, 0.08, 'lowpass', 700, 200, 0.7, 0.35 * v); },
    bass: (c, o, t, f, dur, v = 1) => {
      const s = c.createOscillator(); s.type = 'sawtooth'; s.frequency.value = f; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4;
      lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(160, t + dur); const g = env(c, t, 0.005, dur, 0.32 * v);
      s.connect(lp).connect(g).connect(o); s.start(t); s.stop(t + dur + 0.1);
    },
    koto: (c, o, t, f, v = 1) => {
      for (const [type, m, vv] of [['triangle', 1, 0.3], ['sawtooth', 1.003, 0.08], ['sine', 2, 0.07]]) {
        const s = c.createOscillator(); s.type = type; s.frequency.setValueAtTime(f * m * 1.01, t); s.frequency.exponentialRampToValueAtTime(f * m, t + 0.04);
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(4200, t); lp.frequency.exponentialRampToValueAtTime(900, t + 0.5);
        const g = env(c, t, 0.002, 0.7, vv * v); s.connect(lp).connect(g).connect(o); s.start(t); s.stop(t + 0.8);
      }
    },
    slash: (c, o, t, v = 1) => { nz(c, o, t, 0.16, 'bandpass', 6500, 1300, 1.4, 0.5 * v, 0.01); nz(c, o, t, 0.07, 'highpass', 9000, 5000, 0.7, 0.12 * v); },
    squish: (c, o, t, size = 0.5, v = 1) => {
      const k = clamp(size, 0.3, 1.3);
      nz(c, o, t, 0.12 + k * 0.06, 'lowpass', 2600 / k, 380, 0.9, 0.55 * v); tone(c, o, t, 'sine', 260 / k, 70, 0.14, 0.45 * v);
      nz(c, o, t + 0.01, 0.05, 'bandpass', 3800, 2200, 3, 0.18 * v);
    },
    chop: (c, o, t, size = 1, v = 1) => { tone(c, o, t, 'sine', 130, 50, 0.22, 0.7 * v); nz(c, o, t, 0.18, 'lowpass', 1800, 300, 0.8, 0.5 * v); },
    thud: (c, o, t, size = 0.5, v = 1) => { tone(c, o, t, 'sine', 120 / clamp(size, 0.4, 1.4), 45, 0.12, 0.35 * v); nz(c, o, t, 0.06, 'lowpass', 900, 200, 0.7, 0.18 * v); },
    boom: (c, o, t, v = 1) => { tone(c, o, t, 'sine', 90, 30, 0.8, 1.0 * v, 0.005); nz(c, o, t, 0.9, 'lowpass', 5000, 120, 0.7, 0.9 * v, 0.004); nz(c, o, t, 0.25, 'highpass', 3000, 1500, 0.5, 0.3 * v); },
    shing: (c, o, t, v = 1) => { for (const [f, d] of [[2240, 0.9], [3410, 0.7], [5170, 0.5], [6900, 0.35]]) tone(c, o, t, 'sine', f, f * 0.995, d, 0.09 * v); nz(c, o, t, 0.25, 'bandpass', 7000, 3000, 2, 0.25 * v, 0.03); },
    gong: (c, o, t, v = 1) => { for (const [f, d, vv] of [[98, 2.6, 0.5], [147.3, 2.2, 0.28], [196.8, 1.8, 0.2], [263, 1.4, 0.12], [412, 1.0, 0.08]]) tone(c, o, t, 'sine', f * 1.02, f, d, vv * v, 0.01); },
    pop: (c, o, t, v = 1) => { tone(c, o, t, 'sine', 300, 900, 0.12, 0.4 * v); nz(c, o, t, 0.1, 'bandpass', 2500, 5000, 2, 0.2 * v); },
    hurt: (c, o, t, v = 1) => { tone(c, o, t, 'square', 330, 110, 0.25, 0.18 * v); },
    win: (c, o, t, v = 1) => { [NOTE.D5, NOTE.F5, NOTE.A5, NOTE.D5 * 2].forEach((f, i) => SYN.koto(c, o, t + i * 0.12, f, 1.2 * v)); },
  };
})();
// 2-bar loops, 16 steps per bar. "in" / hirajoshi flavoured D minor.
const MEL = [
  ['D5', 0], ['A4', 3], ['Bb4', 6], ['A4', 8], ['F4', 10], ['G4', 12], ['A4', 14],
  ['D5', 16], ['E5', 19], ['F5', 22], ['E5', 24], ['D5', 26], ['A4', 28], ['Bb4', 30],
];
const BASS = [['D3', 0, 3], ['D3', 3, 2], ['F3', 6, 2], ['D3', 8, 3], ['A3', 11, 2], ['G3', 14, 2], ['Bb3', 16, 3], ['Bb3', 19, 2], ['A3', 22, 2], ['G3', 24, 3], ['F3', 27, 2], ['A3', 30, 2]];
function musicStep(ctx, out, t, step, stage) { // step: global 16th index
  const s = step % 32, b = s % 16, S16 = BEAT / 4;
  if (b === 0 || b === 8 || (stage >= 2 && b === 11)) SYN.kick(ctx, out, t, 1);
  if (b === 4 || b === 12) (stage >= 3 ? SYN.clap : SYN.snare)(ctx, out, t, 0.9);
  if (b % 2 === 0) SYN.hat(ctx, out, t, b % 4 === 2 ? 1 : 0.55);
  if (stage >= 3 && b % 2 === 0) SYN.taiko(ctx, out, t, b % 8 === 0 ? 0.55 : 0.28);
  for (const [n, st, len] of BASS) if (st === s) SYN.bass(ctx, out, t, NOTE[n], len * S16 * 0.95, 1);
  if (stage >= 1) for (const [n, st] of MEL) if (st === s) SYN.koto(ctx, out, t, NOTE[n], stage >= 2 ? 0.9 : 0.75);
}
function sfx(ctx, out, t, e) {
  switch (e.kind) {
    case 'slash': SYN.slash(ctx, out, t, 0.9); break;
    case 'slice': (e.heavy ? SYN.chop : SYN.squish)(ctx, out, t, e.size, 1); break;
    case 'land': SYN.thud(ctx, out, t, e.size, 0.5); break;
    case 'boom': SYN.boom(ctx, out, t, 1); break;
    case 'draw': SYN.shing(ctx, out, t, 1); break;
    case 'stage': SYN.gong(ctx, out, t, 0.9); break;
    case 'birth': SYN.chop(ctx, out, t, 1.4, 1.1); SYN.pop(ctx, out, t + 0.25, 1); break;
    case 'hurt': SYN.hurt(ctx, out, t, 1); break;
    case 'win': SYN.win(ctx, out, t, 1); break;
    case 'throw': SYN.slash(ctx, out, t, 0.35); break;
  }
}
const audio = {
  ctx: null, out: null, music: null, on: true, step0: 0, nextStep: 0, t0: 0,
  init() {
    if (this.ctx || CAPTURE) return;
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    this.ctx = new C(); const comp = this.ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.out = this.ctx.createGain(); this.out.gain.value = 0.8; this.out.connect(comp).connect(this.ctx.destination);
    this.music = this.ctx.createGain(); this.music.gain.value = 0.55; this.music.connect(this.out);
  },
  resume() { this.ctx?.resume?.(); },
  play(e) { if (!this.ctx || !this.on || this.ctx.state !== 'running') return; sfx(this.ctx, this.out, this.ctx.currentTime + 0.005, e); },
  sync() { // schedule music on the game's beat grid
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime, S16 = BEAT / 4;
    if (this.t0 === 0) { this.t0 = now - G.time; this.nextStep = Math.ceil(G.time / S16); }
    while (this.t0 + this.nextStep * S16 < now + 0.12) {
      const t = this.t0 + this.nextStep * S16;
      if (t > now - 0.02 && this.on && G.mode !== 'title' && G.mode !== 'over') musicStep(this.ctx, this.music, t, this.nextStep, G.stage + 1);
      this.nextStep++;
    }
  },
};

// ---------------------------------------------------------------- objects
function addFaller(defKey, pos, vel, opt = {}) {
  const def = defKey === 'bomb' ? null : defs[defKey];
  const mesh = def ? partsMesh(def.parts) : bombProto.clone(true);
  scene.add(mesh);
  const f = { def, bomb: !def, mesh, p: pos.clone(), v: vel.clone(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 6, R() * 6, R() * 6)), w: new THREE.Vector3((R() - 0.5) * 4, (R() - 0.5) * 4, (R() - 0.5) * 4), r: def ? def.r : 0.31, born: G.time, arrive: opt.arrive ?? 0, fromOni: !!opt.fromOni, zFrom: opt.zFrom, zT: opt.zT ?? 0, t0: G.time, fuse: -1 };
  if (f.bomb) { f.q.identity(); f.w.set(0, 0, (R() - 0.5) * 2); bombsLive.push(f); }
  fallers.push(f); syncFaller(f);
  return f;
}
function removeFaller(f) { scene.remove(f.mesh); fallers.splice(fallers.indexOf(f), 1); const i = bombsLive.indexOf(f); if (i >= 0) bombsLive.splice(i, 1); }
function syncFaller(f) { f.mesh.position.copy(f.p); f.mesh.quaternion.copy(f.q); }

function addPiece(parts, defKey, pos, quat, vel, angv, opt = {}) {
  const st = partsStats(parts);
  if (st.n < 9) return null;
  for (const p of parts) p.geo.translate(-st.c.x, -st.c.y, -st.c.z);
  const mesh = partsMesh(parts); scene.add(mesh);
  const wp = st.c.clone().applyQuaternion(quat).add(pos);
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(wp.x, wp.y, wp.z).setRotation(quat).setLinvel(vel.x, vel.y, vel.z).setAngvel(angv).setLinearDamping(0.08).setAngularDamping(0.5).setCcdEnabled(st.r < 0.15));
  let cd = st.pts.length >= 12 ? RAPIER.ColliderDesc.convexHull(st.pts) : null;
  if (!cd) cd = RAPIER.ColliderDesc.ball(Math.max(0.05, st.r * 0.7));
  world.createCollider(cd.setDensity(0.9).setFriction(0.95).setRestitution(0.04), body);
  const pc = { parts, defKey, mesh, body, r: st.r, born: G.time, big: st.r > 0.3, whole: !!opt.whole, dying: -1, landed: false };
  pieces.push(pc); syncPiece(pc);
  // pile cap: retire the oldest
  let alive = pieces.filter((x) => x.dying < 0);
  if (alive.length > MAX_PIECES) for (let i = 0; i < alive.length - MAX_PIECES; i++) alive[i].dying = G.time;
  return pc;
}
function syncPiece(pc) { const t = pc.body.translation(), r = pc.body.rotation(); pc.mesh.position.set(t.x, t.y, t.z); pc.mesh.quaternion.set(r.x, r.y, r.z, r.w); }
function removePiece(pc) { scene.remove(pc.mesh); pc.mesh.geometry.dispose(); world.removeRigidBody(pc.body); pieces.splice(pieces.indexOf(pc), 1); }

/** slice an object (faller or piece) with world planes through `at` */
function sliceThing(src, planes, power = 1) {
  const def = defs[src.defKey ?? src.def.key], rings = def.cfg.rings;
  const pos = src.isPiece ? new THREE.Vector3().copy(src.body.translation()) : src.p.clone();
  const quat = src.isPiece ? new THREE.Quaternion().copy(src.body.rotation()) : src.q.clone();
  const vel = src.isPiece ? new THREE.Vector3().copy(src.body.linvel()) : src.v.clone().multiplyScalar(0.4);
  const qi = quat.clone().invert();
  let list = [{ parts: src.parts ?? def.parts, sep: new THREE.Vector3() }];
  for (const { n, p } of planes) {
    const nl = n.clone().applyQuaternion(qi), pl = p.clone().sub(pos).applyQuaternion(qi), d = nl.dot(pl);
    const next = [];
    for (const it of list) {
      const { A, B } = splitParts(it.parts, nl, d, rings);
      if (A.length) next.push({ parts: A, sep: it.sep.clone().addScaledVector(n, 1) });
      if (B.length) next.push({ parts: B, sep: it.sep.clone().addScaledVector(n, -1) });
    }
    list = next;
  }
  if (list.length < 2) return false;
  if (src.isPiece) removePiece(src); else removeFaller(src);
  for (const it of list) {
    const sv = vel.clone().addScaledVector(it.sep.normalize(), (def.cfg.heavy ? 2.2 : 1.7) * power); sv.y += 1.2;
    addPiece(it.parts, def.key, pos, quat, sv, { x: (R() - 0.5) * 9, y: (R() - 0.5) * 9, z: (R() - 0.5) * 9 });
  }
  burst(pos, def.cfg.juice, def.cfg.heavy ? 44 : 26, def.cfg.heavy ? 4.6 : 3.6, def.cfg.heavy ? 0.06 : 0.045);
  return true;
}

// ---------------------------------------------------------------- ninja control
const input = { left: false, right: false, slash: false, jump: false, ptr: null, ptrActive: false, dash: null, dragged: false };
function setAct(name, data, fade = 0.06) {
  const N = ninja; if (!data) return;
  if (N.act && N.act.a !== data.a) N.act.a.fadeOut(fade);
  data.a.reset().setEffectiveWeight(1).fadeIn(fade).play();
  N.act = data; N.actName = name; N.actT = 0; N.actDur = data.dur; N.actHit = data.hit ?? -1; N.hitDone = data.hit == null;
}
function endAct(fade = 0.15) { const N = ninja; if (N.act) N.act.a.fadeOut(fade); N.act = null; N.actName = null; }
function inZone(o, N) {
  const x = o.isPiece ? o.body.translation().x : o.p.x, y = o.isPiece ? o.body.translation().y : o.p.y;
  const reachUp = N.ground ? 2.75 : 3.3;
  return Math.abs(x - N.x) < 1.25 + o.r * 0.45 && y > N.y + 0.1 && y < N.y + reachUp + o.r * 0.4;
}
function tryJump() { const N = ninja; if (!N.ground || G.mode !== 'play' || !N.drawn) return; N.vy = 7.2; N.ground = false; ev('jump'); if (N.A.jump && !N.act) setAct('jump', N.A.jump, 0.05); }
function trySlash() {
  const N = ninja;
  if (G.mode !== 'play' && G.mode !== 'won') return;
  if (!N.drawn || N.cd > 0 || (N.actName === 'hit' && N.actT < 0.35)) return;
  N.cd = 0.2;
  const s = N.A.slash[N.slashI % N.A.slash.length]; N.slashI++;
  setAct('slash', s, 0.04);
  N.actHit = Math.min(s.hit, 0.1); // impact comes quickly; the clip keeps playing
  N.hitDone = false;
  ev('slash');
}
function doHit() {
  const N = ninja;
  const ang = (N.slashI % 2 ? 1 : -1) * (0.35 + R() * 0.5);
  trailT = G.time; trailA = ang; trailX = N.x; trailY = N.y + 1.35; trailFlip = N.slashI % 2 ? 1 : -1;
  const hits = [];
  for (const f of fallers) if (inZone(f, N)) hits.push(f);
  for (const pc of pieces) if (pc.big && pc.dying < 0 && !pc.whole && (G.time - pc.born < 1.6) && inZone({ isPiece: true, body: pc.body, r: pc.r }, N)) hits.push(Object.assign(pc, { isPiece: true }));
  let n = 0;
  for (const h of hits) {
    if (h.bomb) { explode(h, true); continue; }
    const pos = h.isPiece ? new THREE.Vector3().copy(h.body.translation()) : h.p;
    const a = ang + (R() - 0.5) * 0.5;
    const nrm = new THREE.Vector3(Math.sin(a), Math.cos(a), (R() - 0.5) * 0.25).normalize();
    const off = (R() - 0.5) * (h.r ?? 0.3) * 0.35;
    const planes = [{ n: nrm, p: pos.clone().addScaledVector(nrm, off) }];
    const def = defs[h.defKey ?? h.def.key];
    if (def.cfg.heavy && !h.isPiece) { const n2 = new THREE.Vector3(Math.cos(a), -Math.sin(a), (R() - 0.5) * 0.3).normalize(); planes.push({ n: n2, p: pos.clone() }); }
    const wasOni = h.fromOni;
    if (sliceThing(h, planes)) {
      n++; G.sliced++;
      G.combo = G.time - G.comboT < 1.05 ? G.combo + 1 : 1; G.comboT = G.time; G.best = Math.max(G.best, G.combo);
      ev('slice', { fruit: def.key, heavy: !!def.cfg.heavy, size: def.cfg.size, x: pos.x, y: pos.y });
      if (n === 1) popAt(pos, `+1 <span>${def.cfg.name}</span>`, 0.9);
      if (G.stage === 2 && (wasOni || G.mode === 'play') && G.bossHP > 0 && oni.state === 'fight') damageOni(1 + (G.combo >= 8 ? 1 : 0));
    }
  }
  if (n >= 2) popAt(new THREE.Vector3(N.x, N.y + 3.2, 0), `<span>x${n}</span> MULTI-SLICE`, 1.2);
  else if (n && G.combo >= 5 && G.combo % 5 === 0) popAt(new THREE.Vector3(N.x, N.y + 3.2, 0), `STREAK <span>x${G.combo}</span>`, 1.2);
}
function popAt(pos, html, scale = 1) { G.pops.push({ p: pos.clone(), html, t: G.time, scale }); }

function stepNinja(dt) {
  const N = ninja;
  N.cd = Math.max(0, N.cd - dt);
  // movement intent
  let dir = 0;
  const canMove = G.mode === 'play' || G.mode === 'won';
  if (canMove) {
    if (PILOT) dir = pilot.dir;
    else {
      dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      if (input.dash != null) { const dx = input.dash - N.x; if (Math.abs(dx) < 0.14) { input.dash = null; trySlash(); } else dir = Math.sign(dx) * 1.25; }
      else if (input.ptrActive && input.dragged && input.ptr != null) { const dx = input.ptr - N.x; dir = Math.abs(dx) > 0.12 ? Math.sign(dx) * clamp(Math.abs(dx) / 0.5, 0.35, 1) : 0; }
    }
  }
  const sp = 6.2;
  N.vx = lerp(N.vx, dir * sp, 1 - Math.exp(-dt * 16));
  if (N.actName === 'hit' && N.actT < 0.3) N.vx *= 0.5;
  N.x = clamp(N.x + N.vx * dt, -PW + 0.35, PW - 0.35);
  // ground = top of the pile under the ninja
  let gy = 0;
  for (const ox of [-0.22, 0, 0.22]) for (const oz of [-0.25, 0.1]) gy = Math.max(gy, surfaceAt(N.x + ox, oz, N.y + 4));
  if (N.ground) {
    if (gy >= N.y - 0.02) N.y = lerp(N.y, gy, 1 - Math.exp(-dt * 14));
    else { N.ground = false; N.vy = 0; }
  }
  if (!N.ground) {
    N.vy += G_NINJA * dt; N.y += N.vy * dt;
    if (N.y <= gy && N.vy <= 0) { N.y = gy; N.vy = 0; N.ground = true; if (N.actName === 'jump') endAct(0.12); }
  }
  ninjaBody.setNextKinematicTranslation({ x: N.x, y: N.y + 0.92, z: 0 });
  // facing
  let ty = 0;
  if (Math.abs(N.vx) > 0.6) ty = Math.sign(N.vx) * 1.25;
  if (N.actName === 'slash') ty = clamp((pilot.tx ?? N.x) - N.x, -1, 1) * 0.35;
  if (N.actName === 'draw' || N.actName === 'win') ty = 0;
  N.yaw = lerp(N.yaw, ty, 1 - Math.exp(-dt * 14));
  // animation
  if (N.act) {
    N.actT += dt;
    if (!N.hitDone && N.actT >= N.actHit) { N.hitDone = true; if (N.actName === 'slash' || N.actName === 'jump') doHit(); }
    if (N.actName === 'draw' && !N.drawn && N.actT >= N.A.draw.grab) { N.toHand(); ev('draw'); }
    const dur = N.actName === 'slash' ? Math.min(N.actDur, 0.5) : N.actDur;
    if (N.actName !== 'win' && N.actT >= dur) endAct(N.actName === 'slash' ? 0.12 : 0.2);
  }
  const moving = Math.abs(N.vx) > 0.8 && N.ground ? 1 : 0;
  N.loco = lerp(N.loco, moving, 1 - Math.exp(-dt * 10));
  const over = N.act ? 0 : 1;
  N.A.run.setEffectiveWeight(N.loco * over);
  N.A.idle.setEffectiveWeight((1 - N.loco) * over + 0.0001);
  N.A.run.timeScale = 1.15;
  N.mixer.update(dt);
  N.root.position.set(N.x, N.y, 0);
  N.root.rotation.y = N.yaw;
}

// ---------------------------------------------------------------- oni king
function oniStart() {
  oni.state = 'enter'; oni.t = 0; oni.root.visible = true; rock.visible = true;
  ev('oni');
}
function oniPlay(name, fade = 0.15) {
  const a = oni.A[name]; if (!a) return;
  if (oni.act && oni.act !== a) oni.act.fadeOut(fade);
  a.reset().setEffectiveWeight(1).fadeIn(fade).play(); oni.act = a; oni.actName = name; oni.actT = 0;
}
function damageOni(d) {
  G.bossHP = Math.max(0, G.bossHP - d);
  if (G.bossHP === 0 && oni.state === 'fight') { oni.state = 'dying'; oni.t = 0; oniPlay('die', 0.1); ev('oniDown'); win(); }
  else if (d >= 2 && oni.actName !== 'throw' && R() < 0.5) oniPlay('hit', 0.08);
}
function stepOni(dt) {
  if (!oni.root.visible) { rock.visible = false; return; }
  oni.t += dt;
  const baseY = 1.25;
  if (oni.state === 'enter') {
    const k = smooth(oni.t / 1.2);
    oni.root.position.y = lerp(-6, baseY, k); rock.position.y = lerp(-4, -0.1, k);
    if (oni.t > 1.2) { oni.state = 'fight'; oni.t = 0; oniPlay('taunt'); }
  } else if (oni.state === 'dying') {
    if (oni.t > 2.6) { oni.root.position.y -= dt * 3; rock.position.y -= dt * 3; }
    if (oni.t > 5) { oni.root.visible = false; oni.state = 'away'; }
  }
  if (oni.act && oni.actName !== 'die') {
    oni.actT += dt;
    const d = oni.act.getClip().duration;
    if (oni.actT >= d - 0.05) { oni.act.fadeOut(0.2); oni.act = null; oni.actName = null; }
  }
  // throws: queue of {release, target, kind, arrive}
  for (let i = oni.queue.length - 1; i >= 0; i--) {
    const q = oni.queue[i];
    if (!q.started && G.time >= q.release - oni.rel) { q.started = true; if (oni.state === 'fight') oniPlay('throw', 0.1); }
    if (G.time >= q.release) {
      oni.queue.splice(i, 1);
      if (oni.state !== 'fight') continue;
      const hp = new THREE.Vector3(); (oni.hand ?? oni.root).getWorldPosition(hp);
      const T = q.arrive - G.time;
      const tgt = new THREE.Vector3(q.x, q.y, (R() - 0.5) * 0.3);
      const vx = (tgt.x - hp.x) / T, vy = (tgt.y - hp.y + 0.5 * G_FALL * T * T) / T;
      addFaller(q.kind, hp, new THREE.Vector3(vx, vy, 0), { arrive: q.arrive, fromOni: true, zFrom: hp.z, zT: T });
      ev('throw');
    }
  }
  oni.A.idle.setEffectiveWeight(oni.act ? 0.0001 : 1);
  oni.mixer.update(dt);
}

// ---------------------------------------------------------------- bombs
function explode(f, slashed) {
  const pos = f.p.clone();
  removeFaller(f);
  burst(pos, '#ffd23a', 40, 6, 0.07, 0.6, 2); burst(pos, '#3a3442', 34, 3.5, 0.12, 1.0, 3); burst(pos, '#ff6a2a', 24, 5, 0.06, 0.5, 2);
  flashLight.position.copy(pos); flashLight.intensity = 60; view.shake = 0.35; G.flash = G.time;
  for (const pc of pieces) {
    const t = pc.body.translation(), d = _v.set(t.x - pos.x, t.y - pos.y, t.z - pos.z), L = d.length();
    if (L < 2.6) { const m = pc.body.mass(), k = (1 - L / 2.6) * 7 * m; d.normalize(); pc.body.applyImpulse({ x: d.x * k, y: (Math.abs(d.y) + 0.6) * k, z: d.z * k * 0.3 }, true); }
  }
  ev('boom', { x: pos.x, slashed });
  const N = ninja;
  if (slashed || Math.abs(pos.x - N.x) < 1.05 && Math.abs(pos.y - (N.y + 1)) < 1.6) hurt();
}
function hurt() {
  const N = ninja;
  if (G.time - N.hurtT < 1.0) return;
  N.hurtT = G.time; G.hearts = Math.max(0, G.hearts - 1); G.combo = 0;
  ev('hurt'); if (N.A.hit) setAct('hit', N.A.hit, 0.05);
  if (oni.state === 'fight' && R() < 0.7) oniPlay('taunt');
  if (G.hearts === 0 && !PILOT) gameOver();
}

// ---------------------------------------------------------------- spawning on the beat grid
const beatAt = (b) => G.stageBeat0 + b * BEAT;
function planStage(dt) {
  if (G.mode !== 'play') return;
  const st = G.stage, tNow = G.time;
  if (st < 2 && G.sliced - G.stageSliced0 >= STAGES[st].goal) { G.clearing = true; return; }
  const lead = st === 2 ? 2.2 : 2.0; // seconds between spawn and arrival
  while (G.nextArrive < tNow + lead + 0.01) {
    const a = G.nextArrive, bi = Math.round((a - G.stageBeat0) / BEAT);
    G.nextArrive += BEAT;
    if (st === 0) {
      const k = G.sliced - G.stageSliced0, dense = k > 8;
      if (bi % (dense ? 1 : 2) !== 0 && !(bi % 4 === 3 && k > 4)) continue;
      const pair = k > 12 && bi % 8 === 4;
      spawnAt(a, SMALL[Math.floor(R() * SMALL.length)], pair);
    } else if (st === 1) {
      if (bi % 4 === 0) spawnAt(a, HEAVY[Math.floor(R() * HEAVY.length)], false, true);
      else if (bi % 2 === 1 || bi % 4 === 2 && R() < 0.4) spawnAt(a, SMALL[Math.floor(R() * SMALL.length)], false);
      if (bi % 16 === 10 && G.sliced - G.stageSliced0 > 12) spawnAt(a, 'bomb', false);
    } else if (st === 2) {
      if (oni.state !== 'fight' || G.bossHP <= 0) continue;
      if (bi % 2 === 0) {
        const bomb = bi % 6 === 4 || (bi % 10 === 8 && G.bossHP < 25);
        const kind = bomb ? 'bomb' : (bi % 8 === 0 ? HEAVY[Math.floor(R() * HEAVY.length)] : SMALL[Math.floor(R() * SMALL.length)]);
        const x = pickX(bomb);
        const y = (surfaceAt(x) || 0) + (bomb ? 1.0 : 1.55);
        oni.queue.push({ release: a - 1.45, arrive: a, x, y, kind });
      } else if (bi % 4 === 1) spawnAt(a, SMALL[Math.floor(R() * SMALL.length)], false);
    }
  }
}
function pickX(bomb) {
  let x;
  for (let k = 0; k < 6; k++) { x = clamp(G.lastX + (R() - 0.5) * 3.6, -PW + 0.6, PW - 0.6); if (Math.abs(x - G.lastX) > 0.5) break; }
  if (!bomb) G.lastX = x;
  return x;
}
function spawnAt(arrive, kind, pair = false, heavy = false) {
  const x = pickX(kind === 'bomb');
  const T = arrive - G.time;
  const top = view.baseY + view.lift + view.halfV + 0.8;
  const yT = (surfaceAt(x) || 0) + (kind === 'bomb' ? 0.9 : heavy ? 1.7 : 1.55);
  const vy = (yT - top + 0.5 * G_FALL * T * T) / T;
  addFaller(kind, new THREE.Vector3(x, top, (R() - 0.5) * 0.4), new THREE.Vector3(0, vy, 0), { arrive });
  if (pair) addFaller(SMALL[Math.floor(R() * SMALL.length)], new THREE.Vector3(clamp(x + (R() < 0.5 ? -0.75 : 0.75), -PW + 0.4, PW - 0.4), top + 0.35, (R() - 0.5) * 0.4), new THREE.Vector3(0, vy, 0), { arrive });
}

function stepFallers(dt) {
  for (let i = fallers.length - 1; i >= 0; i--) {
    const f = fallers[i];
    f.v.y -= G_FALL * dt; f.p.addScaledVector(f.v, dt);
    if (f.zT) { const k = clamp((G.time - f.t0) / f.zT, 0, 1); f.p.z = lerp(f.zFrom, 0, k); }
    _q.setFromAxisAngle(_v.copy(f.w).normalize(), f.w.length() * dt); f.q.premultiply(_q);
    if (f.bomb) { const sp = f.mesh.getObjectByName('spark'); if (sp) sp.scale.setScalar(0.7 + Math.abs(Math.sin(G.time * 31 + i)) * 0.8); }
    const gy = surfaceAt(f.p.x, f.p.z * 0.5, f.p.y + 1);
    if (f.p.y - f.r * 0.8 <= gy && (!f.zT || G.time - f.t0 > f.zT)) {
      if (f.bomb) { explode(f, false); continue; }
      // missed whole fruit joins the pile
      removeFaller(f);
      const pc = addPiece(f.def.parts.map((p) => ({ geo: p.geo.clone(), mat: p.mat })), f.def.key, f.p, f.q, new THREE.Vector3(0, f.v.y * 0.3, 0), { x: f.w.x, y: f.w.y, z: f.w.z }, { whole: true });
      G.combo = 0; ev('miss', { fruit: f.def.key }); popAt(f.p, '<span style="color:#cfe0ff">miss</span>', 0.8);
      continue;
    }
    if (f.p.y < -3) removeFaller(f);
    syncFaller(f);
  }
}
function stepPieces(dt) {
  let top = 0;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const pc = pieces[i];
    if (pc.dying >= 0) { const k = Math.min(1, 1 - (G.time - pc.dying) / 0.35); if (k <= 0) { removePiece(pc); continue; } pc.mesh.scale.setScalar(k); }
    syncPiece(pc);
    const t = pc.body.translation();
    if (!pc.landed && G.time - pc.born > 0.15) { const v = pc.body.linvel(); if (v.y > -0.6 && t.y < 6) { pc.landed = true; if (G.time - (G.lastLand ?? 0) > 0.06) { G.lastLand = G.time; ev('land', { size: pc.r * 2 }); } } }
    if (pc.dying < 0 && pc.landed && Math.abs(t.x) < PW - 0.2) { const v = pc.body.linvel(); if (v.x * v.x + v.y * v.y + v.z * v.z < 0.3) top = Math.max(top, t.y + pc.r * 0.5); }
  }
  G.pile = lerp(G.pile, top, top > G.pile ? 0.05 : 0.01);
}

// ---------------------------------------------------------------- flow
const HUD = Object.fromEntries(['sliced', 'combo', 'stageN', 'stageT', 'hearts', 'boss', 'bossFill', 'towerH', 'pops', 'banner', 'load', 'help', 'mute', 'flash', 'go', 'demo'].map((id) => [id, document.getElementById(id)]));
const PEACH_SVG = '<svg class="heart" viewBox="0 0 40 40"><path d="M20 36C9 36 3 28 3 20 3 11 10 6 16 7c2 .4 3 1.3 4 2.6C21 8.3 22 7.4 24 7c6-1 13 4 13 13 0 8-6 16-17 16z" fill="#ff9e7a" stroke="#fff" stroke-width="2.5"/><path d="M20 9c0-4 2-6 6-7-1 4-3 6-6 7z" fill="#5fae46"/><path d="M20 10c-2 6-2 14 0 24" stroke="#e86a54" stroke-width="2" fill="none"/></svg>';
let heartsShown = -1;
function banner(text, sub, dur = 2.2) { G.banner = { text, sub, t: G.time, dur }; }

function resetWorld() {
  for (const f of [...fallers]) removeFaller(f);
  for (const pc of [...pieces]) removePiece(pc);
  parts.length = 0;
  Object.assign(G, { stageSliced0: 0, clearing: false, clearT: null, sliced: 0, combo: 0, comboT: -9, best: 0, hearts: 5, bossHP: BOSS_HP, won: false, pile: 0, stage: 0 });
  oni.root.visible = false; oni.state = 'away'; oni.queue.length = 0; rock.visible = false;
  ninja.x = 0; ninja.y = 0; ninja.vy = 0; ninja.vx = 0; ninja.ground = true; ninja.yaw = 0; endAct(0); ninja.kat.removeFromParent(); ninja.mountBack();
  if (ninja.A.win) ninja.A.win.a.stop();
  setSky(0, true);
}
function startGame() {
  resetWorld();
  G.mode = 'intro'; G.stageT = 0; G.introT = G.time;
  document.body.classList.add('playing'); HUD.help.style.display = 'none';
  // giant peach sits in the middle; Momotaro is inside
  G.giant = addFaller('giant', new THREE.Vector3(0, defs.giant.r * 0.92, 0), new THREE.Vector3(), {});
  G.giant.q.setFromEuler(new THREE.Euler(0, 0.3, 0)); G.giant.w.set(0, 0, 0); G.giant.static = true;
  ninja.root.visible = false;
}
function stepIntro() {
  const t = G.time - G.introT;
  const gp = G.giant;
  if (gp && t < 0.9) { gp.p.y = defs.giant.r * 0.92 + Math.abs(Math.sin(t * 18)) * 0.03 * smooth(t / 0.9); syncFaller(gp); }
  if (gp && t >= 0.9) { // the peach splits open
    trailT = G.time; trailA = 0.15; trailX = 0; trailY = 1.4; trailFlip = 1;
    const n = new THREE.Vector3(1, 0.08, 0.02).normalize();
    sliceThing(gp, [{ n, p: gp.p.clone() }], 1.1);
    G.giant = null; ev('birth');
    ninja.root.visible = true; ninja.y = 0.3; ninja.vy = 7.5; ninja.ground = false; ninja.x = 0;
    if (ninja.A.jump) setAct('jump', ninja.A.jump, 0.01);
    popAt(new THREE.Vector3(0, 3.4, 0), '<span>MOMOTARO</span> IS BORN', 1.3);
  }
  if (!gp && ninja.ground && !ninja.drawStarted && t > 1.2) { ninja.drawStarted = true; setAct('draw', ninja.A.draw, 0.1); }
  if (ninja.drawStarted && ninja.drawn && ninja.actName !== 'draw') { ninja.drawStarted = false; nextStage(0); }
  if (t > 6 && !ninja.drawn) { ninja.toHand(); nextStage(0); }
  if (gp == null && ninja.root.visible && ninja.vy !== 0) { /* in air */ }
}
function nextStage(s) {
  G.stage = s; G.mode = 'play'; G.stageT = G.time; G.stageSliced0 = G.sliced;
  if (s === 1) for (const pc of pieces) if (pc.defKey === 'giant' && pc.dying < 0) pc.dying = G.time + R() * 0.3;
  G.stageBeat0 = Math.ceil((G.time + 0.01) / (BEAT * 4)) * BEAT * 4; // bar-aligned
  G.nextArrive = G.stageBeat0 + (s === 2 ? BEAT * 8 : BEAT * 4);
  const S = STAGES[s];
  banner(`STAGE ${S.n}`, S.name, 2.4); ev('stage', { stage: s });
  HUD.stageN.textContent = `STAGE ${S.n}`; HUD.stageT.textContent = S.name;
  if (s === 2) { setSky(1); oniStart(); G.bossHP = BOSS_HP; }
}
function win() {
  G.won = true; G.mode = 'won'; G.wonT = G.time;
  setTimeout(() => {}, 0);
  banner('ONI DEFEATED!', 'THE ORCHARD IS SAFE', 3.5); ev('win');
}
function gameOver() {
  G.mode = 'over'; banner('GAME OVER', `SLICED ${G.sliced} · BEST COMBO x${G.best}`, 99);
  setTimeout(() => { HUD.help.querySelector('h1').textContent = 'GAME OVER'; HUD.help.querySelector('h2').textContent = `SLICED ${G.sliced} · PILE ${G.pile.toFixed(1)} m`; HUD.go.textContent = 'PLAY AGAIN'; document.body.classList.remove('playing'); HUD.help.style.display = ''; }, 1500);
}
let skyK = 0, skyTarget = 0;
function setSky(k, now = false) { skyTarget = k; if (now) skyK = k; }
function stepSky(dt) {
  skyK = lerp(skyK, skyTarget, 1 - Math.exp(-dt * 1.2));
  const c = (i) => new THREE.Color(SKY_DAY[i]).lerp(new THREE.Color(SKY_ONI[i]), skyK);
  skyU.top.value.copy(c(0)); skyU.mid.value.copy(c(1)); skyU.bot.value.copy(c(2)); scene.fog.color.copy(c(3));
  hemi.intensity = lerp(1.15, 0.8, skyK); sun.color.set('#fff0d8').lerp(new THREE.Color('#ffb08a'), skyK);
}

function stepGame(dt) {
  if (G.mode === 'intro') stepIntro();
  if (G.mode === 'play') {
    const S = STAGES[G.stage];
    if (G.stage < 2 && G.clearing) {
      if (fallers.length === 0 && !pieces.some((pc) => pc.big && !pc.whole && G.time - pc.born < 1.2)) { G.clearT = G.clearT ?? G.time; if (G.time - G.clearT > 0.6) { G.clearing = false; G.clearT = null; nextStage(G.stage + 1); } }
    }
  }
  if (G.mode === 'won') {
    const t = G.time - G.wonT;
    if (t > 1.6 && ninja.actName !== 'win' && ninja.A.win) setAct('win', ninja.A.win, 0.3);
    if (t > 9) {
      if (PILOT || CAPTURE) { setSky(0); nextStage(0); if (ninja.A.win) { ninja.A.win.a.fadeOut(0.3); endAct(0.3); } }
      else if (!G.shownWin) { G.shownWin = true; HUD.help.querySelector('h1').textContent = 'YOU WIN!'; HUD.help.querySelector('h2').textContent = `SLICED ${G.sliced} · PILE ${G.pile.toFixed(1)} m · BEST COMBO x${G.best}`; HUD.go.textContent = 'PLAY AGAIN'; document.body.classList.remove('playing'); HUD.help.style.display = ''; }
    }
  }
}

// ---------------------------------------------------------------- autopilot (demo + video capture)
const pilot = { dir: 0, tx: 0 };
function stepPilot() {
  if (!PILOT) return;
  const N = ninja;
  if (G.mode !== 'play' && G.mode !== 'won') { pilot.dir = 0; return; }
  // next target: earliest arrival among fruit (not bombs)
  let tgt = null;
  for (const f of fallers) if (!f.bomb && f.arrive && f.arrive > G.time - 0.3 && (!tgt || f.arrive < tgt.arrive)) tgt = f;
  let tx = tgt ? tgt.p.x : N.x;
  if (!tgt) { // chase big chunks from heavy fruit for re-slices
    for (const pc of pieces) if (pc.big && !pc.whole && pc.dying < 0 && G.time - pc.born < 1.2) { tx = pc.body.translation().x; break; }
  }
  // stay away from bombs that are about to land or be in reach
  for (const b of bombsLive) {
    const tl = b.arrive ? b.arrive - G.time : 1;
    if (tl < 1.7 && Math.abs(b.p.x - tx) < 1.7) tx = b.p.x + (tx >= b.p.x ? 1.85 : -1.85);
    if (Math.abs(tx) > PW - 0.4) tx = b.p.x + (tx > 0 ? -1.85 : 1.85);
  }
  tx = clamp(tx, -PW + 0.4, PW - 0.4);
  pilot.tx = tx;
  const dx = tx - N.x; pilot.dir = Math.abs(dx) > 0.1 ? Math.sign(dx) * clamp(Math.abs(dx) / 0.6, 0.3, 1) : 0;
  // slash on the beat grid (8th notes) when something sliceable is in reach and no bomb is
  const g = BEAT / 2, ph = ((G.time - G.stageBeat0) / g) % 1;
  const onGrid = ph < DT * 1.01 / g || ph > 1 - 1e-6;
  if (!onGrid) return;
  let ok = false, bomb = false;
  const probe = { ...N, y: N.y };
  for (const f of fallers) if (inZone(f, probe)) { if (f.bomb) bomb = true; else if (!f.arrive || G.time >= f.arrive - 0.06) ok = true; }
  for (const pc of pieces) if (pc.big && !pc.whole && pc.dying < 0 && G.time - pc.born < 1.6 && G.time - pc.born > 0.2 && inZone({ isPiece: true, body: pc.body, r: pc.r }, probe)) ok = true;
  if (ok && !bomb) trySlash();
}

// ---------------------------------------------------------------- input
addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (['ArrowLeft', 'KeyA'].includes(e.code)) input.left = true;
  if (['ArrowRight', 'KeyD'].includes(e.code)) input.right = true;
  if (['Space', 'KeyJ', 'KeyK', 'Enter'].includes(e.code)) { e.preventDefault(); if (G.mode === 'title' || G.mode === 'over') begin(false); else trySlash(); }
  if (['ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); tryJump(); }
});
addEventListener('keyup', (e) => {
  if (['ArrowLeft', 'KeyA'].includes(e.code)) input.left = false;
  if (['ArrowRight', 'KeyD'].includes(e.code)) input.right = false;
});
const ray = new THREE.Raycaster(), plane0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
function ptrX(e) { const r = canvas.getBoundingClientRect(); ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: -((e.clientY - r.top) / r.height) * 2 + 1 }, camera); const p = new THREE.Vector3(); ray.ray.intersectPlane(plane0, p); return p ? p.x : null; }
let down0 = null;
canvas.addEventListener('pointerdown', (e) => {
  if (G.mode !== 'play' && G.mode !== 'won') return;
  audio.resume();
  input.ptrActive = true; input.dragged = false; input.ptr = ptrX(e); down0 = { x: e.clientX, y: e.clientY, t: performance.now() };
  const x = clamp(input.ptr ?? ninja.x, -PW + 0.35, PW - 0.35);
  if (Math.abs(x - ninja.x) < 0.45) { input.dash = null; trySlash(); } else input.dash = x; // tap = dash there and slash
});
canvas.addEventListener('pointermove', (e) => { if (input.ptrActive) { input.ptr = ptrX(e); if (down0 && Math.abs(e.clientX - down0.x) > 18) { input.dragged = true; input.dash = null; } } if (down0 && down0.y - e.clientY > 60 && performance.now() - down0.t < 400) { tryJump(); down0 = null; } });
const ptrUp = () => { if (input.dragged) trySlash(); input.ptrActive = false; input.dragged = false; down0 = null; };
canvas.addEventListener('pointerup', ptrUp); canvas.addEventListener('pointercancel', ptrUp);
function begin(demo) { audio.init(); audio.resume(); audio.t0 = 0; PILOT = demo; startGame(); }
HUD.go.addEventListener('click', () => begin(false));
HUD.demo.addEventListener('click', () => begin(true));
HUD.mute.addEventListener('click', () => { audio.on = !audio.on; HUD.mute.style.opacity = audio.on ? 1 : 0.4; if (audio.music) audio.music.gain.value = audio.on ? 0.55 : 0; });

// ---------------------------------------------------------------- tick / draw
function tick() {
  G.tick++; G.time += DT;
  planStage(DT);
  stepPilot();
  stepNinja(DT);
  stepOni(DT);
  stepFallers(DT);
  world.step();
  stepPieces(DT);
  stepParts(DT);
  stepGame(DT);
  stepSky(DT);
  // petals
  for (let i = 0; i < PET_N; i++) { petPos[i * 3 + 1] -= DT * 0.5; petPos[i * 3] += Math.sin(G.time * 1.3 + i) * DT * 0.3; if (petPos[i * 3 + 1] < 0) petPos[i * 3 + 1] += 12 + view.lift; }
  petGeo.attributes.position.needsUpdate = true;
  if (!LIFT_IN_DRAW) view.lift = lerp(view.lift, Math.max(0, ninja.y - 0.6) * 0.85, 0.06); // camera follows the ninja up the pile (in tick: deterministic)
  view.shake = Math.max(0, view.shake - DT);
  flashLight.intensity *= 0.86;
  G.pops = G.pops.filter((p) => G.time - p.t < 0.8);
}
const _p = new THREE.Vector3();
function draw() {
  if (LIFT_IN_DRAW) view.lift = lerp(view.lift, Math.max(0, ninja.y - 0.6) * 0.85, 0.06); // legacy (video recording of 5 Dec 2026)
  const sh = view.shake > 0 ? view.shake * 0.35 : 0;
  const cy = view.baseY + view.lift;
  camera.position.set(Math.sin(G.time * 70) * sh, cy + 0.55 + Math.cos(G.time * 63) * sh, view.D);
  camera.lookAt(0, cy, 0);
  sun.position.set(4, 13 + view.lift, 9); sun.target.position.set(0, 1.5 + view.lift, 0);
  // trail
  const tk = (G.time - trailT) / 0.16;
  trailMat.opacity = tk < 1 ? (1 - tk) * 0.85 : 0;
  trail.position.set(trailX, trailY, 0.35); trail.rotation.set(0, 0, trailA + (trailFlip > 0 ? 0 : Math.PI) + tk * 0.5); trail.scale.setScalar(0.9 + tk * 0.25);
  drawParts();
  renderer.render(scene, camera);
  drawHUD();
}
function drawHUD() {
  HUD.sliced.textContent = G.sliced;
  HUD.combo.innerHTML = G.combo >= 2 && G.time - G.comboT < 1.2 ? `STREAK <span style="color:#ffd400">x${G.combo}</span>` : '&nbsp;';
  if (heartsShown !== G.hearts) { heartsShown = G.hearts; HUD.hearts.innerHTML = Array.from({ length: 5 }, (_, i) => PEACH_SVG.replace('class="heart"', `class="heart${i < G.hearts ? '' : ' off'}"`)).join(''); }
  HUD.towerH.textContent = `${G.pile.toFixed(1)} m`;
  HUD.boss.style.display = oni.root.visible && G.stage === 2 ? 'block' : 'none';
  HUD.bossFill.style.width = `${(G.bossHP / BOSS_HP) * 100}%`;
  // banner
  if (G.banner) {
    const t = G.time - G.banner.t, d = G.banner.dur;
    const a = t < 0.25 ? t / 0.25 : t > d - 0.4 ? Math.max(0, (d - t) / 0.4) : 1;
    HUD.banner.innerHTML = `${G.banner.text}<small>${G.banner.sub}</small>`;
    HUD.banner.style.opacity = a; HUD.banner.style.transform = `translate(-50%,-50%) scale(${0.85 + 0.15 * smooth(t / 0.25)})`;
    if (t > d) G.banner = null;
  } else HUD.banner.style.opacity = 0;
  // pops
  const r = canvas.getBoundingClientRect();
  let html = '';
  for (const p of G.pops) {
    const t = (G.time - p.t) / 0.8;
    _p.copy(p.p); _p.y += t * 0.8; _p.project(camera);
    const x = (_p.x * 0.5 + 0.5) * r.width, y = (-_p.y * 0.5 + 0.5) * r.height;
    html += `<div class="pop" style="left:${x}px;top:${y}px;opacity:${t < 0.15 ? t / 0.15 : 1 - smooth((t - 0.6) / 0.4)};transform:translate(-50%,-50%) scale(${p.scale * (0.8 + 0.2 * smooth(t / 0.15))})">${p.html}</div>`;
  }
  HUD.pops.innerHTML = html;
  const fl = G.flash != null ? Math.max(0, 1 - (G.time - G.flash) / 0.25) : 0;
  HUD.flash.style.opacity = fl * 0.55;
}

// ---------------------------------------------------------------- boot
try {
  await loadAll();
} catch (err) {
  console.error(err); HUD.load.textContent = 'could not load: ' + err.message; window.__error = String(err.message || err); throw err;
}
HUD.load.style.display = 'none';
resetWorld();
window.__game = {
  G, step(n = 1) { for (let i = 0; i < n; i++) tick(); }, draw,
  events: () => G.events, state: () => ({ tick: G.tick, time: G.time, mode: G.mode, stage: G.stage, sliced: G.sliced, hearts: G.hearts, boss: G.bossHP, pile: G.pile, pieces: pieces.length, ninja: { x: ninja.x, y: ninja.y } }),
  start: (demo = true) => begin(demo), ninja: () => ninja, oni: () => oni, setAct: (n) => setAct(n, ninja.A[n]),
  pose(name, t) { // tool: freeze the ninja at clip time t (for katana tuning)
    const N = ninja; N.mixer.stopAllAction(); const d = name === 'idle' ? { a: N.A.idle } : Array.isArray(N.A[name]) ? N.A[name][0] : N.A[name];
    d.a.reset().play(); d.a.setEffectiveWeight(1); N.mixer.setTime(t); N.root.updateMatrixWorld(true);
  },
  cam(px, py, pz, tx, ty, tz) { camera.position.set(px, py, pz); camera.lookAt(tx, ty, tz); renderer.render(scene, camera); },
  hand: () => ninja.toHand(), back: () => { ninja.kat.removeFromParent(); ninja.mountBack(); },
  BEAT, SYN, musicStep, sfx,
};
window.__ready = true;
if (CAPTURE && !Q.has('tool')) { begin(true); }
else { HUD.help.style.display = ''; if (Q.has('autoplay')) begin(PILOT); }
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (CAPTURE) return;
  const dt = Math.min(0.1, (now - last) / 1000); last = now; acc += dt;
  let n = 0; while (acc >= DT && n < 6) { tick(); acc -= DT; n++; }
  if (n === 6) acc = 0;
  audio.sync();
  draw();
}
requestAnimationFrame(frame);
