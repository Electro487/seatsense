// Landing page (index.html). The plan behind it is in PROGRESS.md, section "Website plan";
// the look comes from the Figma file "SeatSense" (landing frames 1-5, How it works, footer).
//
// Page layout: a tall .story section with a sticky viewport. Scrolling through .story
// drives the 3D building (p below) and switches the text panels (hero, floors, ground,
// room, cta: each .panel has a data-from). The building is drawn straight on the page's
// gradient (no frame) and glides onto the empty .slot of the current panel. After the
// story: "How it works" + footer.
//
// The college block (ING block) is a Blender model: public/models/ing_block.glb, built by
// blender/build_ing_block.py (built from the user's photos of the real building; how to
// rebuild it is at the top of that script). L-shaped, 3 floors + roof. Each floor has
// its rooms, corridors, doors, stairs and toilets, seen from outside / above - no
// furniture. The model has one node per piece (Floor_0..2, Roof), a "room_<id>" tile per
// room (its rectangle in the node's extras), and materials named as in MAT_SPEC below.
// If the model cannot be loaded the page still works, without the 3D view.
//
// Scroll story (p = scroll progress 0..1):
//   0    - 0.34  floor slices + roof apart, the building turns (hero, "three floors")
//   0.34 - 0.5   the floors come together
//   0.5  - 0.62  the camera floor (ground floor) is picked: the floors above lift + fade
//   0.62 - 0.80  the camera room lights up, the camera moves above it (outside view)
//   0.88 - 1     call to action: the building shrinks into the teal band's thumbnail
// "Open the room" goes to NEXT_PAGE. Today that is the live 2D seat map (/live/);
// later it will be the inside 3D view of the room with live seat colours (+ login first).
// Log in / Sign up links and the signed-in header are plain Django template code (index.html).
//
// Test hook: ?p=0.8 fixes the scroll progress.
// ?backend=... is passed on to the next page.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WS } from './backend.js';

const FLOORS = 3;          // ground, 1st, 2nd (the roof band is one more piece on top)
const REAL_FLOOR = 0;      // the camera is on the ground floor
const REAL_ROOM = 'G-R6';  // which room has the camera: ground floor, back row, by the steel stair
const NEXT_PAGE = document.body.dataset.next || '/live/';
const H = 3.6;             // floor-to-floor height (m)
const SLAB = 0.3;          // slab thickness
const GAP = 6.0;           // extra space between pieces when pulled apart
const BASE_ROT = -0.62;    // final turn: inner corner of the L towards the viewer (like the photos)
const ROOM_ROT = -0.3;     // turn while looking at the room (main facade more frontal)

// Django puts the address of the .glb in <body data-model>.
const MODEL_URL = document.body.dataset.model;

// Footprint in metres (same numbers as the Blender script; the model carries its own copy).
// x to the right, z towards the viewer, inner corner of the L at (0,0).
//   long wing  (glass strips, steel stair at its end): x -14.5..13,  z -15..0.75
//   short wing (porch / balcony, green end with logo):  x -14.5..0,   z -15..9.2
//   (the 2nd floor reaches z 11.1 over the short wing's end)
// Room ids: <G|1>-<R1..R3 long wing front | R4..R6 long wing back | L1..L4 short wing>,
// 2-<R1, R2 long wing halls | L1 short wing hall>.
const FOOTPRINT = [[-14.5, -15], [13, -15], [13, 0.75], [0, 0.75], [0, 9.2], [-14.5, 9.2]];
const CENTER = { x: -0.75, z: -2.9 };  // pivot for turning (middle of the footprint)

const COLORS = {
  white: 0xe3e8ee,
  green: 0x9fcb93,
  glass: 0x3f78c0,
  frame: 0x8e98a4,
  slab: 0xd9dee5,
  metal: 0x3b4048,
  tile: 0x56627f,
  part: 0xc9d0da,
  edge: 0x9aa6c0,
  accent: 0x5eead4,
};

