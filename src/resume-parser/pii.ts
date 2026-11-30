// The private-data registry: every personal value in the resume and the placeholder that
// replaces it. Built by code, before any AI runs. The same placeholders are used for the
// on-device model and the cloud model, so both see the same masked text.
import { URL_RE } from './extract';
import type { ParsedResume, PdfLink } from './types';

export type PiiKind = 'name' | 'email' | 'phone' | 'link' | 'id';

export interface PiiEntry {
  token: string;
  value: string;
  kind: PiiKind;
  /** For links: what the link is, for example "Google Play: Careem". */
  label?: string;
}

/** Everything we treat as private, for the README and the side panel. */
export const PII_TYPES: { kind: string; example: string; token: string }[] = [
  { kind: 'Your name and its parts', example: 'Jane Doe', token: '[NAME], [FIRST_NAME], [LAST_NAME]' },
  { kind: 'Email addresses', example: 'jane@example.com', token: '[EMAIL], [EMAIL_2]' },
  { kind: 'Phone numbers', example: '+971 50 123 4567', token: '[PHONE], [PHONE_2]' },
  { kind: 'LinkedIn and GitHub links', example: 'linkedin.com/in/jane', token: '[LINKEDIN_LINK], [GITHUB_LINK]' },
  { kind: 'App store links', example: 'play.google.com/...', token: '[PLAY_STORE_LINK_CAREEM], [APP_STORE_LINK_...]' },
  { kind: 'Any other link', example: 'jane.dev', token: '[LINK_JANE_DEV]' },
  { kind: 'ID numbers', example: 'Emirates ID, passport', token: '[ID_NUMBER_1]' },
  { kind: 'Lines about visa, sponsorship, salary, birth date, nationality, religion, gender, health', example: 'Golden Visa holder', token: '[PRIVATE LINE REMOVED]' },
];

const EMAIL_G = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_G = /(?<![\w])\+?\d[\d\s().-]{7,}\d(?![\w])/g;
const EMIRATES_ID = /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/g;
const PASSPORT = /\b[A-Z]{1,2}\d{7,8}\b/g;

const slug = (t: string) =>
  t
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .split('_')
    .slice(0, 3)
    .join('_') || 'LINK';

export function normalizeUrl(u: string): string {
  return u.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();
}

function linkToken(url: string, text: string | undefined): { base: string; label: string } {
  const n = normalizeUrl(url);
  if (n.startsWith('linkedin.com')) return { base: 'LINKEDIN_LINK', label: 'LinkedIn' };
  if (n.startsWith('github.com')) return { base: 'GITHUB_LINK', label: 'GitHub' };
  const name = (text || '').split(/[:\-|,(]/)[0].trim();
  if (n.startsWith('play.google.com')) return { base: `PLAY_STORE_LINK_${slug(name || n.split('id=')[1] || 'APP')}`, label: `Google Play: ${name || 'app'}` };
  if (n.startsWith('apps.apple.com')) return { base: `APP_STORE_LINK_${slug(name || 'APP')}`, label: `App Store: ${name || 'app'}` };
  const host = n.split('/')[0].replace(/\.(com|org|net|io|dev|app|me|co|ai)$/, '');
  return { base: `LINK_${slug(name || host)}`, label: name || n.split('/')[0] };
}

export function buildRegistry(p: ParsedResume, links: PdfLink[], text: string, confirmedName?: string): PiiEntry[] {
  const out: PiiEntry[] = [];
  const has = (v: string) => out.some((e) => e.value.toLowerCase() === v.toLowerCase());
  const add = (e: PiiEntry) => {
    if (e.value.trim().length >= 2 && !has(e.value)) out.push(e);
  };

  const name = (confirmedName || p.basics.name || '').trim();
  if (name) {
    add({ token: '[NAME]', value: name, kind: 'name' });
    const parts = name.split(/\s+/);
    if (parts.length > 1) {
      add({ token: '[FIRST_NAME]', value: parts[0], kind: 'name' });
      add({ token: '[LAST_NAME]', value: parts.slice(1).join(' '), kind: 'name' });
    }
  }

  const emails = Array.from(new Set([p.basics.email, ...(text.match(EMAIL_G) ?? [])].filter(Boolean) as string[]));
  emails.forEach((v, i) => add({ token: emails.length === 1 ? '[EMAIL]' : `[EMAIL_${i + 1}]`, value: v, kind: 'email' }));

  const phones = Array.from(
    new Set(
      [p.basics.phone, ...(text.match(PHONE_G) ?? [])]
        .filter(Boolean)
        .map((s) => s!.trim())
        .filter((s) => s.replace(/\D/g, '').length >= 9 && !/^\s*(19|20)\d{2}\s*[-.]\s*(19|20)\d{2}\s*$/.test(s)),
    ),
  );
  phones.forEach((v, i) => add({ token: phones.length === 1 ? '[PHONE]' : `[PHONE_${i + 1}]`, value: v, kind: 'phone' }));

  // Links from the profile, from hidden PDF links, and any URL written in the text (but not email domains).
  const found: { url: string; text?: string }[] = [
    ...p.basics.profiles.map((x) => ({ url: x.url })),
    ...links.map((l) => ({ url: l.url, text: l.text })),
    ...p.custom.flatMap((c) => c.items.filter((i) => i.url).map((i) => ({ url: i.url!, text: i.text }))),
  ];
  for (const m of text.matchAll(new RegExp(URL_RE.source, 'gi'))) {
    const before = text[(m.index ?? 0) - 1];
    if (before !== '@' && !/^\d/.test(m[0])) found.push({ url: m[0] });
  }
  const seen = new Map<string, string>();
  const used = new Set<string>();
  for (const f of found) {
    const n = normalizeUrl(f.url);
    if (!n || seen.has(n) || emails.some((e) => e.toLowerCase().endsWith(n))) continue;
    // Prefer a version with link text when the same URL appears twice.
    const withText = found.find((x) => normalizeUrl(x.url) === n && x.text)?.text;
    const { base, label } = linkToken(f.url, withText ?? f.text);
    let token = `[${base}]`;
    for (let k = 2; used.has(token); k++) token = `[${base}_${k}]`;
    used.add(token);
    seen.set(n, token);
    const full = f.url.startsWith('http') ? f.url : `https://${f.url.replace(/^www\./i, '')}`;
    add({ token, value: full, kind: 'link', label });
  }

  let idN = 0;
  for (const re of [EMIRATES_ID, PASSPORT]) for (const m of text.match(re) ?? []) add({ token: `[ID_NUMBER_${++idN}]`, value: m, kind: 'id' });
  return out;
}

/** Turn the registry into find-and-replace pairs. Links get every common spelling. */
export function registryMaskEntries(reg: PiiEntry[]): { token: string; value: string }[] {
  const out: { token: string; value: string }[] = [];
  for (const e of reg) {
    out.push({ token: e.token, value: e.value });
    if (e.kind === 'link') {
      const bare = e.value.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
      out.push({ token: e.token, value: bare }, { token: e.token, value: `www.${bare}` }, { token: e.token, value: `http://${bare}` });
    }
  }
  return out.sort((a, b) => b.value.length - a.value.length);
}
