// Matching a form field to a saved fact, without AI (tiers 1 and 2).
// Tier 3 (Gemini Nano picks a key) lives in the engine, because it needs the model.
import type { Fact, FieldSignals } from './types';
import { normalize } from './util';

export interface StandardFact {
  key: string;
  label: string;
  aliases: string[];
  sensitive?: boolean;
  kind?: 'fact' | 'answer';
  /** HTML autocomplete tokens that mean this fact. */
  autocomplete?: string[];
  /** input type that means this fact. */
  inputType?: string;
  /** Pattern on the field's words. */
  pattern?: RegExp;
  /** Tier 1 uses the pattern only when it is this reliable. */
  strong?: boolean;
}

/** Facts most job forms ask for. Keys here are shared by resume import, matching and saving. */
export const STANDARD_FACTS: StandardFact[] = [
  { key: 'first_name', label: 'First name', aliases: ['first name', 'given name', 'forename', 'preferred first name'], autocomplete: ['given-name'], pattern: /\b(first|given|fore)\s*name\b/, strong: true },
  { key: 'last_name', label: 'Last name', aliases: ['last name', 'surname', 'family name'], autocomplete: ['family-name'], pattern: /\b(last|family)\s*name\b|\bsurname\b/, strong: true },
  { key: 'full_name', label: 'Full name', aliases: ['full name', 'name', 'your name', 'legal name', 'full legal name', 'candidate name'], autocomplete: ['name'], pattern: /\b(full|legal|your|candidate)\s*(legal\s*)?name\b|^name$/, strong: true },
  { key: 'email', label: 'Email', aliases: ['email', 'email address', 'e mail', 'contact email'], autocomplete: ['email'], inputType: 'email', pattern: /\be\s?mail\b/, strong: true },
  { key: 'phone', label: 'Phone', aliases: ['phone', 'phone number', 'mobile', 'mobile number', 'contact number', 'telephone', 'whatsapp number'], autocomplete: ['tel', 'tel-national'], inputType: 'tel', pattern: /\bphone\b|\bmobile\b|telephone|\btel\b|whatsapp|contact number/, strong: true },
  { key: 'linkedin_url', label: 'LinkedIn profile', aliases: ['linkedin', 'linkedin profile', 'linkedin url'], pattern: /linked\s?in/, strong: true },
  { key: 'github_url', label: 'GitHub profile', aliases: ['github', 'github profile', 'github url'], pattern: /github/, strong: true },
  { key: 'website', label: 'Website or portfolio', aliases: ['website', 'portfolio', 'personal website', 'portfolio url', 'personal site'], autocomplete: ['url'], pattern: /portfolio|website|personal site/, strong: true },
  { key: 'city', label: 'City', aliases: ['city', 'current city', 'city of residence'], autocomplete: ['address-level2'], pattern: /\bcity\b/, strong: true },
  { key: 'country', label: 'Country', aliases: ['country', 'country of residence'], autocomplete: ['country', 'country-name'], pattern: /\bcountry\b(?! code)/, strong: true },
  { key: 'location', label: 'Current location', aliases: ['location', 'current location', 'where are you based', 'based in', 'where do you live'], pattern: /current location|where are you based|where do you live|^location$/ },
  { key: 'current_title', label: 'Current job title', aliases: ['current title', 'current job title', 'current role', 'job title', 'current position', 'designation'], autocomplete: ['organization-title'], pattern: /current (job )?(title|role|position)|designation/ },
  { key: 'current_company', label: 'Current company', aliases: ['current company', 'current employer', 'employer', 'present employer'], autocomplete: ['organization'], pattern: /current (company|employer)|present employer/ },
  { key: 'years_experience', label: 'Years of experience', aliases: ['years of experience', 'total experience', 'total years of experience', 'how many years of experience', 'experience in years'], pattern: /years? of (professional |relevant |total )?experience|total experience|experience in years/ },
  { key: 'skills', label: 'Key skills', aliases: ['skills', 'key skills', 'technical skills', 'tech stack', 'core skills'], pattern: /\bskills\b|tech stack/ },
  { key: 'notice_period', label: 'Notice period', aliases: ['notice period', 'how soon can you start', 'how soon can you join', 'earliest start date', 'availability to start', 'when can you start', 'when can you join', 'joining time'], pattern: /notice period|how soon|earliest start|when can you (start|join)|availability to (start|join)|joining time|join immediately|start immediately|immediate joiner|available to (start|join)/ },
  { key: 'education', label: 'Highest education', aliases: ['highest education', 'highest degree', 'degree', 'education level', 'qualification'], pattern: /highest (degree|education|qualification)|education level/ },
  { key: 'university', label: 'University', aliases: ['university', 'college', 'school', 'institution'], pattern: /\buniversity\b|\bcollege\b|\binstitution\b/ },
  { key: 'summary', label: 'Professional summary', kind: 'answer', aliases: ['summary', 'professional summary', 'about you', 'tell us about yourself', 'about me'], pattern: /professional summary|tell us about yourself|about (you|me)\b/ },
  { key: 'salary_expectation', label: 'Expected salary', sensitive: true, aliases: ['expected salary', 'salary expectation', 'desired salary', 'expected ctc', 'compensation expectations'], pattern: /expected (salary|ctc|compensation)|salary expectation|desired (salary|compensation)|compensation expectation/ },
  { key: 'current_salary', label: 'Current salary', sensitive: true, aliases: ['current salary', 'current ctc', 'current compensation'], pattern: /current (salary|ctc|compensation)/ },
  { key: 'work_authorization', label: 'Work authorization', sensitive: true, aliases: ['work authorization', 'authorized to work', 'right to work', 'work permit', 'visa status', 'require sponsorship', 'need visa sponsorship'], pattern: /authori[sz](ed|ation) to work|work authori[sz]ation|right to work|work permit|visa|sponsorship/ },
  { key: 'date_of_birth', label: 'Date of birth', sensitive: true, aliases: ['date of birth', 'dob', 'birth date', 'birthday'], autocomplete: ['bday'], pattern: /date of birth|\bdob\b|birth ?date|birthday/ },
  { key: 'nationality', label: 'Nationality', sensitive: true, aliases: ['nationality', 'citizenship'], pattern: /nationality|citizenship/ },
  { key: 'gender', label: 'Gender', sensitive: true, aliases: ['gender', 'sex'], pattern: /\bgender\b|\bsex\b/ },
];

