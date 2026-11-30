import { describe, expect, it } from 'vitest';
import { buildMask, dropSensitiveLines, mask, unmask } from '../src/shared/mask';
import { heuristicParse } from '../src/shared/resume';
import { Vault, memoryKV } from '../src/shared/storage';
import { fillTemplate, fitTo, generalize, guessPurpose } from '../src/shared/templates';
import { fact } from './helpers';

describe('mask', () => {
  const facts = [
    fact('full_name', 'Jane Doe'),
    fact('email', 'jane@example.com'),
    fact('phone', '+971 50 123 4567'),
    fact('salary_expectation', 'AED 40,000', { sensitive: true }),
    fact('skills', 'Kotlin, Compose'),
  ];
  const entries = buildMask(facts);

  it('hides known personal values, name parts and sensitive facts', () => {
    const text = 'Jane Doe (jane@example.com, +971 50 123 4567) wants AED 40,000. Jane knows Kotlin.';
    const r = mask(text, entries);
    expect(r.text).toBe('[NAME] ([EMAIL], [PHONE]) wants [PRIVATE_1]. [FIRST_NAME] knows Kotlin.');
    expect(r.count).toBe(5);
  });

  it('hides unknown emails and phone numbers too, but not year ranges', () => {
    const r = mask('Ref: boss@corp.com or +44 20 7946 0958. Worked 2019-2023.', entries);
    expect(r.text).toContain('[EMAIL_1]');
    expect(r.text).toContain('[PHONE_1]');
    expect(r.text).toContain('2019-2023');
  });

  it('does not touch a name inside another word', () => {
    expect(mask('Janet met Jane', entries).text).toBe('Janet met [FIRST_NAME]');
  });

  it('masks a LinkedIn link however it is written', () => {
    const e = buildMask([fact('linkedin_url', 'https://linkedin.com/in/ik024')]);
    expect(mask('see linkedin.com/in/ik024 or www.linkedin.com/in/ik024', e).text).toBe('see [LINKEDIN] or [LINKEDIN]');
  });

  it('drops lines about visa or salary before the cloud sees them', () => {
    const r = dropSensitiveLines('Dubai, UAE\n( UAE Golden Visa Holder \u2022 No sponsorship required )\nKotlin, Compose');
    expect(r.text).toBe('Dubai, UAE\n[PRIVATE LINE REMOVED]\nKotlin, Compose');
    expect(r.count).toBe(1);
  });

  it('round-trips', () => {
    const original = 'Hi, I am Jane Doe. Reach me at jane@example.com.';
    const r = mask(original, entries);
    expect(unmask(r.text, r.entries)).toBe(original);
  });
});

describe('templates', () => {
  it('fills placeholders and reports missing ones', () => {
    const r = fillTemplate('Hi {{recruiter.firstName}}, I saw the {{job.title}} role at {{job.company}}.', {
      'recruiter.firstName': 'Layla',
      'job.title': 'Senior Android Engineer',
    });
    expect(r.text).toBe('Hi Layla, I saw the Senior Android Engineer role at [company].');
    expect(r.missing).toEqual(['job.company']);
  });

  it('turns a message into a generic template', () => {
    const msg = 'Hi Layla, I saw the Senior Android Engineer role at Acme Mobility. Layla, could we talk?';
    const r = generalize(msg, {
      recruiter: { name: 'Layla Haddad', company: 'Acme Mobility' },
      jobTitle: 'Senior Android Engineer',
    });
    expect(r.body).toBe('Hi {{recruiter.firstName}}, I saw the {{job.title}} role at {{job.company}}. {{recruiter.firstName}}, could we talk?');
    expect(r.replaced).toBe(4);
  });

  it('guesses the purpose from the field', () => {
    expect(guessPurpose(300)).toBe('connect');
    expect(guessPurpose(undefined, 'Add a note to your invitation')).toBe('connect');
    expect(guessPurpose(undefined, 'Write a message')).toBe('inmail');
  });

  it('fits text to a limit at a sentence end', () => {
    const t = 'First sentence here. Second sentence is longer and will not fit.';
    expect(fitTo(t, 30)).toBe('First sentence here.');
  });
});

describe('resume heuristics', () => {
  it('finds contact details without AI', () => {
    const p = heuristicParse('Jane Doe\nSenior Android Engineer\njane@example.com | +971 50 123 4567\nlinkedin.com/in/janedoe');
    expect(p.fullName).toBe('Jane Doe');
    expect(p.email).toBe('jane@example.com');
    expect(p.phone).toBe('+971 50 123 4567');
    expect(p.linkedinUrl).toBe('https://linkedin.com/in/janedoe');
  });
});

describe('Vault', () => {
  it('upserts by key and merges aliases', async () => {
    const v = new Vault(memoryKV());
    await v.upsertFact({ key: 'notice_period', label: 'Notice period', value: '60 days', aliases: ['notice period'], kind: 'fact', sensitive: false, source: 'user' });
    const saved = await v.upsertFact({ key: 'notice_period', label: 'Notice period', value: '30 days', aliases: ['how soon can you join'], kind: 'fact', sensitive: false, source: 'user' });
    const all = await v.facts();
    expect(all).toHaveLength(1);
    expect(saved.value).toBe('30 days');
    expect(saved.aliases).toEqual(['notice period', 'how soon can you join']);
  });

  it('finds a recent job by company', async () => {
    const v = new Vault(memoryKV());
    await v.addRecentJob({ title: 'Senior Android Engineer', company: 'Acme Mobility', url: 'a' });
    await v.addRecentJob({ title: 'Staff Mobile Engineer', company: 'Nimbus Pay', url: 'b' });
    expect((await v.jobAt('Acme Mobility'))?.title).toBe('Senior Android Engineer');
    expect(await v.jobAt('Other Corp')).toBeUndefined();
  });

  it('keeps the privacy log short', async () => {
    const v = new Vault(memoryKV());
    for (let i = 0; i < 120; i++) await v.addLog({ task: 't', inference: 'on_device', maskedCount: 0, site: 's' });
    expect(await v.log()).toHaveLength(100);
  });
});
