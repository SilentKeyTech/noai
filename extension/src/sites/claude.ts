import type { SiteDef } from './types.ts';

/**
 * Written from the public page structure of claude.ai as of December 2026,
 * not checked against the live site from this build: a ProseMirror editor
 * (div.ProseMirror, contenteditable, role textbox) in a form at the bottom
 * of the page and a "Send message" button next to it. Messages are drawn in
 * data-testid="user-message" blocks and the model's answers under main.
 * See docs/extension/files.md for how to check a site against the test page.
 */
export const claude: SiteDef = {
  id: 'claude',
  name: 'Claude',
  hosts: ['claude.ai'],
  composer: [
    '[contenteditable="true"][role="textbox"][aria-label*="Claude" i]',
    'fieldset div.ProseMirror[contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"]',
    '[data-testid="chat-input"] [contenteditable="true"]',
    'form [contenteditable="true"][role="textbox"]',
  ],
  send: ['button[aria-label="Send message"]', 'button[aria-label="Send Message"]', 'button[aria-label*="Send" i]', 'fieldset button[type="submit"]'],
  answers: ['[data-testid="user-message"]', '[data-is-streaming]', '.font-claude-message', '[data-test-render-count]', 'main'],
};
