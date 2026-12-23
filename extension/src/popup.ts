/** The toolbar popup: what is covered, the optional sites a person may turn on, what is kept, and the receipts export. */
import type { Policy } from './policy.ts';
import { SITES } from './sites.ts';

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
const ask = <T,>(msg: unknown): Promise<T> => chrome.runtime.sendMessage(msg) as Promise<T>;

async function show(): Promise<void> {
  const policy = await ask<Policy>({ type: 'policy' });
  $('sites').textContent = SITES.filter((s) => policy.sites.includes(s.id) && s.id !== 'local-test').map((s) => s.name.replace(/^(Microsoft|Google) /, '')).join(', ') || 'none';
  const { table = [], receipts = [], userSites = [] } = (await chrome.storage.local.get(['table', 'receipts', 'userSites'])) as { table?: unknown[]; receipts?: unknown[]; userSites?: string[] };
  $('kept').textContent = String(table.length);
  $('count').textContent = policy.receipts ? String(receipts.length) : 'off';
  toggles(policy, userSites);
}

/**
 * One switch per optional site the company allows. A site the company has
 * forced on through `sites` is shown on and cannot be turned off here.
 */
function toggles(policy: Policy, on: string[]): void {
  const box = $('toggles');
  box.textContent = '';
  const offered = SITES.filter((s) => policy.optionalSites.includes(s.id));
  $('optional').hidden = offered.length === 0;
  for (const site of offered) {
    const forced = policy.sites.includes(site.id) && !on.includes(site.id);
    const label = document.createElement('label');
    label.className = 'opt';
    const name = document.createElement('span');
    name.textContent = site.name.replace(/^(Microsoft|Google) /, '') + (forced ? ' (set by your company)' : '');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = forced || on.includes(site.id);
    input.disabled = forced;
    input.addEventListener('change', async () => {
      const next = input.checked ? [...new Set([...on, site.id])] : on.filter((id) => id !== site.id);
      await chrome.storage.local.set({ userSites: next });
      await show();
    });
    label.append(name, input);
    box.append(label);
  }
}

$('export').addEventListener('click', async () => {
  const data = await ask<{ receipts: unknown[]; ledger: unknown[]; signer: string }>({ type: 'export' });
  const blob = new Blob([JSON.stringify({ kind: 'noai.extension-receipts', exportedAt: new Date().toISOString(), ...data }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `noai-receipts-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

$('forget').addEventListener('click', async () => {
  await ask({ type: 'forget' });
  await show();
});

void show();
