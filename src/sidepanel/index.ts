// Side panel: setup, resume import, the Vault, templates and the privacy log.
import { checkAppCheck, debugToken, downloadNano, isConfigured, nanoAvailability, runTask } from '../engine/ai';
import { Engine } from '../engine/engine';
import { type PdfLink, type TextItem, itemsToText } from '../resume-parser';
import { readPdf, setPdfWorker } from '../resume-parser/pdf';
import { PII_TYPES } from '../resume-parser/pii';
import { keyOf } from '../resume-parser/to-vault';
import { Vault, onVaultChange } from '../shared/storage';
import { fieldHint, fieldName, sectionHint } from '../shared/hints';
import type { Fact, FieldSignals, Template, TemplatePurpose, VaultEntry, VaultSection } from '../shared/types';
import { slugKey, uid } from '../shared/util';

setPdfWorker(chrome.runtime.getURL('pdf.worker.min.mjs'));

const vault = new Vault();
const engine = new Engine(vault);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function setStatus(node: HTMLElement, kind: 'ok' | 'bad' | 'wait', text: string) {
  node.className = `status ${kind}`;
  node.textContent = text;
}

// ---------- Tabs ----------
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('nav [role="tab"]'));
for (const t of tabs) {
  t.onclick = () => {
    for (const other of tabs) {
      const on = other === t;
      other.setAttribute('aria-selected', String(on));
      $(`tab-${other.dataset.tab}`).hidden = !on;
    }
    void render();
  };
}

// ---------- Setup ----------
async function refreshStatus() {
  setStatus($('firebase-status'), isConfigured() ? 'ok' : 'bad', isConfigured() ? 'Firebase AI Logic is set up.' : 'Firebase is not set up. Add typeonce.config.json and rebuild (see README).');
  const token = await debugToken();
  setStatus($('token-status'), token ? 'ok' : 'bad', token ? 'App Check debug token is saved.' : 'App Check debug token is missing. Paste it below.');
  const nano = await nanoAvailability();
  const node = $('nano-status');
  const btn = $<HTMLButtonElement>('nano-download');
  btn.hidden = true;
  switch (nano) {
    case 'available':
      setStatus(node, 'ok', 'Gemini Nano is ready on this laptop. Private tasks run here, free and offline.');
      break;
    case 'downloadable':
      setStatus(node, 'wait', 'Gemini Nano is not downloaded yet. Until then, TypeOnce uses the cloud with masked data.');
      btn.hidden = !isConfigured();
      break;
    case 'downloading':
      setStatus(node, 'wait', 'Gemini Nano is downloading. The cloud answers until it is done.');
      break;
    case 'no-api':
      setStatus(node, 'bad', 'The Prompt API is off. Turn on chrome://flags/#prompt-api-for-gemini-nano-multimodal-input and restart Chrome. The cloud is used meanwhile.');
      break;
    default:
      setStatus(node, 'bad', 'This laptop cannot run Gemini Nano. TypeOnce uses the cloud, with personal details masked.');
  }
}

$('token-save').onclick = async () => {
  const value = $<HTMLInputElement>('token-input').value.trim();
  if (!value) return;
  await vault.updateSettings({ appCheckDebugToken: value });
  // Restart the AI host and this page so both pick up the new token.
  await chrome.runtime.sendMessage({ target: 'background', request: { kind: 'resetAI' } }).catch(() => undefined);
  location.reload();
};

$('nano-download').onclick = async () => {
  const btn = $<HTMLButtonElement>('nano-download');
  btn.disabled = true;
  const bar = el('progress');
  bar.max = 1;
  btn.after(bar);
  try {
    await downloadNano((f) => {
      bar.value = f;
      btn.textContent = `Downloading ${Math.round(f * 100)}%`;
    });
    btn.textContent = 'Download started';
  } catch (e) {
    btn.textContent = 'Download failed';
    $('test-result').textContent = e instanceof Error ? e.message : String(e);
  }
  setTimeout(refreshStatus, 1500);
};

