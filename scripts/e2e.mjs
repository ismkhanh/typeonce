// End-to-end smoke test in real Chrome with the extension loaded, on the demo pages.
// Runs without Firebase, so it checks everything except model calls:
// rules and alias matching, inserting, learning a new fact, templates, and the AI host relay.
// Usage: npm run build && node scripts/e2e.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('/opt/npm-tools/node_modules/playwright');
}

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const PORT = 8765;
const BASE = `http://127.0.0.1:${PORT}`;
const shots = process.env.SHOTS_DIR || join(root, 'e2e-shots');

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', join(root, 'demo')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const ctx = await playwright.chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'typeonce-')), {
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  headless: false,
  args: ['--headless=new', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--no-first-run', '--window-size=1280,900'],
  viewport: { width: 1280, height: 900 },
});

try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const extId = sw.url().split('/')[2];
  check('extension loads', !!extId, extId);

  /** Same thing the Alt+J shortcut does. */
  const trigger = async (page) => {
    await page.bringToFront();
    await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.tabs.sendMessage(tab.id, { target: 'content', kind: 'trigger' });
    });
  };

  const popover = (page) =>
    page.evaluate(() => {
      const root = document.querySelector('typeonce-ui')?.shadowRoot;
      const card = root?.querySelector('.card');
      if (!card) return null;
      return {
        text: card.innerText,
        value: card.querySelector('textarea')?.value ?? card.querySelector('.val')?.dataset.full ?? null,
        filled: card.classList.contains('filled'),
        loading: !!card.querySelector('.spin'),
      };
    });

  const waitPopover = async (page) => {
    for (let i = 0; i < 60; i++) {
      const p = await popover(page);
      if (p && !p.loading) return p;
      await page.waitForTimeout(150);
    }
    return popover(page);
  };

  const clickInShadow = (page, selectorText) =>
    page.evaluate((t) => {
      const root = document.querySelector('typeonce-ui')?.shadowRoot;
      const btn = Array.from(root?.querySelectorAll('button') ?? []).find((b) => b.textContent.trim() === t);
      btn?.click();
      return !!btn;
    }, selectorText);

  const fill = async (page, selector) => {
    await page.bringToFront();
    await page.focus(selector);
    await trigger(page);
    const p = await waitPopover(page);
    return p;
  };

  // 1. Import the sample resume in the side panel page.
  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 420, height: 900 });
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
  await panel.fill('#resume-text', readFileSync(join(root, 'demo/sample-resume.txt'), 'utf8'));
  await panel.click('#resume-import');
  await panel.waitForFunction(() => /Saved \d+ entries|failed/.test(document.getElementById('resume-result')?.textContent ?? ''), null, { timeout: 15000 });
  const imported = await panel.textContent('#resume-result');
  check('resume import: sections, entries, private values', /Saved \d+ entries in \d+ sections, including 3 jobs/.test(imported), imported.trim().slice(0, 160));
  await panel.click('nav [data-tab="vault"]');
  await panel.waitForTimeout(300);
  const vaultText = await panel.evaluate(() => document.getElementById('sections').innerText + ' ' + Array.from(document.querySelectorAll('#sections input, #sections textarea')).map((i) => i.value).join(' | '));
  check('Vault shows the Experience section with job keys', /Experience/.test(vaultText) && /ridenow_ride_hailing|ridenow/.test(vaultText), (vaultText.match(/key: \S+/g) || []).slice(0, 4).join(' '));
  check('every bullet is kept word for word', vaultText.includes('Cut sign-in drop-off by 18% with a redesigned flow in Jetpack Compose.'));
  check('every section and field says when to use it', /a phone or mobile number is asked/.test(vaultText) && /work experience, employers/.test(vaultText), (vaultText.match(/a phone or mobile[^|]*/) || [''])[0]);
  check('private values show the placeholder the AI sees', /AI sees \[PHONE\]/.test(vaultText) && /AI sees \[EMAIL\]/.test(vaultText));
  await panel.screenshot({ path: join(shots, '0a-vault-top.png') });
  await panel.fill('#vault-search', 'ridenow start');
  await panel.waitForTimeout(250);
  const found = await panel.evaluate(() => Array.from(document.querySelectorAll('#sections .frow')).map((r) => r.querySelector('.f-key')?.textContent));
  check('Vault search finds one field across sections', found.length >= 1 && found.every((k) => /ridenow.*start/.test(k ?? '')), found.join(', '));
  await panel.screenshot({ path: join(shots, '0b-vault-search.png') });
  await panel.fill('#vault-search', '');
  await panel.fill('#ask-input', 'Mobile number');
  await panel.click('#ask-go');
  await panel.waitForFunction(() => /\+971|Nothing|Failed/.test(document.getElementById('ask-result')?.innerText ?? ''), null, { timeout: 8000 });
  const askText = await panel.textContent('#ask-result');
  check('"Try a form question" answers from the Vault without AI', /\+971 50 000 1234/.test(askText) && /No AI needed/.test(askText), askText.slice(0, 80));
  await panel.screenshot({ path: join(shots, '0c-try-question.png') });
  await panel.fill('#ask-input', '');
  await panel.click('nav [data-tab="privacy"]');
  await panel.waitForTimeout(300);
  const regText = await panel.textContent('#registry');
  check('private values get descriptive placeholders', /\[NAME\]/.test(regText) && /\[EMAIL\]/.test(regText) && /\[LINKEDIN_LINK\]/.test(regText) && /\[GITHUB_LINK\]/.test(regText), regText.slice(0, 120));
  await panel.screenshot({ path: join(shots, '0-privacy-registry.png') });
  await panel.click('nav [data-tab="vault"]');
  await panel.waitForTimeout(200);
  await panel.screenshot({ path: join(shots, '0-vault-sections.png'), fullPage: true });
  await panel.click('nav [data-tab="setup"]');
  await panel.screenshot({ path: join(shots, '1-sidepanel-setup.png') });

  // 2. Application 1.
  const acme = await ctx.newPage();
  await acme.goto(`${BASE}/apply-acme.html`);
  let p = await fill(acme, '#fn');
  check('first name derived from full name (tier 1)', p?.value === 'Jordan', p?.value);
  check('the shortcut fills the field right away', p?.filled && (await acme.inputValue('#fn')) === 'Jordan');
  await acme.screenshot({ path: join(shots, '2-filled-first-name.png') });
  await clickInShadow(acme, 'Undo');
  check('Undo puts the old value back', (await acme.inputValue('#fn')) === '');
  p = await fill(acme, '#fn');
  check('filled again', (await acme.inputValue('#fn')) === 'Jordan');

  p = await fill(acme, '#em');
  check('email by input type (tier 1)', p?.value === 'jordan.rivera@example.com', p?.value);
  await clickInShadow(acme, 'Insert');

  p = await fill(acme, '#ph');
  check('phone by input type (tier 1)', p?.value === '+971 50 000 1234', p?.value);

  p = await fill(acme, '#li');
  check('LinkedIn by label pattern (tier 1)', p?.value?.includes('linkedin.com/in/jordan-rivera-demo'), p?.value);

  // 3. Learn once: no answer yet, the user types it, then saves it.
  p = await fill(acme, '#notice');
  check('unknown field says "Not in your Vault yet"', /Not in your Vault yet/.test(p?.text ?? ''), p?.text?.split('\n').slice(-1)[0]);
  await acme.focus('#notice');
  await acme.keyboard.type('30 days'); // real key presses: the chip appears about a second later, no blur needed
  await acme.waitForTimeout(1300);
  const chipWhileTyping = await acme.evaluate(() => !!document.querySelector('typeonce-ui')?.shadowRoot?.querySelector('.chip'));
  check('"Save to TypeOnce" shows while the field still has focus', chipWhileTyping);
  await acme.screenshot({ path: join(shots, '3a-save-chip.png') });
  const chipShown = await clickInShadow(acme, 'Save to TypeOnce');
  check('"Save to TypeOnce" chip appears after typing', chipShown);
  await acme.waitForTimeout(800);
  const toastText = await acme.evaluate(() => document.querySelector('typeonce-ui')?.shadowRoot?.querySelector('.toast')?.textContent ?? '');
  check('fact saved with a clear name', /Notice period/.test(toastText), toastText);
  await acme.screenshot({ path: join(shots, '3-saved-toast.png') });

  // Choice field: years worked out from the first job date, mapped to a range without AI.
  const years = new Date().getFullYear() - 2017;
  p = await fill(acme, '#yrs');
  check(`dropdown: ${years} years maps to its range (no AI)`, p?.value === (years > 10 ? '10+ years' : '6-10 years'), p?.value);
  await clickInShadow(acme, 'Insert');
  check('dropdown option selected', (await acme.inputValue('#yrs')) === '6-10');

  // Sensitive question with nothing saved: never guessed.
  p = await fill(acme, 'input[name="auth"]');
  check('work authorization is never guessed', /Not in your Vault yet/.test(p?.text ?? ''), p?.text?.split('\n').slice(-1)[0]);

  // Open question: needs the cloud, which is not configured in this test.
  p = await fill(acme, '#why');
  // Without typeonce.config.json this shows a clear setup error; with it, a written answer.
  check('open question routes to the AI host', /Firebase is not set up|App Check debug token|Written by|personal details were hidden|Something went wrong/.test(p?.text ?? ''), p?.text?.split('\n').slice(-1)[0]);
  await acme.screenshot({ path: join(shots, '4-open-question-no-firebase.png') });

  // 4. Application 2: different words, same facts.
  const nimbus = await ctx.newPage();
  await nimbus.goto(`${BASE}/apply-nimbus.html`);
  p = await fill(nimbus, '#np');
  check('"What is your notice period?" finds the fact saved from "How soon can you join?"', p?.value === '30 days', p?.value);
  await nimbus.screenshot({ path: join(shots, '5-reuse-notice-period.png') });
  p = await fill(nimbus, '#full');
  check('"Full name"', p?.value === 'Jordan Rivera', p?.value);
  p = await fill(nimbus, '#mail');
  check('"Email address" on a plain text input', p?.value === 'jordan.rivera@example.com', p?.value);
  p = await fill(nimbus, '#mob');
  check('"Mobile number" on a plain text input', p?.value === '+971 50 000 1234', p?.value);
  p = await fill(nimbus, '#exp');
  check('"Total years of experience" worked out from job dates', p?.value === String(years), p?.value);
  p = await fill(nimbus, '#exp-desc');
  check('"Describe your work experience" offers a pick list of jobs', /RideNow/.test(p?.text ?? '') && /ChatWorks/.test(p?.text ?? ''), p?.text?.split('\n').slice(0, 4).join(' / '));
  await nimbus.screenshot({ path: join(shots, '5b-pick-experience.png') });
  await clickInShadow(nimbus, 'Senior Android Engineer, RideNow (ride hailing)');
  await nimbus.waitForTimeout(500);
  p = await popover(nimbus);
  check('picking a job fills title, company, dates and bullets', /Senior Android Engineer, RideNow \(ride hailing\) \(2022 \u2013 Present\)/.test(p?.value ?? '') && /Mentored 4 engineers/.test(p?.value ?? ''), p?.value?.split('\n')[0]);
  check('job inserted into the box', (await nimbus.inputValue('#exp-desc')).includes('Led the login and account security'));

  // A salary question asked as a big text box: private, never written by AI.
  await nimbus.evaluate(() => {
    const l = document.createElement('label'); l.htmlFor = 'sal'; l.textContent = 'What is your annual salary expectation?';
    const t = document.createElement('textarea'); t.id = 'sal'; t.rows = 4;
    document.querySelector('form')?.append(l, t);
  });
  p = await fill(nimbus, '#sal');
  check('salary asked as an open question is never written by AI', /private, so no AI writes it/.test(p?.text ?? '') && (await nimbus.inputValue('#sal')) === '', p?.text?.split('\n').slice(-1)[0]);

  // Years with one skill: never total years, never the job list, never a guess.
  await nimbus.evaluate(() => {
    const l = document.createElement('label'); l.htmlFor = 'flutter'; l.textContent = 'How many years of hands-on experience do you have with Flutter and Dart?';
    const t = document.createElement('textarea'); t.id = 'flutter'; t.rows = 3;
    document.querySelector('form')?.append(l, t);
  });
  p = await fill(nimbus, '#flutter');
  check('years with one skill is asked, not guessed', /Cannot find this in your resume/.test(p?.text ?? '') && (await nimbus.inputValue('#flutter')) === '', p?.text?.split('\n').slice(-1)[0]);

  await nimbus.evaluate(() => {
    const l = document.createElement('label'); l.htmlFor = 'kt'; l.textContent = 'How many years of experience do you have with Kotlin?';
    const t = document.createElement('input'); t.id = 'kt'; t.type = 'text';
    document.querySelector('form')?.append(l, t);
  });
  p = await fill(nimbus, '#kt');
  check('years with Kotlin worked out from jobs that mention it, shown first', p?.value === '3' && /Estimate: about 3 years/.test(p?.text ?? '') && /ChatWorks/.test(p?.text ?? '') && (await nimbus.inputValue('#kt')) === '', p?.text?.split('\n').slice(1, 3).join(' / '));
  await nimbus.screenshot({ path: join(shots, '5e-skill-years.png') });

  // "Can you join immediately?" in a big text box: a fact about the person, never written by AI.
  await nimbus.evaluate(() => {
    const l = document.createElement('label'); l.htmlFor = 'imm'; l.textContent = 'Can you join immediately?';
    const t = document.createElement('textarea'); t.id = 'imm'; t.rows = 3;
    document.querySelector('form')?.append(l, t);
  });
  p = await fill(nimbus, '#imm');
  check('"Can you join immediately?" uses the saved notice period, not a written guess', p?.value === '30 days', p?.value ?? p?.text?.split('\n').slice(-1)[0]);

  // A modal <dialog> (as on LinkedIn's Easy Apply) sits on the top layer: the card must go inside it.
  await nimbus.evaluate(() => {
    const d = document.createElement('dialog');
    d.id = 'modal';
    d.innerHTML = '<form method="dialog"><label for="dlg-email">Email address</label><input id="dlg-email" type="text" style="width:400px"></form>';
    document.body.append(d);
    d.showModal();
  });
  p = await fill(nimbus, '#dlg-email');
  const inDialog = await nimbus.evaluate(() => {
    const host = document.querySelector('typeonce-ui');
    const card = host?.shadowRoot?.querySelector('.card');
    if (!host || !card) return 'no card';
    const r = card.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12);
    return host.closest('dialog') && hit === host ? 'ok' : `parent=${host.parentElement?.tagName} hit=${hit?.tagName}`;
  });
  check('inside a modal dialog the card is on top and clickable', inDialog === 'ok' && (await nimbus.inputValue('#dlg-email')) === 'jordan.rivera@example.com', inDialog);
  await nimbus.screenshot({ path: join(shots, '5d-modal-dialog.png') });
  await nimbus.evaluate(() => (document.getElementById('modal')).close());

  p = await fill(nimbus, '#city');
  check('a site that blocks filling gets the value with Copy', /did not accept/.test(p?.text ?? '') && p?.value === 'Dubai' && (await nimbus.inputValue('#city')) === '', p?.text?.split('\n').slice(0, 2).join(' / '));
  await nimbus.screenshot({ path: join(shots, '5c-blocked-copy.png') });

  // 5. Recruiter outreach with a saved template: filled on device, no AI.
  await panel.bringToFront();
  await panel.click('nav [data-tab="templates"]');
  await panel.selectOption('#tpl-purpose', 'connect');
  await panel.fill('#tpl-body', 'Hi {{recruiter.firstName}}, I am a {{me.role}} and saw the {{job.title}} role at {{job.company}}. I have led login and payments work in Kotlin. Open to a short chat this week? Thanks, {{me.firstName}}');
  await panel.click('#tpl-add');
  await panel.waitForTimeout(300);
  const layla = await ctx.newPage();
  await layla.goto(`${BASE}/recruiter-layla.html`);
  p = await fill(layla, '#note');
  check('connection note filled from template', /Hi Layla/.test(p?.value ?? '') && /Acme Mobility/.test(p?.value ?? ''), p?.value);
  check('connection note fits 300 characters', (p?.value?.length ?? 999) <= 300, String(p?.value?.length));
  check('uses the job applied to at the same company', /Senior Android Engineer role at Acme Mobility/.test(p?.value ?? ''), p?.value);
  check('{{me.role}} comes from the parsed resume', /I am a Senior Android Engineer/.test(p?.value ?? ''), p?.value);
  await layla.screenshot({ path: join(shots, '6-recruiter-template.png') });
  await clickInShadow(layla, 'Insert');
  check('note inserted into the box', (await layla.inputValue('#note')).startsWith('Hi Layla'));

  // 6. Privacy log shows only on-device or no-AI work so far.
  await panel.bringToFront();
  await panel.click('nav [data-tab="privacy"]');
  await panel.waitForTimeout(300);
  const logText = await panel.textContent('#log');
  check('privacy log records the template fill', /Fill a saved template/.test(logText ?? ''));
  await panel.screenshot({ path: join(shots, '7-privacy-log.png') });
} catch (e) {
  check('test run', false, e?.message ?? String(e));
} finally {
  await ctx.close();
  server.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
