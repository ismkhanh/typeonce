import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseResumeText } from '../src/resume-parser';
import { findDates } from '../src/resume-parser/extract';
import { labelUnsureEntries, workIsConfident } from '../src/resume-parser/labels';
import { buildRegistry, registryMaskEntries } from '../src/resume-parser/pii';
import { formatEntry, toVaultSections } from '../src/resume-parser/to-vault';
import { mask, unmask } from '../src/shared/mask';

const read = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');

describe('dates', () => {
  it('reads common date ranges', () => {
    expect(findDates('May 2022 - May 2026')).toMatchObject({ start: '2022-05', end: '2026-05', current: false });
    expect(findDates('Mar 2019 - Present')).toMatchObject({ start: '2019-03', current: true });
    expect(findDates('03/2021 – 01/2022')).toMatchObject({ start: '2021-03', end: '2022-01' });
    expect(findDates('2014 – 2017')).toMatchObject({ start: '2014', end: '2017' });
  });
});

describe('layout A: title and company on one line, pipes and dates', () => {
  const r = parseResumeText(read('demo/sample-resume.txt'));
  it('finds the sections and contact details', () => {
    expect(r.sectionsFound.map((s) => s.kind)).toEqual(['summary', 'work', 'skills', 'education']);
    expect(r.basics.name).toBe('Jordan Rivera');
    expect(r.basics.email).toBe('jordan.rivera@example.com');
    expect(r.basics.profiles.map((p) => p.network)).toEqual(['LinkedIn', 'GitHub']);
  });
  it('splits jobs and keeps every bullet word for word', () => {
    expect(r.work).toHaveLength(3);
    expect(r.work[0]).toMatchObject({ name: 'RideNow (ride hailing)', position: 'Senior Android Engineer', startDate: '2022', current: true });
    expect(r.work[0].highlights).toHaveLength(3);
    expect(r.work[0].highlights[1]).toBe('Cut sign-in drop-off by 18% with a redesigned flow in Jetpack Compose.');
  });
  it('reads degree and field', () => {
    expect(r.education[0]).toMatchObject({ institution: 'Gulf University of Technology', studyType: 'B.Sc.', area: 'Computer Science' });
  });
});

describe('layout B: "Title — Company, City" headers, education first', () => {
  const r = parseResumeText(read('tests/fixtures/resume-layout-b.txt'));
  it('handles "Title — Company, City" headers', () => {
    expect(r.work.map((w) => [w.position, w.name, w.location])).toEqual([
      ['Senior Financial Analyst', 'Northwind Bank', 'Dubai'],
      ['Financial Analyst', 'Contoso Capital', 'Mumbai'],
    ]);
  });
  it('reads two schools with school and degree on separate lines', () => {
    expect(r.education.map((e) => [e.institution, e.studyType, e.area])).toEqual([
      ['London Business School', 'Master of Business Administration (MBA)', 'Finance'],
      ["St. Xavier's College", 'B.Com (Hons)', 'Accounting'],
    ]);
  });
  it('reads languages and certifications', () => {
    expect(r.languages).toEqual([
      { language: 'English', fluency: 'Fluent' },
      { language: 'Hindi', fluency: 'Native' },
      { language: 'Arabic', fluency: 'Basic' },
    ]);
    expect(r.certificates[0]).toMatchObject({ name: 'CFA Level II Candidate', issuer: 'CFA Institute', date: '2024' });
  });
});

describe('layout C: company and title on separate lines, columns', () => {
  const r = parseResumeText(read('tests/fixtures/resume-layout-c.txt'));
  it('handles company and title on separate lines with columns', () => {
    expect(r.work.map((w) => [w.name, w.position, w.location, w.startDate, w.current ?? false])).toEqual([
      ['DHL Supply Chain', 'Warehouse Operations Supervisor', 'Jebel Ali, UAE', '2019-03', true],
      ['Aramex', 'Fleet Coordinator', 'Dubai, UAE', '2015-01', false],
    ]);
  });
  it('maps unusual headings to standard sections', () => {
    expect(r.sectionsFound.map((s) => s.kind)).toEqual(['summary', 'work', 'certificates', 'skills', 'education']);
    expect(r.education[0]).toMatchObject({ institution: 'Higher Colleges of Technology', studyType: 'Higher Diploma', area: 'Logistics Management' });
  });
});