// The cloud only: long answers fall back to Gemini Nano when the cloud fails, and the SDK
// does not say why. This shows the real error.
$('test-cloud').onclick = async () => {
  const out = $('test-result');
  out.textContent = 'Checking App Check\u2026';
  let app = '';
  try {
    app = await checkAppCheck();
  } catch (e) {
    app = `App Check failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  out.textContent = `${app} Asking Gemini in the cloud\u2026`;
  try {
    const r = await runTask('testCloud', 'Reply with exactly one word: ready');
    out.textContent = `${app} Cloud works: ${r.model} replied "${r.text}".`;
  } catch (e) {
    out.textContent = `${app} Cloud failed: ${e instanceof Error ? e.message : String(e)}`;
  }
};

$('test-ai').onclick = async () => {
  const out = $('test-result');
  out.textContent = 'Asking the model…';
  try {
    const r = await runTask('test', 'Reply with exactly one word: ready');
    out.textContent = `Model replied "${r.text}" ${r.inference === 'on_device' ? 'on this laptop (Gemini Nano).' : 'from the cloud (Gemini).'}`;
  } catch (e) {
    out.textContent = `Failed: ${e instanceof Error ? e.message : String(e)}`;
  }
};

// ---------- Shortcut and fill mode ----------
async function refreshShortcut() {
  const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'fill-field');
  $('shortcut-key').textContent = cmd?.shortcut || 'Not set';
  $<HTMLInputElement>('auto-fill').checked = (await vault.settings()).autoFill !== false;
}
// Chrome keeps shortcuts on its own page; extensions cannot change them in code.
$('shortcut-change').onclick = () => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
$('auto-fill').onchange = () => void vault.updateSettings({ autoFill: $<HTMLInputElement>('auto-fill').checked });
window.addEventListener('focus', () => void refreshShortcut());

// ---------- Resume ----------
let pdf: { items: TextItem[]; links: PdfLink[]; text: string } | null = null;

$('resume-file').onchange = async () => {
  const file = $<HTMLInputElement>('resume-file').files?.[0];
  if (!file) return;
  const out = $('resume-result');
  out.textContent = 'Reading the file\u2026';
  try {
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const r = await readPdf(await file.arrayBuffer());
      pdf = { ...r, text: itemsToText(r.items) };
      $<HTMLTextAreaElement>('resume-text').value = pdf.text;
      out.textContent = `Text loaded${r.links.length ? `, plus ${r.links.length} links hidden behind text` : ''}. Check your name, then press Import.`;
    } else {
      pdf = null;
      $<HTMLTextAreaElement>('resume-text').value = (await file.text()).trim();
      out.textContent = 'Text loaded. Check your name, then press Import.';
    }
    const text = $<HTMLTextAreaElement>('resume-text').value;
    $<HTMLInputElement>('resume-name').value = engine.previewName({ text, items: pdf?.items, links: pdf?.links }) ?? '';
  } catch (e) {
    out.textContent = `Could not read the file: ${e instanceof Error ? e.message : String(e)}. Paste the text instead.`;
  }
};

$('resume-text').oninput = () => {
  // Edited by hand: parse the text, not the PDF layout.
  if (pdf && $<HTMLTextAreaElement>('resume-text').value !== pdf.text) pdf = null;
  const name = $<HTMLInputElement>('resume-name');
  if (!name.value) name.value = engine.previewName({ text: $<HTMLTextAreaElement>('resume-text').value }) ?? '';
};

$('resume-import').onclick = async () => {
  const btn = $<HTMLButtonElement>('resume-import');
  const out = $('resume-result');
  btn.disabled = true;
  out.textContent = 'Reading sections, jobs and links\u2026';
  try {
    const r = await engine.importResume({
      text: $<HTMLTextAreaElement>('resume-text').value,
      items: pdf?.items,
      links: pdf?.links,
      name: $<HTMLInputElement>('resume-name').value,
      onProgress: (m) => (out.textContent = m),
    });
    const ai = r.aiChecked ? ` ${r.aiChecked} unclear lines were checked by ${r.inference === 'on_device' ? 'Gemini Nano on this laptop' : 'Gemini in the cloud, with placeholders'}.` : ' Everything was read by rules, no AI needed.';
    out.textContent = `Saved ${r.entries} entries in ${r.sections} sections, including ${r.jobs} jobs. ${r.privateValues} private values will be hidden from every AI.${ai}${r.warnings.length ? ' ' + r.warnings.join(' ') : ''} Open the Vault tab to check.`;
  } catch (e) {
    out.textContent = `Import failed: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    btn.disabled = false;
  }
};

// ---------- Sections ----------
// Each section is a card with a "Use when" line. Each entry shows a readable summary
// (title, company, dates, bullets) and, folded under it, the editable fields with their
// keys, their own "Use when" line, and what every AI sees instead of private values.

