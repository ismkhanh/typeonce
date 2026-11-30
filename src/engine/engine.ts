// The engine: decides what to suggest for a field, writes answers and messages, saves new facts.
// It runs in the offscreen AI host (for the content script) and in the side panel.
import { buildMask, dropSensitiveLines, mask, unmask } from '../shared/mask';
import { skillYearsFromResume } from '../shared/skill-years';
import {
  ALIAS_THRESHOLD,
  chooseOption,
  fieldText,
  isOpenQuestion,
  matchWithoutAI,
  patternKey,
  STANDARD_FACTS,
  factMentions,
  skillYears,
  isYesNoQuestion,
  similarity,
  standardFor,
} from '../shared/matcher';
import type { EngineRequest, EngineResponse } from '../shared/messages';
import { type ParsedResume as LegacyParsed, factsFromResume } from '../shared/resume';
import { type PdfLink, type TextItem, parseResumeItems, parseResumeText, itemsToText } from '../resume-parser';
import { labelUnsureEntries } from '../resume-parser/labels';
import { buildRegistry, registryMaskEntries } from '../resume-parser/pii';
import { formatEntry, toVaultSections } from '../resume-parser/to-vault';
import { Vault, sectionFacts } from '../shared/storage';
import { fillTemplate, fitTo, generalize, guessPurpose } from '../shared/templates';
import type { Fact, FieldSignals, Inference, PageContext, Recruiter, Suggestion, TemplatePurpose, VaultSection } from '../shared/types';
import { normalize, slugKey, truncate } from '../shared/util';
import { Schema, debugToken, isConfigured, nanoAvailability, runTask } from './ai';

const q = (s: string | undefined, max = 200) => JSON.stringify(truncate((s ?? '').replace(/\s+/g, ' ').trim(), max));

export class Engine {
  constructor(private vault = new Vault()) {}

