// Content script: runs in every page and frame, but only acts when the user presses
// the shortcut (Alt+J) or picks "Fill with TypeOnce" from the right-click menu.
import type { EngineRequest, EngineResponse, ToBackground, TriggerMessage } from '../shared/messages';
import type { FieldSignals, PageContext, Suggestion } from '../shared/types';
import { insertValue, restore, snapshot, stuck } from './insert';
import { pageContext } from './page';
import { closePopover, showChip, showFilled, showLoading, showMessage, showSuggestion, toast } from './popover';
import { type Editable, currentValue, editableOf, signalsFor } from './signals';

let lastField: Editable | null = null;

document.addEventListener(
  'focusin',
  (e) => {
    const f = editableOf(e.target as Element);
    if (f) lastField = f;
  },
  true,
);

function ask(request: EngineRequest): Promise<EngineResponse> {
  const msg: ToBackground = { target: 'background', request };
  return chrome.runtime.sendMessage(msg).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
}

/** Fields that had no answer: when the user fills them in, offer to save. */
const waitingToLearn = new WeakMap<Editable, FieldSignals>();

function watchForAnswer(field: Editable, signals: FieldSignals) {
  waitingToLearn.set(field, signals);
  const offer = () => {
    const value = currentValue(field);
    const s = waitingToLearn.get(field);
    if (!value || !s) return;
    showChip(field, 'Save to TypeOnce', async () => {
      const res = await ask({ kind: 'saveFact', signals: s, value: currentValue(field) });
      if (!res.ok) return toast(`Could not save: ${res.error}`);
      waitingToLearn.delete(field);
      const saved = res.saved!;
      toast(saved.updated ? `Updated "${saved.label}" (was: ${saved.previous})` : `Saved as "${saved.label}". It will be found next time.`);
    });
  };
  field.addEventListener('change', offer);
  field.addEventListener('blur', offer);
  // While typing: close the "Not in your Vault yet" card, and offer to save about a second
  // after the user stops, without waiting for them to leave the field.
  let timer: ReturnType<typeof setTimeout> | undefined;
  field.addEventListener('input', (e) => {
    if (!e.isTrusted) return;
    closePopover();
    clearTimeout(timer);
    timer = setTimeout(offer, 900);
  });
}

let shortcut = 'Alt+J';

/** Brief glow on the field we just filled, so the eye goes to it. */
function glow(field: Element) {
  field.animate?.([{ boxShadow: '0 0 0 3px rgba(19,115,51,.55)' }, { boxShadow: '0 0 0 3px rgba(19,115,51,0)' }], { duration: 1400, easing: 'ease-out' });
}

/**
 * Put the value in the field, check that the site kept it, then show a small "Filled" card
 * with Undo. If the site threw it away, show the value with Copy instead.
 */
async function fillNow(field: Editable, s: Suggestion, handlers: Parameters<typeof showSuggestion>[2]) {
  const before = snapshot(field);
  const placed = insertValue(field, s.value!);
  if (placed && (await stuck(field, s.value!, currentValue))) {
    glow(field);
    showFilled(field, s, { onUndo: () => restore(field, before) });
    return;
  }
  showSuggestion(field, s, handlers, { blocked: true });
}

async function run() {
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement || active instanceof HTMLFrameElement) return; // the inner frame handles it
  const field = editableOf(active) ?? (lastField?.isConnected ? lastField : null);
  if (!field) {
    if (window === window.top) toast(`Click a form field first, then press ${shortcut}.`);
    return;
  }
  const signals = signalsFor(field);
  const page: PageContext = pageContext(field);
  showLoading(field, signals.isMessageComposer ? 'Writing your message: Gemini in the cloud first, Gemini Nano if the cloud is busy\u2026' : 'Looking in your Vault\u2026');
  const res = await ask({ kind: 'suggest', signals, page });
  if (!res.ok) {
    showMessage(field, `Something went wrong: ${res.error}`);
    return;
  }
  const s = res.suggestion!;
  if (s.status === 'empty' && !signals.isMessageComposer) watchForAnswer(field, signals);

  const handlers: Parameters<typeof showSuggestion>[2] = {
    onInsert: (value) => insertValue(field, value),
    onPick: s.autoFill ? (value, label) => void fillNow(field, { status: 'found', value, sourceLabel: `From your Vault: ${label}`, inference: 'none', autoFill: true }, handlers) : undefined,
    onWrite: async () => {
      showLoading(field, 'Writing a tailored answer: Gemini in the cloud first, Gemini Nano if the cloud is busy\u2026');
      const w = await ask({ kind: 'suggest', signals, page, mode: 'write' });
      if (!w.ok) return showMessage(field, `Something went wrong: ${w.error}`);
      const ws = w.suggestion!;
      if (ws.autoFill && ws.value && (ws.status === 'written' || ws.status === 'found')) return void fillNow(field, ws, handlers);
      showSuggestion(field, ws, { onInsert: (value) => insertValue(field, value) });
    },
    onSaveTemplate: async (value) => {
      const r = await ask({
        kind: 'saveTemplate',
        message: value,
        purpose: s.purpose ?? 'inmail',
        recruiter: s.recruiter ?? page.recruiter,
        jobTitle: page.jobTitle,
        company: page.company,
      });
      closePopover();
      if (!r.ok) return toast(`Could not save the template: ${r.error}`);
      toast(`Saved template "${r.template!.title}". ${r.template!.replaced} details became placeholders.`);
    },
  };

  // Fill right away when there is one clear value that is not sensitive. Lists, sensitive
  // answers and recruiter messages are always shown first.
  if (s.autoFill && s.value && !s.sensitive && !s.check && (s.status === 'found' || s.status === 'written')) return fillNow(field, s, handlers);
  showSuggestion(field, s, handlers);
}

chrome.runtime.onMessage.addListener((msg: TriggerMessage) => {
  if (msg?.target !== 'content' || msg.kind !== 'trigger') return false;
  if (msg.shortcut) shortcut = msg.shortcut;
  if (!document.hasFocus()) return false;
  void run();
  return false;
});
