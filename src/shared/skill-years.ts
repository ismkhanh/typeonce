// "How many years with Flutter?" worked out from the resume, in code: add up the time in jobs
// whose title, bullets or notes mention the skill (or a closely related one). Overlapping jobs
// are counted once. If no job mentions it, or dates are missing, there is no answer.
import { fieldName } from './hints';
import { normalize } from './util';
import type { VaultSection } from './types';

/** Skills that usually come together. Kept small on purpose: a wrong link would give a wrong number. */
const RELATED: Record<string, string[]> = {
  flutter: ['flutter', 'dart'],
  dart: ['dart', 'flutter'],
  kotlin: ['kotlin'],
  android: ['android', 'kotlin', 'jetpack compose'],
  ios: ['ios', 'swift', 'swiftui', 'objective c'],
  swift: ['swift', 'swiftui'],
  react: ['react', 'reactjs', 'react js'],
  'react native': ['react native'],
  typescript: ['typescript'],
  javascript: ['javascript', 'typescript'],
  python: ['python', 'django', 'flask', 'fastapi'],
  java: ['java', 'spring'],
  sql: ['sql', 'postgres', 'postgresql', 'mysql'],
  kmp: ['kotlin multiplatform', 'kmp'],
};

export interface SkillJob {
  title: string;
  from: string;
  to: string;
  months: number;
}

export interface SkillYears {
  years: string;
  months: number;
  jobs: SkillJob[];
  terms: string[];
}

function monthIndex(value: string | undefined, isEnd: boolean): number | undefined {
  if (!value) return undefined;
  if (/present|current|now|till date|to date/i.test(value)) {
    const d = new Date();
    return d.getFullYear() * 12 + d.getMonth();
  }
  const m = value.match(/(\d{4})(?:[-/.](\d{1,2}))?/);
  if (!m) return undefined;
  const month = m[2] ? Number(m[2]) - 1 : 0;
  return Number(m[1]) * 12 + month + (isEnd && m[2] ? 1 : 0);
}

function termsFor(skill: string[]): string[] {
  const phrase = skill.join(' ');
  const out = new Set<string>();
  if (RELATED[phrase]) RELATED[phrase].forEach((t) => out.add(t));
  for (const w of skill) (RELATED[w] ?? [w]).forEach((t) => out.add(t));
  return [...out];
}

export function skillYearsFromResume(sections: VaultSection[], skill: string[]): SkillYears | undefined {
  const terms = termsFor(skill);
  const re = new RegExp(`\\b(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`);
  const jobs: (SkillJob & { start: number; end: number })[] = [];
  for (const s of sections.filter((x) => x.kind === 'work')) {
    for (const e of s.entries) {
      const get = (name: string) => e.fields.find((f) => fieldName(e, f) === name)?.value;
      const text = normalize([e.title, get('position'), get('bullets'), get('note')].filter(Boolean).join(' '));
      if (!re.test(text)) continue;
      const from = get('start_date');
      const to = get('end_date');
      const start = monthIndex(from, false);
      const end = monthIndex(to, true);
      // A job that mentions the skill but has no dates makes the total unknown.
      if (start === undefined || end === undefined || end <= start) return undefined;
      jobs.push({ title: e.title, from: from!, to: to!, months: end - start, start, end });
    }
  }
  if (!jobs.length) return undefined;
  // Count overlapping jobs once.
  const spans = jobs.map((j) => [j.start, j.end]).sort((a, b) => a[0] - b[0]);
  let months = 0;
  let [cs, ce] = spans[0];
  for (const [s, e] of spans.slice(1)) {
    if (s <= ce) ce = Math.max(ce, e);
    else {
      months += ce - cs;
      [cs, ce] = [s, e];
    }
  }
  months += ce - cs;
  const half = Math.max(0.5, Math.round((months / 12) * 2) / 2);
  return { years: String(half), months, jobs: jobs.map(({ title, from, to, months: m }) => ({ title, from, to, months: m })), terms };
}
