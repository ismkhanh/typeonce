// The AI host: a hidden offscreen page. Service workers cannot run Chrome's built-in AI,
// so every model call from the content script lands here.
import { Engine } from '../engine/engine';
import type { EngineResponse, ToOffscreen } from '../shared/messages';

const engine = new Engine();

chrome.runtime.onMessage.addListener((msg: ToOffscreen, _sender, sendResponse: (r: EngineResponse) => void) => {
  if (msg?.target !== 'offscreen') return false;
  engine.handle(msg.request).then(sendResponse);
  return true; // keep the channel open for the async answer
});

console.info('[TypeOnce] AI host ready. Prompt API here:', 'LanguageModel' in globalThis);
