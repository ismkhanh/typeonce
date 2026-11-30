// Masking: personal details are swapped for tokens in code before any cloud call,
// then swapped back when the answer returns. No AI is involved, so nothing is missed
// that the Vault already knows about.
import { PII_KEYS } from './matcher';
import type { Fact } from './types';
import { escapeRegExp } from './util';

export interface MaskEntry {
  token: string;
  value: string;
}

const TOKEN_FOR: Record<string, string> = {
  full_name: '[NAME]',
  first_name: '[FIRST_NAME]',
  last_name: '[LAST_NAME]',
  email: '[EMAIL]',
  phone: '[PHONE]',
  linkedin_url: '[LINKEDIN]',
  github_url: '[GITHUB]',
  website: '[WEBSITE]',
  location: '[LOCATION]',
  date_of_birth: '[DATE_OF_BIRTH]',
};

/** Build the list of values to hide: personal keys, every sensitive fact, and name parts. */
export function buildMask(facts: Fact[]): MaskEntry[] {
  const entries: MaskEntry[] = [];
  const add = (token: string, value: string) => {
    const v = value.trim();
    if (v.length >= 2 && !entries.some((e) => e.value.toLowerCase() === v.toLowerCase())) entries.push({ token, value: v });
  };
  let privateN = 0;
  for (const f of facts) {
    if (PII_KEYS.includes(f.key)) {
      const token = TOKEN_FOR[f.key] ?? `[${f.key.toUpperCase()}]`;
      add(token, f.value);
      // Links are written many ways: with or without https://, www. and a trailing slash.
      if (/url|website/.test(f.key)) {
        const bare = f.value.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
        add(token, bare);
        add(token, `www.${bare}`);
      }
    } else if (f.sensitive) add(`[PRIVATE_${++privateN}]`, f.value);
  }
  // Name parts, so "Ismail" alone is also hidden when only the full name is saved.
  const full = facts.find((f) => f.key === 'full_name')?.value.trim();
  if (full) {
    const parts = full.split(/\s+/);
    if (parts.length > 1) {
      add('[FIRST_NAME]', parts[0]);
      add('[LAST_NAME]', parts.slice(1).join(' '));
    }
  }
  // Longest first, so "Jane Doe" is replaced before "Jane".
  return entries.sort((a, b) => b.value.length - a.value.length);
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<![\w])\+?\d[\d\s().-]{7,}\d(?![\w])/g;

export interface MaskResult {
  text: string;
  count: number;
  entries: MaskEntry[];
}

/**
 * Replace every known personal value with its token. Also hides any email or phone
 * number the Vault does not know about, as a safety net.
 */
export function mask(text: string, entries: MaskEntry[]): MaskResult {
  let out = text;
  let count = 0;
  const used: MaskEntry[] = [...entries];
  for (const e of entries) {
    const isWord = /^[\p{L}\s.'-]+$/u.test(e.value);
    const re = isWord
      ? new RegExp(`(?<![\\p{L}])${escapeRegExp(e.value)}(?![\\p{L}])`, 'giu')
      : new RegExp(escapeRegExp(e.value), 'gi');
    out = out.replace(re, () => {
      count++;
      return e.token;
    });
  }
  let extraEmail = 0;
  out = out.replace(EMAIL_RE, (m) => {
    count++;
    const token = `[EMAIL_${++extraEmail}]`;
    used.push({ token, value: m });
    return token;
  });
  let extraPhone = 0;
  out = out.replace(PHONE_RE, (m) => {
    // Skip short numbers and year ranges such as 2019-2023.
    if (m.replace(/\D/g, '').length < 9 || /^\s*(19|20)\d{2}\s*[-.]\s*(19|20)\d{2}\s*$/.test(m)) return m;
    count++;
    const token = `[PHONE_${++extraPhone}]`;
    used.push({ token, value: m });
    return token;
  });
  return { text: out, count, entries: used };
}

/** Put the real values back. Runs on device after the cloud answer returns. */
export function unmask(text: string, entries: MaskEntry[]): string {
  let out = text;
  for (const e of entries) out = out.split(e.token).join(e.value);
  return out;
}

/** Words that mark a line as sensitive: visa, work permit, salary, birth date, nationality. */
const SENSITIVE_LINE = /visa|sponsorship|work permit|right to work|authori[sz]ed to work|salary|ctc|compensation|date of birth|\bdob\b|nationality|citizenship|marital|religion|gender/i;

/**
 * Removes whole lines that talk about visa status, salary and similar, before text goes to
 * the cloud. A resume often says "Golden Visa holder, no sponsorship needed": that line stays home.
 */
export function dropSensitiveLines(text: string): { text: string; count: number } {
  let count = 0;
  const out = text
    .split('\n')
    .map((line) => {
      if (!SENSITIVE_LINE.test(line)) return line;
      count++;
      return '[PRIVATE LINE REMOVED]';
    })
    .join('\n');
  return { text: out, count };
}
