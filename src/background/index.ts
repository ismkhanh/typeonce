// Service worker: shortcut, right-click menu, side panel, and a relay to the AI host.
// No AI runs here: Chrome's built-in AI is not available in workers.
import type { EngineResponse, ToBackground, ToOffscreen, TriggerMessage } from '../shared/messages';

const OFFSCREEN_URL = 'offscreen.html';
let creating: Promise<void> | null = null;

async function ensureAIHost(): Promise<void> {
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  const existing = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  if (existing.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: [chrome.offscreen.Reason.DOM_PARSER],
        justification: 'Hosts the on-device and cloud AI calls (Firebase AI Logic) and parses page text for form filling.',
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

async function trigger(tabId: number, frameId?: number) {
  const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'fill-field');
  const msg: TriggerMessage = { target: 'content', kind: 'trigger', shortcut: cmd?.shortcut || undefined };
  const send = () => chrome.tabs.sendMessage(tabId, msg, frameId === undefined ? undefined : { frameId });
  try {
    await send();
  } catch (e) {
    // The tab was open before TypeOnce was installed or reloaded, so it has no content script.
    // The shortcut and the menu grant activeTab, so add the script now and try once more.
    if (!/Receiving end does not exist/i.test(String(e))) return void ensureAIHost();
    try {
      await chrome.scripting.executeScript({ target: frameId === undefined ? { tabId } : { tabId, frameIds: [frameId] }, files: ['content.js'] });
      await send();
    } catch (err) {
      console.warn('[TypeOnce] Could not reach this tab. Reload the page.', err);
    }
  }
  // Warm the AI host while the user looks at the popover.
  void ensureAIHost();
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'typeonce-fill', title: 'Fill with TypeOnce', contexts: ['editable'] });
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-field') return;
  const t = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (t?.id !== undefined) await trigger(t.id);
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'typeonce-fill' && tab?.id !== undefined) void trigger(tab.id, info.frameId);
});

chrome.runtime.onMessage.addListener((msg: ToBackground, _sender, sendResponse: (r: EngineResponse) => void) => {
  if (msg?.target !== 'background') return false;
  (async () => {
    try {
      if (msg.request.kind === 'resetAI') {
        const url = chrome.runtime.getURL(OFFSCREEN_URL);
        const open = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
        if (open.length) await chrome.offscreen.closeDocument();
        sendResponse({ ok: true, pong: true });
        return;
      }
      await ensureAIHost();
      const forward: ToOffscreen = { target: 'offscreen', request: msg.request };
      const res = (await chrome.runtime.sendMessage(forward)) as EngineResponse | undefined;
      sendResponse(res ?? { ok: false, error: 'The AI host did not answer.' });
    } catch (e) {
      sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return true;
});
