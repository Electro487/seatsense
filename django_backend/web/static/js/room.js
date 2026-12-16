// 3D view of the classroom (room.html). Step 1 only: load the model and let the user
// stand inside it and look around - roof on, walls closed, like actually being in the
// room (not an orbit-from-outside / dollhouse view). No live seat colours and no
// booking yet - those are later steps (see PROGRESS.md, "Website plan" part 2).
//
// The model is blender/build_classroom.py -> static/models/classroom.glb: 12 benches,
// 36 seats, each seat its own node named "seat_<id>" (e.g. seat_L1-1) so a later step
// can find and recolour each one individually. The script's own coordinates ARE three.js
// axes (its B() helper converts to Blender and glTF export converts back): x right
// (room width, roughly -2.6..2.6), y up (floor 0 .. ceiling ~3.3), z depth (front wall
// with the TV/door at z=0, back wall with the window at z=10).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL_URL = document.body.dataset.model;
const container = document.getElementById('viewer');

const EYE_HEIGHT = 1.6;     // standing eye height, metres
const MARGIN = 0.35;        // keep this far from walls/benches' outer edge when walking
const MOVE_SPEED = 2.2;     // metres / second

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

// ---- "stand inside and look around" controls: fixed-point look (drag) + walk (WASD) ----
let yaw = Math.PI;    // facing -z at yaw=PI with this convention below; set after framing
let pitch = -0.05;
let bounds = null;    // { x0, x1, z0, z1 } walkable area, set once the model is known

function applyLook() {
  camera.rotation.set(0, 0, 0);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
}

let dragging = false, lastX = 0, lastY = 0;
const dom = renderer.domElement;
dom.style.touchAction = 'none';
dom.style.cursor = 'grab';

dom.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = e.clientX; lastY = e.clientY;
  dom.setPointerCapture(e.pointerId);
  dom.style.cursor = 'grabbing';
});
dom.addEventListener('pointerup', (e) => {
  dragging = false;
  dom.style.cursor = 'grab';
  try { dom.releasePointerCapture(e.pointerId); } catch { /* already released */ }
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
// Mouse-wheel zoom = narrower / wider field of view (no moving through walls by scrolling).
dom.addEventListener('wheel', (e) => {
  e.preventDefault();
  camera.fov = Math.max(35, Math.min(80, camera.fov + e.deltaY * 0.03));
  camera.updateProjectionMatrix();
}, { passive: false });

// Walking (WASD / arrow keys), relative to where you're looking, clamped inside the room.
const keys = new Set();
window.addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

function moveStep(dt) {
  if (!bounds) return;
  let fwd = 0, strafe = 0;
  if (keys.has('w') || keys.has('arrowup')) fwd += 1;
  if (keys.has('s') || keys.has('arrowdown')) fwd -= 1;
  if (keys.has('d') || keys.has('arrowright')) strafe += 1;
  if (keys.has('a') || keys.has('arrowleft')) strafe -= 1;
  if (!fwd && !strafe) return;

  const len = Math.hypot(fwd, strafe) || 1;
  fwd /= len; strafe /= len;
  const dist = MOVE_SPEED * dt;
  // Facing direction for yaw=0 is -z (see applyLook/frameModel); rotate by yaw.
  const sinY = Math.sin(yaw), cosY = Math.cos(yaw);
  const dx = (-sinY * fwd + cosY * strafe) * dist;
  const dz = (-cosY * fwd - sinY * strafe) * dist;

  camera.position.x = Math.max(bounds.x0, Math.min(bounds.x1, camera.position.x + dx));
  camera.position.z = Math.max(bounds.z0, Math.min(bounds.z1, camera.position.z + dz));
}

function frameModel(object) {
  const box = new THREE.Box3().setFromObject(object);
  const min = box.min, max = box.max;

  bounds = {
    x0: min.x + MARGIN, x1: max.x - MARGIN,
    z0: min.z + MARGIN, z1: max.z - MARGIN,
  };

  // Stand a little back from the room's centre, facing the front wall (TV/door, z=0
  // in the model's own axes - see the module comment).
  const midX = (min.x + max.x) / 2;
  const standZ = min.z + (max.z - min.z) * 0.72;
  camera.position.set(midX, Math.min(EYE_HEIGHT, max.y - 0.3), standZ);

  // Face towards the front wall. yaw is measured so that yaw=0 looks down -z (towards
  // the front wall, since front z < standZ); point at (midX, eye, min.z).
  const toFront = new THREE.Vector3(midX - camera.position.x, 0, min.z - camera.position.z);
  yaw = Math.atan2(-toFront.x, -toFront.z);
  pitch = -0.05;
  applyLook();
}

if (!MODEL_URL) {
  container.textContent = 'No model configured.';
} else {
  resize();
  new GLTFLoader().load(
    MODEL_URL,
    (gltf) => {
      // Ceiling stays ON (this is an inside view, not a dollhouse cutaway).
      scene.add(gltf.scene);
      frameModel(gltf.scene);
    },
    undefined,
    (err) => {
      console.error('Failed to load classroom model:', err);
      container.textContent = 'Could not load the 3D room. Check the console for details.';
    },
  );
}

let last = performance.now();
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  moveStep(dt);
  renderer.render(scene, camera);
}
requestAnimationFrame(tick);
