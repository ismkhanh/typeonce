// Putting text into a field so that the page's own code (React, Angular, Vue) sees it.
// It never submits a form or sends a message.
import type { Editable } from './signals';

function setNative(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function fire(el: Element, ...types: string[]) {
  for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Returns false when the value could not be placed, so the caller can offer Copy instead. */
export function insertValue(el: Editable, value: string): boolean {
  if (el instanceof HTMLSelectElement) {
    const opt = Array.from(el.options).find((o) => norm(o.text) === norm(value)) ?? Array.from(el.options).find((o) => norm(o.text).includes(norm(value)));
    if (!opt) return false;
    el.value = opt.value;
    fire(el, 'input', 'change');
    return true;
  }
  if (el instanceof HTMLInputElement && el.type === 'radio') {
    const scope = el.form ?? document;
    const radios = el.name ? Array.from(scope.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]`)) : [el];
    const hit = radios.find((r) => norm(r.labels?.[0]?.innerText ?? r.value) === norm(value));
    if (!hit) return false;
    hit.click();
    return true;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus();
    setNative(el, value);
    fire(el, 'input', 'change');
    return true;
  }
  // Rich editors such as LinkedIn's message box: replace the content as if typed.
  el.focus();
  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(el);
  sel?.removeAllRanges();
  sel?.addRange(range);
  const ok = document.execCommand('insertText', false, value);
  if (!ok || !el.innerText.includes(value.slice(0, 20))) {
    el.textContent = value;
    fire(el, 'input');
  }
  return true;
}

/** What was in the field before we filled it, so Undo can put it back. */
export type Snapshot = { kind: 'text'; value: string } | { kind: 'select'; value: string } | { kind: 'radio'; checked: HTMLInputElement | null } | { kind: 'rich'; html: string };

export function snapshot(el: Editable): Snapshot {
  if (el instanceof HTMLSelectElement) return { kind: 'select', value: el.value };
  if (el instanceof HTMLInputElement && el.type === 'radio') {
    const scope = el.form ?? document;
    return { kind: 'radio', checked: el.name ? scope.querySelector<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`) : null };
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return { kind: 'text', value: el.value };
  return { kind: 'rich', html: el.innerHTML };
}

export function restore(el: Editable, s: Snapshot) {
  if (s.kind === 'select' && el instanceof HTMLSelectElement) {
    el.value = s.value;
    fire(el, 'input', 'change');
  } else if (s.kind === 'radio' && el instanceof HTMLInputElement) {
    if (s.checked) s.checked.click();
    else {
      const scope = el.form ?? document;
      scope.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]`).forEach((r) => (r.checked = false));
      fire(el, 'change');
    }
  } else if (s.kind === 'text' && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    el.focus();
    setNative(el, s.value);
    fire(el, 'input', 'change');
  } else if (s.kind === 'rich') {
    el.innerHTML = s.html;
    fire(el, 'input');
  }
}

/**
 * Some sites undo text that was not typed by a person. Wait a moment, then check that our
 * value is still there. If not, the caller shows the value with a Copy button.
 */
export async function stuck(el: Editable, value: string, read: (el: Editable) => string): Promise<boolean> {
  await new Promise((r) => setTimeout(r, 120));
  const now = norm(read(el));
  const want = norm(value);
  if (!want) return true;
  if (el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type === 'radio')) return now.length > 0 && (now === want || now.includes(want) || want.includes(now));
  return now === want || now.includes(want.slice(0, 40));
}