const KIND_STYLE: Record<string, [string, string]> = {
  basics: ['P', '#1a73e8'],
  links: ['L', '#0b8043'],
  work: ['W', '#c5221f'],
  education: ['E', '#7b1fa2'],
  projects: ['Pr', '#e37400'],
  skills: ['S', '#00796b'],
  certificates: ['C', '#5f6368'],
  awards: ['A', '#b06000'],
  languages: ['La', '#3949ab'],
  volunteer: ['V', '#ad1457'],
};

/** UI state that should survive a re-render. */
const openState = new Map<string, boolean>();
let vaultQuery = '';
let privacyMap: { token: string; norm: string }[] = [];

const normPrivate = (v: string) => v.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '').trim();

/** Placeholders an AI would see instead of this value: longest first, no parts of a bigger match. */
function tokensIn(value: string): string[] {
  const v = normPrivate(value);
  const picked: { token: string; norm: string }[] = [];
  for (const p of [...privacyMap].sort((a, b) => b.norm.length - a.norm.length)) {
    if (p.norm.length <= 3 || !v.includes(p.norm)) continue;
    if (picked.some((q) => q.norm.includes(p.norm))) continue;
    picked.push(p);
  }
  return picked.map((p) => p.token);
}

async function saveSection(section: VaultSection) {
  const all = await vault.sections();
  const i = all.findIndex((x) => x.id === section.id);
  if (i >= 0) all[i] = section;
  else all.push(section);
  await vault.saveSections(all);
}

function hintEditor(current: string, placeholder: string, onSave: (v: string) => void): HTMLElement {
  const wrap = el('div', 'usewhen');
  wrap.append(el('span', 'uw', 'Use when'));
  const input = el('textarea', 'uw-text');
  input.value = current.replace(/^Use when /, '');
  input.rows = 1;
  input.placeholder = placeholder;
  input.title = 'Edit to teach TypeOnce when to use this. Gemini Nano reads this line, never the value.';
  input.setAttribute('aria-label', 'Use when');
  // Grow with the text, so the whole line is always readable.
  const fit = () => {
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  };
  input.oninput = fit;
  requestAnimationFrame(fit);
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    }
  };
  input.onchange = () => onSave(input.value.trim() ? `Use when ${input.value.trim().replace(/^(use when|use for)\s+/i, '')}` : '');
  wrap.append(input);
  return wrap;
}

function matches(...texts: (string | undefined)[]): boolean {
  if (!vaultQuery) return true;
  const hay = texts.filter(Boolean).join(' ').toLowerCase();
  return vaultQuery.split(/\s+/).every((w) => hay.includes(w));
}

function fieldRow(section: VaultSection, entry: VaultEntry, index: number): HTMLElement {
  const f = entry.fields[index];
  const row = el('div', 'frow');
  const top = el('div', 'f-top');
  top.append(el('span', 'f-label', f.label));
  const tokens = f.key.endsWith('_placeholder') ? [] : tokensIn(f.value);
  if (f.sensitive) top.append(el('span', 'chip private', 'Private: never sent to any AI'));
  else if (tokens.length) {
    const chip = el('span', 'chip private', `AI sees ${tokens.slice(0, 2).join(' ')}${tokens.length > 2 ? ` +${tokens.length - 2}` : ''}`);
    chip.title = 'Code swaps this value for the placeholder before Gemini Nano or the cloud sees anything, and puts it back on this laptop.';
    top.append(chip);
  }
  top.append(el('code', 'f-key', f.key));
  const del = el('button', 'x', '×');
  del.setAttribute('aria-label', `Delete ${f.label}`);
  del.onclick = async () => {
    entry.fields.splice(index, 1);
    await saveSection(section);
  };
  top.append(del);
  const long = f.value.length > 60 || f.value.includes('\n');
  const input = long ? el('textarea', 'f-value') : el('input', 'f-value');
  if (input instanceof HTMLTextAreaElement) input.rows = Math.min(10, f.value.split('\n').length + 1);
  input.value = f.value;
  input.setAttribute('aria-label', `${entry.title} ${f.label}`);
  input.onchange = async () => {
    f.value = input.value;
    await saveSection(section);
  };
  row.append(top, input);
  if (!f.key.endsWith('_placeholder')) {
    row.append(
      hintEditor(fieldHint(section, entry, f), 'a form asks for…', async (v) => {
        f.hint = v || undefined;
        await saveSection(section);
      }),
    );
  }
  return row;
}

