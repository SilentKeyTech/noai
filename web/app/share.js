/**
 * share.html: what another app shared into NOAI, read back from the cache the
 * service worker put it in. The owner chooses: ask about it, or keep it as a
 * note. Either way it goes into this browser's store as a pending item and
 * the app page takes it from there, through the same preview as anything
 * typed. Nothing here sends, and the page itself reads no vault.
 */
import { idbStore } from './lib/store.js';

const SHARE_CACHE = 'noai-share';
const base = new URL('./', location.href);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kb = (n) => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;

async function load() {
  if (!('caches' in window)) return null;
  const cache = await caches.open(SHARE_CACHE);
  const res = await cache.match(new URL('./shared.json', base).href);
  if (!res) return null;
  const meta = await res.json();
  const files = [];
  for (let i = 0; i < (meta.files ?? []).length; i++) {
    const f = await cache.match(new URL(`./shared-file-${String(i)}`, base).href);
    if (f) files.push({ ...meta.files[i], bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  return { ...meta, files };
}

const clear = () => caches.delete(SHARE_CACHE);

const shared = await load().catch(() => null);
if (!shared) {
  $('empty').classList.remove('hidden');
} else {
  $('got').classList.remove('hidden');
  const parts = [];
  if (shared.title) parts.push(`<p class="line"><span class="lbl">Title</span>${esc(shared.title)}</p>`);
  if (shared.text) parts.push(`<p class="line"><span class="lbl">Text</span>${esc(shared.text)}</p>`);
  if (shared.url) parts.push(`<p class="line"><span class="lbl">Link</span>${esc(shared.url)}</p>`);
  for (const f of shared.files) parts.push(`<p class="line"><span class="lbl">File</span>${esc(f.name)} <span class="dim">${esc(f.type || 'unknown type')}, ${kb(f.bytes.length)}</span></p>`);
  $('what').innerHTML = parts.join('') || '<p class="dim">Nothing readable was shared.</p>';
  const question = [shared.title, shared.text, shared.url].filter(Boolean).join(' ').trim();
  if (!question) {
    $('ask').disabled = true;
    $('askhint').textContent = 'A file can be kept as notes; ask about it afterwards.';
  }
  const hand = async (mode) => {
    $('ask').disabled = $('note').disabled = true;
    await idbStore().put('share.pending', { mode, title: shared.title, text: shared.text, url: shared.url, files: shared.files, at: shared.at });
    await clear();
    location.replace('./');
  };
  $('ask').onclick = () => hand('ask');
  $('note').onclick = () => hand('note');
  $('discard').onclick = async () => {
    await clear();
    location.replace('./');
  };
}
