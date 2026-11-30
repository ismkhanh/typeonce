// AI help, used only where the rules are unsure: which words in a header line are the company,
// the job title, the school or the degree. The model gets the masked header line only, and every
// value it returns must appear in that line, word for word. Anything else is thrown away,
// so the model can fix a wrong guess but can never invent a company or a date.
import type { Education, ParsedResume, Work } from './types';

export interface Labeler {
  /** Runs one small JSON task. The text passed in is already masked. */
  json(prompt: string, fields: string[]): Promise<Record<string, string | undefined>>;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const inLine = (value: string | undefined, line: string) => !!value && value.trim().length > 1 && norm(line).includes(norm(value));

const TITLE_HINT = /\b(engineer|developer|analyst|manager|director|lead|head|officer|specialist|associate|assistant|coordinator|supervisor|executive|consultant|designer|architect|accountant|intern|founder|president|chief|teacher|nurse|technician|operator|driver|representative|agent|scientist|planner|buyer)s?\b/i;

/** Rules are confident when they found both parts and the company does not look like a job title. */
export function workIsConfident(w: Work): boolean {
  return !!w.name && !!w.position && TITLE_HINT.test(w.position) && !TITLE_HINT.test(w.name);
}

export function educationIsConfident(e: Education): boolean {
  return !!e.institution && !!e.studyType;
}

export async function labelUnsureEntries(
  parsed: ParsedResume,
  labeler: Labeler,
  maskText: (s: string) => string,
  unmaskText: (s: string) => string,
  opts: { all?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<number> {
  const jobs = [...parsed.work, ...parsed.volunteer].filter((w) => opts.all || !workIsConfident(w));
  const schools = parsed.education.filter((e) => opts.all || !educationIsConfident(e));
  const total = jobs.length + schools.length;
  let done = 0;
  let changed = 0;
  for (const w of jobs) {
    try {
      const r = await labeler.json(
        `This is the header of one job on a resume. Copy the company name, the job title and the location exactly as written. Leave out anything that is not there. Do not include dates.\n\nHeader: ${JSON.stringify(maskText(w.raw))}`,
        ['company', 'position', 'location'],
      );
      const company = r.company && unmaskText(r.company);
      const position = r.position && unmaskText(r.position);
      const location = r.location && unmaskText(r.location);
      if (inLine(company, w.raw) && inLine(position, w.raw)) {
        w.name = company!.trim();
        w.position = position!.trim();
        if (inLine(location, w.raw)) w.location = location!.trim();
        w.labelledBy = 'ai';
        changed++;
      }
    } catch {
      /* keep the rules' guess */
    }
    opts.onProgress?.(++done, total);
  }
  for (const e of schools) {
    try {
      const r = await labeler.json(
        `This is one education entry on a resume. Copy the school name, the degree and the field of study exactly as written. Leave out anything that is not there. Do not include dates.\n\nEntry: ${JSON.stringify(maskText(e.raw))}`,
        ['institution', 'degree', 'field'],
      );
      const institution = r.institution && unmaskText(r.institution);
      if (inLine(institution, e.raw)) {
        e.institution = institution!.trim();
        if (r.degree && inLine(unmaskText(r.degree), e.raw)) e.studyType = unmaskText(r.degree).trim();
        if (r.field && inLine(unmaskText(r.field), e.raw)) e.area = unmaskText(r.field).trim();
        e.labelledBy = 'ai';
        changed++;
      }
    } catch {
      /* keep the rules' guess */
    }
    opts.onProgress?.(++done, total);
  }
  return changed;
}
