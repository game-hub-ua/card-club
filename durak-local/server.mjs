import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { transact } from './store.mjs';
import { command, tick } from './referee.mjs';

const origin = 'http://127.0.0.1:18080';
const files = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'],
  ['/club-core.js', '../club-core.js'], ['/games/durak.html', '../games/durak.html'],
  ['/games/durak-engine.mjs', '../games/durak-engine.mjs']
]);

async function identify(req) {
  const idToken = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!idToken || req.headers.origin !== origin) return;
  const r = await fetch('http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-game-club', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken })
  });
  if (!r.ok) return;
  const uid = (await r.json()).users?.[0]?.localId;
  if (uid && /^[a-zA-Z0-9_-]+$/.test(uid) && !(uid in Object.prototype)) return uid;
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const path = new URL(req.url, origin).pathname;
    if (req.headers.host !== '127.0.0.1:18080') return res.writeHead(403).end();
    if (req.method === 'GET' && files.has(path)) {
      const file = await readFile(new URL(files.get(path), import.meta.url));
      res.setHeader('Content-Type', (path.endsWith('js') ? 'text/javascript' : 'text/html') + '; charset=utf-8');
      return res.end(file);
    }
    if (path !== '/command' || req.method !== 'POST') return res.writeHead(404).end();
    const uid = await identify(req);
    if (!uid) return res.writeHead(401).end();
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) return res.writeHead(413).end();
    }
    const input = JSON.parse(body);
    const data = await transact(db => command(db, uid, input));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  } catch (e) {
    res.writeHead(e.message === 'Invalid request' ? 409 : 503).end();
  }
});

async function runBots() {
  try { await transact(db => tick(db)); }
  catch (e) { console.error('Referee paused, retrying:', e.message); }
  setTimeout(runBots, 400);
}
server.listen(18080, '127.0.0.1', () => { console.log(origin); runBots(); });