/** Keys whose values are personal details that must be masked before any cloud call. */
export const PII_KEYS = ['full_name', 'first_name', 'last_name', 'email', 'phone', 'linkedin_url', 'github_url', 'website', 'location', 'date_of_birth'];

const STOPWORDS = new Set(['the', 'a', 'an', 'your', 'you', 'do', 'does', 'are', 'is', 'what', 'of', 'to', 'in', 'for', 'please', 'enter', 'provide', 'if', 'any', 'our', 'us', 'we', 'on', 'this', 'with', 'be', 'would', 'will', 'can', 'optional', 'required']);

export function standardFor(key: string): StandardFact | undefined {
  return STANDARD_FACTS.find((s) => s.key === key);
}

/** The words that describe a field, best first. */
export function fieldText(s: FieldSignals): string {
  const parts = [s.label, s.ariaLabel, s.placeholder];
  if (!s.label && !s.ariaLabel && !s.placeholder) parts.push(s.name.replace(/[_\-[\]]+/g, ' '), s.id.replace(/[_-]+/g, ' '));
  return normalize(parts.filter(Boolean).join(' '));
}

function tokens(text: string): Set<string> {
  return new Set(normalize(text).split(' ').filter((t) => t && !STOPWORDS.has(t)));
}

/** 0..1 similarity between a field's words and one alias. */
export function similarity(field: string, alias: string): number {
  const f = normalize(field);
  const a = normalize(alias);
  if (!f || !a) return 0;
  if (f === a) return 1;
  // A multi-word alias inside the field words is a strong match ("notice period" in "what is your notice period").
  if (a.includes(' ') && (` ${f} `).includes(` ${a} `)) return 0.85;
  const ft = tokens(f);
  const at = tokens(a);
  if (!ft.size || !at.size) return 0;
  let shared = 0;
  for (const t of at) if (ft.has(t)) shared++;
  return (2 * shared) / (ft.size + at.size);
}

export const ALIAS_THRESHOLD = 0.6;

