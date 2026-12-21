// Seat map page (/map/, templates/web/seatmap.html): ONE page with two views of the same room.
//   3D view  = map3d.js (the Blender classroom, three.js)  -> /map/
//   2D view  = map2d.js (a grid of benches and seats)       -> /map/?view=2d
// The 3D / 2D buttons swap the views WITHOUT reloading: the picked seat, the booking form and the
// live connection stay. The 3D view (and its ~0.6 MB model) is only loaded the first time it is shown.
//
// This file owns everything the two views share:
//   - the ONE WebSocket to the seat backend (protocol v1, PROTOCOL.md) and the room layout;
//   - the stats strip, the "Live" pill, the camera chip and the notice;
//   - the seat panel on the right (+ the booking form, FRONTEND ONLY: nothing is saved yet).
// A view registers with addView({ layout, states, live, pick }) and calls pickSeat(id) when clicked.

import { HTTP, WS } from './backend.js';

const $ = (id) => document.getElementById(id);

const DETECTOR_TEXT = {
  starting: 'Detector starting',
  offline: 'Detector offline',
  camera_lost: 'Camera lost',
  misaligned: 'Camera moved',
};
const NOTICE_TEXT = {
  starting: 'The detector has just started and is still watching. Seats show their last known state.',
  offline: 'The detector is not running. Seats show their last known state.',
  camera_lost: 'The detector gets no picture from the camera. Seats are frozen at their last known state.',
  misaligned: 'The camera has moved. Seats are frozen at their last known state until it is re-aligned.',
};
const STATE = { 0: ['Free', 'free'], 1: ['Occupied', 'occ'] };

// ---------- shared state ----------
let layout = null;       // the active room's layout from /api/layout
let seatInfo = {};       // seat id -> layout seat { id, column, row, pos, bench }
let seats = {};          // seat id -> 0 | 1
let updated = null;      // ms of the last seat change, null = no detector has ever sent states
let detector = 'offline';
let connected = false;
let selected = null;
const views = [];

const known = () => updated !== null;
const tell = (what, ...args) => { for (const v of views) v[what]?.(...args); };

/** A view (map2d.js / map3d.js) joins; it is brought up to date at once. */
export function addView(view) {
  views.push(view);
  if (layout) view.layout?.(layout);
  view.states?.(seats, known(), []);
  view.live?.({ connected, detector });
  view.pick?.(selected);
}

/** The user clicked a seat in either view (or null to clear). */
export function pickSeat(id) {
  selected = id && seatInfo[id] ? id : null;
  tell('pick', selected);
  $('p-empty').hidden = !!selected;
  $('p-body').hidden = !selected;
  $('p-book').disabled = !selected;
  $('p-msg').hidden = true;
  if (selected) fillPanel();
}

// ---------- layout + live connection (ONE for both views) ----------
async function loadLayout() {
  let wait = 1000;
  for (;;) {
    try {
      const res = await fetch(`${HTTP}/api/layout`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      connected = false;
      showLive();
      await new Promise((r) => setTimeout(r, wait));   // server asleep (Render) or not running: retry
      wait = Math.min(wait * 2, 10000);
    }
  }
}

function useLayout(next) {
  layout = next;
  seatInfo = {};
  for (const s of layout.seats || []) seatInfo[s.id] = s;
  $('room-name').textContent = layout.room?.name || layout.room?.id || 'Classroom';
  tell('layout', layout);
  if (selected && !seatInfo[selected]) pickSeat(null);
}

function changed(ids = []) {
  const vals = Object.values(seats);
  $('n-free').textContent = known() ? vals.filter((s) => s === 0).length : '–';
  $('n-occ').textContent = known() ? vals.filter((s) => s === 1).length : '–';
  tell('states', seats, known(), ids);
  if (selected) fillPanel();
  showLive();
}

let ws = null, seq = null, retry = 1000, pingTimer = null, lastMsg = 0, switching = false;

function connect() {
  ws = new WebSocket(WS);
  ws.onopen = () => {
    retry = 1000;
    lastMsg = Date.now();
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastMsg > 45000) { ws.close(); return; }   // silent dead link: reconnect
      ws.send('ping');
    }, 20000);
  };
  ws.onmessage = (ev) => {
    lastMsg = Date.now();
    let p;
    try { p = JSON.parse(ev.data); } catch { return; }
    if (p.type === 'snapshot') {
      if (layout && p.room && p.room !== layout.room?.id) { switchRoom(); return; }  // another room's detector took over
      seq = p.seq;
      seats = { ...p.seats };
      updated = p.updated ?? null;
      detector = p.detector || 'offline';
      connected = true;
      changed();
    } else if (p.type === 'delta') {
      if (seq === null || p.seq !== seq + 1) { ws.close(); return; }       // a packet went missing: fresh snapshot
      seq = p.seq;
      Object.assign(seats, p.changes);
      updated = p.ts ?? Date.now();
      changed(Object.keys(p.changes || {}));
    } else if (p.type === 'status') {
      detector = p.detector || detector;
      changed();
    }
  };
  ws.onclose = () => {
    clearInterval(pingTimer);
    connected = false;
    seq = null;
    changed();
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 10000);
  };
  ws.onerror = () => { /* onclose follows */ };
}

