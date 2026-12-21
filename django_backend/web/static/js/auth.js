// Small extras for the account pages. The forms themselves are plain Django (server-side
// checks); this only adds: show/hide password, strength bars, the password rules list,
// the "Resend in 00:30" countdown, a note for the not-yet-built buttons, and (admin sign-in)
// the live-room pill.
import { HTTP } from './backend.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---- toast ----
let toastTimer;
function toast(text) {
  let t = $('#toast');
  if (!t) {
    t = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast', role: 'status' });
    document.body.append(t);
  }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3800);
}
$$('[data-google]').forEach((b) => b.addEventListener('click', () =>
  toast('Google sign-in is coming soon. Use your college email for now.')));
$$('[data-rules]').forEach((a) => a.addEventListener('click', (ev) => {
  ev.preventDefault();
  toast('The seat booking rules will be published with the booking step.');
}));

// ---- show / hide password ----
$$('.eye').forEach((b) => b.addEventListener('click', () => {
  const input = $('input', b.parentElement);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.setAttribute('aria-pressed', String(show));
  b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
}));

// ---- a field's red error goes away as soon as it is edited ----
$$('.field input').forEach((i) => i.addEventListener('input', () => {
  const f = i.closest('.field');
  f.classList.remove('bad');
  $('.err', f)?.remove();
  i.removeAttribute('aria-invalid');
}));
$('.field.bad input')?.focus();

// ---- password strength + rules (the server checks the same three rules) ----
const rules = (pw) => ({ len: pw.length >= 8, num: /\d/.test(pw), upper: /[A-Z]/.test(pw) });
function level(pw) {   // 0 empty, 1 weak, 2 good, 3 strong
  if (!pw) return 0;
  const r = rules(pw);
  if (!(r.len && r.num && r.upper)) return 1;
  return /[^A-Za-z0-9]/.test(pw) || pw.length >= 12 ? 3 : 2;
}
const LEVEL_TEXT = ['', 'Weak password', 'Good password', 'Strong password'];
const meter = $('.meter');
if (meter) {
  const input = $('input', meter.closest('.field'));
  const update = () => {
    const lvl = level(input.value);
    meter.dataset.level = lvl;
    $('span', meter).textContent = LEVEL_TEXT[lvl] || ' ';
    const r = rules(input.value);
    $$('.rules [data-rule]').forEach((li) => li.classList.toggle('ok', r[li.dataset.rule]));
  };
  input.addEventListener('input', update);
  update();
}

// ---- button shows what it is doing, and cannot be pressed twice ----
$$('form').forEach((form) => form.addEventListener('submit', () => {
  const btn = $('button[data-busy]', form);
  if (!btn) return;
  btn.dataset.label = btn.textContent;
  setTimeout(() => { btn.disabled = true; btn.textContent = btn.dataset.busy; }, 0);   // after the form data is read
}));
window.addEventListener('pageshow', (ev) => {   // back button: undo the "busy" look
  if (!ev.persisted) return;
  $$('button[data-busy]').forEach((b) => { b.disabled = false; if (b.dataset.label) b.textContent = b.dataset.label; });
});

// ---- "Resend in 00:30" ----
const resend = $('[data-countdown]');
if (resend) {
  let secs = Number(resend.dataset.countdown);
  resend.disabled = true;
  const tick = () => {
    if (secs <= 0) { resend.disabled = false; resend.textContent = 'Resend'; return; }
    resend.textContent = `Resend in 00:${String(secs).padStart(2, '0')}`;
    secs -= 1;
    setTimeout(tick, 1000);
  };
  tick();
}

// ---- admin sign-in: is the camera room live? (FastAPI seat backend) ----
const pill = $('#live-pill');
if (pill) {
  fetch(`${HTTP}/api/seats`).then((r) => r.json()).then((d) => {
    const live = d.detector === 'live';
    pill.dataset.kind = live ? 'live' : 'off';
    $('#live-text').textContent = `Herald College · ${d.room || 'Room'} ${live ? 'live' : '· camera offline'}`;
  }).catch(() => { $('#live-text').textContent = 'Herald College · seat server offline'; });
}