/** Tier 1: autocomplete attribute, input type, and strong patterns. Returns a fact key. */
export function ruleKey(s: FieldSignals): string | undefined {
  const ac = (s.autocomplete || '').toLowerCase().split(/\s+/).filter(Boolean);
  for (const std of STANDARD_FACTS) {
    if (std.autocomplete?.some((t) => ac.includes(t))) return std.key;
  }
  for (const std of STANDARD_FACTS) {
    if (std.inputType && s.inputType === std.inputType) return std.key;
  }
  const text = fieldText(s);
  for (const std of STANDARD_FACTS) {
    if (std.strong && std.pattern?.test(text)) return std.key;
  }
  return undefined;
}

/** Any standard key whose pattern matches the field's words, strong or not. */
export function patternKey(s: FieldSignals): string | undefined {
  const text = fieldText(s);
  for (const std of STANDARD_FACTS) if (std.pattern?.test(text)) return std.key;
  return undefined;
}

export interface Match {
  fact: Fact;
  value: string;
  tier: 1 | 2;
  score: number;
  derivedFrom?: string;
}

/** Values that can be worked out from other facts. Sensitive facts are never derived. */
export function deriveValue(key: string, facts: Fact[]): { value: string; from: string } | undefined {
  const get = (k: string) => facts.find((f) => f.key === k && f.value.trim());
  const full = get('full_name');
  if (key === 'first_name' && full) return { value: full.value.trim().split(/\s+/)[0], from: full.label };
  if (key === 'last_name' && full) {
    const parts = full.value.trim().split(/\s+/);
    if (parts.length > 1) return { value: parts.slice(1).join(' '), from: full.label };
  }
  if (key === 'full_name') {
    const first = get('first_name');
    const last = get('last_name');
    if (first && last) return { value: `${first.value} ${last.value}`, from: 'First and last name' };
  }
  const loc = get('location');
  if (loc && (key === 'city' || key === 'country')) {
    const parts = loc.value.split(',').map((p) => p.trim()).filter(Boolean);
    if (key === 'city' && parts.length) return { value: parts[0], from: loc.label };
    if (key === 'country' && parts.length > 1) return { value: parts[parts.length - 1], from: loc.label };
  }
  return undefined;
}

function factOrDerived(key: string, facts: Fact[], tier: 1 | 2, score: number): Match | undefined {
  const fact = facts.find((f) => f.key === key && f.value.trim());
  if (fact) return { fact, value: fact.value, tier, score };
  const std = standardFor(key);
  if (std?.sensitive) return undefined;
  const d = deriveValue(key, facts);
  if (!d) return undefined;
  const synthetic: Fact = {
    id: `derived:${key}`,
    key,
    label: std?.label ?? key,
    value: d.value,
    aliases: [],
    kind: 'fact',
    sensitive: false,
    source: 'resume',
    updatedAt: Date.now(),
  };
  return { fact: synthetic, value: d.value, tier, score, derivedFrom: d.from };
}

/** Tiers 1 and 2. No AI. */
export function matchWithoutAI(s: FieldSignals, facts: Fact[]): Match | undefined {
  const k1 = ruleKey(s);
  if (k1) {
    const m = factOrDerived(k1, facts, 1, 1);
    if (m) return m;
  }
  const k2 = patternKey(s);
  if (k2) {
    const m = factOrDerived(k2, facts, 2, 0.9);
    if (m) return m;
  }
  const text = fieldText(s);
  let best: Match | undefined;
  for (const fact of facts) {
    if (!fact.value.trim()) continue;
    for (const alias of [fact.label, ...fact.aliases]) {
      const score = similarity(text, alias);
      if (score >= ALIAS_THRESHOLD && (!best || score > best.score)) {
        best = { fact, value: fact.value, tier: 2, score };
      }
    }
  }
  return best;
}

const OPEN_QUESTION = /\bwhy\b|\bdescribe\b|tell us (about|why|how)|what makes you|cover letter|motivation|explain|share (an|a|your)|how would you|what (interests|excites|attracts) you|top applicant|good fit|best (candidate|fit)/;

/** A question that needs a written answer, not a saved value. */
/**
 * "How many years of experience do you have with Flutter and Dart?" asks about one skill,
 * not total experience. Returns the skill words, or undefined for a general years question.
 */
