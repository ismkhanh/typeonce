// Step 4: pull fields out of each section with exact rules.
// Company vs job title is the one thing rules cannot always tell apart across layouts;
// the engine can ask Gemini Nano to label those header lines afterwards (see labels.ts).
import { isBullet, stripBullet } from './sections';
import type { Award, Basics, Certificate, Education, Language, Line, PdfLink, Project, RawEntry, RawSection, SkillGroup, Work } from './types';

// ---------- Dates ----------

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const ONE_DATE = `(?:${MONTH}\\s*'?\\d{2,4}|\\d{1,2}[/.-]\\d{4}|(?:19|20)\\d{2})`;
const END = `(?:${ONE_DATE}|present|current|now|today|ongoing|till date|to date)`;
export const RANGE_RE = new RegExp(`(${ONE_DATE})\\s*(?:-|\\u2013|\\u2014|to|until|till)\\s*(${END})`, 'i');
const SINGLE_RE = new RegExp(`\\b(${ONE_DATE})\\b`, 'i');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "May 2022" -> "2022-05", "03/2021" -> "2021-03", "2019" -> "2019". */
export function normalizeDate(text: string): string | undefined {
  const t = text.toLowerCase().trim();
  let m = t.match(/^([a-z]{3})[a-z]*\.?\s*'?(\d{2,4})$/);
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3));
    const y = m[2].length === 2 ? `20${m[2]}` : m[2];
    if (mi >= 0) return `${y}-${String(mi + 1).padStart(2, '0')}`;
  }
  m = t.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = t.match(/^((?:19|20)\d{2})$/);
  if (m) return m[1];
  return undefined;
}

export function findDates(text: string): { start?: string; end?: string; current?: boolean; matched?: string } {
  const r = text.match(RANGE_RE);
  if (r) {
    const endWord = r[2].toLowerCase();
    const current = /present|current|now|today|ongoing|date/.test(endWord);
    return { start: normalizeDate(r[1]), end: current ? undefined : normalizeDate(r[2]), current, matched: r[0] };
  }
  const s = text.match(SINGLE_RE);
  if (s) return { end: normalizeDate(s[1]), matched: s[0] };
  return {};
}

export const hasRange = (t: string) => RANGE_RE.test(t);

// ---------- Words that hint at a field, across layouts ----------

const TITLE_WORDS =
  /\b(engineer|developer|programmer|analyst|scientist|manager|director|lead|head|officer|specialist|associate|assistant|coordinator|supervisor|executive|consultant|advisor|adviser|designer|architect|administrator|accountant|auditor|controller|planner|buyer|merchandiser|representative|agent|operator|technician|driver|dispatcher|clerk|intern|trainee|apprentice|teacher|lecturer|professor|tutor|nurse|doctor|physician|pharmacist|therapist|researcher|editor|writer|producer|marketer|strategist|recruiter|partner|founder|co-founder|owner|president|vp|ceo|cto|cfo|coo|cmo|chief|principal|sde|sre|devops|cashier|chef|foreman|inspector|surveyor|storekeeper|banker|underwriter|actuary|economist|attorney|lawyer|paralegal|secretary|receptionist|instructor|coach|mentor|fellow|volunteer|member|captain|pilot|mechanic|electrician|welder|estimator|expediter|forwarder|broker|handler|picker|packer|loader)s?\b/i;
const DEGREE_I = /(?:^|\b)(bachelor'?s?|master'?s?|mba|emba|ph\.?\s?d|doctor(?:ate)?|b\.?\s?sc\.?|m\.?\s?sc\.?|b\.?\s?e\.|b\.?\s?tech|m\.?\s?tech|b\.?\s?com|m\.?\s?com|bba|mca|bca|(?:higher\s)?diploma|associate'?s? degree|high school|secondary school|a[- ]levels?|o[- ]levels?|llb|llm)(?=\b|\s|$|\()/i;
const DEGREE_CAPS = /\b(BA|MA|BS|MS|MD|BE|BEng|MEng)\b/;
const DEGREE_WORDS = { test: (s: string) => DEGREE_I.test(s) || DEGREE_CAPS.test(s) };
const SCHOOL_WORDS = /\b(university|universit[aéy]|college|institute|school|academy|polytechnic|conservatory|IIT|IIM|INSEAD|NIT|BITS)\b/i;
const LOCATION_RE = /^(remote|hybrid|on-?site|[A-Z][A-Za-z.'-]+(?:\s[A-Z][A-Za-z.'-]+)*,\s*[A-Z][A-Za-z.'-]+(?:\s[A-Z][A-Za-z.'-]+)*)$/;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/;
export const URL_RE = /(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|me|co|ai|in|ae|uk|de|edu|gov|info|xyz|tech|site|page|link)(?:\/[^\s,;|)]*)?/gi;