const params = new URLSearchParams(location.search);
const forcedP = params.has('p') ? clamp(Number(params.get('p')) || 0, 0, 1) : null;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- small helpers ----------
function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function seg(p, a, b) { return clamp((p - a) / (b - a), 0, 1); }
function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

// ---------- links: keep ?backend= ----------
function nextHref() {
  const b = params.get('backend');
  return NEXT_PAGE + (b ? '?backend=' + encodeURIComponent(b) : '');
}
const $ = (id) => document.getElementById(id);
for (const id of ['skip', 'open-map', 'open-room', 'foot-live']) $(id).href = nextHref();
$('room-tag').textContent = `Room ${REAL_ROOM}`;
let leaving = false;
function goNext() {
  if (leaving) return;
  leaving = true;
  location.href = nextHref();
}

// ---------- renderer (the page still works without WebGL) ----------
// The canvas covers the whole sticky viewport (no frame around the building); the
// building is aimed at the current panel's .slot with camera.setViewOffset (see applyView).
const canvas = $('stage');
let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
} catch (err) {
  console.warn('No WebGL, 3D view off:', err);
  canvas.hidden = true;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 800);
// Lit for the light page background: soft sky light, one warm sun with soft shadows
// (floors shade each other, the building shades the ground) and a cool fill from behind.
scene.add(new THREE.HemisphereLight(0xffffff, 0x9db4c8, 1.05));
const sun = new THREE.DirectionalLight(0xfff4e5, 2.6);
sun.position.set(-34, 62, 44);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -48;
sun.shadow.camera.right = 48;
sun.shadow.camera.top = 48;
sun.shadow.camera.bottom = -48;
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 220;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.06;
sun.shadow.radius = 3;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xbcd6ff, 0.7);
fill.position.set(40, 20, -30);
scene.add(fill);

const building = new THREE.Group();
scene.add(building);

// An invisible ground that only shows the building's shadow (soft, on the page colour).
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), new THREE.ShadowMaterial({ color: 0x0b3b4d, opacity: 0.2 }));
  g.rotation.x = -Math.PI / 2;
  g.position.y = -0.05;
  g.receiveShadow = true;
  g.userData.ground = true;
  building.add(g);
}

// ---------- geometry helpers ----------
function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }

function makeMats(list) {
  // base = normal opacity; shell = outer walls, faded when the camera room is shown
  return (opts, { base = 1, shell = false } = {}) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05, ...opts });
    m.userData.base = base;
    m.userData.shell = shell;
    // Always "transparent", even at full opacity: three.js builds a solid-only shader
    // for a material that is opaque when first drawn, and a later fade then has no
    // effect (the floors stayed solid or not depending on where the page was loaded).
    // Flipping the flag at run time would need a shader rebuild (a stutter mid-scroll).
    m.transparent = true;
    if (base < 1) { m.opacity = base; m.depthWrite = false; }
    list.push(m);
    return m;
  };
}

// Website look per Blender material name (the .blend colours are for previews only).
const SHELL = { shell: true };
const MAT_SPEC = {
  shell_white: [{ color: COLORS.white }, SHELL],
  shell_green: [{ color: COLORS.green }, SHELL],
  glass: [{ color: COLORS.glass, roughness: 0.15, metalness: 0.35, emissive: COLORS.accent, emissiveIntensity: 0 }, SHELL],
  frame: [{ color: COLORS.frame }, SHELL],
  metal: [{ color: COLORS.metal, metalness: 0.5 }, SHELL],
  rail: [{ color: 0xbfd8ee, roughness: 0.1 }, { base: 0.35, shell: true }],
  door: [{ color: 0x9c8f7c }, SHELL],
  ac: [{ color: 0xe8ebef }, SHELL],
  slab: [{ color: COLORS.slab }],
  part: [{ color: COLORS.part }],
  tile: [{ color: COLORS.tile }],
  stripe: [{ color: 0x3f7a3a }],          // green wall bands inside (corridors)
  stripe_light: [{ color: 0x8cc47e }],
  roof_band: [{ color: 0xf2f4f7 }],
  roof_top: [{ color: 0xaab2be }],
  roof_sheet: [{ color: 0x9a5c4c }],
};