function entrySummary(section: VaultSection, entry: VaultEntry): HTMLElement {
  const get = (name: string) => entry.fields.find((f) => fieldName(entry, f) === name)?.value;
  const head = el('div', 'e-head');
  const kind = section.kind;
  let title = entry.title;
  let sub = '';
  let dates = '';
  if (kind === 'work' || kind === 'volunteer') {
    title = get('position') ?? get('role') ?? entry.title;
    sub = [get('company') ?? get('organization'), get('location')].filter(Boolean).join(' · ');
  } else if (kind === 'education') {
    title = [get('degree'), get('field')].filter(Boolean).join(', ') || entry.title;
    sub = get('institution') ?? '';
  } else if (kind === 'links') {
    title = get('label') ?? entry.title;
    sub = get('url') ?? '';
  }
  const start = get('start_date');
  const end = get('end_date');
  if (start || end) dates = [start, end].filter(Boolean).join(' – ');
  const left = el('div', 'e-main');
  left.append(el('div', 'e-title', title));
  if (sub) left.append(el('div', 'e-sub', sub));
  head.append(left);
  if (dates) head.append(el('div', 'e-dates', dates));
  if (kind === 'links') {
    const tok = get('placeholder');
    if (tok) head.append(el('span', 'chip private', `AI sees ${tok}`));
  }
  return head;
}

function entryBlock(section: VaultSection, entry: VaultEntry, single: boolean): HTMLElement {
  const box = el('div', 'entry');
  const entryMatch = matches(section.title, entry.title);
  const visible = entry.fields.map((f, i) => [f, i] as const).filter(([f]) => entryMatch || matches(f.label, f.value, f.key, fieldHint(section, entry, f)));
  if (!visible.length) return box;
  if (!single) box.append(entrySummary(section, entry));
  const bullets = entry.fields.find((f) => /_(bullets|courses)$/.test(f.key))?.value;
  if (!single && bullets && !vaultQuery) {
    const lines = bullets.split('\n').map((l) => l.replace(/^[•\-]\s*/, '')).filter(Boolean);
    const ul = el('ul', 'bullets');
    lines.slice(0, 3).forEach((l) => ul.append(el('li', undefined, l)));
    box.append(ul);
    if (lines.length > 3) box.append(el('div', 'more', `+${lines.length - 3} more in the fields below`));
  }
  const openKey = `e:${entry.id}`;
  const det = single ? el('div', 'fields') : el('details', 'fields');
  if (det instanceof HTMLDetailsElement) {
    det.open = !!vaultQuery || (openState.get(openKey) ?? false);
    det.ontoggle = () => {
      if (!vaultQuery) openState.set(openKey, det.open);
    };
  }
  const sum = el('summary');
  sum.append(document.createTextNode(`${entry.fields.length} fields`), el('span', 'meta', ` · key ${entry.key}${entry.note ? ` · ${entry.note}` : ''}`));
  if (!single) det.append(sum);
  visible.forEach(([, i]) => det.append(fieldRow(section, entry, i)));
  if (!vaultQuery) {
    const add = el('div', 'addfield');
    const label = el('input');
    label.placeholder = 'New field, e.g. Team size';
    const value = el('input');
    value.placeholder = 'Value';
    const btn = el('button', undefined, 'Add');
    btn.onclick = async () => {
      if (!label.value.trim() || !value.value.trim()) return;
      let key = `${entry.key}_${keyOf(label.value, 'field')}`;
      for (let n = 2; entry.fields.some((f) => f.key === key); n++) key = `${entry.key}_${keyOf(label.value, 'field')}_${n}`;
      entry.fields.push({ key, label: label.value.trim(), value: value.value.trim() });
      openState.set(openKey, true);
      await saveSection(section);
    };
    add.append(label, value, btn);
    const preview = el('div', 'meta keyprev');
    label.oninput = () => (preview.textContent = label.value.trim() ? `Key: ${entry.key}_${keyOf(label.value, 'field')}` : '');
    det.append(add, preview);
  }
  box.append(det);
  if (!single) {
    const del = el('button', 'x e-del', '×');
    del.setAttribute('aria-label', `Delete ${entry.title}`);
    del.title = 'Delete this entry';
    del.onclick = async () => {
      section.entries = section.entries.filter((e) => e.id !== entry.id);
      await saveSection(section);
    };
    box.append(del);
  }
  return box;
}

