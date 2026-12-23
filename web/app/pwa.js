/**
 * Registers the service worker (sw.js) so the page can be installed and, once
 * installed on Android, appear as a share target. Without it the page works
 * exactly as before: the worker only caches this app's own files and receives
 * what the owner shares in. Nothing here sends.
 */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    // Not installable here (a file: URL, a private window, an old browser). The page runs without it.
  });
}
