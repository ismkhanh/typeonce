// Outreach templates: fill placeholders, and turn a written message back into a generic template.
import type { Recruiter, TemplatePurpose } from './types';
import { escapeRegExp } from './util';

export type TemplateVars = Record<string, string | undefined>;

export const PLACEHOLDERS = [
  '{{recruiter.firstName}}',
  '{{recruiter.name}}',
  '{{recruiter.lastName}}',
  '{{recruiter.company}}',
  '{{job.title}}',
  '{{job.company}}',
  '{{me.firstName}}',
  '{{me.role}}',
  '{{me.topSkill}}',
] as const;

const MARKER: Record<string, string> = {
  'recruiter.firstName': '[recruiter first name]',
  'recruiter.name': '[recruiter name]',
  'recruiter.lastName': '[recruiter last name]',
  'recruiter.company': '[company]',
  'job.title': '[job title]',
  'job.company': '[company]',
  'me.firstName': '[your first name]',
  'me.role': '[your role]',
  'me.topSkill': '[your top skill]',
};

/**
 * Replace {{placeholders}}. A missing value becomes a visible [marker] so the user
 * sees what to fill in, instead of a sentence with a hole in it.
 */
export function fillTemplate(body: string, vars: TemplateVars): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => {
    const v = vars[key];
    if (v && v.trim()) return v.trim();
    missing.push(key);
    return MARKER[key] ?? `[${key}]`;
  });
  return { text: tidy(text), missing };
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/**
 * Turn a written message into a generic template: the recruiter's name, company and the
 * role become placeholders. Plain replace, so it is exact and runs on device.
 */
export function generalize(
  message: string,
  ctx: { recruiter?: Partial<Recruiter>; jobTitle?: string; company?: string },
): { body: string; replaced: number } {
  let body = message;
  let replaced = 0;
  const swap = (value: string | undefined, token: string) => {
    const v = value?.trim();
    if (!v || v.length < 2) return;
    const re = new RegExp(`(?<![\\p{L}])${escapeRegExp(v)}(?![\\p{L}])`, 'giu');
    body = body.replace(re, () => {
      replaced++;
      return token;
    });
  };
  const r = ctx.recruiter ?? {};
  swap(r.name, '{{recruiter.name}}');
  if (r.name) {
    const parts = r.name.trim().split(/\s+/);
    swap(r.firstName || parts[0], '{{recruiter.firstName}}');
    if (parts.length > 1) swap(parts.slice(1).join(' '), '{{recruiter.lastName}}');
  }
  swap(ctx.jobTitle, '{{job.title}}');
  const company = ctx.company || r.company;
  swap(company, '{{job.company}}');
  if (r.company && r.company !== company) swap(r.company, '{{recruiter.company}}');
  return { body, replaced };
}

/** Connection notes are short; other messages are not. */
export function guessPurpose(maxLength?: number, label = ''): TemplatePurpose {
  const l = label.toLowerCase();
  if ((maxLength && maxLength <= 300) || /\bnote\b|invitation|connect/.test(l)) return 'connect';
  if (/follow/.test(l)) return 'followup';
  if (/referr/.test(l)) return 'referral';
  return 'inmail';
}

export function fitTo(text: string, maxChars?: number): string {
  if (!maxChars || text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (lastStop > maxChars * 0.6 ? cut.slice(0, lastStop + 1) : cut.slice(0, maxChars - 1) + '…').trim();
}
