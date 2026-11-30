// Data types shared by every part of the extension.

export type FactKind = 'fact' | 'answer';
export type FactSource = 'resume' | 'user' | 'linkedin';

/** One thing the user knows about themselves. Learned once, matched many ways. */
export interface Fact {
  id: string;
  /** Stable machine key, for example "notice_period". */
  key: string;
  /** Human label, for example "Notice period". */
  label: string;
  value: string;
  /** Other ways a form may ask for this, for example "how soon can you start". */
  aliases: string[];
  kind: FactKind;
  /** Sensitive facts are never derived, never sent to the cloud, and always need a confirm. */
  sensitive: boolean;
  source: FactSource;
  updatedAt: number;
  /** "Use when ..." line, shown in the Vault and sent to Gemini Nano with the key. */
  hint?: string;
  /** Section this fact came from, with that section's hint. Used to group the Nano prompt. */
  group?: string;
  groupHint?: string;
}

export type TemplatePurpose = 'connect' | 'inmail' | 'followup' | 'referral';

export interface Template {
  id: string;
  purpose: TemplatePurpose;
  title: string;
  /** Text with placeholders such as {{recruiter.firstName}} and {{job.title}}. */
  body: string;
  maxChars?: number;
  usedCount: number;
  updatedAt: number;
}

export interface Recruiter {
  name: string;
  firstName: string;
  headline: string;
  company: string;
  profileUrl: string;
}

export type FieldTag = 'input' | 'textarea' | 'select' | 'contenteditable' | 'radio';

/** Everything the content script can tell about one form field. */
export interface FieldSignals {
  label: string;
  placeholder: string;
  name: string;
  id: string;
  autocomplete: string;
  ariaLabel: string;
  inputType: string;
  tag: FieldTag;
  /** Visible option texts for select and radio fields. */
  options: string[];
  maxLength?: number;
  nearbyText: string;
  site: string;
  isMessageComposer: boolean;
}

export interface PageContext {
  url: string;
  pageTitle: string;
  jobTitle?: string;
  company?: string;
  jobDescription?: string;
  recruiter?: Recruiter;
}

export type Inference = 'on_device' | 'in_cloud' | 'none';

export interface Suggestion {
  status: 'found' | 'written' | 'empty' | 'outreach' | 'error' | 'choose';
  /** For "choose": entries the user can pick, such as each job. */
  choices?: Choice[];
  value?: string;
  factId?: string;
  /** Plain words shown under the value: where it came from. */
  sourceLabel?: string;
  tier?: 1 | 2 | 3 | 4;
  inference: Inference;
  maskedCount?: number;
  /** The exact masked text that was sent to the cloud, for the privacy view. */
  maskedPreview?: string;
  sensitive?: boolean;
  message?: string;
  /** Outreach only. */
  recruiter?: Recruiter;
  templateId?: string;
  purpose?: TemplatePurpose;
  offerTemplateSave?: boolean;
  /** From settings: fill the field right away (with Undo) instead of showing the value first. */
  autoFill?: boolean;
  /** An estimate the user must check: shown first with this note, never filled right away. */
  check?: string;
}

export interface LogEntry {
  id: string;
  at: number;
  task: string;
  inference: Inference;
  maskedCount: number;
  site: string;
  maskedPreview?: string;
}

export interface Settings {
  /** Set after the user agrees once that the resume may be parsed in the cloud when Nano is missing. */
  cloudResumeConsent: boolean;
  /** App Check debug token, pasted in the side panel. Overrides the one in typeonce.config.json. */
  appCheckDebugToken?: string;
  /** true (default): the shortcut fills the field right away. false: show the value first. */
  autoFill?: boolean;
}

// ---------- Sections from the resume and from the user ----------

export interface VaultField {
  /** Made automatically: entry key + field name, for example "careem_start_date". */
  key: string;
  label: string;
  value: string;
  sensitive?: boolean;
  /** The user's own "use when" line. Empty means the default from hints.ts. */
  hint?: string;
}

export interface VaultEntry {
  id: string;
  /** Made automatically from the entry's name, for example "careem". */
  key: string;
  title: string;
  fields: VaultField[];
  /** How it was read, for example "Read by rules" or "checked by Gemini Nano". */
  note?: string;
}

export interface VaultSection {
  id: string;
  /** JSON Resume section name (work, education, skills...) or "custom". */
  kind: string;
  title: string;
  source: 'resume' | 'user';
  entries: VaultEntry[];
  /** The user's own "use when" line for the whole section. Empty means the default. */
  hint?: string;
}

export interface Choice {
  label: string;
  value: string;
}
