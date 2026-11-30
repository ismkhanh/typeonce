// The Vault. Everything lives in IndexedDB inside the extension, on this laptop.
// IndexedDB is shared by every extension page (service worker, offscreen AI host, side panel).
// chrome.storage is not used because offscreen documents can only call chrome.runtime.
import type { Fact, LogEntry, Settings, Template, VaultSection } from './types';
import { fieldHint, sectionHint } from './hints';
import { uid } from './util';

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('typeonce', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Tells open pages (the side panel) that the Vault changed. */
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('typeonce-vault') : null;

export function onVaultChange(fn: () => void): void {
  channel?.addEventListener('message', fn);
}

export const idbKV: KV = {
  async get<T>(key: string) {
    const store = (await db()).transaction('kv', 'readonly').objectStore('kv');
    return (await done(store.get(key))) as T | undefined;
  },
  async set<T>(key: string, value: T) {
    const store = (await db()).transaction('kv', 'readwrite').objectStore('kv');
    if (value === undefined) await done(store.delete(key));
    else await done(store.put(value, key));
    channel?.postMessage({ key });
  },
};

/** In-memory KV for tests. */
export function memoryKV(): KV {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return structuredClone(data.get(key)) as T | undefined;
    },
    async set<T>(key: string, value: T) {
      data.set(key, structuredClone(value));
    },
  };
}

const K = {
  facts: 'vault.facts',
  templates: 'vault.templates',
  resume: 'vault.resumeText',
  log: 'vault.log',
  settings: 'vault.settings',
  jobs: 'vault.recentJobs',
  sections: 'vault.sections',
  registry: 'vault.piiRegistry',
} as const;

const LOG_LIMIT = 100;

export class Vault {
  constructor(private kv: KV = idbKV) {}

  async facts(): Promise<Fact[]> {
    return (await this.kv.get<Fact[]>(K.facts)) ?? [];
  }

  async factByKey(key: string): Promise<Fact | undefined> {
    return (await this.facts()).find((f) => f.key === key);
  }

  /** Insert or update by key. Aliases are merged, never lost. */
  async upsertFact(input: Omit<Fact, 'id' | 'updatedAt'> & { id?: string }): Promise<Fact> {
    const all = await this.facts();
    const i = all.findIndex((f) => (input.id && f.id === input.id) || f.key === input.key);
    const now = Date.now();
    let saved: Fact;
    if (i >= 0) {
      const old = all[i];
      const aliases = Array.from(new Set([...old.aliases, ...input.aliases].map((a) => a.trim()).filter(Boolean)));
      saved = { ...old, ...input, id: old.id, aliases, updatedAt: now };
      all[i] = saved;
    } else {
      saved = { ...input, id: input.id ?? uid(), updatedAt: now };
      all.push(saved);
    }
    await this.kv.set(K.facts, all);
    return saved;
  }

  async deleteFact(id: string): Promise<void> {
    await this.kv.set(K.facts, (await this.facts()).filter((f) => f.id !== id));
  }

  async clearFacts(): Promise<void> {
    await this.kv.set(K.facts, []);
  }

  async templates(): Promise<Template[]> {
    return (await this.kv.get<Template[]>(K.templates)) ?? [];
  }

  async saveTemplate(input: Omit<Template, 'id' | 'updatedAt' | 'usedCount'> & { id?: string; usedCount?: number }): Promise<Template> {
    const all = await this.templates();
    const i = input.id ? all.findIndex((t) => t.id === input.id) : -1;
    const saved: Template = {
      usedCount: 0,
      ...(i >= 0 ? all[i] : {}),
      ...input,
      id: input.id ?? uid(),
      updatedAt: Date.now(),
    } as Template;
    if (i >= 0) all[i] = saved;
    else all.push(saved);
    await this.kv.set(K.templates, all);
    return saved;
  }

  async markTemplateUsed(id: string): Promise<void> {
    const all = await this.templates();
    const t = all.find((x) => x.id === id);
    if (!t) return;
    t.usedCount += 1;
    await this.kv.set(K.templates, all);
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.kv.set(K.templates, (await this.templates()).filter((t) => t.id !== id));
  }

