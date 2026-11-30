import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { vaultIndex } from '../src/engine/engine';
import { parseResumeText } from '../src/resume-parser';
import { buildRegistry } from '../src/resume-parser/pii';
import { toVaultSections } from '../src/resume-parser/to-vault';
import { fieldHint, sectionHint } from '../src/shared/hints';
import { sectionFacts } from '../src/shared/storage';

const read = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');

describe('"Use when" hints', () => {
  const text = read('demo/sample-resume.txt');
  const parsed = parseResumeText(text);
  const sections = toVaultSections(parsed, buildRegistry(parsed, [], text));
  const by = (kind: string) => sections.find((s) => s.kind === kind)!;

  it('every section and field has one', () => {
    for (const s of sections) {
      expect(sectionHint(s)).toMatch(/^Use when/);
      for (const e of s.entries) for (const f of e.fields) expect(fieldHint(s, e, f).length).toBeGreaterThan(10);
    }
  });

  it('names the entry, so Nano can tell two jobs apart', () => {
    const work = by('work');
    const e = work.entries[0];
    const start = e.fields.find((f) => f.key.endsWith('_start_date'))!;
    expect(fieldHint(work, e, start)).toMatch(/start date at RideNow/);
  });

  it("uses the user's own line when set", () => {
    const work = { ...by('work'), hint: 'Use when a form asks about my career' };
    expect(sectionHint(work)).toBe('Use when a form asks about my career');
  });

  it('Nano sees keys grouped by section with their hints, never the values', () => {
    const index = vaultIndex(sectionFacts(sections));
    expect(index).toMatch(/Section "Experience": Use when a form asks about work experience/);
    expect(index).toMatch(/profile_phone: .*Phone \(Use when a phone or mobile number is asked\.\)/);
    expect(index).not.toContain('+971 50 000 1234');
    expect(index).not.toContain('jordan.rivera@example.com');
    expect(index).not.toContain('Jordan Rivera');
    expect(index).not.toMatch(/\[LINKEDIN_LINK\]/); // placeholder fields are not offered as answers
  });
});

describe('years with one skill, from the resume', () => {
  it('adds up jobs that mention the skill, and gives nothing when none do', async () => {
    const { skillYearsFromResume } = await import('../src/shared/skill-years');
    const text = read('demo/sample-resume.txt');
    const parsed = parseResumeText(text);
    const sections = toVaultSections(parsed, buildRegistry(parsed, [], text));
    const kotlin = skillYearsFromResume(sections, ['kotlin']);
    expect(kotlin?.years).toBe('3');
    expect(kotlin?.jobs.map((j) => j.title)).toEqual([expect.stringContaining('ChatWorks')]);
    expect(skillYearsFromResume(sections, ['flutter', 'dart'])).toBeUndefined();
  });
});

describe('availability on the resume', () => {
  it('reads it as the notice period', async () => {
    const { noticeFromResume } = await import('../src/engine/engine');
    expect(noticeFromResume('(UAE Golden Visa Holder • No sponsorship required • Immediate Joiner)')).toBe('Immediately');
    expect(noticeFromResume('Notice period: 30 days')).toBe('30 days');
    expect(noticeFromResume('Senior Android Engineer')).toBeUndefined();
  });
});