// Outline of the L at height y (turns teal on the camera floor).
function outline(g, edgeM, y, footprint) {
  const pts = footprint.map(([x, z]) => new THREE.Vector3(x, y, z));
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), edgeM));
}

// ---------- one piece (a floor or the roof) from the Blender model ----------
// node = "Floor_<i>" or "Roof" from the .glb; every piece gets its own materials so its
// opacity can change on its own.
function makePiece(node, i, footprint) {
  const mats = [];
  const mat = makeMats(mats);
  const M = {};
  const get = (name) => (M[name] ??= mat(...(MAT_SPEC[name] ?? [{ color: 0xcccccc }])));
  const inner = new THREE.Group();
  node.position.set(0, 0, 0);       // the height comes from piece.g
  const rooms = [];
  const meshes = [];
  node.traverse((o) => {
    if (!o.isMesh) return;
    o.material = get(o.material.name);
    o.castShadow = true;
    o.receiveShadow = true;
    meshes.push(o);
    if (o.name.startsWith('room_')) {
      const { x0, z0, x1, z1 } = o.userData;
      rooms.push({ id: o.name.slice(5), x0, z0, x1, z1 });
    }
  });
  inner.add(node);
  const piece = { inner, mats, meshes, real: i === REAL_FLOOR, M: { glass: get('glass') }, rooms };
  if (i < FLOORS) {
    const edgeM = new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.35 });
    edgeM.userData.base = 0.35;
    mats.push(edgeM);
    outline(inner, edgeM, 0.01, footprint);
    outline(inner, edgeM, H - 0.01, footprint);
    piece.edgeM = edgeM;
  }
  if (piece.real) Object.assign(piece, makeCameraRoom(inner, mat, rooms));
  return piece;
}

// Highlight for the camera room: glowing tile, teal frame, light, the phone camera,
// and an invisible box to click on.
function makeCameraRoom(inner, mat, rooms) {
  const r = rooms.find((x) => x.id === REAL_ROOM);
  if (!r) throw new Error(`REAL_ROOM ${REAL_ROOM} is not a room on floor ${REAL_FLOOR}`);
  const w = r.x1 - r.x0;
  const d = r.z1 - r.z0;
  const h = H - SLAB;
  const room = new THREE.Group();
  room.position.set((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2);
  inner.add(room);

  const glowM = mat({ color: COLORS.tile, emissive: COLORS.accent, emissiveIntensity: 0 });
  const tile = box(w - 0.3, 0.03, d - 0.3, glowM);
  tile.position.y = SLAB + 0.02;
  room.add(tile);

  const frameM = new THREE.LineBasicMaterial({ color: COLORS.accent, transparent: true, opacity: 0 });
  const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), frameM);
  frame.position.y = SLAB + h / 2;
  room.add(frame);

  const cam = box(0.25, 0.4, 0.1, mat({ color: COLORS.accent, emissive: COLORS.accent, emissiveIntensity: 0.9 }));
  cam.position.set(-w / 2 + 0.4, 2.3, d / 2 - 0.4);      // front-left corner, ~2.3 m
  cam.rotation.y = -Math.PI / 4;
  room.add(cam);

  const light = new THREE.PointLight(COLORS.accent, 0, 22, 1.2);
  light.position.set(0, 2.4, 0);
  room.add(light);

  const pick = box(w, h, d, new THREE.MeshBasicMaterial());
  pick.visible = false;                                    // still hit by the raycaster
  pick.position.y = SLAB + h / 2;
  room.add(pick);

  return { roomGroup: room, glowM, frameM, light, pick };
}

