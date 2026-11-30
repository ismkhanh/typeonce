import type { Fact, FieldSignals } from '../src/shared/types';

export function field(p: Partial<FieldSignals>): FieldSignals {
  return {
    label: '',
    placeholder: '',
    name: '',
    id: '',
    autocomplete: '',
    ariaLabel: '',
    inputType: 'text',
    tag: 'input',
    options: [],
    nearbyText: '',
    site: 'example.com',
    isMessageComposer: false,
    ...p,
  };
}

let n = 0;
export function fact(key: string, value: string, extra: Partial<Fact> = {}): Fact {
  return {
    id: `f${++n}`,
    key,
    label: key,
    value,
    aliases: [],
    kind: 'fact',
    sensitive: false,
    source: 'user',
    updatedAt: 0,
    ...extra,
  };
}
