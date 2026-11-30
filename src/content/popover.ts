// The small card next to a field. It lives in a Shadow DOM so page styles cannot break it.
import type { Suggestion } from '../shared/types';

const CSS = `
:host { all: initial; }
.card { position: fixed; z-index: 2147483647; width: 360px; max-width: calc(100vw - 16px);
  background: #fff; color: #1f1f1f; border: 1px solid #d7d7d7; border-radius: 12px;
  box-shadow: 0 8px 28px rgba(0,0,0,.18); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
.head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; }
.brand { font-weight: 600; }
.badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #eee; color: #444; }
.badge.on_device { background: #e6f4ea; color: #137333; }
.badge.in_cloud { background: #e8f0fe; color: #174ea6; }
.x { margin-left: auto; border: 0; background: none; font-size: 18px; line-height: 1; cursor: pointer; color: #666; }
.body { padding: 0 12px 12px; }
textarea { width: 100%; box-sizing: border-box; min-height: 38px; resize: vertical; font: inherit;
  border: 1px solid #d0d0d0; border-radius: 8px; padding: 8px; color: inherit; background: #fafafa; }
.src { color: #5f6368; font-size: 12px; margin: 6px 0 0; }
.warn { background: #fef7e0; color: #7a4f01; border-radius: 8px; padding: 6px 8px; margin-bottom: 8px; font-size: 12px; }
.msg { margin: 4px 0 0; }
.row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.choices { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; max-height: 240px; overflow: auto; }
button.choice { text-align: left; }
button.b { border: 1px solid #c7c7c7; background: #fff; border-radius: 8px; padding: 6px 12px; cursor: pointer; font: inherit; }
button.p { background: #1a73e8; border-color: #1a73e8; color: #fff; }
details { margin-top: 8px; font-size: 12px; }
summary { cursor: pointer; color: #174ea6; }
pre { white-space: pre-wrap; max-height: 180px; overflow: auto; background: #f4f6f8; padding: 8px; border-radius: 8px; font: 11px/1.4 ui-monospace, Menlo, monospace; }
.spin { display: inline-block; width: 12px; height: 12px; border: 2px solid #c7c7c7; border-top-color: #1a73e8; border-radius: 50%; animation: s 0.8s linear infinite; vertical-align: -2px; margin-right: 6px; }
@keyframes s { to { transform: rotate(360deg); } }
.chip { position: fixed; z-index: 2147483647; background: #1a73e8; color: #fff; border: 0; border-radius: 999px;
  padding: 6px 14px; font: 600 13px/1.3 system-ui, sans-serif; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.2); }
.card.filled { width: 320px; border-color: #b7dfc3; }
.ok { width: 18px; height: 18px; border-radius: 50%; background: #137333; color: #fff; display: inline-grid; place-items: center; font-size: 11px; }
.val { margin: 0; padding: 6px 8px; background: #f6f8f6; border-radius: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #3c4043; }
.row.tight { margin-top: 8px; }
.kbd { font: 11px ui-monospace, Menlo, monospace; border: 1px solid #c7c7c7; border-bottom-width: 2px; border-radius: 4px; padding: 0 4px; }
.toast { position: fixed; z-index: 2147483647; bottom: 20px; left: 50%; transform: translateX(-50%);
  background: #202124; color: #fff; padding: 8px 14px; border-radius: 8px; font: 13px/1.4 system-ui, sans-serif; max-width: 80vw; }
`;

const BADGE: Record<string, string> = { on_device: 'On this laptop', in_cloud: 'Cloud, masked', none: 'No AI needed' };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let host: HTMLElement | null = null;
let root: ShadowRoot | null = null;

/**
 * Where the card must live to be seen and clicked. Sites like LinkedIn open forms in a modal
 * <dialog>: Chrome draws it on the top layer, above every z-index, and makes the rest of the
 * page inert. So inside an open dialog or popover, the card goes into that element.
 */
function layerFor(anchor?: Element | null): Element {
  if (!anchor) return host?.parentElement ?? document.documentElement;
  const dialog = anchor.closest('dialog[open]');
  if (dialog) return dialog;
  try {
    const pop = anchor.closest(':popover-open');
    if (pop) return pop;
  } catch {
    // :popover-open is not supported: fall through.
  }
  return document.documentElement;
}

function shadow(anchor?: Element | null): ShadowRoot {
  const parent = layerFor(anchor);
  if (root && host?.isConnected) {
    if (host.parentElement !== parent) parent.append(host);
    return root;
  }
  host = document.createElement('typeonce-ui');
  root = host.attachShadow({ mode: 'open' });
  const style = el('style');
  style.textContent = CSS;
  root.append(style);
  parent.append(host);
  return root;
}