// ---------- pieces: floors 0..FLOORS-1, then the roof (loaded from the .glb) ----------
const pieces = [];
let R = null;      // the camera floor, set once the model is loaded
function buildPieces(gltf) {
  let footprint = FOOTPRINT;
  try { footprint = JSON.parse(gltf.scene.userData.footprint) || FOOTPRINT; } catch { /* keep */ }
  for (let i = 0; i <= FLOORS; i++) {
    const name = i < FLOORS ? `Floor_${i}` : 'Roof';
    const node = gltf.scene.getObjectByName(name);
    if (!node) throw new Error(`model has no ${name}`);
    const piece = makePiece(node, i, footprint);
    piece.g = new THREE.Group();
    piece.inner.position.set(-CENTER.x, 0, -CENTER.z);
    piece.g.add(piece.inner);
    building.add(piece.g);
    piece.opacity = 1;
    piece.shellOpacity = 1;
    pieces.push(piece);
  }
  R = pieces[REAL_FLOOR];
  floorRadius = Math.max(...footprint.map(([x, z]) => Math.hypot(x - CENTER.x, z - CENTER.z)));
  lastKey = '';      // draw now
}
if (renderer) {
  new GLTFLoader().load(MODEL_URL, buildPieces, undefined, (err) => {
    console.warn('Building model not loaded, 3D view off:', err);
    canvas.hidden = true;
  });
}
const MID = FLOORS / 2;
const edgeBase = new THREE.Color(COLORS.edge);
const edgeLit = new THREE.Color(COLORS.accent);

// o = opacity of the whole piece, so = extra factor for its outer walls ("shell").
function setPieceOpacity(f, o, so = 1) {
  if (Math.abs(o - f.opacity) < 1e-4 && Math.abs(so - f.shellOpacity) < 1e-4) return;
  f.opacity = o;
  f.shellOpacity = so;
  f.g.visible = o > 0.01;
  for (const m of f.meshes) m.castShadow = o > 0.95;
  for (const m of f.mats) {
    if (m === f.edgeM) continue;
    const k = o * (m.userData.shell ? so : 1);
    const base = m.userData.base;
    m.opacity = base * k;
    m.depthWrite = base >= 1 && k > 0.5;
  }
}

// ---------- state ----------
let pTarget = 0;   // scroll progress 0..1
let p = 0;         // smoothed progress
let roomSel = 0;   // how far the camera room is highlighted (for clicks)

// p runs 0..1 while the sticky viewport is pinned inside .story.
const story = $('story');
function storyRange() { return Math.max(1, story.offsetHeight - innerHeight); }
function readScroll() {
  $('bar').classList.toggle('scrolled', scrollY > 24);
  if (forcedP !== null) { pTarget = forcedP; return; }
  pTarget = clamp((scrollY - story.offsetTop) / storyRange(), 0, 1);
}
addEventListener('scroll', readScroll, { passive: true });