const SEP = /\s*(?:\||•|·|–|—|\s-\s|\sat\s|\s@\s)\s*/i;

function segments(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(SEP)) {
    const p = part.replace(/^[,;:\s]+|[,;:\s]+$/g, '').trim();
    if (!p) continue;
    // "Title, Company, City" -> three segments. A lone "City, Country" stays together.
    if (p.includes(',') && !LOCATION_RE.test(p)) out.push(...p.split(/\s*,\s*/).filter(Boolean));
    else out.push(p);
  }
  return out;
}

// ---------- Entries inside a section ----------

/**
 * Split a section into entries (one job, one degree). A new entry starts at a header line
 * that follows bullets, or at a second date range, or after a big vertical gap.
 * Wrapped bullet lines (starting lowercase) join the bullet above.
 */
export function splitEntries(lines: Line[]): RawEntry[] {
  const gaps = lines.map((l) => l.gapAbove).filter((g) => g > 0).sort((a, b) => a - b);
  const typicalGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 12;
  const entries: RawEntry[] = [];
  let cur: RawEntry = { header: [], bullets: [] };
  const push = () => {
    if (cur.header.length || cur.bullets.length) entries.push(cur);
    cur = { header: [], bullets: [] };
  };
  for (const line of lines) {
    const t = line.text;
    if (isBullet(t)) {
      cur.bullets.push(stripBullet(t));
      continue;
    }
    const last = cur.bullets[cur.bullets.length - 1];
    // A wrapped bullet line starts in lowercase ("activation and monthly volume.").
    const continuation = last !== undefined && !hasRange(t) && /^[a-z(&]/.test(t);
    if (continuation) {
      cur.bullets[cur.bullets.length - 1] = `${last} ${t}`;
      continue;
    }
    const headerHasDate = cur.header.some(hasRange);
    const bigGap = line.gapAbove > typicalGap * 1.4 && cur.header.length > 0 && cur.bullets.length > 0;
    if (cur.bullets.length || (headerHasDate && hasRange(t)) || bigGap) push();
    // A long sentence after a dated header is a description, not part of the header.
    if (headerHasDate && !hasRange(t) && t.split(/\s+/).length > 9) cur.bullets.push(t);
    else cur.header.push(t);
  }
  push();
  return entries;
}

// ---------- Basics ----------

export function extractBasics(section: RawSection | undefined, links: PdfLink[]): Basics {
  const basics: Basics = { profiles: [], notes: [] };
  const lines = section?.lines.map((l) => l.text) ?? [];
  const isContact = (t: string) => EMAIL_RE.test(t) || PHONE_RE.test(t) || /https?:|www\.|linkedin|github/i.test(t);
  const nameIdx = lines.findIndex((t) => !isContact(t) && /^[\p{L}][\p{L}.'-]*(\s+[\p{L}][\p{L}.'-]*){0,4}$/u.test(t));
  if (nameIdx >= 0) basics.name = toTitleCase(lines[nameIdx]);
  const next = lines[nameIdx + 1];
  if (next && !isContact(next) && next.split(/\s+/).length <= 12 && !/^\(/.test(next)) basics.label = next;

  for (const [i, line] of lines.entries()) {
    if (i === nameIdx || (basics.label && line === basics.label)) continue;
    const parts = line.split(/\s*(?:\||•|·)\s*|\s{3,}/).map((p) => p.replace(/^[(\s]+|[)\s]+$/g, '').trim()).filter(Boolean);
    for (const p of parts) {
      const email = p.match(EMAIL_RE);
      if (email) {
        basics.email ??= email[0];
        continue;
      }
      if (PHONE_RE.test(p) && p.replace(/\D/g, '').length >= 8 && !/[a-z]{3}/i.test(p)) {
        basics.phone ??= p.match(PHONE_RE)![0].trim();
        continue;
      }
      const url = p.match(new RegExp(URL_RE.source, 'i'));
      if (url && url[0].length >= p.length * 0.6) {
        addProfile(basics, url[0]);
        continue;
      }
      if (!basics.location && LOCATION_RE.test(p) && p.split(/\s+/).length <= 5) {
        const [city, ...rest] = p.split(',').map((s) => s.trim());
        basics.location = { city, region: rest.join(', ') || undefined, address: p };
        continue;
      }
      basics.notes.push(p);
    }
  }
  for (const l of links) if (/linkedin\.com|github\.com/i.test(l.url)) addProfile(basics, l.url);
  return basics;
}

function addProfile(basics: Basics, raw: string) {
  const url = raw.startsWith('http') ? raw : `https://${raw.replace(/^www\./i, '')}`;
  const key = url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
  if (basics.profiles.some((p) => p.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase() === key)) return;
  const network = /linkedin/i.test(url) ? 'LinkedIn' : /github/i.test(url) ? 'GitHub' : /play\.google/i.test(url) ? 'Google Play' : /apps\.apple/i.test(url) ? 'App Store' : 'Website';
  if (network === 'Website' && !basics.url) basics.url = url;
  basics.profiles.push({ network, url });
}

function toTitleCase(t: string): string {
  return t === t.toUpperCase() ? t.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : t;
}

// ---------- Work, volunteer ----------

/** Rules-only guess at company, position and location from a job's header lines. */
export function extractWork(entry: RawEntry): Work {
  const raw = entry.header.join(' | ');
  const d = findDates(raw);
  const rest = d.matched ? raw.replace(d.matched, ' ') : raw;
  const segs = segments(rest);
  let location: string | undefined;
  const others: string[] = [];
  for (const s of segs) {
    if (!location && LOCATION_RE.test(s) && !TITLE_WORDS.test(s)) location = s;
    else others.push(s);
  }
  let position = others.find((s) => TITLE_WORDS.test(s) && !/^promoted|^formerly/i.test(s));
  let name = others.find((s) => s !== position && !/^promoted|^formerly/i.test(s));
  // "Northwind Bank, Dubai" looks like a place, but with no company found it is "company, city".
  if (!name && location?.includes(',')) {
    const [first, ...restParts] = location.split(',').map((x) => x.trim());
    name = first;
    location = restParts.join(', ') || undefined;
  }
  if (!position && others.length >= 2) {
    name = others[0];
    position = others[1];
  }
  const notes = others.filter((s) => s !== position && s !== name);
  return {
    name,
    position,
    location,
    startDate: d.start,
    endDate: d.end,
    current: d.current,
    summary: notes.join('; ') || undefined,
    highlights: entry.bullets,
    raw,
    labelledBy: 'rules',
  };
}

// ---------- Education ----------

export function extractEducation(entry: RawEntry): Education {
  const raw = [...entry.header, ...(entry.header.length ? [] : entry.bullets.slice(0, 1))].join(' | ');
  const d = findDates(raw);
  const rest = d.matched ? raw.replace(d.matched, ' ') : raw;
  const segs = rest
    .split(/\s*(?:\||•|·|–|—|\s-\s|,)\s*/)
    .map((s) => s.replace(/^[\s,;:]+|[\s,;:]+$/g, '').trim())
    .filter(Boolean);
  const score = raw.match(/\b(?:c?gpa|grade|score|percentage)\s*[:\-]?\s*[\d.]+(?:\s*\/\s*[\d.]+)?%?/i)?.[0];
  const degreeSeg = segs.find((s) => DEGREE_WORDS.test(s));
  const schoolSeg = segs.find((s) => SCHOOL_WORDS.test(s) && s !== degreeSeg);
  let studyType = degreeSeg;
  let area: string | undefined;
  if (degreeSeg) {
    const m = degreeSeg.match(/^(.*?)\s+(?:in|of)\s+(.+)$/i);
    // "Bachelor of Engineering in Computer Science" -> degree "Bachelor of Engineering", field "Computer Science"
    if (m) {
      const inSplit = degreeSeg.match(/^(.*)\s+in\s+(.+)$/i);
      if (inSplit) {
        studyType = inSplit[1];
        area = inSplit[2];
      } else if (!/^(bachelor|master)/i.test(degreeSeg)) {
        studyType = m[1];
        area = m[2];
      }
    }
    if (!area) {
      // "B.Sc. Computer Science" -> degree "B.Sc.", field "Computer Science"
      const k = degreeSeg.match(DEGREE_I) ?? degreeSeg.match(DEGREE_CAPS);
      if (k && k.index === 0) {
        const tail = degreeSeg.slice(k[0].length).replace(/^[\s.,:-]+/, '').trim();
        if (tail && !/^\(/.test(tail) && !/^(of|in)\b/i.test(tail)) {
          studyType = degreeSeg.slice(0, k[0].length).trim();
          area = tail;
        }
      }
    }
    if (!area) {
      const after = segs[segs.indexOf(degreeSeg) + 1];
      if (after && after !== schoolSeg && !SCHOOL_WORDS.test(after) && after.split(/\s+/).length <= 5 && !score?.includes(after)) area = after;
    }
  }
  const institution = schoolSeg ?? segs.find((s) => s !== degreeSeg && s !== area && !score?.includes(s));
  return {
    institution,
    studyType,
    area,
    startDate: d.start,
    endDate: d.end,
    score,
    courses: entry.header.length ? entry.bullets : entry.bullets.slice(1),
    raw,
    labelledBy: 'rules',
  };
}

/** Education sections often list each degree as one bullet. Turn those bullets into entries. */
export function educationEntries(lines: Line[]): RawEntry[] {
  const entries = splitEntries(lines);
  const out: RawEntry[] = [];
  for (const e of entries) {
    if (!e.header.length && e.bullets.length && e.bullets.every((b) => DEGREE_WORDS.test(b) || SCHOOL_WORDS.test(b))) {
      for (const b of e.bullets) out.push({ header: [b], bullets: [] });
    } else out.push(e);
  }
  return out;
}

// ---------- Projects ----------

export function extractProject(entry: RawEntry, links: PdfLink[]): Project {
  const raw = entry.header.join(' | ') || entry.bullets[0] || '';
  const d = findDates(raw);
  const rest = d.matched ? raw.replace(d.matched, ' ') : raw;
  const segs = segments(rest);
  const url = raw.match(new RegExp(URL_RE.source, 'i'))?.[0] ?? links.find((l) => l.text && raw.includes(l.text))?.url;
  return {
    name: segs[0],
    description: segs.slice(1).join(' • ') || undefined,
    url,
    startDate: d.start,
    endDate: d.end,
    highlights: entry.header.length ? entry.bullets : entry.bullets.slice(1),
    raw,
  };
}

// ---------- List sections ----------

/** One item per bullet or line; wrapped lines join the item above. */
export function listItems(lines: Line[]): string[] {
  const items: string[] = [];
  for (const l of lines) {
    const t = l.text;
    if (isBullet(t)) items.push(stripBullet(t));
    else if (items.length && /^[a-z(]/.test(t)) items[items.length - 1] += ` ${t}`;
    else items.push(t);
  }
  return items.filter(Boolean);
}

export function extractSkills(lines: Line[]): SkillGroup[] {
  const groups: SkillGroup[] = [];
  const loose: string[] = [];
  for (const item of listItems(lines)) {
    const m = item.match(/^([^:]{2,40}):\s*(.+)$/);
    const split = (s: string) => s.split(/\s*[,;|•·]\s*/).map((k) => k.trim()).filter((k) => k && k.length <= 60);
    if (m) groups.push({ name: m[1].trim(), keywords: split(m[2]) });
    else loose.push(...split(item));
  }
  if (loose.length) groups.unshift({ name: undefined, keywords: Array.from(new Set(loose)) });
  return groups;
}

function nameAndIssuer(item: string): { name: string; issuer?: string; date?: string } {
  const d = findDates(item);
  // Keep a year that is part of the name ("Techie of the Year 2016"); drop a trailing ", 2018".
  const text = item.replace(/\s+/g, ' ').replace(/,\s*(?:\(?\s*)?((?:19|20)\d{2}|[A-Za-z]{3,9}\.?\s+(?:19|20)\d{2})\s*\)?\s*$/, '').trim();
  const m = text.match(/^(.+?)(?:,\s+|\s[-–—]\s)(.+)$/);
  if (m && m[2].split(/\s+/).length <= 7) return { name: m[1].trim(), issuer: m[2].trim(), date: d.end ?? d.start };
  return { name: text, date: d.end ?? d.start };
}

export function extractCertificates(lines: Line[], links: PdfLink[]): Certificate[] {
  return listItems(lines).map((item) => {
    const { name, issuer, date } = nameAndIssuer(item);
    return { name, issuer, date, url: links.find((l) => l.text && item.includes(l.text))?.url };
  });
}

export function extractAwards(lines: Line[]): Award[] {
  return listItems(lines).map((item) => {
    const { name, issuer, date } = nameAndIssuer(item);
    return { title: name, awarder: issuer, date };
  });
}

export function extractLanguages(lines: Line[]): Language[] {
  return listItems(lines)
    .flatMap((i) => i.split(/\s*[,;|•]\s*/))
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.+?)\s*(?:\(([^)]+)\)|[-:–]\s*(.+))$/);
      return m ? { language: m[1].trim(), fluency: (m[2] ?? m[3])?.trim() } : { language: s.trim() };
    });
}