export function skillYears(s: FieldSignals): string[] | undefined {
  const text = fieldText(s);
  if (!/\byears?\b/.test(text) || !/\b(experience|worked|working|used|using)\b/.test(text)) return undefined;
  // The skill comes after the last "with/in/using/on": "...hands-on experience ... with Flutter and Dart".
  const m = text.match(/.*\b(?:with|in|using|on)\s+(.+)$/);
  if (!m) return undefined;
  const GENERIC = new Set(['the', 'this', 'a', 'an', 'your', 'total', 'overall', 'professional', 'relevant', 'industry', 'it', 'and', 'or', 'role', 'field', 'years', 'year', 'experience', 'similar', 'same', 'such', 'position', 'job', 'company', 'do', 'you', 'have', 'has', 'with', 'in', 'on', 'using', 'of', 'hands']);
  const words = m[1].split(' ').filter((w) => w.length > 1 && !GENERIC.has(w)).slice(0, 4);
  return words.length ? words : undefined;
}

/** True when a saved fact is about these skill words. */
export function factMentions(f: Fact, words: string[]): boolean {
  const hay = normalize([f.label, ...f.aliases].join(' '));
  return words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(hay));
}

/**
 * "Can you join immediately?", "Are you willing to relocate?": a yes/no question about the
 * person. Only they know the answer, so it is never written by AI, even in a big text box.
 */
export function isYesNoQuestion(s: FieldSignals): boolean {
  const label = normalize(s.label || s.ariaLabel || s.placeholder);
  return /^(can|could|are|do|does|did|have|has|will|would|were|was|should|is) (you|your)\b/.test(label);
}

export function isOpenQuestion(s: FieldSignals): boolean {
  if (s.isMessageComposer || s.tag === 'select' || s.tag === 'radio') return false;
  if (isYesNoQuestion(s)) return false;
  const text = fieldText(s);
  if (OPEN_QUESTION.test(text)) return true;
  const longField = s.tag === 'textarea' || s.tag === 'contenteditable' || (s.maxLength ?? 0) > 300;
  return longField && (text.endsWith('?') || s.label.trim().endsWith('?') || text.split(' ').length >= 6);
}

/** Map a value to one of a choice field's options, without AI when possible. */
export function chooseOption(value: string, options: string[]): string | undefined {
  const v = normalize(value);
  if (!v || !options.length) return undefined;
  const norm = options.map((o) => ({ o, n: normalize(o) })).filter((x) => x.n);
  const exact = norm.find((x) => x.n === v);
  if (exact) return exact.o;
  // Yes / No questions.
  const yes = /^(yes|y|true|authori[sz]ed|i am|i do|eligible)\b/.test(v);
  const no = /^(no|n|false|not)\b/.test(v);
  if (yes || no) {
    const hit = norm.find((x) => (yes ? /^yes\b/ : /^no\b/).test(x.n));
    if (hit) return hit.o;
  }
  // Numbers against ranges such as "6-10 years", "10+ years", "Less than 2 years".
  const num = parseFloat(v.match(/\d+(\.\d+)?/)?.[0] ?? '');
  if (!Number.isNaN(num)) {
    for (const { o } of norm) {
      const r = parseRange(o.toLowerCase().replace(/[\u2013\u2014]/g, '-'));
      if (r && num >= r[0] && num <= r[1]) return o;
    }
  }
  const contains = norm.find((x) => x.n.length > 2 && (v.includes(x.n) || x.n.includes(v)));
  return contains?.o;
}

export function parseRange(text: string): [number, number] | undefined {
  let m = text.match(/(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/);
  if (m) return [parseFloat(m[1]), parseFloat(m[2])];
  m = text.match(/(\d+(?:\.\d+)?)\s*\+|(?:more than|over|above|at least)\s*(\d+(?:\.\d+)?)/);
  if (m) return [parseFloat(m[1] ?? m[2]), Number.POSITIVE_INFINITY];
  m = text.match(/(?:less than|under|below|fewer than)\s*(\d+(?:\.\d+)?)/);
  if (m) return [0, parseFloat(m[1]) - 0.0001];
  m = text.match(/^(\d+(?:\.\d+)?)(?:\s*(years?|yrs?))?$/);
  if (m) return [parseFloat(m[1]), parseFloat(m[1])];
  return undefined;
}
