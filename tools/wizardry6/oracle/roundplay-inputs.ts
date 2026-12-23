/**
 * Writes the inputs oracle/roundplay.py runs the game on (retail bytes: a gitignored directory only).
 * Usage: npx tsx tools/wizardry6/oracle/roundplay-inputs.ts [N] [--from I] [--to J] [--out DIR] [--also I,J] [--clouds K]
 * N sizes the case list (allCases(N), default 24); --from / --to take a slice of it (a shard), written to DIR (default oracle/generated).
 * --also appends single cases of the random-order list by number, --clouds K cases of `cloudCases` (numbered from 1000). The committed vectors are
 * `roundplay-inputs.ts 24 --also 55 --clouds 8`, then roundplay.py.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { allCases, cases, cloudCases, runCase, world, OUT } from '../__tests__/roundplay-run';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const from = Number(opt('--from') ?? 0), to = opt('--to'), dir = opt('--out') ?? OUT;
const also = (opt('--also') ?? '').split(',').filter(Boolean).map(Number);
const clouds = Number(opt('--clouds') ?? 0);
const n = Number(args[0] ?? 24);
const { E, w } = world();
const msgs: Record<string, string> = {};
for (let id = 0; id < 0x1400; id++) { const t = w.msg?.(id); if (t) msgs[id] = t; }
const picked = [
  ...allCases(w, n).slice(from, to === undefined ? undefined : Number(to)).map((c, k) => [from + k, c] as const),
  ...also.map((i) => [i, cases(i + 1)[i]!] as const),
  ...cloudCases(clouds).map((c, k) => [1000 + k, c] as const),
];
const out = picked.map(([i, c]) => {
  try {
    const r = runCase(E, w, c);
    for (const p of r.problems) console.log(`case ${i}: ${p}`);
    return { index: i, case: c, rounds: r.rounds };
  } catch (e) { console.log(`case ${i}: ${(e as Error).stack?.split('\n').slice(0, 6).join(' | ')}`); return { index: i, case: c, rounds: [] }; }
});
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'roundplay-in.json'), JSON.stringify({ msgs, cases: out }));
console.log(out.length, 'cases,', out.reduce((a, c) => a + c.rounds.length, 0), 'rounds,', out.reduce((a, c) => a + c.rounds.reduce((b, r) => b + r.trace.steps.length, 0), 0), 'steps');
