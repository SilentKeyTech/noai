#!/usr/bin/env node
/**
 * npm run staff -- add <name> [--admin]   (an admin's password comes from NOAI_ADMIN_PASSWORD)
 * npm run staff -- list
 * npm run staff -- revoke <name>
 * npm run staff -- set <name> [--pause | --resume] [--models a,b | --all-models] [--hide-real | --show-real]
 *                             [--daily-bytes N | --no-daily-limit] [--block-kinds A,B | --block-none]
 *                             [--reveal-kinds A,B | --reveal-none] [--alert-above N | --no-alert]
 *                             [--local-only | --any-route]
 * npm run staff -- export jsonl|syslog|report [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--person <name>]
 *                             [--out <file>] [--controller "Company name"]
 *
 * A token is printed once, when the person is added. It is not stored.
 * Exports read receipts.jsonl, ledger.jsonl and alerts.jsonl and write nothing
 * but the file asked for. They hold no text of any request.
 */
// Installed from npm the user types the binary; in the checkout they use the npm script.
const INVOKE = process.argv[1]?.includes('node_modules') ? 'noai-staff' : 'npm run staff --';

import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { type ExportFilter, readRecord, selectRecords, toJsonl, toReport, toSyslog } from './exports.ts';
import { noaiHome } from './home.ts';
import { type AccessPatch, accessOf, addStaff, policyOf, readStaff, revokeStaff, setAccess, type StaffRecord } from './staff.ts';

const SET_USAGE = `${INVOKE} set <name> [--pause | --resume] [--models a,b | --all-models] [--hide-real | --show-real] [--daily-bytes N | --no-daily-limit] [--block-kinds A,B | --block-none] [--reveal-kinds A,B | --reveal-none] [--alert-above N | --no-alert] [--local-only | --any-route]`;
const EXPORT_USAGE = `${INVOKE} export jsonl|syslog|report [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--person <name>] [--out <file>] [--controller "Company name"]`;

/** One line that says what a person may do, for list and set. */
export const describe = (s: StaffRecord): string => {
  const a = accessOf(s);
  const p = policyOf(s);
  const real = a.showReal ? 'sees real values' : p.revealKinds ? `sees real ${p.revealKinds.join(',')} only` : 'sees placeholders only';
  const out = [a.paused ? 'paused' : 'AI on', a.models ? `models ${a.models.join(',')}` : 'all models', real];
  if (p.dailyBytes !== null) out.push(`${String(p.dailyBytes)} bytes/day`);
  if (p.kindsBlocked.length) out.push(`blocks ${p.kindsBlocked.join(',')}`);
  if (p.alertAbove !== null) out.push(`alert above ${String(p.alertAbove)} bytes`);
  if (p.localOnly) out.push('local only');
  return out.join(', ');
};