/** Inside a dialog with a transform, "fixed" is measured from the dialog. Shift back to the screen. */
function pin(node: HTMLElement, left: number, top: number) {
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  const r = node.getBoundingClientRect();
  const dx = r.left - left;
  const dy = r.top - top;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
    node.style.left = `${left - dx}px`;
    node.style.top = `${top - dy}px`;
  }
}

/**
 * Above the field when there is room: Chrome's own autofill list opens below the field and is
 * drawn over every page, so a card below would be hidden by it. Below only if there is no room.
 */
function place(card: HTMLElement, anchor: Element) {
  const r = anchor.getBoundingClientRect();
  const width = Math.min(card.classList.contains('filled') ? 320 : 360, window.innerWidth - 16);
  const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
  card.style.left = `${left}px`;
  card.style.top = `${r.bottom + 8}px`;
  card.style.visibility = 'hidden';
  requestAnimationFrame(() => {
    const h = card.getBoundingClientRect().height;
    const above = r.top - h - 8;
    let top = r.bottom + 8;
    if (above >= 8) top = above;
    else if (r.bottom + 8 + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    pin(card, left, top);
    card.style.visibility = 'visible';
  });
}

export function closePopover() {
  root?.querySelector('.card')?.remove();
}

function frame(anchor: Element, inference?: string, extraClass?: string): { card: HTMLElement; body: HTMLElement } {
  closePopover();
  const r = shadow(anchor);
  const card = el('div', extraClass ? `card ${extraClass}` : 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'TypeOnce suggestion');
  const head = el('div', 'head');
  head.append(el('span', 'brand', 'TypeOnce'));
  if (inference) head.append(el('span', `badge ${inference}`, BADGE[inference] ?? inference));
  const x = el('button', 'x', '×');
  x.setAttribute('aria-label', 'Close');
  x.onclick = closePopover;
  head.append(x);
  const body = el('div', 'body');
  card.append(head, body);
  r.append(card);
  place(card, anchor);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
  });
  return { card, body };
}

export function showLoading(anchor: Element, text: string) {
  const { body } = frame(anchor);
  const p = el('p', 'msg');
  p.append(el('span', 'spin'), document.createTextNode(text));
  body.append(p);
}

export function showMessage(anchor: Element, text: string) {
  const { body } = frame(anchor);
  body.append(el('p', 'msg', text));
}

export interface PopoverHandlers {
  onInsert(value: string): boolean;
  onSaveTemplate?(value: string): void;
  /** Ask the cloud to write a tailored answer instead of picking a saved entry. */
  onWrite?(): void;
  /** A choice was picked from a list. If not set, the value is shown with Insert. */
  onPick?(value: string, label: string): void;
}

export interface ShowOptions {
  /** The site did not keep the inserted text: lead with Copy. */
  blocked?: boolean;
}

