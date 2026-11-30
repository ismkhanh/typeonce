// Turning resume text into Vault facts.
import { standardFor } from './matcher';
import type { Fact } from './types';

export interface ParsedResume {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  website?: string;
  currentTitle?: string;
  currentCompany?: string;
  totalYearsExperience?: number;
  skills?: string[];
  highestEducation?: string;
  university?: string;
  summary?: string;
}

/** No-AI fallback: finds what plain patterns can find. Used when no model is reachable. */
export function heuristicParse(text: string): ParsedResume {
  const out: ParsedResume = {};
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) out.email = email[0];
  const phone = text.match(/\+?\d[\d\s().-]{8,}\d/);
  if (phone && phone[0].replace(/\D/g, '').length >= 9) out.phone = phone[0].trim();
  const li = text.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i);
  if (li) out.linkedinUrl = li[0].startsWith('http') ? li[0] : `https://${li[0]}`;
  const gh = text.match(/(?:https?:\/\/)?github\.com\/[A-Za-z0-9_-]+\/?/i);
  if (gh) out.githubUrl = gh[0].startsWith('http') ? gh[0] : `https://${gh[0]}`;
  const firstLine = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (firstLine && /^[\p{L}][\p{L}.'-]*(\s+[\p{L}][\p{L}.'-]*){1,3}$/u.test(firstLine)) out.fullName = firstLine;
  return out;
}

type FactInput = Omit<Fact, 'id' | 'updatedAt'>;

function std(key: string, value: string | undefined): FactInput | undefined {
  const v = value?.toString().trim();
  if (!v) return undefined;
  const s = standardFor(key);
  return {
    key,
    label: s?.label ?? key,
    value: v,
    aliases: s?.aliases ?? [],
    kind: s?.kind ?? 'fact',
    sensitive: s?.sensitive ?? false,
    source: 'resume',
  };
}

export function factsFromResume(p: ParsedResume): FactInput[] {
  const out: (FactInput | undefined)[] = [
    std('full_name', p.fullName),
    std('email', p.email),
    std('phone', p.phone),
    std('location', p.location),
    std('linkedin_url', p.linkedinUrl),
    std('github_url', p.githubUrl),
    std('website', p.website),
    std('current_title', p.currentTitle),
    std('current_company', p.currentCompany),
    std('years_experience', p.totalYearsExperience ? String(Math.round(p.totalYearsExperience)) : undefined),
    std('skills', p.skills?.filter(Boolean).join(', ')),
    std('education', p.highestEducation),
    std('university', p.university),
    std('summary', p.summary),
  ];
  return out.filter((f): f is FactInput => !!f);
}
