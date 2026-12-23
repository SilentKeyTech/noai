import type { SiteDef } from './types.ts';

/**
 * Written from the public page structure of Gmail as of December 2026, not
 * checked against the live site from this build. A compose window's body is
 * a div with role textbox, contenteditable, g_editable="true", labelled
 * "Message Body"; the Send button is a div with role button whose label
 * starts with "Send" ("Send ‪(Ctrl-Enter)‬"). Enter makes a new line, so
 * Ctrl+Enter or Cmd+Enter is the key that sends. Opened messages are drawn
 * in role listitem blocks with the body in a div of class a3s. Subject and
 * recipients are not covered: only the body is a composer. Off by default;
 * a person turns it on in the popup. See docs/extension/files.md.
 */
export const gmail: SiteDef = {
  id: 'gmail',
  name: 'Gmail',
  hosts: ['mail.google.com'],
  composer: [
    '[contenteditable="true"][role="textbox"][aria-label="Message Body"]',
    '[contenteditable="true"][role="textbox"][aria-label*="Message Body" i]',
    '[contenteditable="true"][g_editable="true"]',
    '[role="dialog"] [contenteditable="true"][role="textbox"]',
  ],
  send: ['[role="button"][aria-label^="Send"]', '[role="button"][data-tooltip^="Send"]', '[role="button"][aria-label*="Send" i]'],
  answers: ['[role="listitem"] .a3s', '[role="listitem"]', '[role="main"]'],
  sendKey: 'mod-enter',
};
