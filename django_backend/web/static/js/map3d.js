// Seat map, 3D view (/map/): load the Blender classroom, let the user stand inside it and look
// around (roof on, walls closed - not an orbit-from-outside / dollhouse view), colour each chair
// from the live seat states and let the user click a chair to pick it. It only DRAWS: the live
// connection, the seat panel and the 3D / 2D switch are in seatmap.js, which loads this file the
// first time the 3D view is shown and then calls the functions registered at the bottom.
//
// The camera stands at ONE fixed spot (no walking): dragging the mouse only changes the
// angle you're looking at, nothing moves. Kept this simple on purpose for the viva.
//
// The model is blender/build_classroom.py -> static/models/classroom.glb: 12 benches,
// 36 seats, each seat its own mesh named "seat_<id>" (e.g. seat_L1-1), matching the ids in
// config/layout_6row.json. The script's own coordinates ARE three.js axes (its B() helper
// converts to Blender and glTF export converts back): x right (room width, roughly
// -2.6..2.6), y up (floor 0 .. ceiling ~3.3), z depth (front wall with the TV/door at
// z=0, back wall with the window at z=10).
//
// Seat colours: every seat was built in Blender sharing ONE material ("seat_pad"), so in
// three.js they all point at the same Material object to start with. Painting one seat
// would paint all 36 unless each gets its OWN copy first - see "colour the seats" below.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addView, pickSeat } from './seatmap.js';

const container = document.getElementById('viewer');
const MODEL_URL = container.dataset.model;
const $ = (id) => document.getElementById(id);

const EYE_HEIGHT = 1.6; // standing eye height, metres

const scene = new THREE.Scene();
scene.background = null; // page's own gradient shows through where the model doesn't cover

const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 50);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
container.appendChild(renderer.domElement);

// ---- lighting (flat, Workbench-like; the model's own vertex colours carry the look) ----
scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 0.7);
sun.position.set(2, 10, 6);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.35);
fill.position.set(-3, 4, 2);
scene.add(fill);

function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}
window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(container); // the card changes size with the page layout, not only the window

// ---- look-around only: dragging the mouse changes the camera's angle, nothing moves ----
let yaw = Math.PI;   // set properly once the model is loaded, see frameModel()
let pitch = -0.32;

function applyLook() {
  camera.rotation.set(0, 0, 0);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
}

let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;
const dom = renderer.domElement;
dom.style.touchAction = 'none';
dom.style.cursor = 'grab';

dom.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = downX = e.clientX; lastY = downY = e.clientY;
  dom.setPointerCapture(e.pointerId);
  dom.style.cursor = 'grabbing';
});
dom.addEventListener('pointerup', (e) => {
  dragging = false;
  dom.style.cursor = 'grab';
  try { dom.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  // A click (pointer barely moved) picks the chair under the mouse; a drag only turns the view.
  if (Math.hypot(e.clientX - downX, e.clientY - downY) < 5) pickAt(e.clientX, e.clientY);
});
dom.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  yaw -= dx * 0.0035;
  pitch -= dy * 0.0035;
  pitch = Math.max(-1.3, Math.min(1.3, pitch));
  applyLook();
});
// Mouse-wheel zoom = narrower / wider field of view (the camera itself never moves).
dom.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoom(e.deltaY * 0.03);
}, { passive: false });

// buttons under the view (seatmap.html): turn left / right, zoom in / out, reset
function zoom(d) {
  camera.fov = Math.max(35, Math.min(80, camera.fov + d));
  camera.updateProjectionMatrix();
}
$('c-left').addEventListener('click', () => { yaw += 0.35; applyLook(); });
$('c-right').addEventListener('click', () => { yaw -= 0.35; applyLook(); });
$('c-in').addEventListener('click', () => zoom(-6));
$('c-out').addEventListener('click', () => zoom(6));
$('c-fit').addEventListener('click', () => { if (modelRoot) frameModel(modelRoot); camera.fov = 70; camera.updateProjectionMatrix(); });

function frameModel(object) {
  const box = new THREE.Box3().setFromObject(object);
  const min = box.min, max = box.max;

  // Stand once, in the middle of the room, facing the front wall (TV/door, z=0 in the
  // model's own axes - see the module comment). The camera never leaves this spot.
  const midX = (min.x + max.x) / 2;
  const midZ = (min.z + max.z) / 2;
  camera.position.set(midX, Math.min(EYE_HEIGHT, max.y - 0.3), midZ);

  // Face towards the front wall. yaw is measured so that yaw=0 looks down -z (towards
  // the front wall, since the front wall is at the room's min z); point at (midX, eye, min.z).
  const toFront = new THREE.Vector3(midX - camera.position.x, 0, min.z - camera.position.z);
  yaw = Math.atan2(-toFront.x, -toFront.z);
  pitch = -0.32;   // look a bit down, so the chairs are in view (not just the front wall)
  applyLook();
}

