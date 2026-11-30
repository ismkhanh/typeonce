// Messages between the parts of the extension.
import type { FieldSignals, PageContext, Recruiter, Suggestion, TemplatePurpose } from './types';

/** Requests the content script sends; the service worker forwards them to the AI host. */
export type EngineRequest =
  | { kind: 'suggest'; signals: FieldSignals; page: PageContext; mode?: 'write' }
  | { kind: 'saveFact'; signals: FieldSignals; value: string }
  | {
      kind: 'saveTemplate';
      message: string;
      purpose: TemplatePurpose;
      recruiter?: Recruiter;
      jobTitle?: string;
      company?: string;
    }
  | { kind: 'ping' }
  /** Handled by the service worker: closes the AI host so it starts fresh with a new token. */
  | { kind: 'resetAI' };

export type EngineResponse =
  | { ok: true; suggestion?: Suggestion; saved?: { label: string; updated: boolean; previous?: string }; template?: { title: string; replaced: number }; pong?: boolean }
  | { ok: false; error: string };

/** Envelope: content script to service worker. */
export interface ToBackground {
  target: 'background';
  request: EngineRequest;
}

/** Envelope: service worker to the offscreen AI host. */
export interface ToOffscreen {
  target: 'offscreen';
  request: EngineRequest;
}

/** Service worker to content script: the user pressed the shortcut or used the right-click menu. */
export interface TriggerMessage {
  target: 'content';
  kind: 'trigger';
  /** The user's current shortcut, for hints such as "press Alt+J". */
  shortcut?: string;
}
