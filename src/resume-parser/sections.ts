// Step 3: find section titles and group lines under them.
// Main rule (from the published approach): a title is alone on its line, bold and all capitals.
// Fallback: the line matches a known section name. Known names cover common wordings.
import type { Line, RawSection, SectionKind } from './types';

const HEADINGS: [SectionKind, RegExp][] = [
  ['summary', /^(summary|professional summary|career summary|profile|professional profile|personal profile|about|about me|objective|career objective|overview|executive summary|personal statement)$/],
  ['work', /^(experience|work experience|professional experience|relevant experience|employment|employment history|work history|career history|professional background|career|positions held|experience summary|industry experience|operations experience)$/],
  ['education', /^(education|academic background|academics|education and training|education and qualifications|qualifications|academic qualifications|educational background)$/],
  ['projects', /^(projects|personal projects|key projects|selected projects|side projects|academic projects|project experience|portfolio projects)$/],
  ['skills', /^(skills|technical skills|key skills|core skills|core competencies|competencies|areas of expertise|expertise|skills and tools|tools and technologies|technologies|tools|software|skills summary|hard skills|soft skills|skills and abilities)$/],
  ['certificates', /^(certifications|certification|certificates|licenses|licences|licenses and certifications|licences and certifications|certifications and licenses|courses|training|trainings|professional development|courses and certifications)$/],
  ['awards', /^(awards|award|honors|honours|achievements|key achievements|awards and recognition|awards and recognitions|awards\/recognitions|recognition|recognitions|honors and awards|accomplishments)$/],
  ['languages', /^(languages|language skills|language)$/],
  ['volunteer', /^(volunteer|volunteering|volunteer experience|volunteer work|community involvement|community service|leadership and volunteering|extracurricular activities|activities)$/],
  ['publications', /^(publications|papers|research|research and publications)$/],
  ['interests', /^(interests|hobbies|hobbies and interests|personal interests)$/],
  ['links', /^(links|online profiles|profiles|portfolio|play store links|app links|websites|social)$/],
];

export function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[:.]+$/g, '')
    .replace(/[^a-z/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function headingKind(text: string): SectionKind | undefined {
  const n = normalizeHeading(text);
  for (const [kind, re] of HEADINGS) if (re.test(n)) return kind;
  return undefined;
}

const BULLET = /^\s*([●•▪◦‣∙·*\-–—>➢✓✔]|\d{1,2}[.)])\s+/;
export const isBullet = (t: string) => BULLET.test(t);
export const stripBullet = (t: string) => t.replace(BULLET, '').trim();

function allCaps(t: string): boolean {
  const letters = t.replace(/[^A-Za-z]/g, '');
  return letters.length >= 3 && letters === letters.toUpperCase();
}

function looksLikeTitle(line: Line): boolean {
  const t = line.text;
  return t.length <= 48 && t.split(/\s+/).length <= 6 && !isBullet(t) && !/@|https?:|\d{3}/.test(t);
}

/** Group lines into sections. Lines before the first title are the profile (basics). */
export function groupSections(lines: Line[]): RawSection[] {
  const sections: RawSection[] = [{ kind: 'basics', title: 'Profile', lines: [] }];
  let seenKnown = false;
  lines.forEach((line, i) => {
    let kind: SectionKind | undefined;
    if (looksLikeTitle(line)) {
      kind = headingKind(line.text);
      // Main rule: alone, bold, all caps. The first line is never a title (it is usually the name),
      // and unknown words only count once a known section has been seen.
      if (!kind && i > 0 && seenKnown && line.singleItem && line.bold && allCaps(line.text)) kind = 'custom';
    }
    if (kind) {
      seenKnown = true;
      sections.push({ kind, title: line.text.replace(/[:]+$/, '').trim(), lines: [] });
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  });
  return sections.filter((s) => s.kind === 'basics' || s.lines.length);
}
