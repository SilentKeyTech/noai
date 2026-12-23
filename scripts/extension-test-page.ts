/**
 * Serve extension/test-page/chat.html at http://127.0.0.1:8737/noai-extension-test/
 * for trying the extension without an account on any chat site. Local only.
 *
 *   npm run extension:test-page
 *
 * test/extension-e2e.test.ts imports serve() and runs the same page on a
 * free port under a headless browser with the extension loaded.
 */
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { pathToFileURL } from 'node:url';

const page = new URL('../extension/test-page/chat.html', import.meta.url);

/** Start serving on `port` (0 picks a free one). Resolves once listening; `server.address()` has the port. */
export function serve(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    if (!req.url?.startsWith('/noai-extension-test/')) {
      res.writeHead(302, { location: '/noai-extension-test/' }).end();
      return;
    }
    readFile(page).then(
      (html) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html),
      () => res.writeHead(500).end(),
    );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve(Number(process.env['PORT'] ?? 8737));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 8737;
  console.log(`Test page at http://127.0.0.1:${String(port)}/noai-extension-test/`);
}
