/**
 * The service worker. Two jobs, both on this origin only:
 *
 *   1. Keep the app shell so the installed app opens offline. The list of
 *      files and their version come from lib/shell.js, written by
 *      scripts/build-web.ts from the files that exist, so this worker cannot
 *      be made to cache anything that is not part of the build.
 *   2. Receive what the owner shares into NOAI (manifest.webmanifest,
 *      share_target). The share arrives as a POST to share.html; the payload
 *      is put in a cache on this origin and the browser is sent to share.html,
 *      which reads it back and hands it to the app.
 *
 * It never handles a request to another origin, so it never contacts one.
 * test/gate.test.ts holds it to that: the one fetch call here is the pass-through
 * for a same-origin shell file that is not in the cache yet, and the relay
 * (./api/*) and every other request go straight to the network, untouched.
 * It logs nothing and never reads the vault.
 */
importScripts('./lib/shell.js');

const SHELL = Array.isArray(self.NOAI_SHELL) ? self.NOAI_SHELL : [];
const CACHE = `noai-shell-${self.NOAI_SHELL_VERSION ?? 'dev'}`;
const SHARE_CACHE = 'noai-share';
const base = new URL('./', self.location.href);
const SHARE_PATH = new URL('./share.html', base).pathname;
const shellUrls = new Set(SHELL.map((f) => new URL(f, base).href));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  // One shell version at a time; the share cache is kept until share.html empties it.
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('noai-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never another origin: not handled, so the browser does what it would have done without this worker.
  if (url.origin !== self.location.origin) return;
  if (event.request.method === 'POST' && url.pathname === SHARE_PATH) {
    event.respondWith(stash(event.request));
    return;
  }
  if (event.request.method !== 'GET') return;
  const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
  const key = `${url.origin}${path}`;
  // Only the shell. The relay, the model and the runtime are not this worker's business.
  if (!shellUrls.has(key)) return;
  event.respondWith(caches.match(key).then((hit) => hit ?? fetch(event.request)));
});

const str = (v) => (typeof v === 'string' ? v : '');

/** Put the shared payload in the share cache and send the browser to share.html. */
async function stash(request) {
  const form = await request.formData();
  const files = form.getAll('files').filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function');
  const meta = { title: str(form.get('title')), text: str(form.get('text')), url: str(form.get('url')), at: Date.now(), files: files.map((f) => ({ name: str(f.name), type: str(f.type), size: f.size ?? 0 })) };
  const cache = await caches.open(SHARE_CACHE);
  await cache.put(new URL('./shared.json', base).href, new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
  for (let i = 0; i < files.length; i++) {
    await cache.put(new URL(`./shared-file-${String(i)}`, base).href, new Response(await files[i].arrayBuffer(), { headers: { 'content-type': files[i].type || 'application/octet-stream' } }));
  }
  return Response.redirect(new URL('./share.html', base).href, 303);
}
