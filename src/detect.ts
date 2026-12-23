/**
 * A second reading for names. The rules in redact.ts find a name by a list, a
 * cue word or a name chain, and miss one that is in no list and next to no cue:
 * "Zorbek Tamarind paid the deposit." Other readings can catch those, so this
 * is where they plug in:
 *
 *   rules   findPeople() in redact.ts, the fixed lists and cue words
 *   guess   guess.ts, heuristics on capital letters, verbs and name shapes
 *   ner     ner.ts, an on-device token classifier, when its model is installed
 *
 * detectPeople() runs every detector it is given over the texts about to be
 * disclosed, keeps the candidates that pass the same sanity rules a contact
 * name passes (cleanName in people.ts), and returns them with the names the
 * rules found and the names the caller already knew, as the list to hand to
 * redactAll as RedactOptions.people. A candidate only adds a name. It never
 * removes one the rules found: the rule pass inside redactAll runs regardless.
 *
 * Pure: no model, no network, no storage. A detector that fails is skipped,
 * so a broken second reading never stops the first.
 */
import { CUE_ARABIC, CUE_LATIN_RELATION, CUE_LATIN_TITLE, INVISIBLE, STOP_ARABIC, STOP_LATIN, normToken } from './names.ts';
import { cleanName } from './people.ts';
import { findPeople } from './redact.ts';

export interface NameDetector {
  /** short, for the tape and the tests: "guess", "ner" */
  name: string;
  /** candidate person-name spans as written in the text, in reading order */
  detect(text: string): Promise<string[]> | string[];
}

/** The readings NOAI_DETECT can name. */
export type Reading = 'rules' | 'guess' | 'ner';
export const READINGS: readonly Reading[] = ['rules', 'guess', 'ner'];

/**
 * Which readings NOAI_DETECT turns on: a comma list of rules, guess and ner.
 * Unset or empty means all three. A word that names no reading is ignored, so
 * a typo does not silently switch everything off; a list of only such words
 * falls back to all three. "rules" is the pass inside redactAll, which runs
 * whatever this says; here it decides whether the names that pass finds are
 * also handed over as people, so a name seen once is hidden everywhere.
 */
export function readings(env: string | undefined): Set<Reading> {
  const named = (env ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is Reading => (READINGS as readonly string[]).includes(s));
  return new Set(named.length > 0 ? named : READINGS);
}

const PLACEHOLDER = /\[[A-Z]+_\d+\]/;
const ARABIC = /[\u0600-\u06FF]/;
const WORD = /[\p{L}\p{M}\u0640]+(?:['’-][\p{L}\p{M}\u0640]+)*/gu;

/**
 * A candidate as a person's name, or null. The bar a contact name clears, plus
 * the shape a detector can get wrong: a placeholder, a digit, a word that is
 * only a cue ("Dr", "my brother"), a word that is a function word, a Latin
 * word in lower case, a name too short to be one.
 */
export function acceptCandidate(raw: string): string | null {
  const s = raw.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
  if (!s || PLACEHOLDER.test(s) || /\p{N}/u.test(s)) return null;
  const name = cleanName(s);
  if (!name) return null;
  const words = [...name.matchAll(WORD)].map((m) => m[0]);
  if (words.length === 0 || words.length > 5) return null;
  // Everything the cue stripping left must still look like part of a name.
  for (const w of words) {
    const n = normToken(w);
    if (ARABIC.test(w)) {
      if (STOP_ARABIC.has(n) || CUE_ARABIC.has(n) || n.length < 2) return null;
    } else {
      if (STOP_LATIN.has(n) || CUE_LATIN_TITLE.has(n) || CUE_LATIN_RELATION.has(n) || n.length < 2) return null;
      if (!/^\p{Lu}/u.test(w)) return null;
    }
  }
  // One word of two letters is an initial or a typo, not a name on its own.
  if (!words.some((w) => normToken(w).length >= 3)) return null;
  return words.join(' ');
}

const keyOf = (name: string): string => name.split(/\s+/).map(normToken).join(' ');

export interface DetectOptions {
  /** names already known, usually knownPeople(notes).people; kept first and as written */
  people?: string[];
  /** false: do not add what the rule pass finds in these texts (it still runs inside redactAll). Default true. */
  rules?: boolean;
}

/**
 * The people to hide in these texts: the names the caller knew, the names the
 * rules find, and every detector candidate that passes acceptCandidate, once
 * each, in that order. A detector that throws contributes nothing.
 */
export async function detectPeople(texts: string[], detectors: NameDetector[], opts: DetectOptions = {}): Promise<string[]> {
  const out = new Map<string, string>();
  const add = (name: string): void => {
    const key = keyOf(name);
    if (key && !out.has(key)) out.set(key, name);
  };
  for (const p of opts.people ?? []) add(p.trim());
  if (opts.rules !== false) for (const t of texts) for (const f of findPeople(t)) add(f);
  for (const d of detectors) {
    for (const t of texts) {
      let found: string[];
      try {
        found = await d.detect(t);
      } catch {
        continue;
      }
      for (const c of found) {
        const name = acceptCandidate(c);
        if (name) add(name);
      }
    }
  }
  return [...out.values()];
}
