/**
 * The grading run for the generated special-cell handlers (by hand, after `gen-handlers.ts --all`; skipped unless OVR_GRADE=1 and the user's files are here):
 *
 *   OVR_GRADE=1 npx vitest run --maxWorkers=1 tools/mm1/remake/handlers-grade.test.ts    (OVR_GRADE=NAME,NAME for some overlays: merged into the file)
 *
 * Per overlay: ovr-explore.ts's coverage-guided scripts, each compared with the image run (`parity`). A handler is graded when every one of its segments was
 * reached and no script that ran it differs; the miss path likewise. Writes tools/mm1/rules_oracle/generated/handlers-grade.json (gitignored; entries
 * and counts only) for gen-handlers.ts.
 */
import { describe, it, beforeEach } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { have } from './ml-parity';
import { explore, parity, modules } from './ovr-explore';

beforeEach(() => new Promise<void>(r => setImmediate(r)));
const RUN = process.env.OVR_GRADE;
const GEN = resolve(__dirname, '../rules_oracle/generated');
const FILE = resolve(GEN, 'handlers-grade.json');

describe.skipIf(!RUN || !have)('grade the generated handlers', () => {
  const names = Object.keys(modules).sort().filter(n => RUN === '1' || (RUN ?? '').split(',').includes(n));
  for (const name of names) {
    it(name, () => {
      const mod = modules[name];
      const sc = explore(name);
      const bad = new Set<number>(), hit = new Set<number>();
      let fails = 0;
      for (const s of sc) {
        let ok = true;
        try { parity(s); } catch { ok = false; fails++; }
        for (const h of s.hits) (ok ? hit : bad).add(h);
      }
      const clean = (ns: number[]) => ns.length > 0 && ns.every(n => hit.has(n) && !bad.has(n));
      const handlers = mod.HANDLERS.filter(([, ns]) => clean(ns)).map(([e]) => e);
      const miss = mod.MISS_OK && (mod.MISS.length === 0 || clean(mod.MISS)) && !mod.DISPATCHER.some(n => bad.has(n));
      if (!existsSync(GEN)) mkdirSync(GEN, { recursive: true });
      const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
      // a dispatcher segment in a failing script: nothing of the overlay is graded
      const dispOk = !mod.DISPATCHER.some(n => bad.has(n));
      all[name] = { handlers: dispOk ? handlers : [], miss: dispOk && miss, listed: mod.HANDLERS.length, scripts: sc.length, fails };
      writeFileSync(FILE, JSON.stringify(all, null, 1));
    }, 1800000);
  }
});
