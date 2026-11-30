// Types for the resume parser. The output follows the JSON Resume open standard
// (https://jsonresume.org/schema), so it fits any resume.

/** One piece of text from a PDF, with where it sits on the page. */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bold: boolean;
  page: number;
  hasEOL: boolean;
}

/** A link hidden behind text in a PDF ("Careem: rides, food, grocery" -> play.google.com/...). */
export interface PdfLink {
  url: string;
  /** The words shown on the page for this link. */
  text: string;
  page: number;
}

export interface Line {
  text: string;
  bold: boolean;
  /** Gap to the line above, in PDF units. 0 for plain text input. */
  gapAbove: number;
  page: number;
  /** Only text on this line was one item (helps spot headings). */
  singleItem: boolean;
}

export type SectionKind =
  | 'basics'
  | 'summary'
  | 'work'
  | 'education'
  | 'projects'
  | 'skills'
  | 'certificates'
  | 'awards'
  | 'languages'
  | 'volunteer'
  | 'publications'
  | 'interests'
  | 'links'
  | 'custom';

export interface RawSection {
  kind: SectionKind;
  title: string;
  lines: Line[];
}

export interface RawEntry {
  /** Lines before the first bullet: company, title, dates and so on. */
  header: string[];
  bullets: string[];
}

// ---------- JSON Resume shapes (the parts the MVP fills) ----------

export interface Profile {
  network: string;
  url: string;
  label?: string;
}

export interface Basics {
  name?: string;
  label?: string;
  email?: string;
  phone?: string;
  url?: string;
  location?: { city?: string; countryCode?: string; region?: string; address?: string };
  summary?: string;
  profiles: Profile[];
  /** Extra profile lines we keep locally, such as "Open to relocation". */
  notes: string[];
}

export interface Work {
  name?: string;
  position?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  current?: boolean;
  summary?: string;
  highlights: string[];
  /** The header line as written, kept so nothing is lost. */
  raw: string;
  /** How company and position were decided. */
  labelledBy: 'rules' | 'ai';
}

export interface Education {
  institution?: string;
  studyType?: string;
  area?: string;
  startDate?: string;
  endDate?: string;
  score?: string;
  courses: string[];
  raw: string;
  labelledBy: 'rules' | 'ai';
}

export interface Project {
  name?: string;
  description?: string;
  url?: string;
  startDate?: string;
  endDate?: string;
  highlights: string[];
  raw: string;
}

export interface SkillGroup {
  name?: string;
  keywords: string[];
}

export interface Certificate {
  name: string;
  issuer?: string;
  date?: string;
  url?: string;
}

export interface Award {
  title: string;
  awarder?: string;
  date?: string;
}

export interface Language {
  language: string;
  fluency?: string;
}

export interface CustomSection {
  title: string;
  items: { text: string; url?: string }[];
}

export interface ParsedResume {
  basics: Basics;
  work: Work[];
  education: Education[];
  projects: Project[];
  skills: SkillGroup[];
  certificates: Certificate[];
  awards: Award[];
  languages: Language[];
  volunteer: Work[];
  publications: { name: string }[];
  interests: { name: string }[];
  custom: CustomSection[];
  /** Section titles found, in order, for the import summary. */
  sectionsFound: { kind: SectionKind; title: string }[];
  warnings: string[];
}
