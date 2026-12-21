// Browser test for the landing page (django_backend/web/templates/web/index.html): real scrolling and clicks
// in headless Chrome over the DevTools protocol. No npm packages needed (Node 22+).
//
// 1. venv\Scripts\python.exe django_backend\manage.py runserver 8001   (DATABASE_URL=sqlite:///django_backend/dev.sqlite3 for a quick try)
// 2. "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new
//      --remote-debugging-port=9333 --use-angle=swiftshader --enable-unsafe-swiftshader
//      --user-data-dir=%TEMP%\intro-test about:blank
// 3. node tools\test_intro_page.mjs <folder for screenshots>
//
// Window 1440x900 (the Figma frames are 1440 wide). Clicks on the building go to the
// centre of the current panel's .slot (where the building is aimed): in the room stage
// the camera looks straight at the camera room.

const port = 9333;
const BASE = 'http://localhost:8001/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(targets.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
// Every call gives up after 3 s: an input event sent while the page navigates away
// never gets an answer.
const send = (method, params = {}) => Promise.race([
  new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }),
  sleep(3000).then(() => ({ result: { result: {} }, timedOut: true })),
]);
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
const wheel = async (n, dy = 150) => {
  for (let i = 0; i < n; i++) {
    const r = await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: dy });
    if (r.timedOut) return;
    await sleep(40);
  }
};
// Screenshots get 20 s: software WebGL (swiftshader) needs a while for the detailed model.
const sendSlow = (method, params = {}) => Promise.race([
  new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }),
  sleep(20000).then(() => ({ result: {}, timedOut: true })),
]);
const shot = async (name) => { const r = await sendSlow('Page.captureScreenshot'); if (!r.result?.data) { console.log(`(screenshot ${name} timed out)`); return; } (await import('node:fs')).writeFileSync(`${process.argv[2] || '.'}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
const url = () => ev('location.href');
const stage = () => ev('document.body.dataset.stage');
const open = async (u) => { await send('Page.navigate', { url: u }); await sleep(3500); };
const cardCentre = async () => ev('(() => { const r = document.querySelector(".panel.on .slot").getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()');
const toP = (q) => ev(`(() => { const s = document.getElementById("story"); scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * ${q}); return 1; })()`);
let fails = 0; const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

// 1. Start: hero, links keep ?backend=.
await open(BASE + '?backend=https://example.test');
await sleep(5000);   // first load of a fresh Chrome: three.js + the model are fetched cold
check('start stage = hero', (await stage()) === 'hero');
const want = '/map/?backend=https%3A%2F%2Fexample.test';
for (const lid of ['skip', 'open-map', 'open-room', 'foot-live']) {
  check(`${lid} keeps ?backend=`, (await ev(`document.getElementById("${lid}").getAttribute("href")`)) === want);
}
check('no horizontal scroll', (await ev('document.documentElement.scrollWidth <= innerWidth')) === true);
await shot('t_hero');

// 2. The progress dots and the scroll cue move through the stages.
await ev('document.querySelector(".dots button[data-goto=ground]").click()'); await sleep(3000);
check('dot 3 -> stage ground', (await stage()) === 'ground', `stage=${await stage()}`);
await shot('t_ground');
await ev('document.querySelector(".scroll-cue").click()'); await sleep(3000);
check('scroll cue -> stage floors', (await stage()) === 'floors', `stage=${await stage()}`);
await shot('t_floors');

// 3. Clicking the building early jumps to the lit room, but does not open it.
await toP(0); await sleep(2500);
const [hx, hy] = await cardCentre();
await click(hx, hy); await sleep(3500);
check('early click -> stage room', (await stage()) === 'room', `stage=${await stage()} scrollY=${await ev('scrollY')}`);
check('...and stays on the landing page', (await url()).includes('/?backend='));
await shot('t_room');

// 4. Clicking the lit room opens the live map.
const [rx, ry] = await cardCentre();
await click(rx, ry); await sleep(2500);
check('click lit room -> /map/', (await url()).includes('/map/?backend='), await url());
check('map page has both views', (await ev('!!document.getElementById("view-3d") && !!document.getElementById("columns")')) === true);
check('live page logo links home', (await ev('document.querySelector(".s-top .brand")?.getAttribute("href")')) === '/');

// 5. Scrolling (mouse wheel) to the end does not leave the page: How it works + footer.
await open(BASE);
await wheel(70); await sleep(1500);
check('wheel to the end -> stays on the page', (await url()) === BASE, await url());
check('...How it works is on screen', (await ev('document.getElementById("how").getBoundingClientRect().top < innerHeight')) === true);
check('...footer is reached', (await ev('document.querySelector(".foot").getBoundingClientRect().bottom <= innerHeight + 2')) === true);
await shot('t_how');

// 6. Call to action: the thumbnail and the button open the room.
await toP(0.95); await sleep(3000);
check('p 0.95 -> stage cta', (await stage()) === 'cta', `stage=${await stage()}`);
await shot('t_cta');
const [tx, ty] = await cardCentre();
check('thumbnail is small', (await ev('document.querySelector(".slot-thumb").getBoundingClientRect().width')) < 200);
check('no dark card / oval left', (await ev('!document.querySelector(".card, .oval, #stage3d")')) === true);
await click(tx, ty); await sleep(2500);
check('click thumbnail -> /map/', (await url()).endsWith('/map/'), await url());
await open(BASE);
await toP(0.95); await sleep(2500);
await ev('document.getElementById("open-room").click()'); await sleep(2000);
check('"Open the room" button -> /map/', (await url()).endsWith('/map/'));

// 7. Back from the live map returns to the landing page and stays there.
await ev('history.back()'); await sleep(3500);
check('back -> landing page stays', (await url()) === BASE, await url());

// 8. Log in / Sign up go to the auth pages.
check('Log in link -> /login/', (await ev('!!document.querySelector(".nav a[href=\\"/login/\\"]")')) === true);
check('Sign up link -> /register/', (await ev('!!document.querySelector(".nav a[href=\\"/register/\\"]")')) === true);

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
ws.close(); process.exit(fails ? 1 : 0);