const tmp = new THREE.Vector3();
function updateScene() {
  // Hero + "three floors" panels: the floors stay apart (labelled next to the card) and
  // the building turns; they come together on the way to the ground floor panel.
  const turn = ease(seg(p, 0, 0.5));           // turn into the final view
  const e = ease(seg(p, 0.34, 0.5));           // assemble
  const fs = ease(seg(p, 0.5, 0.62));          // pick the floor
  const rs = ease(seg(p, 0.62, 0.8));          // light the room
  const cs = ease(seg(p, 0.86, 0.94));         // call to action: whole building again (thumbnail)
  roomSel = rs;

  pieces.forEach((f, i) => {
    const spread = 1 - e;
    // the floors above the camera floor (and the roof) lift away and fade out fully:
    // half see-through floors over the room looked messy and got in the camera's way
    // one after the other, from the top: roof first, then 2nd floor, then 1st floor
    const up = FLOORS - i;
    const fi = f.real ? 0 : ease(seg(p, 0.5 + 0.02 * up, 0.56 + 0.02 * up)) * (1 - cs);
    const lift = (i - REAL_FLOOR) * 5 * fi;
    f.g.position.set((i - MID) * 3 * spread, i * H + i * GAP * spread + lift, 0);
    f.g.rotation.y = (i - MID) * 0.45 * spread;
    if (f.real) setPieceOpacity(f, 1, 1 - 0.7 * rs * (1 - cs));
    else setPieceOpacity(f, 1 - fi);
    if (f.edgeM) f.edgeM.opacity = f.edgeM.userData.base * f.opacity;
  });
  building.rotation.y = lerp(lerp(BASE_ROT + (1 - turn) * Math.PI * 1.25, ROOM_ROT, rs), BASE_ROT, cs);

  // Camera floor: teal outline once picked. Camera room: glow, frame, light.
  R.edgeM.color.copy(edgeBase).lerp(edgeLit, fs);
  R.edgeM.opacity = lerp(0.35, 1, fs);
  R.glowM.emissiveIntensity = 0.75 * rs;
  R.frameM.opacity = rs;
  R.light.intensity = 40 * rs;
  R.M.glass.emissiveIntensity = 0.5 * fs * (1 - rs);

  // Camera: whole building -> ground floor -> above the camera room's front.
  const aspectK = Math.max(1, 1.45 / camera.aspect);
  const ty = lerp((FLOORS * (H + GAP) + 1) / 2, (FLOORS * H + 1) / 2, e);
  const heroK = lerp(1.14, 1, seg(p, 0.04, 0.2));   // a bit smaller in the hero: pill above, headline below
  const dist = lerp(56, 46, e) * aspectK * heroK;   // the building may reach past its slot (no frame)
  const target = new THREE.Vector3(0, ty - dist * 0.05, 0);
  const pos = new THREE.Vector3(0, ty + dist * 0.3, dist);
  const wholeT = target.clone();                 // whole assembled building (for the thumbnail)
  const wholeP = pos.clone();

  // Ground floor: the whole floor fits the screen (portrait phones too), seen from the
  // front and above.
  const fView = new THREE.Vector3(0, 0.75, 1).normalize();
  target.lerp(new THREE.Vector3(0, 1.2, 0), fs);
  pos.lerp(new THREE.Vector3(0, 1.2, 0).addScaledVector(fView, fitDist(floorRadius)), fs);

  // Camera room: it and its neighbours fill the screen, seen from the courtyard side
  // (the side the room's front faces, so the turn of the building is followed).
  building.updateMatrixWorld(true);
  R.roomGroup.getWorldPosition(tmp);
  tmp.y += 1.2;
  const rView = new THREE.Vector3(0, 1.05, 1).applyAxisAngle(UP, building.rotation.y).normalize();
  target.lerp(tmp, rs);
  pos.lerp(tmp.clone().addScaledVector(rView, fitDist(ROOM_RADIUS)), rs);
  target.lerp(wholeT, cs);
  pos.lerp(wholeP, cs);

  camera.position.copy(pos);
  camera.lookAt(target);
}

// Distance at which a sphere of radius r fills the smaller of the two view angles
// (height on a laptop, width on a phone held upright).
const UP = new THREE.Vector3(0, 1, 0);
const ROOM_RADIUS = 20;    // the camera room plus about one room on each side (+ a margin: no frame)
let floorRadius = 19;      // set from the model's footprint once it is loaded
function fitDist(r) {
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const half = Math.min(v, Math.atan(Math.tan(v) * camera.aspect));
  return (r / Math.sin(half)) * 0.9;
}

