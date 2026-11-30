// Firebase AI Logic with hybrid inference: Gemini Nano in Chrome, or Gemini in the cloud.
// Every AI task has its own route. The config lives on the model, so each call makes a model
// with the exact settings that task needs.
import { initializeApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck } from 'firebase/app-check';
import { type AI, GoogleAIBackend, InferenceMode, type ObjectSchema, Schema, getAI, getGenerativeModel } from 'firebase/ai';
import { Vault } from '../shared/storage';
import type { Inference } from '../shared/types';

export interface TypeOnceConfig {
  firebase: Record<string, string>;
  appCheckDebugToken?: string;
  cloudModel?: string;
  fastCloudModel?: string;
}

declare const __TYPEONCE_CONFIG__: TypeOnceConfig | null;
const CONFIG: TypeOnceConfig | null = typeof __TYPEONCE_CONFIG__ === 'undefined' ? null : __TYPEONCE_CONFIG__;

export function isConfigured(): boolean {
  const key = CONFIG?.firebase?.apiKey;
  return !!key && !key.startsWith('YOUR_');
}

let aiPromise: Promise<AI> | null = null;

/** The debug token: the one pasted in the side panel wins over the one baked into the build. */
export async function debugToken(): Promise<string | undefined> {
  const saved = (await new Vault().settings()).appCheckDebugToken?.trim();
  if (saved) return saved;
  const baked = CONFIG?.appCheckDebugToken?.trim();
  return baked && !baked.startsWith('PASTE-') ? baked : undefined;
}

async function init(): Promise<AI> {
  if (!CONFIG || !isConfigured()) {
    throw new Error('Firebase is not set up yet. Add typeonce.config.json and rebuild (see README).');
  }
  const token = await debugToken();
  if (!token) {
    throw new Error('Add your App Check debug token on the Setup tab of the TypeOnce side panel.');
  }
  const app = initializeApp(CONFIG.firebase);
  // App Check is required by Firebase AI Logic. Extension pages cannot load reCAPTCHA,
  // so this build uses a registered debug token, which the hackathon accepts.
  (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = token;
  initializeAppCheck(app, {
    provider: new CustomProvider({
      getToken: () => Promise.reject(new Error('Only the App Check debug token is used in this build')),
    }),
    isTokenAutoRefreshEnabled: true,
  });
  return getAI(app, { backend: new GoogleAIBackend() });
}

export function getAIInstance(): Promise<AI> {
  if (!aiPromise) {
    aiPromise = init().catch((e) => {
      aiPromise = null; // let the next call try again, for example after the token is added
      throw e;
    });
  }
  return aiPromise;
}

export type Task =
  | 'parseResume'
  | 'matchFact'
  | 'pickOption'
  | 'pickOptionPrivate'
  | 'nameFact'
  | 'labelHeader'
  | 'personalLine'
  | 'writeAnswer'
  | 'draftOutreach'
  | 'test';

interface Route {
  mode: InferenceMode;
  cloud: 'fast' | 'strong';
  maxOutputTokens: number;
  why: string;
}

/** What runs where, and why. Mirrors the routing table in the design doc. */
export const ROUTES: Record<Task, Route> = {
  parseResume: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 1024, why: 'Most private data; resume fits the on-device window' },
  matchFact: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 32, why: 'Runs on every shortcut press; only keys and labels are sent' },
  pickOption: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 32, why: "An enum over the field's own options" },
  pickOptionPrivate: { mode: InferenceMode.ONLY_ON_DEVICE, cloud: 'fast', maxOutputTokens: 32, why: 'A sensitive value never goes to the cloud' },
  nameFact: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 256, why: 'Short JSON; the value itself is never sent' },
  labelHeader: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 128, why: 'One masked header line; answers are checked against the line' },
  personalLine: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 64, why: 'One short line; recruiter details stay local' },
  writeAnswer: { mode: InferenceMode.PREFER_IN_CLOUD, cloud: 'strong', maxOutputTokens: 900, why: 'Long input and long, strong writing; personal details are masked' },
  draftOutreach: { mode: InferenceMode.PREFER_IN_CLOUD, cloud: 'strong', maxOutputTokens: 600, why: 'Writing quality matters; personal details are masked' },
  test: { mode: InferenceMode.PREFER_ON_DEVICE, cloud: 'fast', maxOutputTokens: 32, why: 'Setup check' },
};

export interface RunOptions {
  json?: ObjectSchema;
  enumValues?: string[];
}

export interface RunResult {
  text: string;
  inference: Inference;
}

export async function runTask(task: Task, prompt: string, opts: RunOptions = {}): Promise<RunResult> {
  const route = ROUTES[task];
  const generationConfig: Record<string, unknown> = { maxOutputTokens: route.maxOutputTokens, temperature: task === 'writeAnswer' || task === 'draftOutreach' ? 0.7 : 0.1 };
  const promptOptions: Record<string, unknown> = {};
  if (opts.json) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = opts.json;
    promptOptions.responseConstraint = opts.json;
  } else if (opts.enumValues) {
    const schema = Schema.enumString({ enum: opts.enumValues });
    generationConfig.responseMimeType = 'text/x.enum';
    generationConfig.responseSchema = schema;
    promptOptions.responseConstraint = schema;
  }
  const model = getGenerativeModel(await getAIInstance(), {
    mode: route.mode,
    inCloudParams: {
      model: route.cloud === 'strong' ? CONFIG?.cloudModel || 'gemini-3.8-flash' : CONFIG?.fastCloudModel || 'gemini-3.5-flash-lite',
      generationConfig,
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      },
      promptOptions,
    },
  } as Parameters<typeof getGenerativeModel>[1]);
  const result = await model.generateContent(prompt);
  return {
    text: result.response.text().trim(),
    inference: (result.response.inferenceSource as Inference | undefined) ?? 'in_cloud',
  };
}

/** Chrome's Prompt API, when this page has it. */
interface LanguageModelStatic {
  availability(options?: unknown): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
}

export async function nanoAvailability(): Promise<string> {
  const lm = (globalThis as unknown as { LanguageModel?: LanguageModelStatic }).LanguageModel;
  if (!lm) return 'no-api';
  try {
    return await lm.availability({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
  } catch {
    return 'unavailable';
  }
}

/** Starts the Gemini Nano download. Must run right after a click (Chrome's user-activation rule). */
export async function downloadNano(onProgress: (fraction: number) => void): Promise<void> {
  const model = getGenerativeModel(await getAIInstance(), { mode: InferenceMode.PREFER_ON_DEVICE });
  await model.initializeDeviceModel(onProgress);
}

export { Schema };
