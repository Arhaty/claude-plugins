import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN = fileURLToPath(new URL('../', import.meta.url));
export const readJson = (...p) => JSON.parse(readFileSync(join(PLUGIN, ...p), 'utf8'));
export const ga4 = readJson('data', 'ga4-channels.json');
export const iso = readJson('data', 'iso.json');
export const platforms = readJson('data', 'ad-platforms.json');
export const schema = readJson('schemas', 'convention.schema.json');
export const PRESETS = ['simple', 'dated', 'geo', 'geo_lang', 'multi_product', 'full', 'key_value'];
export const preset = (name) => readJson('presets', `${name}.json`);
export const clone = (value) => structuredClone(value);