  async sections(): Promise<VaultSection[]> {
    return (await this.kv.get<VaultSection[]>(K.sections)) ?? [];
  }

  async saveSections(all: VaultSection[]): Promise<void> {
    await this.kv.set(K.sections, all);
  }

  /** A new resume replaces the sections that came from the old one. Sections you made stay. */
  async replaceResumeSections(fromResume: VaultSection[]): Promise<void> {
    const mine = (await this.sections()).filter((s) => s.source === 'user');
    await this.saveSections([...fromResume, ...mine]);
  }

  /** Private values and their placeholders. Stays on this laptop. */
  async registry(): Promise<{ token: string; value: string; kind: string; label?: string }[]> {
    return (await this.kv.get(K.registry)) ?? [];
  }

  async setRegistry(entries: { token: string; value: string; kind: string; label?: string }[]): Promise<void> {
    await this.kv.set(K.registry, entries);
  }

  async resumeText(): Promise<string> {
    return (await this.kv.get<string>(K.resume)) ?? '';
  }

  async setResumeText(text: string): Promise<void> {
    await this.kv.set(K.resume, text);
  }

  async log(): Promise<LogEntry[]> {
    return (await this.kv.get<LogEntry[]>(K.log)) ?? [];
  }

  async addLog(entry: Omit<LogEntry, 'id' | 'at'>): Promise<void> {
    const all = await this.log();
    all.unshift({ ...entry, id: uid(), at: Date.now() });
    await this.kv.set(K.log, all.slice(0, LOG_LIMIT));
  }

  /** Job posts the user filled applications for, newest first. Outreach matches them by company. */
  async recentJobs(): Promise<{ title?: string; company?: string; url?: string }[]> {
    return (await this.kv.get<{ title?: string; company?: string; url?: string }[]>(K.jobs)) ?? [];
  }

  async addRecentJob(job: { title?: string; company?: string; url?: string }): Promise<void> {
    const all = (await this.recentJobs()).filter((j) => j.url !== job.url);
    all.unshift(job);
    await this.kv.set(K.jobs, all.slice(0, 20));
  }

  /** The job at this company the user applied to most recently, if any. */
  async jobAt(company?: string): Promise<{ title?: string; company?: string; url?: string } | undefined> {
    const c = (company ?? '').toLowerCase().trim();
    if (!c) return undefined;
    return (await this.recentJobs()).find((j) => {
      const jc = (j.company ?? '').toLowerCase();
      return jc && (jc.includes(c) || c.includes(jc));
    });
  }

  async settings(): Promise<Settings> {
    return { cloudResumeConsent: false, ...((await this.kv.get<Settings>(K.settings)) ?? {}) };
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    await this.kv.set(K.settings, { ...(await this.settings()), ...patch });
  }

  /** Everything, for the Export button. */
  async exportAll() {
    return {
      facts: await this.facts(),
      templates: await this.templates(),
      resumeText: await this.resumeText(),
      sections: await this.sections(),
      exportedAt: new Date().toISOString(),
    };
  }

  async deleteAll(): Promise<void> {
    for (const key of Object.values(K)) await this.kv.set(key, undefined);
  }
}

/**
 * Every field in every section, as facts the matcher can search. Field label and entry title
 * become aliases, so "Careem start date" and "Start date" both find careem_start_date.
 */
export function sectionFacts(sections: VaultSection[]): Fact[] {
  const out: Fact[] = [];
  for (const s of sections) {
    for (const e of s.entries) {
      for (const f of e.fields) {
        if (!f.value.trim() || f.key.endsWith('_placeholder')) continue;
        out.push({
          hint: fieldHint(s, e, f),
          group: s.title,
          groupHint: sectionHint(s),
          id: `sec:${f.key}`,
          key: f.key,
          label: `${e.title}: ${f.label}`,
          value: f.value,
          aliases: [f.label.toLowerCase(), `${e.title} ${f.label}`.toLowerCase(), `${s.title} ${f.label}`.toLowerCase()],
          kind: f.value.length > 200 || f.value.includes('\n') ? 'answer' : 'fact',
          sensitive: !!f.sensitive,
          source: s.source === 'resume' ? 'resume' : 'user',
          updatedAt: 0,
        });
      }
    }
  }
  return out;
}