/** The value after a flag, which must exist and not be another flag. */
function valueOf(flags: string[], flag: string, what: string): string | undefined {
  const i = flags.indexOf(flag);
  if (i < 0) return undefined;
  const v = flags[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs ${what}.`);
  return v;
}

/** A byte count given on the command line: digits only, so "10MB" is refused rather than read as 10. */
function bytesOf(flags: string[], flag: string): number | undefined {
  const v = valueOf(flags, flag, 'a number of bytes');
  if (v === undefined) return undefined;
  if (!/^\d{1,15}$/.test(v)) throw new Error(`${flag} needs a whole number of bytes, like 500000.`);
  return Number(v);
}

/** The flags of `set` as a patch for setAccess. Throws on a flag that is unknown, incomplete or contradicts another. */
export function parseSetFlags(flags: string[]): AccessPatch {
  const WITH_VALUE = new Set(['--models', '--daily-bytes', '--block-kinds', '--reveal-kinds', '--alert-above']);
  const KNOWN = new Set([...WITH_VALUE, '--pause', '--resume', '--all-models', '--hide-real', '--show-real', '--no-daily-limit', '--block-none', '--reveal-none', '--no-alert', '--local-only', '--any-route']);
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i] ?? '';
    if (f.startsWith('--') && !KNOWN.has(f)) throw new Error(`Unknown option ${f}. ${SET_USAGE}`);
    if (!f.startsWith('--') && !WITH_VALUE.has(flags[i - 1] ?? '')) throw new Error(`Unexpected "${f}". ${SET_USAGE}`);
  }
  for (const [a, b] of [['--pause', '--resume'], ['--models', '--all-models'], ['--hide-real', '--show-real'], ['--daily-bytes', '--no-daily-limit'], ['--block-kinds', '--block-none'], ['--reveal-kinds', '--reveal-none'], ['--alert-above', '--no-alert'], ['--local-only', '--any-route']] as const) {
    if (flags.includes(a) && flags.includes(b)) throw new Error(`${a} and ${b} contradict each other.`);
  }
  const patch: AccessPatch = {};
  if (flags.includes('--pause')) patch.paused = true;
  if (flags.includes('--resume')) patch.paused = false;
  if (flags.includes('--hide-real')) patch.showReal = false;
  if (flags.includes('--show-real')) patch.showReal = true;
  if (flags.includes('--all-models')) patch.models = null;
  const models = valueOf(flags, '--models', 'a comma-separated list of model ids');
  if (models !== undefined) patch.models = models.split(',');
  const daily = bytesOf(flags, '--daily-bytes');
  if (daily !== undefined) patch.dailyBytes = daily;
  if (flags.includes('--no-daily-limit')) patch.dailyBytes = null;
  const blocked = valueOf(flags, '--block-kinds', 'a comma-separated list of kinds, like MEDICAL,IBAN');
  if (blocked !== undefined) patch.kindsBlocked = blocked.split(',');
  if (flags.includes('--block-none')) patch.kindsBlocked = null;
  const reveal = valueOf(flags, '--reveal-kinds', 'a comma-separated list of kinds, like PERSON,EMAIL');
  if (reveal !== undefined) {
    patch.revealKinds = reveal.split(',');
    // A reveal list only means something when the real values are otherwise hidden.
    if (patch.showReal === undefined) patch.showReal = false;
  }
  if (flags.includes('--reveal-none')) patch.revealKinds = null;
  const alert = bytesOf(flags, '--alert-above');
  if (alert !== undefined) patch.alertAbove = alert;
  if (flags.includes('--no-alert')) patch.alertAbove = null;
  if (flags.includes('--local-only')) patch.localOnly = true;
  if (flags.includes('--any-route')) patch.localOnly = false;
  if (!Object.keys(patch).length) throw new Error(`Nothing to change. ${SET_USAGE}`);
  return patch;
}

/** The flags of `export`. */
export function parseExportFlags(flags: string[]): { filter: ExportFilter; out?: string; controller?: string } {
  const KNOWN = new Set(['--from', '--to', '--person', '--out', '--controller']);
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i] ?? '';
    if (f.startsWith('--') && !KNOWN.has(f)) throw new Error(`Unknown option ${f}. ${EXPORT_USAGE}`);
    if (!f.startsWith('--') && !(flags[i - 1] ?? '').startsWith('--')) throw new Error(`Unexpected "${f}". ${EXPORT_USAGE}`);
  }
  const filter: ExportFilter = {};
  const from = valueOf(flags, '--from', 'a date, YYYY-MM-DD');
  const to = valueOf(flags, '--to', 'a date, YYYY-MM-DD');
  const person = valueOf(flags, '--person', 'a name');
  if (from !== undefined) filter.from = from;
  if (to !== undefined) filter.to = to;
  if (person !== undefined) filter.person = person;
  const out = valueOf(flags, '--out', 'a file path');
  const controller = valueOf(flags, '--controller', 'the company name');
  return { filter, ...(out !== undefined ? { out } : {}), ...(controller !== undefined ? { controller } : {}) };
}

/** Run one command. `print` takes what would go to stdout, so a test can read it. */
export async function main(argv: string[], root: string, print: (line: string) => void = console.log, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const [cmd, name, ...flags] = argv;
  switch (cmd) {
    case 'add': {
      if (!name) throw new Error(`Who? ${INVOKE} add <name> [--admin]`);
      const admin = flags.includes('--admin');
      const { token } = await addStaff(root, name, admin ? 'admin' : 'staff', env.NOAI_ADMIN_PASSWORD);
      print(`${name} added${admin ? ' as an admin (can read the receipts page)' : ''}.`);
      print(`Token, shown once: ${token}`);
      print('Give it to them as their API key. It cannot be shown again; revoke and re-add to replace it.');
      return;
    }
    case 'list': {
      for (const s of await readStaff(root)) print(`${s.name.padEnd(20)} ${s.role.padEnd(6)} ${s.revokedAt ? `revoked ${s.revokedAt}` : `active, ${describe(s)}`}`);
      return;
    }
    case 'revoke': {
      if (!name) throw new Error(`Who? ${INVOKE} revoke <name>`);
      print((await revokeStaff(root, name)) ? `${name} revoked. Their token stops working on their next call.` : `${name} is not an active person.`);
      return;
    }
    case 'set': {
      if (!name) throw new Error(`Who? ${SET_USAGE}`);
      const who = await setAccess(root, name, parseSetFlags(flags));
      print(who ? `${name}: ${describe(who)}. Takes effect on their next call.` : `${name} is not an active person.`);
      return;
    }
    case 'export': {
      if (!name || !['jsonl', 'syslog', 'report'].includes(name)) throw new Error(`Which format? ${EXPORT_USAGE}`);
      const { filter, out, controller } = parseExportFlags(flags);
      const record = await readRecord(root);
      const records = selectRecords(record, filter);
      const text = name === 'jsonl' ? toJsonl(records) : name === 'syslog' ? toSyslog(records) : toReport(record, filter, controller !== undefined ? { controller } : env.NOAI_CONTROLLER ? { controller: env.NOAI_CONTROLLER } : {});
      if (out !== undefined) {
        await writeFile(out, text, { mode: 0o600 });
        print(`${String(records.length)} record(s) written to ${out}.`);
      } else {
        process.stdout.write(text);
      }
      return;
    }
    default:
      throw new Error(`${INVOKE} add <name> [--admin] | list | revoke <name> | set <name> [options] | export jsonl|syslog|report [options]`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), noaiHome()).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