  async handle(req: EngineRequest): Promise<EngineResponse> {
    try {
      switch (req.kind) {
        case 'ping':
        case 'resetAI':
          return { ok: true, pong: true };
        case 'suggest': {
          const suggestion = await this.suggest(req.signals, req.page, req.mode);
          suggestion.autoFill = (await this.vault.settings()).autoFill !== false;
          return { ok: true, suggestion };
        }
        case 'saveFact':
          return { ok: true, saved: await this.saveFact(req.signals, req.value) };
        case 'saveTemplate':
          return { ok: true, template: await this.saveTemplate(req.message, req.purpose, req.recruiter, req.jobTitle, req.company) };
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  // ---------- Filling a field ----------

  async suggest(s: FieldSignals, page: PageContext, mode?: 'write'): Promise<Suggestion> {
    if (page.jobTitle) await this.vault.addRecentJob({ title: page.jobTitle, company: page.company, url: page.url });
    if (s.isMessageComposer) return this.outreach(s, page);

    const sections = await this.vault.sections();
    const facts = [...(await this.vault.facts()), ...sectionFacts(sections)];
    if (mode === 'write') return this.writeAnswer(s, page, facts);

    // "How many years with Flutter?" is about one skill: never answer with total years, never
    // offer the job list, never let AI guess a number. Use a saved answer for that skill, or ask once.
    const skill = skillYears(s);
    if (skill) {
      const m = matchWithoutAI(s, facts.filter((f) => f.key !== 'years_experience' && factMentions(f, skill)));
      if (m && !m.derivedFrom) return this.finishWithValue(s, m.fact, m.value, m.tier, `From your Vault: ${m.fact.label}`, 'none');
      // Worked out from jobs that mention the skill. Always shown first, never filled right away.
      const est = skillYearsFromResume(sections, skill);
      if (est) {
        const list = est.jobs.map((j) => `${j.title} (${j.from} \u2013 ${j.to})`).join('; ');
        const estFact: Fact = { id: 'estimate', key: 'skill_years', label: `Years with ${skill.join(' ')}`, value: est.years, aliases: [], kind: 'fact', sensitive: false, source: 'resume', updatedAt: 0 };
        const r = await this.finishWithValue(s, estFact, est.years, 2, `Worked out from your resume: ${est.terms.join(' or ')} appears in ${list}. Overlapping jobs are counted once.`, 'none');
        return { ...r, check: `Estimate: about ${est.years} years, from the jobs below. Check it, then save your own number if it is different.` };
      }
      return {
        status: 'empty',
        inference: 'none',
        message: `Cannot find this in your resume: no job mentions ${skill.join(' or ')} with dates. Only you know this number, so TypeOnce will not guess. Type it once. A "Save to TypeOnce" button appears, so it is ready next time.`,
      };
    }

    // A box that asks about a whole section ("Describe your experience"): let the user pick an entry.
    const pick = this.sectionChoices(s, sections);
    if (pick) return pick;

    // Tiers 1 and 2: rules and aliases. No AI.
    const m = matchWithoutAI(s, facts);
    if (m) {
      return this.finishWithValue(s, m.fact, m.value, m.tier, m.derivedFrom ? `Worked out from: ${m.derivedFrom}` : `From your Vault: ${m.fact.label}`, 'none');
    }

    // Private questions (salary, visa, date of birth...) are never written by AI, even when
    // they are asked as an open question. The user types them once and saves them.
    const privateKey = patternKey(s);
    const privateStd = privateKey ? STANDARD_FACTS.find((f) => f.key === privateKey && f.sensitive) : undefined;
    if (privateStd) {
      return {
        status: 'empty',
        inference: 'none',
        message: `Not in your Vault yet. ${privateStd.label} is private, so no AI writes it. Type your answer once. A "Save to TypeOnce" button appears, and it is filled for you next time, after you confirm.`,
      };
    }

    // Open questions get a written answer, not a saved value.
    if (isOpenQuestion(s)) return this.writeAnswer(s, page, facts);

    // Tier 3: Gemini Nano picks one saved key, or NONE. Only keys and labels are sent, never values.
    const candidates = facts.filter((f) => f.value.trim()).slice(0, 90);
    if (candidates.length && isConfigured()) {
      try {
        const list = vaultIndex(candidates);
        const prompt = [
          'A job application form has this field.',
          `Label: ${q(s.label || s.ariaLabel || s.placeholder || s.name)}`,
          s.placeholder ? `Placeholder: ${q(s.placeholder)}` : '',
          s.options.length ? `Options: ${q(s.options.join(' | '), 300)}` : '',
          `Nearby text: ${q(s.nearbyText, 240)}`,
          '',
          'Saved items, grouped by section. Each section and item says when to use it:',
          list,
          '',
          'First find the section that fits, then the item. Which saved item answers this field exactly? A preference is not the same as a current fact.',
          'Reply with the key only. If no saved item answers it exactly, reply NONE.',
        ]
          .filter((l) => l !== '')
          .join('\n');
        // Keys and labels only, but labels can still hold a name or a link: mask them too,
        // in case Nano is missing and the call goes to the cloud.
        const safe = mask(prompt, await this.maskEntries(facts)).text;
        const r = await runTask('matchFact', safe, { enumValues: [...candidates.map((f) => f.key), 'NONE'] });
        await this.log('Match a field to a saved fact', r.inference, 0, s.site);
        const fact = candidates.find((f) => f.key === r.text.replace(/"/g, '').trim());
        if (fact) return this.finishWithValue(s, fact, fact.value, 3, `Gemini Nano matched: ${fact.label}`, r.inference);
      } catch (e) {
        console.warn('[TypeOnce] tier 3 failed', e);
      }
    }

    return {
      status: 'empty',
      inference: 'none',
      message: 'Not in your Vault yet. Type your answer in the field. A "Save to TypeOnce" button appears, so it is ready next time.',
    };
  }

  /** For choice fields, map the value to one of the options. */
  private async finishWithValue(s: FieldSignals, fact: Fact, value: string, tier: 1 | 2 | 3, sourceLabel: string, inference: Inference): Promise<Suggestion> {
    // "Can you join immediately?" with a notice period of "Immediately": answer the question.
    if (!s.options.length && fact.key === 'notice_period' && isYesNoQuestion(s) && /immediate/i.test(value) && /immediate/i.test(fieldText(s))) {
      value = 'Yes, I can join immediately.';
    }
    let finalValue = value;
    let finalInference = inference;
    if (s.options.length) {
      let option = chooseOption(value, s.options);
      if (!option && isConfigured()) {
        try {
          const task = fact.sensitive ? 'pickOptionPrivate' : 'pickOption';
          const r = await runTask(task, `Form field: ${q(s.label)}\nThe person's answer: ${q(value)}\nWhich option matches the answer best? Reply with the option text only.`, { enumValues: s.options });
          option = s.options.find((o) => o === r.text.replace(/"/g, '').trim());
          finalInference = r.inference;
          await this.log('Pick a dropdown option', r.inference, 0, s.site);
        } catch (e) {
          console.warn('[TypeOnce] option pick failed', e);
        }
      }
      if (!option) {
        return { status: 'found', value, factId: fact.id, sourceLabel: `${sourceLabel}. Pick the matching option yourself.`, tier, inference: finalInference, sensitive: fact.sensitive };
      }
      finalValue = option;
    }
    return { status: 'found', value: finalValue, factId: fact.id, sourceLabel, tier, inference: finalInference, sensitive: fact.sensitive };
  }

  private sectionChoices(s: FieldSignals, sections: VaultSection[]): Suggestion | undefined {
    const long = s.tag === 'textarea' || s.tag === 'contenteditable' || (s.maxLength ?? 0) > 200;
    if (!long) return undefined;
    const text = fieldText(s);
    const intents: [string, RegExp][] = [
      ['work', /experience|employment|work history|previous (role|job|position)|past (role|job|position)|current (role|job)|responsibilit|job description|career history/],
      ['projects', /project/],
      ['education', /education|degree|qualification|academic/],
    ];
    // Sections the user added ("Open source", "Publications") open their own pick list
    // when the field names them.
    for (const x of sections) {
      if (['work', 'projects', 'education', 'basics', 'links', 'skills'].includes(x.kind) || x.entries.length < 2) continue;
      const title = x.title.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim();
      if (title.length > 2 && text.includes(title)) intents.unshift([x.kind === 'custom' ? `id:${x.id}` : x.kind, new RegExp(title.replace(/\s+/g, '\\s+'))]);
    }
    for (const [kind, re] of intents) {
      if (!re.test(text)) continue;
      const entries = sections.filter((x) => (kind.startsWith('id:') ? x.id === kind.slice(3) : x.kind === kind)).flatMap((x) => x.entries);
      if (!entries.length) continue;
      return {
        status: 'choose',
        inference: 'none',
        sourceLabel: `Pick one from your Vault (${sections.find((x) => (kind.startsWith('id:') ? x.id === kind.slice(3) : x.kind === kind))?.title}), or let the cloud write a tailored answer.`,
        choices: entries.map((e) => ({ label: e.title, value: formatEntry(e) })),
      };
    }
    return undefined;
  }

  /** Find-and-replace pairs for everything private: the resume registry plus Vault facts. */
  private async maskEntries(facts: Fact[]) {
    const reg = registryMaskEntries((await this.vault.registry()) as Parameters<typeof registryMaskEntries>[0]);
    const seen = new Set(reg.map((e) => e.value.toLowerCase()));
    return [...reg, ...buildMask(facts).filter((e) => !seen.has(e.value.toLowerCase()))].sort((a, b) => b.value.length - a.value.length);
  }

  // ---------- Writing an answer (cloud, masked) ----------

  private async writeAnswer(s: FieldSignals, page: PageContext, facts: Fact[]): Promise<Suggestion> {
    const resume = await this.vault.resumeText();
    const usable = facts.filter((f) => !f.sensitive && f.value.trim());
    if (!resume && !usable.length) {
      return { status: 'empty', inference: 'none', message: 'Import your resume in the TypeOnce side panel first, so I have something true to write from.' };
    }
    // Short by default: answer what is asked, nothing more. A field's own limit can only lower it.
    const limit = s.maxLength && s.maxLength > 0 ? Math.min(s.maxLength, 700) : 700;
    const job = page.jobTitle || page.company ? `${page.jobTitle ?? 'this role'}${page.company ? ` at ${page.company}` : ''}` : 'this role';
    const raw = [
      'You help a job seeker answer one question on a job application.',
      'Write in the first person, as the candidate. Be specific and honest: use only the facts below, never invent employers, numbers or skills.',
      'Answer exactly the question asked, in 2 to 4 sentences. Do not add facts the question does not ask about (availability, relocation, salary, remote work).',
      'Tie the answer to what the job post asks for. Plain text, no greeting, no sign-off, no headings.',
      `Stay under ${limit} characters.`,
      'Some personal details are hidden as tokens like [NAME] or [EMAIL]. Keep any token exactly as written; never guess what it hides.',
      '',
      `Question: ${q(s.label || s.ariaLabel || s.placeholder, 400)}`,
      `Job: ${job}`,
      page.jobDescription ? `Job post:\n${truncate(page.jobDescription, 5000)}` : '',
      '',
      'Candidate resume:',
      truncate(resume, 9000) || '(not imported)',
      '(Lines about visa, salary or similar were removed for privacy. Do not mention them.)',
      '',
      'Saved facts:',
      usable
        .filter((f) => f.key !== 'summary' || !resume)
        .map((f) => `- ${f.label}: ${truncate(f.value, 300)}`)
        .join('\n'),
    ].join('\n');
    const safe = dropSensitiveLines(raw);
    const masked = mask(safe.text, await this.maskEntries(facts));
    masked.count += safe.count;
    const r = await runTask('writeAnswer', masked.text);
    await this.log('Write a long answer', r.inference, masked.count, s.site, masked.text);
    return {
      status: 'written',
      value: fitTo(unmask(r.text, masked.entries), limit),
      sourceLabel: r.inference === 'in_cloud' ? `Written by Gemini in the cloud. ${masked.count} personal details were hidden first.` : 'Written by Gemini Nano on this laptop, because the cloud could not be reached. Use Test cloud in the side panel to see why.',
      tier: 4,
      inference: r.inference,
      maskedCount: masked.count,
      maskedPreview: truncate(masked.text, 4000),
    };
  }

  // ---------- Learning a new fact ----------

  async saveFact(s: FieldSignals, value: string): Promise<{ label: string; updated: boolean; previous?: string }> {
    const v = value.trim();
    if (!v) throw new Error('The field is empty, so there is nothing to save.');
    const facts = await this.vault.facts();
    const fieldWords = fieldText(s);
    const asAlias = normalize(s.label || s.ariaLabel || s.placeholder);
    const kind = isOpenQuestion(s) || v.length > 200 ? 'answer' : 'fact';

    // 1. A standard fact the pattern recognises ("How soon can you join?" is the notice period).
    // Years with one skill is its own fact, never total years of experience.
    const skill = skillYears(s);
    const pk = skill ? undefined : patternKey(s);
    const std = pk ? standardFor(pk) : undefined;
    // 2. An existing fact with a close alias.
    let existing = pk ? facts.find((f) => f.key === pk) : undefined;
    if (!existing) {
      let best = 0;
      for (const f of facts) {
        if (skill && (f.key === 'years_experience' || !factMentions(f, skill))) continue;
        for (const a of [f.label, ...f.aliases]) {
          const score = similarity(fieldWords, a);
          if (score >= ALIAS_THRESHOLD && score > best) {
            best = score;
            existing = f;
          }
        }
      }
    }
    if (existing) {
      const saved = await this.vault.upsertFact({ ...existing, value: v, aliases: asAlias ? [asAlias] : [] });
      return { label: saved.label, updated: existing.value !== v, previous: existing.value !== v ? existing.value : undefined };
    }
    if (std) {
      const saved = await this.vault.upsertFact({ key: std.key, label: std.label, value: v, aliases: [...std.aliases, asAlias].filter(Boolean), kind: std.kind ?? kind, sensitive: !!std.sensitive, source: 'user' });
      return { label: saved.label, updated: false };
    }

    // 3. Something new: Gemini Nano names it and writes other ways a form may ask for it.
    //    Only the label and nearby text are sent. The value never leaves this function.
    let named = { key: slugKey(s.label || s.placeholder || s.name), label: cleanLabel(s.label || s.placeholder || s.name), aliases: [] as string[], sensitive: false };
    if (isConfigured()) {
      try {
        const schema = Schema.object({
          properties: {
            key: Schema.string({ description: 'snake_case id, for example preferred_work_setup' }),
            label: Schema.string({ description: 'Short human label, for example Preferred work setup' }),
            aliases: Schema.array({ items: Schema.string(), description: '5 other ways a job form may ask the same question' }),
            sensitive: Schema.boolean({ description: 'true for salary, visa, work permit, health, age, gender, religion or similar' }),
          },
        });
        const r = await runTask(
          'nameFact',
          `A job application form asked: ${q(s.label || s.placeholder || s.ariaLabel, 300)}\nNearby text: ${q(s.nearbyText, 240)}\nThe person answered it (the answer is private and not shown).\nName this piece of information so it can be found again on other forms.`,
          { json: schema },
        );
        await this.log('Name a new fact', r.inference, 0, s.site);
        const out = JSON.parse(r.text) as Partial<typeof named>;
        named = {
          key: slugKey(out.key || named.key),
          label: (out.label || named.label).slice(0, 60),
          aliases: Array.isArray(out.aliases) ? out.aliases.map(String).slice(0, 8) : [],
          sensitive: !!out.sensitive,
        };
      } catch (e) {
        console.warn('[TypeOnce] naming failed, using the label', e);
      }
    }
    const dup = facts.find((f) => f.key === named.key);
    const saved = await this.vault.upsertFact({
      key: named.key,
      label: named.label,
      value: v,
      aliases: [asAlias, ...named.aliases.map(normalize)].filter(Boolean),
      kind,
      sensitive: named.sensitive,
      source: 'user',
    });
    return { label: saved.label, updated: !!dup && dup.value !== v, previous: dup && dup.value !== v ? dup.value : undefined };
  }

  // ---------- Recruiter outreach ----------

  private async outreach(s: FieldSignals, page: PageContext): Promise<Suggestion> {
    const recruiter = page.recruiter;
    if (!recruiter?.name) {
      return { status: 'empty', inference: 'none', message: "I could not find the recruiter's name on this page. Open their profile, then try again." };
    }
    const purpose = guessPurpose(s.maxLength, `${s.label} ${s.placeholder} ${s.ariaLabel}`);
    const maxChars = s.maxLength && s.maxLength > 0 ? s.maxLength : purpose === 'connect' ? 300 : undefined;
    const facts = await this.vault.facts();
    // Only use a saved job when it is at the recruiter's own company.
    const company = page.company || recruiter.company;
    const job = await this.vault.jobAt(company);
    const jobTitle = page.jobTitle || job?.title;

    const templates = (await this.vault.templates()).filter((t) => t.purpose === purpose);
    const best = templates.sort((a, b) => b.usedCount - a.usedCount || b.updatedAt - a.updatedAt)[0];
    if (best) {
      // Filled on device. No AI needed, nothing leaves the laptop.
      const get = (k: string) => facts.find((f) => f.key === k)?.value;
      const { text, missing } = fillTemplate(best.body, {
        'recruiter.firstName': recruiter.firstName,
        'recruiter.name': recruiter.name,
        'recruiter.lastName': recruiter.name.split(/\s+/).slice(1).join(' '),
        'recruiter.company': recruiter.company,
        'job.title': jobTitle,
        'job.company': company,
        'me.firstName': get('first_name') || get('full_name')?.split(/\s+/)[0],
        'me.role': get('current_title'),
        'me.topSkill': get('skills')?.split(',')[0],
      });
      await this.vault.markTemplateUsed(best.id);
      await this.log('Fill a saved template', 'none', 0, s.site);
      return {
        status: 'outreach',
        value: fitTo(text, maxChars ?? best.maxChars),
        sourceLabel: `From your template "${best.title}". Filled on this laptop.${missing.length ? ' Fill in the parts in [brackets] before you send.' : ''}`,
        inference: 'none',
        recruiter,
        templateId: best.id,
        purpose,
      };
    }

    // No template yet: the cloud writes a first draft from masked details.
    const get = (k: string) => facts.find((f) => f.key === k && !f.sensitive)?.value;
    const raw = [
      `Write a short LinkedIn ${purpose === 'connect' ? 'connection note' : 'message'} from a job seeker to a recruiter.`,
      'Warm, specific, confident, not pushy. Address the recruiter by first name. One clear ask: a short chat about the role.',
      'Sign off with [FIRST_NAME]. Keep any token like [NAME] exactly as written.',
      maxChars ? `Hard limit: ${maxChars} characters including spaces.` : 'Keep it under 600 characters.',
      'Plain text only.',
      '',
      `Recruiter: ${recruiter.name}${recruiter.headline ? `, ${recruiter.headline}` : ''}${recruiter.company ? ` at ${recruiter.company}` : ''}`,
      jobTitle ? `Role the job seeker wants: ${jobTitle}${company ? ` at ${company}` : ''}` : '',
      '',
      'About the job seeker:',
      `- Name: ${get('full_name') ?? ''}`,
      get('current_title') ? `- Current role: ${get('current_title')}${get('current_company') ? ` at ${get('current_company')}` : ''}` : '',
      get('years_experience') ? `- Years of experience: ${get('years_experience')}` : '',
      get('skills') ? `- Skills: ${truncate(get('skills') ?? '', 200)}` : '',
      get('summary') ? `- Summary: ${truncate(get('summary') ?? '', 400)}` : '',
    ]
      .filter((l) => l !== '')
      .join('\n');
    const masked = mask(raw, await this.maskEntries(facts));
    const r = await runTask('draftOutreach', masked.text);
    await this.log('Write a first outreach draft', r.inference, masked.count, s.site, masked.text);
    return {
      status: 'outreach',
      value: fitTo(unmask(r.text, masked.entries), maxChars),
      sourceLabel: r.inference === 'in_cloud' ? `First draft by Gemini in the cloud. ${masked.count} personal details were hidden first.` : 'First draft by Gemini Nano on this laptop.',
      inference: r.inference,
      maskedCount: masked.count,
      maskedPreview: masked.text,
      recruiter,
      purpose,
      offerTemplateSave: true,
    };
  }

  async saveTemplate(message: string, purpose: TemplatePurpose, recruiter?: Recruiter, jobTitle?: string, company?: string) {
    const c = company || recruiter?.company;
    const job = await this.vault.jobAt(c);
    const { body, replaced } = generalize(message, { recruiter, jobTitle: jobTitle || job?.title, company: c });
    const names: Record<TemplatePurpose, string> = { connect: 'Connection note', inmail: 'Recruiter message', followup: 'Follow-up', referral: 'Referral ask' };
    const count = (await this.vault.templates()).filter((t) => t.purpose === purpose).length;
    const title = `${names[purpose]}${count ? ` ${count + 1}` : ''}`;
    await this.vault.saveTemplate({ purpose, title, body, maxChars: purpose === 'connect' ? 300 : undefined });
    return { title, replaced };
  }

  // ---------- Resume import (side panel) ----------

  /**
   * Parse a resume with code, find every private value, and save sections to the Vault.
   * Gemini Nano is asked only about header lines the rules are unsure of, with placeholders in.
   */
  async importResume(input: { text: string; items?: TextItem[]; links?: PdfLink[]; name?: string; onProgress?: (msg: string) => void }) {
    const links = input.links ?? [];
    const text = (input.items?.length ? itemsToText(input.items) : input.text).replace(/\u0000/g, '').trim();
    if (text.length < 40) throw new Error('That resume text looks empty. Try another file or paste the text.');
    const parsed = input.items?.length ? parseResumeItems(input.items, links) : parseResumeText(text, links);
    if (input.name?.trim()) parsed.basics.name = input.name.trim();
    const registry = buildRegistry(parsed, links, text, input.name);
    const pairs = registryMaskEntries(registry);
    const maskText = (t: string) => mask(t, pairs).text;
    const unmaskText = (t: string) => unmask(t, pairs);

    let aiChecked = 0;
    let inference = 'rules' as Inference | 'rules';
    const warnings = [...parsed.warnings];
    if (isConfigured() && (await debugToken())) {
      const nano = await nanoAvailability();
      const consent = (await this.vault.settings()).cloudResumeConsent;
      if (nano === 'available' || consent) {
        const labeler = {
          json: async (prompt: string, fields: string[]) => {
            const schema = Schema.object({ properties: Object.fromEntries(fields.map((f) => [f, Schema.string()])), optionalProperties: fields });
            const r = await runTask('labelHeader', prompt, { json: schema });
            inference = r.inference;
            await this.log('Label a resume header line', r.inference, 0, 'side panel', prompt);
            return JSON.parse(r.text) as Record<string, string | undefined>;
          },
        };
        aiChecked = await labelUnsureEntries(parsed, labeler, maskText, unmaskText, {
          onProgress: (d, t) => input.onProgress?.(`Checking unclear lines with AI: ${d} of ${t}`),
        });
      } else {
        warnings.push('AI did not check unclear lines: Gemini Nano is not ready. Everything was read by rules.');
      }
    }

    const userKeys = (await this.vault.sections()).filter((x) => x.source === 'user').flatMap((x) => x.entries.map((e) => e.key));
    const sections = toVaultSections(parsed, registry, userKeys);
    await this.vault.replaceResumeSections(sections);
    await this.vault.setRegistry(registry);
    await this.vault.setResumeText(text);

    // The quick facts most forms ask for, so rules and aliases find them at once.
    const job = parsed.work[0];
    const starts = parsed.work.map((w) => w.startDate).filter(Boolean).map((d) => Number(d!.slice(0, 4)));
    const years = starts.length ? new Date().getFullYear() - Math.min(...starts) : undefined;
    const legacy: LegacyParsed = {
      fullName: parsed.basics.name,
      email: parsed.basics.email,
      phone: parsed.basics.phone,
      location: parsed.basics.location?.address,
      linkedinUrl: parsed.basics.profiles.find((x) => x.network === 'LinkedIn')?.url,
      githubUrl: parsed.basics.profiles.find((x) => x.network === 'GitHub')?.url,
      website: parsed.basics.url,
      currentTitle: job?.position,
      currentCompany: job?.current ? job.name : job?.name,
      totalYearsExperience: years,
      skills: parsed.skills.flatMap((g) => g.keywords),
      highestEducation: [parsed.education[0]?.studyType, parsed.education[0]?.area].filter(Boolean).join(', ') || undefined,
      university: parsed.education[0]?.institution,
      summary: parsed.basics.summary,
    };
    const facts = factsFromResume(legacy);
    // Availability written on the resume ("Immediate Joiner", "Notice period: 30 days") is the
    // notice period. It often shares a line with visa words, which are hidden from AI, so it is
    // read here, in code, before anything else can drop it.
    const notice = noticeFromResume(text);
    const savedByUser = (await this.vault.facts()).some((f) => f.key === 'notice_period' && f.source === 'user');
    if (notice && !savedByUser) {
      const std = STANDARD_FACTS.find((f) => f.key === 'notice_period')!;
      facts.push({ key: std.key, label: std.label, value: notice, aliases: std.aliases, kind: 'fact', sensitive: false, source: 'resume' } as (typeof facts)[number]);
    }
    for (const f of facts) await this.vault.upsertFact(f);

    return {
      saved: facts.length,
      sections: sections.length,
      entries: sections.reduce((n, x) => n + x.entries.length, 0),
      jobs: parsed.work.length,
      privateValues: registry.length,
      aiChecked,
      inference,
      warnings,
      sectionsFound: parsed.sectionsFound,
    };
  }

  /** Name the parser would use, for the confirm box before import. */
  previewName(input: { text: string; items?: TextItem[]; links?: PdfLink[] }): string | undefined {
    const p = input.items?.length ? parseResumeItems(input.items, input.links ?? []) : parseResumeText(input.text, input.links ?? []);
    return p.basics.name;
  }

  private async log(task: string, inference: Inference, maskedCount: number, site: string, maskedPreview?: string) {
    await this.vault.addLog({ task, inference, maskedCount, site, maskedPreview: maskedPreview ? truncate(maskedPreview, 4000) : undefined });
  }
}

function cleanLabel(text: string): string {
  return (text || 'Custom answer').replace(/[*:?]+\s*$/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Custom answer';
}

/** The saved keys as Gemini Nano sees them: grouped by section, each with its "use when" line. No values. */
export function vaultIndex(facts: Fact[]): string {
  const groups = new Map<string, { hint?: string; lines: string[] }>();
  for (const f of facts) {
    const name = f.group ?? 'Quick facts and saved answers';
    const g = groups.get(name) ?? { hint: f.groupHint ?? 'Facts most forms ask for, and answers saved from forms.', lines: [] };
    const when = f.hint ?? (f.aliases.length ? `also asked as: ${f.aliases.slice(0, 6).join(', ')}` : '');
    g.lines.push(`- ${f.key}: ${f.label}${when ? ` (${when})` : ''}`);
    groups.set(name, g);
  }
  return [...groups].map(([name, g]) => `Section "${name}": ${g.hint}\n${g.lines.join('\n')}`).join('\n\n');
}

/** "Immediate Joiner", "Available immediately", "Notice period: 30 days" from the resume text. */
export function noticeFromResume(text: string): string | undefined {
  if (/\b(immediate joiner|immediately available|available immediately|available to (join|start) immediately|can (join|start) immediately)\b/i.test(text)) return 'Immediately';
  const m = text.match(/notice period\s*[:\-–]?\s*(\d{1,3}\s*(?:days?|weeks?|months?))/i);
  return m ? m[1].replace(/\s+/g, ' ') : undefined;
}
