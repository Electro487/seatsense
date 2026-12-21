// Seat map, 2D view (/map/?view=2d): a grid of benches and seats built from the room layout.
// It only DRAWS: the live data, the seat panel and the 3D / 2D switch are in seatmap.js,
// which calls the functions registered below.

import { addView, pickSeat } from './seatmap.js';

const STATE_NAME = { 0: 'Free', 1: 'Occupied' };
const $ = (id) => document.getElementById(id);
const seatEls = {};   // seat id -> element

function build(layout) {
  const columns = $('columns');
  columns.innerHTML = '';
  for (const id of Object.keys(seatEls)) delete seatEls[id];
  for (const col of layout.columns) {
    const colEl = document.createElement('div');
    colEl.className = 'column';
    const title = document.createElement('div');
    title.className = 'col-title';
    title.textContent = col === 'L' ? 'Left side' : col === 'R' ? 'Right side' : col;
    colEl.append(title);

    // Back row at the top, front row (nearest the camera) at the bottom.
    for (let row = layout.rows; row >= 1; row--) {
      const bench = layout.benches.find((b) => b.column === col && b.row === row);
      if (!bench) continue;
      const benchEl = document.createElement('div');
      benchEl.className = 'bench';
      const label = document.createElement('span');
      label.className = 'bench-id';
      label.textContent = bench.id;
      benchEl.append(label);
      const seatRow = document.createElement('div');
      seatRow.className = 'bench-seats';
      const perBench = layout.seats_per_bench || layout.seats.filter((s) => s.bench === bench.id).length;
      seatRow.style.gridTemplateColumns = `repeat(${perBench}, minmax(0, 1fr))`;
      layout.seats
        .filter((s) => s.bench === bench.id)
        .sort((a, b) => a.pos - b.pos)
        .forEach((s) => {
          const el = document.createElement('div');
          el.className = 'seat su';
          el.innerHTML = `<span class="seat-id">${s.id}</span>`;
          el.addEventListener('click', () => pickSeat(s.id));
          seatEls[s.id] = el;
          seatRow.append(el);
        });
      benchEl.append(seatRow);
      colEl.append(benchEl);
    }
    columns.append(colEl);
  }
}

function paint(seats, known, changed) {
  for (const [id, el] of Object.entries(seatEls)) {
    const st = known ? seats[id] : undefined;
    const cls = st === 0 || st === 1 ? `s${st}` : 'su';
    el.classList.remove('s0', 's1', 'su');
    el.classList.add(cls);
    el.title = `${id}: ${cls === 'su' ? 'Unknown' : STATE_NAME[st]}`;
  }
  for (const id of changed) {                       // a short pulse on seats that just changed
    const el = seatEls[id];
    if (!el) continue;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
}

addView({
  layout: build,
  states: paint,
  live: ({ connected, detector }) => $('room-map').classList.toggle('stale', !(connected && detector === 'live')),
  pick: (id) => { for (const [sid, el] of Object.entries(seatEls)) el.classList.toggle('sel', sid === id); },
});
