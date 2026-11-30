// "Use when" hints: one short line per section and per field that says which form
// questions it answers. They are shown in the Vault, can be edited, and are sent to
// Gemini Nano with the keys (never the values) so it knows where to look.
import type { VaultEntry, VaultField, VaultSection } from './types';

const SECTION_HINTS: Record<string, string> = {
  basics: 'Use when a form asks for your name, email, phone, city, headline or "about you".',
  links: 'Use when a form asks for LinkedIn, GitHub, a portfolio, a website or an app link.',
  work: 'Use when a form asks about work experience, employers, job titles, dates, or says "describe your experience".',
  education: 'Use when a form asks about education, degree, university or school, field of study or graduation year.',
  projects: 'Use when a form asks about projects, portfolio pieces or something you built.',
  skills: 'Use when a form asks for skills, tools, technologies or strengths.',
  certificates: 'Use when a form asks for certifications, licenses or courses.',
  awards: 'Use when a form asks for awards, honors or achievements.',
  languages: 'Use when a form asks which languages you speak and how well.',
  volunteer: 'Use when a form asks about volunteering or community work.',
  publications: 'Use when a form asks for publications, papers or articles.',
  interests: 'Use when a form asks about hobbies or interests.',
};

export function sectionHint(s: VaultSection): string {
  return s.hint?.trim() || SECTION_HINTS[s.kind] || `Use when a form asks about ${s.title.toLowerCase()}.`;
}

/** The part of the field key after the entry key: "careem_start_date" -> "start_date". */
export function fieldName(e: VaultEntry, f: VaultField): string {
  return f.key.startsWith(`${e.key}_`) ? f.key.slice(e.key.length + 1) : f.key;
}

function entryName(e: VaultEntry): string {
  const company = e.fields.find((f) => /_(company|institution|organization)$/.test(f.key))?.value;
  return company || e.title;
}

function linkHint(e: VaultEntry): string {
  const token = e.fields.find((f) => f.key.endsWith('_placeholder'))?.value ?? '';
  const label = e.fields.find((f) => f.key.endsWith('_label'))?.value || e.title;
  if (token.includes('LINKEDIN')) return 'Use when a LinkedIn profile URL is asked.';
  if (token.includes('GITHUB')) return 'Use when a GitHub profile or code samples link is asked.';
  if (token.includes('PLAY_STORE') || token.includes('APP_STORE')) return `Use when an app link or portfolio is asked, or when ${label} comes up.`;
  return `Use when a website, portfolio or ${label} link is asked.`;
}

/** The hint for one field: the user's own text, or a default from the section and field name. */
export function fieldHint(s: VaultSection, e: VaultEntry, f: VaultField): string {
  if (f.hint?.trim()) return f.hint.trim();
  const name = fieldName(e, f).replace(/_\d+$/, '');
  const at = entryName(e);
  switch (s.kind) {
    case 'basics': {
      const map: Record<string, string> = {
        name: 'Use when a form asks for your full name.',
        headline: 'Use when a form asks for your current title or headline.',
        email: 'Use when an email address is asked.',
        phone: 'Use when a phone or mobile number is asked.',
        location: 'Use when city, location or "where do you live" is asked.',
        summary: 'Use when a form asks for a summary, "about you" or "tell us about yourself".',
        note: 'Extra line from your resume header. Check before using.',
      };
      return map[name] ?? `Use when a form asks for ${f.label.toLowerCase()}.`;
    }
    case 'links':
      if (name === 'url') return linkHint(e);
      if (name === 'placeholder') return 'What every AI sees instead of the real link.';
      return 'The text the link sits behind on your resume.';
    case 'work':
    case 'volunteer': {
      const map: Record<string, string> = {
        company: `Use when the employer name for this job is asked.`,
        organization: `Use when the organization name is asked.`,
        position: `Use when your job title at ${at} is asked.`,
        role: `Use when your role at ${at} is asked.`,
        location: `Use when asked where the ${at} job was.`,
        start_date: `Use when the start date at ${at} is asked.`,
        end_date: `Use when the end date at ${at} is asked. "Present" means you still work there.`,
        bullets: `Use when asked what you did or achieved at ${at}.`,
        note: `Extra line about the ${at} job.`,
      };
      return map[name] ?? `Use when a form asks for ${f.label.toLowerCase()} at ${at}.`;
    }
    case 'education': {
      const map: Record<string, string> = {
        institution: 'Use when the university or school name is asked.',
        degree: 'Use when your degree or qualification is asked.',
        field: 'Use when your major or field of study is asked.',
        start_date: `Use when the start year at ${at} is asked.`,
        end_date: 'Use when the graduation year or end date is asked.',
        grade: 'Use when GPA or grade is asked.',
        courses: `Use when asked about courses or details at ${at}.`,
      };
      return map[name] ?? `Use when a form asks for ${f.label.toLowerCase()} at ${at}.`;
    }
    case 'projects': {
      const map: Record<string, string> = {
        name: 'Use when a project name is asked.',
        description: `Use when asked to describe the ${at} project.`,
        url: `Use when a link to ${at} is asked.`,
        bullets: `Use when asked what you built or did on ${at}.`,
      };
      return map[name] ?? `Use when a form asks for ${f.label.toLowerCase()} of ${at}.`;
    }
    case 'skills':
      return `Use when a form asks for ${f.label.toLowerCase() === 'skills' ? 'skills, tools or technologies' : f.label.toLowerCase()}.`;
    case 'certificates':
      return name === 'issuer' ? `Use when asked who issued ${at}.` : name === 'date' ? `Use when asked when you earned ${at}.` : 'Use when certifications or licenses are asked.';
    case 'awards':
      return 'Use when awards or achievements are asked.';
    case 'languages':
      return name === 'fluency' ? `Use when your level in ${at} is asked.` : 'Use when languages you speak are asked.';
    default:
      return `Use when a form asks for ${f.label.toLowerCase()}${e.title && e.title !== f.label ? ` (${e.title})` : ''}.`;
  }
}
