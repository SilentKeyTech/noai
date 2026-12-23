import type { SiteDef } from './types.ts';

/**
 * Written from the public page structure of Outlook on the web as of
 * December 2026, not checked against the live site from this build. A
 * compose body is a div with role textbox, contenteditable, labelled
 * "Message body" (the label goes on: ", press Alt+F10 to exit"). The Send
 * button is a button labelled, named or titled "Send". Enter makes a new
 * line; Ctrl+Enter sends when the person has turned that on in Outlook,
 * so the button is the usual way. Opened messages are drawn in a region
 * with role document. Subject and recipients are not covered. Off by
 * default; a person turns it on in the popup. See docs/extension/files.md.
 */
export const outlook: SiteDef = {
  id: 'outlook',
  name: 'Microsoft Outlook',
  hosts: ['outlook.office.com', 'outlook.live.com', 'outlook.office365.com', 'outlook.cloud.microsoft'],
  composer: [
    '[contenteditable="true"][role="textbox"][aria-label^="Message body"]',
    '[contenteditable="true"][role="textbox"][aria-label*="Message body" i]',
    '#editorParent_1 [contenteditable="true"]',
    '[role="main"] [contenteditable="true"][role="textbox"]',
  ],
  send: ['button[aria-label="Send"]', 'button[name="Send"]', 'button[title="Send"]', 'button[aria-label*="Send" i]'],
  answers: ['[role="document"]', '#UniqueMessageBody', '[role="main"]'],
  sendKey: 'mod-enter',
};
