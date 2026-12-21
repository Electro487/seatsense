// Address of the FastAPI seat backend, shared by the landing page and the live map.
// First match wins:
//   1. ?backend=https://host        in the page URL (handy for testing)
//   2. <meta name="seat-backend">   set by Django from the SEAT_BACKEND_URL setting
//   3. http://localhost:8000        when the page itself runs on localhost
//   4. the Render backend

const RENDER_BACKEND = 'https://fyp-demo-70f8.onrender.com';

function backendBase() {
  const fromQuery = new URLSearchParams(location.search).get('backend');
  if (fromQuery) return fromQuery.replace(/\/+$/, '');
  const fromPage = document.querySelector('meta[name="seat-backend"]')?.content;
  if (fromPage) return fromPage.replace(/\/+$/, '');
  if (['localhost', '127.0.0.1'].includes(location.hostname)) return 'http://localhost:8000';
  return RENDER_BACKEND;
}

export const HTTP = backendBase();
export const WS = HTTP.replace(/^http/, 'ws') + '/ws/seats';