// ---------- stages: which text panel is shown, where the 3D card sits ----------
const sticky = $('sticky');
const panels = [...document.querySelectorAll('.panel')];
const dots = [...document.querySelectorAll('.dots button')];
// Where each stage is "in the middle" (for the dots, the scroll cue, clicks).
const STAGE_P = { hero: 0, floors: 0.32, ground: 0.56, room: 0.78, cta: 0.95 };
let stageName = '';

function stageAt(q) {
  let cur = panels[0];
  for (const el of panels) if (q >= Number(el.dataset.from)) cur = el;
  return cur;
}

// The building is framed as if the canvas were just the current panel's .slot (an empty
// box in the layout); it glides from slot to slot (view -> viewTarget in frame()).
const view = { x: 0, y: 0, w: 1, h: 1 };
const viewTarget = { ...view };
function placeCard(animate = true) {
  const panel = panels.find((el) => el.dataset.stage === stageName);
  const slot = panel?.querySelector('.slot');
  if (!slot) return;
  const s = slot.getBoundingClientRect();
  const o = sticky.getBoundingClientRect();
  Object.assign(viewTarget, { x: s.left - o.left, y: s.top - o.top, w: Math.max(1, s.width), h: Math.max(1, s.height) });
  if (!animate) Object.assign(view, viewTarget);
}
function applyView() {
  camera.aspect = view.w / view.h;     // fitDist() frames the building for the slot's shape
  camera.setViewOffset(view.w, view.h, -view.x, -view.y, sticky.clientWidth, sticky.clientHeight);
}

function updateOverlay() {
  const cur = stageAt(p);
  const name = cur.dataset.stage;
  if (name !== stageName) {
    const first = stageName === '';
    stageName = name;
    for (const el of panels) el.classList.toggle('on', el === cur);
    dots.forEach((d) => d.classList.toggle('on', d.dataset.goto === name));
    document.body.dataset.stage = name;
    placeCard(!first && !reduceMotion);
  }
  // The gradient gives way to the plain page colour for the call to action.
  sticky.style.setProperty('--cta', seg(p, 0.86, 0.9).toFixed(3));
}

function scrollToP(target) {
  const top = story.offsetTop + storyRange() * target;
  scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
}
document.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', (ev) => {
  ev.preventDefault();
  scrollToP(STAGE_P[el.dataset.goto] ?? 0);
}));

// Back button: browsers may restore this page from their back/forward cache with all
// JS state kept (leaving = true would block every way forward).
addEventListener('pageshow', (ev) => {
  if (!ev.persisted) return;
  leaving = false;
  readScroll();
});

// ---------- live free-seat count (same WebSocket as the live map, PROTOCOL.md) ----------
// Also wakes the sleeping Render server before anyone opens the room.
const live = { seats: {}, updated: null, detector: 'offline', connected: false, seq: null };
function showLive() {
  const ids = Object.keys(live.seats);
  const free = ids.filter((id) => live.seats[id] === 0).length;
  const known = live.connected && live.updated !== null && ids.length > 0;
  const isLive = known && live.detector === 'live';
  const kind = isLive ? 'live' : known ? 'stale' : '';
  let text, chip;
  if (!live.connected) { text = 'Connecting to the live map…'; chip = 'Waiting for the camera…'; }
  else if (!known) { text = 'Live map ready, camera not started'; chip = 'Camera not started'; }
  else if (isLive) { text = `Live now: ${free} of ${ids.length} seats free`; chip = `${free} of ${ids.length} seats free`; }
  else { text = `Last seen: ${free} of ${ids.length} seats free`; chip = `Last seen: ${free} of ${ids.length} free`; }
  $('live-text').textContent = text;
  $('room-chip').textContent = chip;
  for (const id of ['live-dot', 'room-dot']) {
    if (kind) $(id).dataset.kind = kind; else delete $(id).dataset.kind;
  }
}
let liveRetry = 1000;
function connectLive() {
  let ws;
  try { ws = new WebSocket(WS); } catch { return; }
  ws.onopen = () => { liveRetry = 1000; };
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'snapshot') {
      Object.assign(live, { seats: { ...m.seats }, updated: m.updated ?? null, detector: m.detector || 'offline', connected: true, seq: m.seq });
    } else if (m.type === 'delta') {
      if (live.seq === null || m.seq !== live.seq + 1) { ws.close(); return; }   // missed one: resync
      live.seq = m.seq;
      Object.assign(live.seats, m.changes);
      live.updated = m.ts ?? Date.now();
    } else if (m.type === 'status') {
      live.detector = m.detector || live.detector;
    } else return;
    showLive();
  };
  ws.onclose = () => {
    live.connected = false;
    live.seq = null;
    showLive();
    setTimeout(connectLive, liveRetry);
    liveRetry = Math.min(liveRetry * 2, 15000);
  };
}
showLive();
connectLive();

