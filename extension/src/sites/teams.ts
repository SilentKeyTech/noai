import type { SiteDef } from './types.ts';

/**
 * Written from the public page structure of Teams on the web as of December
 * 2026, not checked against the live site from this build. The message box
 * in a chat, a channel and the Copilot pane is a CKEditor 5 editor: a div
 * with role textbox, contenteditable, data-tid="ckeditor", labelled "Type a
 * message". The send button carries data-tid="sendMessageCommands-send" or
 * name="send". Messages are drawn in data-tid="chat-pane-message" items; the
 * Copilot pane draws its answers under a main region. Enter sends in Teams.
 * The pane may be drawn in a frame of its own; content scripts run in the
 * top frame only, so a framed pane is not covered. See docs/extension/files.md.
 */
export const teams: SiteDef = {
  id: 'teams',
  name: 'Microsoft Teams',
  hosts: ['teams.microsoft.com', 'teams.cloud.microsoft'],
  composer: [
    '[data-tid="ckeditor"][contenteditable="true"]',
    '[contenteditable="true"][role="textbox"][aria-label*="Type a message" i]',
    '[contenteditable="true"][role="textbox"][aria-label*="Copilot" i]',
    '[data-tid="ckeditor-replyConversation"] [contenteditable="true"]',
    '[role="main"] [contenteditable="true"][role="textbox"]',
  ],
  send: ['button[data-tid="sendMessageCommands-send"]', 'button[name="send"]', 'button[aria-label="Send"]', 'button[aria-label*="Send" i]'],
  answers: ['[data-tid="chat-pane-message"]', '[data-tid="chat-pane-list"]', '[data-tid="message-pane-list"]', '[role="main"]'],
};
