// Reading a form field: what it is, what it asks, and what options it has.
import type { FieldSignals, FieldTag } from '../shared/types';

const TEXT_TYPES = new Set(['text', 'email', 'tel', 'url', 'number', 'search', '']);

export type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;

export function editableOf(el: Element | null): Editable | null {
  if (!el) return null;
  if (el instanceof HTMLInputElement) {
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (TEXT_TYPES.has(t) || t === 'radio' || t === 'date' || t === 'month') return el;
    return null; // never passwords, files, hidden fields or checkboxes
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el;
  if (el instanceof HTMLElement && el.isContentEditable) {
    // Use the editable root, not a <p> inside it.
    let root: HTMLElement = el;
    while (root.parentElement?.isContentEditable) root = root.parentElement;
    return root;
  }
  return null;
}

export function tagOf(el: Editable): FieldTag {
  if (el instanceof HTMLInputElement) return el.type === 'radio' ? 'radio' : 'input';
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLSelectElement) return 'select';
  return 'contenteditable';
}

function text(el: Element | null | undefined): string {
  return ((el as HTMLElement | null)?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The question a field asks, found the way a screen reader would. */
export function labelOf(el: Editable): string {
  const byId = (ids: string) =>
    ids
      .split(/\s+/)
      .map((id) => text(document.getElementById(id)))
      .filter(Boolean)
      .join(' ');

  if (el instanceof HTMLInputElement && el.type === 'radio') {
    const group = el.closest('fieldset, [role="radiogroup"]');
    const legend = group?.querySelector('legend');
    if (legend) return text(legend);
    const labelled = group?.getAttribute('aria-labelledby');
    if (labelled) return byId(labelled);
    if (group?.getAttribute('aria-label')) return group.getAttribute('aria-label')!;
    const prev = group?.previousElementSibling;
    if (prev) return text(prev);
  }
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const t = byId(labelledBy);
    if (t) return t;
  }
  const labels = (el as HTMLInputElement).labels;
  if (labels && labels.length) {
    const t = text(labels[0]);
    if (t) return t;
  }
  const wrapping = el.closest('label');
  if (wrapping) {
    const t = text(wrapping);
    if (t) return t;
  }
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  // A label-like element just before the field, or before its wrapper.
  let node: Element | null = el;
  for (let depth = 0; depth < 3 && node; depth++) {
    let prev = node.previousElementSibling;
    while (prev && !text(prev)) prev = prev.previousElementSibling;
    if (prev && text(prev).length < 200) return text(prev);
    node = node.parentElement;
  }
  return el.getAttribute('title') || '';
}

function optionsOf(el: Editable): string[] {
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options)
      .filter((o) => o.value !== '' && !/^(select|choose|--)/i.test(o.text.trim()))
      .map((o) => o.text.trim());
  }
  if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
    const scope = el.form ?? document;
    return Array.from(scope.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]`)).map(
      (r) => text(r.labels?.[0]) || r.value,
    );
  }
  return [];
}

function nearbyTextOf(el: Editable): string {
  let node: HTMLElement | null = el.parentElement;
  for (let depth = 0; depth < 4 && node; depth++) {
    const t = text(node);
    if (t.length > 30) return t.slice(0, 400);
    node = node.parentElement;
  }
  return '';
}

export function isMessageComposer(el: Editable, label: string): boolean {
  if (el.closest('[data-typeonce-composer]')) return true;
  const host = location.hostname;
  if (/(^|\.)linkedin\.com$/.test(host)) {
    if (el.isContentEditable && el.closest('[class*="msg-form"], [class*="msg-overlay"], [class*="message"]')) return true;
    if (el instanceof HTMLTextAreaElement && (el.id === 'custom-message' || el.name === 'message' || /note|invitation|message/i.test(label))) return true;
  }
  return false;
}

export function signalsFor(el: Editable): FieldSignals {
  const label = labelOf(el);
  const input = el as HTMLInputElement;
  const max = Number(el.getAttribute('maxlength') || 0);
  return {
    label,
    placeholder: el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder') || '',
    name: el.getAttribute('name') || '',
    id: el.id || '',
    autocomplete: el.getAttribute('autocomplete') || '',
    ariaLabel: el.getAttribute('aria-label') || '',
    inputType: el instanceof HTMLInputElement ? (input.getAttribute('type') || 'text').toLowerCase() : '',
    tag: tagOf(el),
    options: optionsOf(el),
    maxLength: max > 0 ? max : undefined,
    nearbyText: nearbyTextOf(el),
    site: location.hostname,
    isMessageComposer: isMessageComposer(el, label),
  };
}

/** What the user has typed or chosen in the field right now. */
export function currentValue(el: Editable): string {
  if (el instanceof HTMLSelectElement) return el.selectedIndex >= 0 ? el.options[el.selectedIndex].text.trim() : '';
  if (el instanceof HTMLInputElement && el.type === 'radio') {
    const scope = el.form ?? document;
    const checked = el.name ? scope.querySelector<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`) : null;
    return checked ? text(checked.labels?.[0]) || checked.value : '';
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim();
  return text(el);
}