export function showSuggestion(anchor: Element, s: Suggestion, h: PopoverHandlers, opts: ShowOptions = {}) {
  const { body } = frame(anchor, s.status === 'empty' ? undefined : s.inference);
  if (s.status === 'choose' && s.choices?.length) {
    if (s.sourceLabel) body.append(el('p', 'src', s.sourceLabel));
    const list = el('div', 'choices');
    for (const c of s.choices) {
      const b = el('button', 'b choice', c.label);
      b.onclick = () => (h.onPick ? h.onPick(c.value, c.label) : showSuggestion(anchor, { status: 'found', value: c.value, sourceLabel: `From your Vault: ${c.label}`, inference: 'none' }, h));
      list.append(b);
    }
    body.append(list);
    if (h.onWrite) {
      const w = el('button', 'b p', 'Write a tailored answer instead');
      w.onclick = () => h.onWrite!();
      const row = el('div', 'row');
      row.append(w);
      body.append(row);
    }
    return;
  }
  if (s.status === 'empty' || s.status === 'error' || !s.value) {
    body.append(el('p', 'msg', s.message ?? 'Nothing to suggest here.'));
    return;
  }
  if (s.check) body.append(el('div', 'warn', s.check));
  if (opts.blocked) body.append(el('div', 'warn', 'This site did not accept the text. Press Copy, then paste it into the field (Ctrl+V or \u2318V).'));
  if (s.sensitive) body.append(el('div', 'warn', 'Sensitive answer. Check it before you insert.'));
  const ta = el('textarea');
  ta.value = s.value;
  ta.rows = Math.min(10, Math.max(1, Math.ceil(s.value.length / 46)));
  ta.setAttribute('aria-label', 'Suggested value');
  body.append(ta);
  if (s.sourceLabel) body.append(el('p', 'src', s.sourceLabel));
  if (s.maskedPreview) {
    const d = el('details');
    d.append(el('summary', undefined, s.inference === 'in_cloud' ? 'What the cloud saw' : 'What the model saw (it stayed on this laptop)'), el('pre', undefined, s.maskedPreview));
    body.append(d);
  }
  const row = el('div', 'row');
  const insert = el('button', 'b p', 'Insert');
  insert.onclick = () => {
    if (h.onInsert(ta.value)) closePopover();
    else insert.textContent = 'Could not insert. Use Copy';
  };
  const copy = el('button', 'b', 'Copy');
  copy.onclick = async () => {
    await navigator.clipboard.writeText(ta.value);
    copy.textContent = 'Copied';
  };
  if (opts.blocked) {
    copy.className = 'b p';
    insert.className = 'b';
    insert.textContent = 'Try again';
    row.append(copy, insert);
  } else row.append(insert, copy);
  if (s.offerTemplateSave && h.onSaveTemplate) {
    const save = el('button', 'b', 'Save as template');
    save.title = "Saves a generic copy: the recruiter's name, company and the role become placeholders.";
    save.onclick = () => {
      h.onSaveTemplate!(ta.value);
      save.disabled = true;
      save.textContent = 'Saving…';
    };
    row.append(save);
  }
  body.append(row);
  (opts.blocked ? copy : insert).focus();
}

export interface FilledHandlers {
  onUndo?(): void;
}

/**
 * Shown after the shortcut filled the field: what went in, where it came from, which AI
 * (if any) was used. Undo puts the old value back. It closes by itself after a few seconds.
 */
export function showFilled(anchor: Element, s: Suggestion, h: FilledHandlers) {
  const { card, body } = frame(anchor, s.inference, 'filled');
  const head = card.querySelector('.head')!;
  head.insertBefore(el('span', 'ok', '\u2713'), head.firstChild);
  head.querySelector('.brand')!.textContent = 'Filled';
  const val = el('p', 'val', s.value!.split('\n')[0]);
  val.dataset.full = s.value!;
  val.title = s.value!;
  body.append(val);
  if (s.sourceLabel) body.append(el('p', 'src', s.sourceLabel));
  if (s.maskedPreview) {
    const d = el('details');
    d.append(el('summary', undefined, s.inference === 'in_cloud' ? 'What the cloud saw' : 'What the model saw (it stayed on this laptop)'), el('pre', undefined, s.maskedPreview));
    body.append(d);
  }
  const row = el('div', 'row tight');
  if (h.onUndo) {
    const undo = el('button', 'b', 'Undo');
    undo.onclick = () => {
      h.onUndo!();
      closePopover();
    };
    row.append(undo);
  }
  const copy = el('button', 'b', 'Copy');
  copy.onclick = async () => {
    await navigator.clipboard.writeText(s.value!);
    copy.textContent = 'Copied';
  };
  row.append(copy);
  body.append(row);
  // Stay while the user reads or opens the details; otherwise close after 8 seconds.
  let hover = false;
  card.addEventListener('mouseenter', () => (hover = true));
  card.addEventListener('mouseleave', () => (hover = false));
  const close = () => {
    if (!card.isConnected) return;
    if (hover || card.querySelector('details[open]')) return void setTimeout(close, 2000);
    card.remove();
  };
  setTimeout(close, 8000);
}

export function showChip(anchor: Element, label: string, onClick: () => void): () => void {
  const r = shadow(anchor);
  r.querySelector('.chip')?.remove();
  const chip = el('button', 'chip', label);
  const rect = anchor.getBoundingClientRect();
  chip.onclick = () => {
    chip.remove();
    onClick();
  };
  r.append(chip);
  pin(chip, Math.max(4, Math.min(rect.right - 160, window.innerWidth - 170)), Math.max(4, rect.top - 34));
  const timer = setTimeout(() => chip.remove(), 12000);
  return () => {
    clearTimeout(timer);
    chip.remove();
  };
}

export function toast(text: string, ms = 3500) {
  const r = shadow(document.activeElement);
  r.querySelector('.toast')?.remove();
  const t = el('div', 'toast', text);
  t.setAttribute('role', 'status');
  r.append(t);
  setTimeout(() => t.remove(), ms);
}