function sectionBlock(section: VaultSection, allKeys: Set<string>): HTMLElement | null {
  const single = ['basics', 'skills'].includes(section.kind) || (section.entries.length === 1 && !['work', 'education', 'projects', 'volunteer'].includes(section.kind));
  const entries = section.entries.map((e) => entryBlock(section, e, single)).filter((b) => b.childElementCount);
  if (vaultQuery && !entries.length && !matches(section.title, sectionHint(section))) return null;
  const box = el('details', 'sec');
  const openKey = `s:${section.id}`;
  box.open = !!vaultQuery || (openState.get(openKey) ?? true);
  box.ontoggle = () => {
    if (!vaultQuery) openState.set(openKey, box.open);
  };
  const sum = el('summary');
  const [letter, color] = KIND_STYLE[section.kind] ?? [section.title.slice(0, 1).toUpperCase(), '#5f6368'];
  const ico = el('span', 'ico', letter);
  ico.style.background = color;
  const n = section.entries.length;
  const [one, many] = section.kind === 'work' ? ['job', 'jobs'] : section.kind === 'links' ? ['link', 'links'] : ['entry', 'entries'];
  const count = single ? `${section.entries[0]?.fields.length ?? 0} fields` : `${n} ${n === 1 ? one : many}`;
  sum.append(ico, el('span', 'sec-title', section.title), el('span', 'count', count));
  box.append(sum);
  box.append(
    hintEditor(sectionHint(section), 'a form asks about…', async (v) => {
      section.hint = v || undefined;
      await saveSection(section);
    }),
  );
  box.append(...entries);
  if (!vaultQuery) {
    const foot = el('div', 'sec-foot');
    const name = el('input');
    name.placeholder = section.kind === 'work' ? 'Add a job: company name' : section.kind === 'projects' ? 'Add a project: name' : 'Add an entry: name';
    const btn = el('button', undefined, 'Add');
    btn.onclick = async () => {
      if (!name.value.trim()) return;
      let key = keyOf(name.value, 'entry');
      for (let i = 2; allKeys.has(key); i++) key = `${keyOf(name.value, 'entry')}_${i}`;
      const first = section.kind === 'work' ? 'company' : section.kind === 'projects' ? 'name' : 'name';
      const id = uid();
      openState.set(`e:${id}`, true);
      section.entries.push({ id, key, title: name.value.trim(), fields: [{ key: `${key}_${first}`, label: first === 'company' ? 'Company' : 'Name', value: name.value.trim() }] });
      await saveSection(section);
    };
    const src = el('span', 'pill', section.source === 'resume' ? 'From resume' : 'Added by you');
    const del = el('button', 'linkish', 'Delete section');
    del.onclick = async () => {
      await vault.saveSections((await vault.sections()).filter((x) => x.id !== section.id));
    };
    foot.append(name, btn);
    const meta = el('div', 'sec-meta');
    meta.append(src, del);
    box.append(foot, meta);
  }
  return box;
}

$('add-section').onclick = async () => {
  const title = $<HTMLInputElement>('new-section-title').value.trim();
  if (!title) return;
  const hint = $<HTMLInputElement>('new-section-hint').value.trim();
  await saveSection({ id: uid(), kind: 'custom', title, source: 'user', entries: [], hint: hint ? `Use when ${hint.replace(/^(use when|use for)\s+/i, '')}` : undefined });
  $<HTMLInputElement>('new-section-title').value = '';
  $<HTMLInputElement>('new-section-hint').value = '';
};

$('vault-search').oninput = () => {
  vaultQuery = $<HTMLInputElement>('vault-search').value.trim().toLowerCase();
  void renderSections();
};

