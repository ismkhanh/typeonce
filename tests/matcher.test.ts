import { describe, expect, it } from 'vitest';
import { chooseOption, isOpenQuestion, matchWithoutAI, ruleKey, similarity } from '../src/shared/matcher';
import { factsFromResume } from '../src/shared/resume';
import type { Fact } from '../src/shared/types';
import { fact, field } from './helpers';

const resumeFacts: Fact[] = factsFromResume({
  fullName: 'Jane Doe',
  email: 'jane@example.com',
  phone: '+971 50 123 4567',
  location: 'Dubai, United Arab Emirates',
  linkedinUrl: 'https://linkedin.com/in/janedoe',
  currentTitle: 'Senior Android Engineer',
  totalYearsExperience: 8,
}).map((f, i) => ({ ...f, id: `r${i}`, updatedAt: 0 }));

describe('tier 1: rules', () => {
  it('uses the autocomplete attribute', () => {
    expect(ruleKey(field({ autocomplete: 'given-name' }))).toBe('first_name');
    expect(ruleKey(field({ autocomplete: 'section-a email' }))).toBe('email');
  });
  it('uses the input type', () => {
    expect(ruleKey(field({ inputType: 'tel', label: 'Contact' }))).toBe('phone');
  });
  it('uses strong label patterns', () => {
    expect(ruleKey(field({ label: 'E-mail address *' }))).toBe('email');
    expect(ruleKey(field({ label: 'LinkedIn Profile URL' }))).toBe('linkedin_url');
    expect(ruleKey(field({ label: 'Mobile number' }))).toBe('phone');
  });
  it('falls back to name and id when there is no label', () => {
    expect(ruleKey(field({ name: 'first_name' }))).toBe('first_name');
  });
});

describe('matchWithoutAI', () => {
  it('derives first and last name from the full name', () => {
    const m = matchWithoutAI(field({ label: 'First name' }), resumeFacts);
    expect(m?.value).toBe('Jane');
    expect(m?.derivedFrom).toBe('Full name');
    expect(matchWithoutAI(field({ label: 'Last name' }), resumeFacts)?.value).toBe('Doe');
  });
  it('derives city and country from the location', () => {
    expect(matchWithoutAI(field({ label: 'City' }), resumeFacts)?.value).toBe('Dubai');
    expect(matchWithoutAI(field({ label: 'Country of residence' }), resumeFacts)?.value).toBe('United Arab Emirates');
  });
  it('finds a saved fact under different wording (tier 2)', () => {
    const facts = [...resumeFacts, fact('notice_period', '30 days', { label: 'Notice period', aliases: ['how soon can you join'] })];
    expect(matchWithoutAI(field({ label: 'How soon can you join?' }), facts)?.value).toBe('30 days');
    expect(matchWithoutAI(field({ label: 'What is your notice period?' }), facts)?.value).toBe('30 days');
  });
  it('matches years of experience for a reworded label', () => {
    const m = matchWithoutAI(field({ label: 'Years of Android experience', tag: 'select' }), resumeFacts);
    expect(m?.fact.key).toBe('years_experience');
  });
  it('returns nothing when nothing fits', () => {
    expect(matchWithoutAI(field({ label: 'Preferred work setup' }), resumeFacts)).toBeUndefined();
  });
  it('never derives a sensitive fact', () => {
    expect(matchWithoutAI(field({ label: 'Are you authorized to work in the UAE?' }), resumeFacts)).toBeUndefined();
  });
});

describe('similarity', () => {
  it('scores exact and contained aliases high', () => {
    expect(similarity('notice period', 'notice period')).toBe(1);
    expect(similarity('what is your notice period', 'notice period')).toBeGreaterThanOrEqual(0.85);
  });
  it('scores unrelated text low', () => {
    expect(similarity('favourite colour', 'notice period')).toBe(0);
  });
});

describe('isOpenQuestion', () => {
  it('spots open questions', () => {
    expect(isOpenQuestion(field({ label: 'Why are you a top applicant for this role?', tag: 'textarea' }))).toBe(true);
    expect(isOpenQuestion(field({ label: 'Tell us why you want to join', tag: 'textarea' }))).toBe(true);
  });
  it('ignores short value fields', () => {
    expect(isOpenQuestion(field({ label: 'Email' }))).toBe(false);
    expect(isOpenQuestion(field({ label: 'Years of experience', tag: 'select' }))).toBe(false);
  });
});

describe('chooseOption', () => {
  const ranges = ['Less than 2 years', '2-5 years', '6-10 years', '10+ years'];
  it('maps a number to a range', () => {
    expect(chooseOption('8', ranges)).toBe('6-10 years');
    expect(chooseOption('1', ranges)).toBe('Less than 2 years');
    expect(chooseOption('12 years', ranges)).toBe('10+ years');
  });
  it('maps yes and no', () => {
    expect(chooseOption('Yes, I am authorized', ['Yes', 'No'])).toBe('Yes');
    expect(chooseOption('no', ['Yes', 'No'])).toBe('No');
  });
  it('matches by text', () => {
    expect(chooseOption('Hybrid', ['Remote', 'Hybrid', 'On-site'])).toBe('Hybrid');
  });
});

describe('years with one skill', () => {
  it('tells a skill question from total years', async () => {
    const { skillYears } = await import('../src/shared/matcher');
    expect(skillYears(field({ label: 'How many years of hands-on experience do you have with Flutter and Dart?', tag: 'textarea' }))).toEqual(['flutter', 'dart']);
    expect(skillYears(field({ label: 'Total years of experience' }))).toBeUndefined();
    expect(skillYears(field({ label: 'Years of Android experience' }))).toBeUndefined();
    expect(skillYears(field({ label: 'How many years of experience do you have?' }))).toBeUndefined();
  });

  it('never answers a skill question with total years', async () => {
    const { matchWithoutAI, skillYears, factMentions } = await import('../src/shared/matcher');
    const f = field({ label: 'How many years of experience do you have with Flutter?' });
    const facts = [fact('years_experience', '8'), fact('flutter_years', '2', { label: 'Years with Flutter', aliases: ['how many years of experience with flutter'] })];
    const skill = skillYears(f)!;
    const m = matchWithoutAI(f, facts.filter((x) => x.key !== 'years_experience' && factMentions(x, skill)));
    expect(m?.value).toBe('2');
  });
});