async function switchRoom() {
  if (switching) return;
  switching = true;
  const old = ws;
  old.onmessage = null;            // ignore the old room's packets from here on
  useLayout(await loadLayout());
  switching = false;
  old.close();                     // reconnect: the fresh snapshot is for the new room
}

// ---------- strip / chips / notice ----------
function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} seconds ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return new Date(ms).toLocaleString();
}

function showLive() {
  const chip = $('live-chip'), text = $('live-text'), cam = $('cam-chip'), camText = $('cam-text');
  if (!connected) {
    chip.dataset.state = 'down'; text.textContent = 'Reconnecting…';
  } else if (detector === 'live') {
    chip.dataset.state = 'live';
    text.textContent = updated ? `Live, updated ${ago(updated)}` : 'Live';
  } else {
    chip.dataset.state = 'warn'; text.textContent = DETECTOR_TEXT[detector] || `Detector: ${detector}`;
  }
  const camOk = connected && detector === 'live';
  cam.dataset.state = camOk ? 'live' : connected ? 'warn' : 'down';
  camText.textContent = camOk ? 'Camera feed active' : detector === 'camera_lost' ? 'Camera lost' : 'Camera feed off';

  let msg = '';
  if (!connected) msg = 'Lost the connection to the server. Reconnecting… Seats show their last known state.';
  else if (!known()) msg = 'No seat states yet: the detector has not sent anything. Seats show as Unknown.';
  else if (detector !== 'live') msg = NOTICE_TEXT[detector] || `Detector status: ${detector}.`;
  $('notice').hidden = !msg;
  $('notice').textContent = msg;
  tell('live', { connected, detector });
}
setInterval(showLive, 1000);   // keeps "updated N seconds ago" ticking

// ---------- 3D / 2D switch (no reload) ----------
let map3dLoading = null;

function showView(view, push) {
  const is3d = view !== '2d';
  $('view-3d').hidden = !is3d;
  $('view-2d').hidden = is3d;
  for (const b of document.querySelectorAll('[data-view]')) {
    const on = b.dataset.view === (is3d ? '3d' : '2d');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  }
  if (is3d && !map3dLoading) map3dLoading = import('./map3d.js');   // the 3D model loads only when first shown
  // keep the address in step, so a reload / shared link opens the same view
  const url = new URL(location.href);
  if (is3d) url.searchParams.delete('view'); else url.searchParams.set('view', '2d');
  if (push && url.href !== location.href) history.pushState({ view }, '', url);
}

for (const b of document.querySelectorAll('[data-view]')) {
  b.addEventListener('click', () => showView(b.dataset.view, true));
}
window.addEventListener('popstate', () => showView(new URLSearchParams(location.search).get('view') || '3d', false));

// ---------- seat panel ----------
function fillPanel() {
  const s = seatInfo[selected];
  $('p-seat').textContent = `Seat ${s.id}`;
  const st = known() ? seats[s.id] : undefined;
  const [label, cls] = STATE[st] || ['Unknown', 'unk'];
  $('p-state').textContent = label;
  $('p-state').className = `tag ${cls}`;
  $('p-room').textContent = layout?.room?.name || '–';
  // "left / right" would be confusing (camera's left is the students' right), so name the bench
  $('p-loc').textContent = `Row ${s.row} · bench ${s.bench} · place ${s.pos}`;
}

// booking form (demo): date, start time, duration
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const DURATIONS = [1, 2, 3];
let startHour = null, duration = 2;
const pad = (n) => String(n).padStart(2, '0');

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildTimes() {
  const box = $('p-times');
  box.innerHTML = '';
  const isToday = $('p-date').value === todayStr();
  const nowH = new Date().getHours();
  if (startHour !== null && isToday && startHour <= nowH) startHour = null;
  for (const h of HOURS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${pad(h)}:00`;
    b.disabled = isToday && h <= nowH;            // can't start a booking in the past
    if (startHour === null && !b.disabled) startHour = h;
    b.classList.toggle('on', h === startHour);
    b.addEventListener('click', () => { startHour = h; buildTimes(); });
    box.append(b);
  }
}

function buildDurations() {
  const box = $('p-dur');
  box.innerHTML = '';
  for (const n of DURATIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${n}h`;
    b.classList.toggle('on', n === duration);
    b.addEventListener('click', () => { duration = n; buildDurations(); });
    box.append(b);
  }
}

$('p-date').value = todayStr();
$('p-date').min = todayStr();
$('p-date').addEventListener('change', buildTimes);
buildTimes();
buildDurations();

$('p-book').addEventListener('click', () => {
  if (!selected) return;
  const msg = $('p-msg');
  msg.hidden = false;
  msg.textContent = startHour === null
    ? 'No start time left today: pick another date.'
    : `Preview only: Seat ${selected} on ${$('p-date').value}, ${pad(startHour)}:00 – ${pad(startHour + duration)}:00 would be booked. Booking is not connected yet.`;
});

// ---------- start ----------
showView(new URLSearchParams(location.search).get('view') || '3d', false);
import('./map2d.js');                 // the 2D grid is light: always ready, so switching to it is instant
(async () => {
  useLayout(await loadLayout());
  changed();
  connect();
})();