// "Try a form question": runs the same engine the page uses, on a pretend field.
$('ask-go').onclick = async () => {
  const q = $<HTMLInputElement>('ask-input').value.trim();
  const out = $('ask-result');
  if (!q) return;
  out.replaceChildren(el('p', 'hint', 'Looking…'));
  const signals: FieldSignals = { label: q, placeholder: '', name: '', id: '', autocomplete: '', ariaLabel: '', inputType: 'text', tag: q.length > 60 || /describe|tell us|why /i.test(q) ? 'textarea' : 'input', options: [], nearbyText: '', site: 'side panel', isMessageComposer: false };
  try {
    const s = await engine.suggest(signals, { url: 'about:side-panel', pageTitle: 'Try a form question' });
    const card = el('div', 'answer');
    const top = el('div', 'f-top');
    const badge = s.inference === 'on_device' ? ['on_device', 'Gemini Nano, on this laptop'] : s.inference === 'in_cloud' ? ['in_cloud', 'Gemini in the cloud, masked'] : ['', 'No AI needed'];
    top.append(el('span', `pill ${badge[0]}`, badge[1]));
    if (s.tier) top.append(el('span', 'meta', `tier ${s.tier}`));
    card.append(top);
    if (s.status === 'choose') card.append(el('p', undefined, s.sourceLabel ?? ''), ...(s.choices ?? []).map((c) => el('div', 'e-sub', `• ${c.label}`)));
    else if (s.value) card.append(el('pre', undefined, s.value), el('p', 'hint', s.sourceLabel ?? ''));
    else card.append(el('p', undefined, s.message ?? 'Nothing found.'));
    out.replaceChildren(card);
  } catch (e) {
    out.replaceChildren(el('p', 'hint', `Failed: ${e instanceof Error ? e.message : String(e)}`));
  }
};
$('ask-input').onkeydown = (e) => {
  if ((e as KeyboardEvent).key === 'Enter') $('ask-go').click();
};

async function renderSections() {
  const sections = await vault.sections();
  privacyMap = (await vault.registry()).map((r) => ({ token: r.token, norm: normPrivate(r.value) }));
  const allKeys = new Set(sections.flatMap((x) => x.entries.map((e) => e.key)));
  const blocks = sections.map((x) => sectionBlock(x, allKeys)).filter((b): b is HTMLElement => !!b);
  const fields = sections.reduce((n, x) => n + x.entries.reduce((m, e) => m + e.fields.length, 0), 0);
  $('vault-stats').textContent = sections.length ? `${fields} fields in ${sections.length} sections · ${privacyMap.length} private values hidden from every AI` : '';
  $('sections').replaceChildren(...(blocks.length ? blocks : [el('p', 'empty', vaultQuery ? `Nothing matches "${vaultQuery}".` : 'No sections yet. Import your resume on the Setup tab.')]));
}