describe('private-data registry', () => {
  const text = read('demo/sample-resume.txt');
  const r = parseResumeText(text);
  const reg = buildRegistry(r, [{ url: 'https://play.google.com/store/apps/details?id=com.ridenow', text: 'RideNow: rides and more', page: 1 }], text, 'Jordan Rivera');
  it('gives every private value a descriptive placeholder', () => {
    expect(Object.fromEntries(reg.map((e) => [e.token, e.value]))).toMatchObject({
      '[NAME]': 'Jordan Rivera',
      '[FIRST_NAME]': 'Jordan',
      '[EMAIL]': 'jordan.rivera@example.com',
      '[PHONE]': '+971 50 000 1234',
      '[LINKEDIN_LINK]': 'https://linkedin.com/in/jordan-rivera-demo',
      '[GITHUB_LINK]': 'https://github.com/jordan-rivera-demo',
      '[PLAY_STORE_LINK_RIDENOW]': 'https://play.google.com/store/apps/details?id=com.ridenow',
    });
  });
  it('masks the resume so neither model sees real values, and unmasks back', () => {
    const m = mask(text, registryMaskEntries(reg));
    expect(m.text).not.toMatch(/Jordan|jordan\.rivera|000 1234|linkedin\.com|github\.com/);
    expect(m.text).toContain('[LINKEDIN_LINK]');
    // Unmasking gives back every value; links come back as full https:// URLs.
    expect(unmask(m.text, m.entries)).toBe(text.replace('linkedin.com/in/jordan-rivera-demo | github.com/jordan-rivera-demo', 'https://linkedin.com/in/jordan-rivera-demo | https://github.com/jordan-rivera-demo'));
  });
});

describe('Nano labels are checked against the original line', () => {
  it('accepts labels that appear in the line and rejects invented ones', async () => {
    const r = parseResumeText('Name Person\n\nExperience\nNorthwind Trading Group | Planning Lead | Jan 2020 - Present\n- Ran S&OP.\nQuarterly Insights | Kestrel | Jan 2018 - Dec 2019\n- Built reports.\n');
    const answers = [
      { company: 'Northwind Trading Group', position: 'Planning Lead' },
      { company: 'Kestrel Analytics Ltd', position: 'Quarterly Insights' }, // "Ltd" is not in the line
    ];
    let i = 0;
    const unsureBefore = r.work.filter((w) => !workIsConfident(w)).length;
    const changed = await labelUnsureEntries(r, { json: async () => answers[i++] }, (s) => s, (s) => s, { all: true });
    expect(unsureBefore).toBeGreaterThan(0);
    expect(changed).toBe(1);
    expect(r.work[0]).toMatchObject({ name: 'Northwind Trading Group', position: 'Planning Lead', labelledBy: 'ai' });
    expect(r.work[1].labelledBy).toBe('rules');
  });
});

describe('Vault sections and keys', () => {
  it('makes entry and field keys automatically', () => {
    const r = parseResumeText(read('tests/fixtures/resume-layout-c.txt'));
    const sections = toVaultSections(r, []);
    const work = sections.find((s) => s.kind === 'work')!;
    expect(work.entries.map((e) => e.key)).toEqual(['dhl_supply_chain', 'aramex']);
    expect(work.entries[0].fields.map((f) => f.key)).toContain('dhl_supply_chain_start_date');
    expect(formatEntry(work.entries[1])).toBe('Fleet Coordinator, Aramex (2015-01 – 2019-02)\n• Planned daily routes for 60 vans; on-time delivery rose from 88% to 96%.');
  });
});
