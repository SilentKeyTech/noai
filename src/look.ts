/**
 * A guest look: the chat page in the colours of the company being shown it,
 * under "Prepared for". Kept in look.json beside the vault, never in the code,
 * and served only to the people it names. Off until one of them turns it on.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Look {
  name: string;
  nameArabic?: string;
  colors: { main: string; deep: string; glow: string; tint: string };
  /** Messages ready to use, shown before the first one is sent. */
  starters: { label: string; text: string }[];
}

const HEX = /^#[0-9a-f]{6}$/i;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The look for one signed-in person, or null when there is none for them. */
export async function lookFor(root: string, person: string): Promise<Look | null> {
  let raw: string;
  try {
    raw = await readFile(join(root, 'look.json'), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    // A slip in this file must not stop anyone from working.
    return null;
  }
  if (!j || !Array.isArray(j.for) || !j.for.includes(person)) return null;
  const name = text(j.name, 60);
  const c = (j.colors ?? {}) as Record<string, unknown>;
  const [main, deep, glow, tint] = [c.main, c.deep, c.glow, c.tint].map((v) => (typeof v === 'string' && HEX.test(v) ? v : ''));
  if (!name || !main || !deep || !glow || !tint) return null;
  const starters = (Array.isArray(j.starters) ? j.starters : [])
    .map((s: unknown) => ({ label: text((s as Look['starters'][number] | null)?.label, 60), text: text((s as Look['starters'][number] | null)?.text, 2000) }))
    .filter((s) => s.label && s.text)
    .slice(0, 4);
  const nameArabic = text(j.nameArabic, 60);
  return { name, ...(nameArabic ? { nameArabic } : {}), colors: { main, deep, glow, tint }, starters };
}
