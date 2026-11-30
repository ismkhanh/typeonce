// Turn a parsed resume into Vault sections: section -> entries -> fields.
// Keys are made automatically: an entry key from its name ("careem"), and each field key
// is the entry key plus the field ("careem_start_date").
import { dropSensitiveLines } from '../shared/mask';
import type { VaultEntry, VaultField, VaultSection } from '../shared/types';
import { uid } from '../shared/util';
import type { PiiEntry } from './pii';
import type { ParsedResume } from './types';

export function keyOf(text: string | undefined, fallback: string): string {
  const k = (text || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .split('_')
    .slice(0, 3)
    .join('_');
  return k || fallback;
}

/** Makes entry keys unique inside the whole Vault: "careem", "careem_2". */
export class KeyMaker {
  private used = new Set<string>();
  constructor(existing: string[] = []) {
    existing.forEach((k) => this.used.add(k));
  }
  make(text: string | undefined, fallback: string): string {
    const base = keyOf(text, fallback);
    let k = base;
    for (let n = 2; this.used.has(k); n++) k = `${base}_${n}`;
    this.used.add(k);
    return k;
  }
}

const isSensitive = (v: string) => dropSensitiveLines(v).count > 0;

function entry(key: string, title: string, pairs: [string, string, string | undefined][], note?: string): VaultEntry {
  const fields: VaultField[] = pairs
    .filter(([, , v]) => v !== undefined && String(v).trim() !== '')
    .map(([name, label, v]) => ({ key: `${key}_${name}`, label, value: String(v).trim(), sensitive: isSensitive(String(v)) || undefined }));
  return { id: uid(), key, title, fields, note };
}

const when = (start?: string, end?: string, current?: boolean) => [start, current ? 'Present' : end];

export function toVaultSections(p: ParsedResume, registry: PiiEntry[], existingKeys: string[] = []): VaultSection[] {
  const keys = new KeyMaker(existingKeys);
  const sections: VaultSection[] = [];
  const section = (kind: string, title: string, entries: VaultEntry[]) => {
    if (entries.length) sections.push({ id: uid(), kind, title, source: 'resume', entries });
  };
  const b = p.basics;

  section('basics', 'Profile', [
    entry(keys.make('profile', 'profile'), 'Profile', [
      ['name', 'Full name', b.name],
      ['headline', 'Headline', b.label],
      ['email', 'Email', b.email],
      ['phone', 'Phone', b.phone],
      ['location', 'Location', b.location?.address],
      ['summary', 'Summary', b.summary],
      ...b.notes.map((n, i) => [`note_${i + 1}`, 'Note', n] as [string, string, string]),
    ]),
  ]);

  section(
    'links',
    'Links',
    registry
      .filter((e) => e.kind === 'link')
      .map((e) => {
        const k = keys.make(e.token.replace(/[[\]]/g, '').replace(/_LINK/, '').toLowerCase(), 'link');
        return entry(k, e.label || e.value, [
          ['label', 'Label', e.label],
          ['url', 'URL', e.value],
          ['placeholder', 'Placeholder the AI sees', e.token],
        ]);
      }),
  );

  section(
    'work',
    'Experience',
    p.work.map((w) => {
      const k = keys.make(w.name, 'job');
      const [start, end] = when(w.startDate, w.endDate, w.current);
      return entry(
        k,
        [w.position, w.name].filter(Boolean).join(', ') || w.raw,
        [
          ['company', 'Company', w.name],
          ['position', 'Job title', w.position],
          ['location', 'Location', w.location],
          ['start_date', 'Start date', start],
          ['end_date', 'End date', end],
          ['note', 'Note', w.summary],
          ['bullets', 'What I did', w.highlights.map((h) => `• ${h}`).join('\n')],
        ],
        w.labelledBy === 'ai' ? 'Company and title checked by Gemini Nano' : 'Read by rules',
      );
    }),
  );

  section(
    'education',
    'Education',
    p.education.map((e) => {
      const k = keys.make(e.institution, 'school');
      return entry(
        k,
        [e.studyType, e.institution].filter(Boolean).join(', ') || e.raw,
        [
          ['institution', 'School', e.institution],
          ['degree', 'Degree', e.studyType],
          ['field', 'Field of study', e.area],
          ['start_date', 'Start date', e.startDate],
          ['end_date', 'End date', e.endDate],
          ['grade', 'Grade', e.score],
          ['courses', 'Details', e.courses.map((c) => `• ${c}`).join('\n')],
        ],
        e.labelledBy === 'ai' ? 'School and degree checked by Gemini Nano' : 'Read by rules',
      );
    }),
  );

  section(
    'projects',
    'Projects',
    p.projects.map((pr) => {
      const k = keys.make(pr.name, 'project');
      return entry(k, pr.name || pr.raw, [
        ['name', 'Project name', pr.name],
        ['description', 'Description', pr.description],
        ['url', 'Link', pr.url],
        ['start_date', 'Start date', pr.startDate],
        ['end_date', 'End date', pr.endDate],
        ['bullets', 'What I did', pr.highlights.map((h) => `• ${h}`).join('\n')],
      ]);
    }),
  );

  section(
    'skills',
    'Skills',
    p.skills.map((g) => entry(keys.make(g.name ? `skills ${g.name}` : 'skills', 'skills'), g.name || 'Skills', [['list', g.name || 'Skills', g.keywords.join(', ')]])),
  );

  section(
    'certificates',
    'Certifications',
    p.certificates.map((c) =>
      entry(keys.make(c.name, 'certificate'), c.name, [
        ['name', 'Name', c.name],
        ['issuer', 'Issuer', c.issuer],
        ['date', 'Date', c.date],
        ['url', 'Link', c.url],
      ]),
    ),
  );

  section(
    'awards',
    'Awards',
    p.awards.map((a) =>
      entry(keys.make(a.title, 'award'), a.title, [
        ['title', 'Award', a.title],
        ['awarder', 'Given by', a.awarder],
        ['date', 'Date', a.date],
      ]),
    ),
  );

  section(
    'languages',
    'Languages',
    p.languages.map((l) => entry(keys.make(`language ${l.language}`, 'language'), l.language, [['language', 'Language', l.language], ['fluency', 'Level', l.fluency]])),
  );

  section('volunteer', 'Volunteering', p.volunteer.map((w) => entry(keys.make(w.name, 'volunteer'), [w.position, w.name].filter(Boolean).join(', ') || w.raw, [
    ['organization', 'Organization', w.name],
    ['role', 'Role', w.position],
    ['start_date', 'Start date', w.startDate],
    ['end_date', 'End date', w.current ? 'Present' : w.endDate],
    ['bullets', 'What I did', w.highlights.map((h) => `• ${h}`).join('\n')],
  ])));

  for (const c of p.custom) {
    section(
      'custom',
      c.title,
      c.items.map((i) => entry(keys.make(i.text, 'item'), i.text, [['text', 'Text', i.text], ['url', 'Link', i.url]])),
    );
  }
  for (const [kind, title, list] of [
    ['publications', 'Publications', p.publications],
    ['interests', 'Interests', p.interests],
  ] as const) {
    section(kind, title, list.map((x) => entry(keys.make(x.name, kind), x.name, [['text', 'Text', x.name]])));
  }
  return sections;
}

/** How a work entry reads when filled into a "describe your experience" box. */
export function formatEntry(e: VaultEntry): string {
  const get = (suffix: string) => e.fields.find((f) => f.key === `${e.key}_${suffix}`)?.value;
  const head = [get('position') ?? get('degree') ?? get('name') ?? e.title, get('company') ?? get('institution')].filter(Boolean).join(', ');
  const dates = [get('start_date'), get('end_date')].filter(Boolean).join(' – ');
  const body = get('bullets') ?? get('courses') ?? get('description') ?? '';
  return [dates ? `${head} (${dates})` : head, body].filter(Boolean).join('\n');
}
