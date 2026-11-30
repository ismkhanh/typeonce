// Resume parser: PDF or text -> JSON Resume sections. Plain code, no AI.
// Steps 1-3 (items -> lines -> sections -> entries) follow the approach OpenResume published;
// this is our own implementation (Apache-2.0). Step 4 uses exact rules; the engine may then
// ask Gemini Nano to label company and title in each header line (labels.ts).
import {
  educationEntries,
  extractAwards,
  extractBasics,
  extractCertificates,
  extractEducation,
  extractLanguages,
  extractProject,
  extractSkills,
  extractWork,
  listItems,
  splitEntries,
} from './extract';
import { linesFromItems, linesFromText } from './lines';
import { groupSections } from './sections';
import type { Line, ParsedResume, PdfLink, TextItem } from './types';

export * from './types';
export { linesFromItems, linesFromText } from './lines';

export function parseLines(lines: Line[], links: PdfLink[] = []): ParsedResume {
  const sections = groupSections(lines);
  const out: ParsedResume = {
    basics: extractBasics(sections.find((s) => s.kind === 'basics'), links),
    work: [],
    education: [],
    projects: [],
    skills: [],
    certificates: [],
    awards: [],
    languages: [],
    volunteer: [],
    publications: [],
    interests: [],
    custom: [],
    sectionsFound: sections.filter((s) => s.kind !== 'basics').map((s) => ({ kind: s.kind, title: s.title })),
    warnings: [],
  };
  for (const s of sections) {
    switch (s.kind) {
      case 'summary':
        out.basics.summary = [out.basics.summary, s.lines.map((l) => l.text).join(' ')].filter(Boolean).join(' ');
        break;
      case 'work':
        out.work.push(...splitEntries(s.lines).map(extractWork));
        break;
      case 'volunteer':
        out.volunteer.push(...splitEntries(s.lines).map(extractWork));
        break;
      case 'education':
        out.education.push(...educationEntries(s.lines).map(extractEducation));
        break;
      case 'projects':
        out.projects.push(...splitEntries(s.lines).map((e) => extractProject(e, links)));
        break;
      case 'skills':
        out.skills.push(...extractSkills(s.lines));
        break;
      case 'certificates':
        out.certificates.push(...extractCertificates(s.lines, links));
        break;
      case 'awards':
        out.awards.push(...extractAwards(s.lines));
        break;
      case 'languages':
        out.languages.push(...extractLanguages(s.lines));
        break;
      case 'publications':
        out.publications.push(...listItems(s.lines).map((name) => ({ name })));
        break;
      case 'interests':
        out.interests.push(...listItems(s.lines).map((name) => ({ name })));
        break;
      case 'links':
      case 'custom':
        out.custom.push({
          title: s.title,
          items: listItems(s.lines).map((text) => ({ text, url: links.find((l) => l.text && (text.includes(l.text) || l.text.includes(text)))?.url })),
        });
        break;
    }
  }
  if (!out.work.length) out.warnings.push('No work experience section was found. Check the headings, or add jobs by hand.');
  if (out.work.some((w) => !w.startDate)) out.warnings.push('Some jobs have no dates. Check them in the Vault.');
  return out;
}

export function parseResumeText(text: string, links: PdfLink[] = []): ParsedResume {
  return parseLines(linesFromText(text), links);
}

export function parseResumeItems(items: TextItem[], links: PdfLink[] = []): ParsedResume {
  return parseLines(linesFromItems(items), links);
}

/** The text the parser saw, line by line. Used as context for long answers. */
export function itemsToText(items: TextItem[]): string {
  return linesFromItems(items)
    .map((l) => l.text)
    .join('\n');
}
