/**
 * Two things every NOAI server does the same way: read a bearer token, and
 * answer when something unexpected breaks.
 */
import { randomBytes } from 'node:crypto';

/**
 * The token in an Authorization header, or '' when there is none.
 *
 * Written without a regular expression on purpose. /^Bearer\s+(.+)$/ tries every
 * way to split a long run of spaces, so a caller with no token at all could make
 * the server work much harder than the request cost them.
 */
export function bearer(header: string | undefined): string {
  if (!header || header.slice(0, 6).toLowerCase() !== 'bearer') return '';
  const rest = header.slice(6);
  const token = rest.trimStart();
  return token.length < rest.length ? token : '';
}

/**
 * What a caller is told about a fault nobody planned for. The reason can name a
 * file path or an internal address, so it stays in the server's own log, and the
 * caller gets a reference that finds it there.
 */
export function unexpected(e: unknown, clean: (s: string) => string = (s) => s): string {
  const ref = randomBytes(4).toString('hex');
  console.error(`[${ref}] ${clean(e instanceof Error ? e.message : String(e))}`);
  return `Something went wrong. The server's log has the reason under ${ref}.`;
}
