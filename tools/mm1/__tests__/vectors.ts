/* eslint-disable @typescript-eslint/no-explicit-any -- recorded vectors are dynamic JSON */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { getCurrentTest } from 'vitest/suite';
import { haveData, refill } from './retail.ts';

const DIR = resolve('tools/mm1/rules_oracle');

/** the committed subset `vectors/<name>.json.gz` as stored (scrubbed: retail bytes as `ri` runs, not values) */
export function loadCommitted(name: string): any[] {
  return JSON.parse(gunzipSync(readFileSync(resolve(DIR, 'vectors', `${name}.json.gz`))).toString('utf8'));
}

/** Full vector set when generated (gitignored `generated/`; `MM1_COMMITTED=1` ignores it), else the committed subset with the user's bytes refilled
 *  (retail.ts `refill`, hash checked). A scrubbed set without data/: inside a test the test is skipped, at collection time the set is empty. */
export function load(name: string): any[] {
  const full = resolve(DIR, 'generated', `${name}.json`);
  if (!process.env.MM1_COMMITTED && existsSync(full)) return JSON.parse(readFileSync(full, 'utf8'));
  const V = loadCommitted(name);
  if (!V.some((v: any) => v && (v.ri || v.rc))) return V;
  if (!haveData) {
    getCurrentTest()?.context.skip(`${name}: scrubbed vectors need the user's data/mm1/dosega`);
    return [];
  }
  return V.map((v: any) => refill(v));
}