// ---------- clicks on the building ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function aim(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function hitsRoom(ev) {
  if (!renderer || !R) return false;
  aim(ev);
  return ray.intersectObject(R.pick, false).length > 0;
}
function hitsBuilding(ev) {
  if (!renderer || !R) return false;
  aim(ev);
  // Outlines count too (a click in the gap between floating floors).
  return ray.intersectObject(building, true).some((h) => !h.object.userData.ground);
}

// In the call to action the small building sits on the teal band; the canvas lets
// clicks through there, the thumbnail's slot takes them.
document.querySelector('.slot-thumb').addEventListener('click', goNext);
canvas.addEventListener('click', (ev) => {
  if (roomSel > 0.5 && hitsRoom(ev)) { goNext(); return; }
  // Clicking the building before the room is lit: jump to the lit room.
  if (roomSel <= 0.5 && forcedP === null && hitsBuilding(ev)) scrollToP(STAGE_P.room);
});
canvas.addEventListener('pointermove', (ev) => {
  if (ev.pointerType !== 'mouse') return;
  canvas.style.cursor = (roomSel > 0.5 ? hitsRoom(ev) : hitsBuilding(ev)) ? 'pointer' : '';
});

// ---------- loop ----------
let lastKey = '';
// The canvas is as big as the sticky viewport.
function resizeRenderer() {
  if (!renderer) return;
  renderer.setSize(Math.max(1, sticky.clientWidth), Math.max(1, sticky.clientHeight), false);
  lastKey = '';
}
new ResizeObserver(() => { resizeRenderer(); placeCard(false); }).observe(sticky);
addEventListener('resize', () => { placeCard(false); readScroll(); });

let lastT = performance.now();
function frame(t) {
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  const k = reduceMotion ? 1 : 1 - Math.exp(-dt * 7);
  p += (pTarget - p) * k;
  if (Math.abs(pTarget - p) < 1e-4) p = pTarget;

  updateOverlay();
  // glide the building's frame towards the current slot
  const kv = reduceMotion ? 1 : 1 - Math.exp(-dt * 8);
  for (const f of ['x', 'y', 'w', 'h']) {
    view[f] += (viewTarget[f] - view[f]) * kv;
    if (Math.abs(viewTarget[f] - view[f]) < 0.3) view[f] = viewTarget[f];
  }
  if (renderer && R) {      // R is set once the model has loaded
    const key = `${p.toFixed(4)} ${view.x.toFixed(1)} ${view.y.toFixed(1)} ${view.w.toFixed(1)} ${view.h.toFixed(1)} ${lastKey === '' ? 'x' : ''}`;
    if (key !== lastKey) {   // draw only when something moved
      lastKey = key;
      applyView();
      updateScene();
      renderer.render(scene, camera);
    }
  }
  requestAnimationFrame(frame);
}

readScroll();
p = pTarget;
resizeRenderer();
updateOverlay();
// Fonts change the text size and so the slots' places: place the card again then.
document.fonts?.ready.then(() => placeCard(false));
requestAnimationFrame(frame);