// ---------- Vault ----------
function factRow(f: Fact): HTMLElement {
  const row = el('div', 'fact');
  const top = el('div', 'top');
  top.append(el('span', 'name', f.label));
  if (f.sensitive) top.append(el('span', 'pill sensitive', 'Sensitive'));
  top.append(el('span', 'pill', f.source === 'resume' ? 'From resume' : 'You saved'));
  const del = el('button', 'x', '×');
  del.title = 'Delete';
  del.setAttribute('aria-label', `Delete ${f.label}`);
  del.onclick = async () => {
    await vault.deleteFact(f.id);
    void render();
  };
  top.append(del);
  const value = f.kind === 'answer' || f.value.length > 80 ? el('textarea', 'value') : el('input', 'value');
  value.value = f.value;
  value.setAttribute('aria-label', `${f.label} value`);
  value.onchange = async () => {
    await vault.upsertFact({ ...f, value: value.value, aliases: [] });
  };
  const meta = el('div', 'meta', f.aliases.length ? `Also found as: ${f.aliases.slice(0, 5).join(', ')}` : f.key);
  const sens = el('label', 'check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = f.sensitive;
  box.onchange = async () => {
    await vault.upsertFact({ ...f, sensitive: box.checked, aliases: [] });
    void render();
  };
  sens.append(box, document.createTextNode('Sensitive'));
  row.append(top, value, meta, sens);
  return row;
}

$('add-fact').onclick = async () => {
  const label = $<HTMLInputElement>('new-label').value.trim();
  const value = $<HTMLInputElement>('new-value').value.trim();
  if (!label || !value) return;
  await vault.upsertFact({ key: slugKey(label), label, value, aliases: [label.toLowerCase()], kind: value.length > 200 ? 'answer' : 'fact', sensitive: $<HTMLInputElement>('new-sensitive').checked, source: 'user' });
  $<HTMLInputElement>('new-label').value = '';
  $<HTMLInputElement>('new-value').value = '';
  void render();
};

// ---------- Templates ----------
const PURPOSE: Record<TemplatePurpose, string> = { connect: 'Connection note', inmail: 'Recruiter message', followup: 'Follow-up', referral: 'Referral ask' };

function templateRow(t: Template): HTMLElement {
  const row = el('div', 'tpl');
  const top = el('div', 'top');
  top.append(el('span', 'name', t.title), el('span', 'pill', PURPOSE[t.purpose]), el('span', 'meta', `used ${t.usedCount}x`));
  const del = el('button', 'x', '×');
  del.setAttribute('aria-label', `Delete ${t.title}`);
  del.onclick = async () => {
    await vault.deleteTemplate(t.id);
    void render();
  };
  top.append(del);
  const body = el('textarea');
  body.rows = 5;
  body.value = t.body;
  body.onchange = async () => {
    await vault.saveTemplate({ ...t, body: body.value });
  };
  row.append(top, body);
  return row;
}

$('tpl-add').onclick = async () => {
  const body = $<HTMLTextAreaElement>('tpl-body').value.trim();
  if (!body) return;
  const purpose = $<HTMLSelectElement>('tpl-purpose').value as TemplatePurpose;
  await vault.saveTemplate({ purpose, title: PURPOSE[purpose], body, maxChars: purpose === 'connect' ? 300 : undefined });
  $<HTMLTextAreaElement>('tpl-body').value = '';
  void render();
};

// ---------- Privacy ----------
$('export').onclick = async () => {
  const blob = new Blob([JSON.stringify(await vault.exportAll(), null, 2)], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'typeonce-vault.json';
  a.click();
  URL.revokeObjectURL(a.href);
};

let deleteArmed = false;
$('delete-all').onclick = async () => {
  const btn = $<HTMLButtonElement>('delete-all');
  if (!deleteArmed) {
    deleteArmed = true;
    btn.textContent = 'Click again to delete everything';
    setTimeout(() => {
      deleteArmed = false;
      btn.textContent = 'Delete everything';
    }, 4000);
    return;
  }
  await vault.deleteAll();
  deleteArmed = false;
  btn.textContent = 'Deleted';
  void render();
};

// ---------- Render ----------
async function render() {
  await renderSections();

  const piiTable = el('table', 'pii');
  for (const t of PII_TYPES) {
    const tr = el('tr');
    const code = el('code', undefined, t.token);
    const td = el('td');
    td.append(code);
    tr.append(el('td', undefined, t.kind), td);
    piiTable.append(tr);
  }
  $('pii-types').replaceChildren(piiTable);
  const reg = await vault.registry();
  const regTable = el('table', 'pii');
  for (const r of reg) {
    const tr = el('tr');
    const td = el('td');
    td.append(el('code', undefined, r.token));
    tr.append(td, el('td', undefined, r.label ? `${r.label}: ${r.value}` : r.value));
    regTable.append(tr);
  }
  $('registry').replaceChildren(reg.length ? regTable : el('p', 'empty', 'Import a resume to see them.'));

  const facts = await vault.facts();
  const fWrap = $('facts');
  fWrap.replaceChildren(...(facts.length ? facts.sort((a, b) => a.label.localeCompare(b.label)).map(factRow) : [el('p', 'empty', 'No facts yet. Import your resume on the Setup tab.')]));

  const templates = await vault.templates();
  $('templates').replaceChildren(...(templates.length ? templates.map(templateRow) : [el('p', 'empty', 'No templates yet. Write a first recruiter message and press "Save as template".')]));

  const log = await vault.log();
  $('log').replaceChildren(
    ...(log.length
      ? log.slice(0, 50).map((e) => {
          const row = el('div', 'log');
          const top = el('div', 'top');
          top.append(el('span', 'name', e.task), el('span', `pill ${e.inference}`, e.inference === 'on_device' ? 'On this laptop' : e.inference === 'in_cloud' ? 'Cloud' : 'No AI'));
          row.append(top, el('div', 'meta', `${new Date(e.at).toLocaleTimeString()} · ${e.site} · ${e.maskedCount} details hidden`));
          if (e.maskedPreview) {
            const d = el('details');
            d.append(el('summary', undefined, 'Exactly what was sent'), el('pre', undefined, e.maskedPreview));
            row.append(d);
          }
          return row;
        })
      : [el('p', 'empty', 'No AI calls yet.')]),
  );
}

onVaultChange(() => void render());
void refreshStatus();
void refreshShortcut();
void render();
