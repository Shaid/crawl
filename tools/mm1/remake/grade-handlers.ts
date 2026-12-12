/**
 * The grading run for the generated special-cell handlers (`rt-port-mm1-overlays`, P5), run by hand after `gen-handlers.ts --all` (needs data/mm1/dosega):
 *
 *   npx tsx tools/mm1/remake/grade-handlers.ts                 every overlay
 *   npx tsx tools/mm1/remake/grade-handlers.ts CAVE2,PP1       some overlays (merged into the file)
 *
 * Per overlay: ovr-explore.ts's coverage-guided scripts, each compared with the image run (`parity`). A handler is graded when every one of its segments was
 * reached and no script that ran it differs; the miss path likewise. One overlay at a time, one process, no test runner (it was an 18-minute vitest file).
 * Writes tools/mm1/rules_oracle/generated/handlers-grade.json (entries and counts, read by gen-handlers.ts) and handlers-grade-detail.json (per handler: the
 * segments not reached, the first difference of a failing script); both gitignored.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { have } from './ml-parity';
import { explore, parity, modules } from './ovr-explore';

const GEN = resolve(dirname(fileURLToPath(import.meta.url)), '../rules_oracle/generated');
const FILE = resolve(GEN, 'handlers-grade.json'), DETAIL = resolve(GEN, 'handlers-grade-detail.json');
const hex = (a: number) => '0x' + a.toString(16);

export function gradeOverlay(name: string) {
  const mod = modules[name];
  const sc = explore(name);
  const bad = new Set<number>(), hit = new Set<number>();
  const fails: string[] = [];
  for (const s of sc) {
    let ok = true;
    try { parity(s); } catch (e) { ok = false; fails.push(`${(e as Error).message.split('\n')[0]} [${s.hits.map(hex).join(' ')}]`); }
    for (const h of s.hits) (ok ? hit : bad).add(h);
  }
  const clean = (ns: number[]) => ns.length > 0 && ns.every(n => hit.has(n) && !bad.has(n));
  const dispOk = !mod.DISPATCHER.some(n => bad.has(n));
  const handlers = dispOk ? mod.HANDLERS.filter(([, ns]) => clean(ns)).map(([e]) => e) : [];
  const miss = dispOk && mod.MISS_OK && (mod.MISS.length === 0 || clean(mod.MISS));
  const detail = {
    scripts: sc.length, fails,
    ungraded: Object.fromEntries(mod.HANDLERS.filter(([e]) => !handlers.includes(e)).map(([e, ns]) => [hex(e), { missing: ns.filter(n => !hit.has(n)).map(hex), bad: ns.filter(n => bad.has(n)).map(hex) }])),
    miss: mod.MISS_OK ? { graded: miss, missing: mod.MISS.filter(n => !hit.has(n)).map(hex), bad: mod.MISS.filter(n => bad.has(n)).map(hex) } : 'not generated',
  };
  return { grade: { handlers, miss, listed: mod.HANDLERS.length, scripts: sc.length, fails: fails.length }, detail };
}

function main() {
  if (!have) throw new Error('needs the user\'s files in data/mm1/dosega');
  const arg = process.argv[2];
  const names = Object.keys(modules).sort().filter(n => !arg || arg.split(',').includes(n));
  if (!existsSync(GEN)) mkdirSync(GEN, { recursive: true });
  const all = existsSync(FILE) && arg ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
  const det = existsSync(DETAIL) && arg ? JSON.parse(readFileSync(DETAIL, 'utf8')) : {};
  for (const name of names) {
    const t0 = Date.now();
    const { grade, detail } = gradeOverlay(name);
    all[name] = grade; det[name] = detail;
    writeFileSync(FILE, JSON.stringify(all, null, 1));
    writeFileSync(DETAIL, JSON.stringify(det, null, 1));
    console.log(`${name}: ${grade.handlers.length}/${grade.listed} graded, miss ${grade.miss}, ${grade.scripts} scripts, ${grade.fails} fails, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  const vals = Object.values(all) as { handlers: number[]; listed: number }[];
  console.log(`total ${vals.reduce((s, v) => s + v.handlers.length, 0)} / ${vals.reduce((s, v) => s + v.listed, 0)}`);
}
const HERE = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === HERE) main();