// ---- colour the seats (same rule as the 2D view, map2d.js) ----
// Seat state numbers match config/layout_6row.json "states": 0 free, 1 occupied.
const SEAT_COLOR = { 0: 0x3b8f80, 1: 0xd64545 }; // free = the chairs' teal-green, occupied red
const UNKNOWN_COLOR = 0x9aa4b1; // grey: no state received yet

const seatMeshes = {}; // seat id -> three.js mesh, filled once the model has loaded
let seats = {};         // seat id -> 0 | 1 (from seatmap.js)
let everUpdated = false; // true once a detector has EVER sent a seat change (not just started)
let modelRoot = null;   // the loaded classroom.glb scene, kept so we can re-match seats
let layout = null;      // the active room's layout (from seatmap.js)
let selected = null;    // the picked seat id

function setSeat(id, state) {
  const mesh = seatMeshes[id];
  if (!mesh) return; // a layout seat the model doesn't have, or vice versa
  // The backend always has SOME number for every seat (it starts them at 0 = free), but
  // that is not real data until a detector has actually sent something - until then,
  // show grey, the same rule the 2D view uses.
  const known = everUpdated && (state === 0 || state === 1);
  mesh.material.color.setHex(known ? SEAT_COLOR[state] : UNKNOWN_COLOR);
}

function paintAllSeats() {
  for (const id of Object.keys(seatMeshes)) setSeat(id, seats[id]);
}

// ---- click a chair to pick it ----
const raycaster = new THREE.Raycaster();
function pickAt(clientX, clientY) {
  const r = dom.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(Object.values(seatMeshes), false);
  if (!hits.length) return;
  const id = Object.keys(seatMeshes).find((k) => seatMeshes[k] === hits[0].object);
  if (id) pickSeat(id);
}
// the picked chair glows teal (emissive), the others not
function highlight() {
  for (const [sid, mesh] of Object.entries(seatMeshes)) {
    if (mesh.material.emissive) mesh.material.emissive.setHex(sid === selected ? 0x0891b2 : 0x000000);
  }
}

// Builds seatMeshes from the layout's seat ids, matching each to a "seat_<id>" mesh in
// the model. The BACKEND decides which room is "active" (whichever detector connected
// last - see backend/main.py); this model only has the 36 seats of ONE room
// (config/layout_6row.json), so until a detector claims that room, the active layout
// may be a different room and most ids simply won't match (logged, not an error).
function hookUpSeats() {
  if (!modelRoot || !layout) return;   // wait until both the model and the layout are here
  for (const id of Object.keys(seatMeshes)) delete seatMeshes[id]; // clear any old room's seats
  for (const s of layout.seats) {
    const mesh = modelRoot.getObjectByName(`seat_${s.id}`);
    if (!mesh) continue; // this model has no such seat - likely the active room is a different one
    // Give this seat its OWN material (see the file header): otherwise every seat
    // would always show the same colour, because Blender gave them all one material.
    if (!mesh.userData.ownMaterial) {
      mesh.material = mesh.material.clone();
      mesh.userData.ownMaterial = true;
    }
    seatMeshes[s.id] = mesh;
  }
  console.log(`map3d.js: ${Object.keys(seatMeshes).length} of this model's 36 seats matched the active room (${layout.room?.id}).`);
  paintAllSeats();
  highlight();
}

if (!MODEL_URL) {
  container.textContent = 'No model configured.';
} else {
  resize();
  new GLTFLoader().load(
    MODEL_URL,
    (gltf) => {
      // Ceiling stays ON (this is an inside view, not a dollhouse cutaway).
      modelRoot = gltf.scene;
      scene.add(modelRoot);
      frameModel(modelRoot);
      // If the seat backend isn't reachable yet, the room still shows with the model's own
      // seat colour; hookUpSeats runs again as soon as seatmap.js has the layout.
      hookUpSeats();
    },
    undefined,
    (err) => {
      console.error('Failed to load classroom model:', err);
      container.textContent = 'Could not load the 3D room. Check the console for details.';
    },
  );
}

function tick() {
  requestAnimationFrame(tick);
  if (container.clientWidth) renderer.render(scene, camera);   // skip drawing while the 2D view is shown
}

addView({
  layout: (l) => { layout = l; hookUpSeats(); },
  states: (s, isKnown, changedIds) => {
    seats = s;
    everUpdated = isKnown;
    if (changedIds.length) for (const id of changedIds) setSeat(id, seats[id]); else paintAllSeats();
  },
  pick: (id) => { selected = id; highlight(); },
});
requestAnimationFrame(tick);
