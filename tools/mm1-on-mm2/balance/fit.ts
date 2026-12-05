/**
 * MM1 on the MM2 engine, round R5 "balance": the calibration fit (docs/mm1-on-mm2/design.md 4.5, 8 R5). Run by hand, needs both titles' files:
 *
 *   npx tsx tools/mm1-on-mm2/balance/fit.ts [--n 400] [--nfit 60] [--sweeps 2] [--areas 0,5,9] [--policy cast|attack] [--write]
 *
 * R5b: the policy is policy.ts's (cast / heal / run; `--policy attack` = R5's); the speed factor joins the band descent; the report adds the committed
 * table's metrics under the same policy (the R5 table when run before a rewrite) and the N / B party variant's metrics at the fitted table.
 *
 * Phases:
 * 1. levels: `--levels prior` (default, R5b) keeps the committed table's reference levels; `--levels fit` = R5's search, per MM1 screen the lowest level
 *    1..20 at which MM1's policy party wins >= 80% of the area's random fights (`--nlev` fights a level; 20 when none). R5b: under the cast policy that
 *    search collapses (MM1's generator scales the group to the party's level, so 23 areas, alamar among them, pass at L = 1), so the levels stay R5's.
 * 2. before: MM1 and MM2 (R4: factor 1, MM1's attrib bytes) metrics at L_a, `--n` fights a side.
 * 3. bands: coordinate descent over the band factors (HP, damage, AC, speed; percent grid), low bands first, each candidate scored on the areas where the band
 *    meets at least 3% of the monsters (`--nfit` fights, the same seeds for every candidate), plus a regulariser on the factors' doublings.
 * 4. areas: per area, the knobs monster limit (+0x0A), tier ceiling (+0x0B) and floor (+0x0C), kept only when they lower that area's loss.
 * 5. XP: per band, the factor that brings MM2's XP pace to MM1's (closed form over the areas, weighted by the band's share).
 * 6. wandering: the scripted walk (wander.ts): +0x09 and the set-10 extra squares.
 * 7. after: a resample (other seeds) at `--n` a side; the tolerance (win 5 points, HP lost 10 points) per area.
 * Output: build/m1m2-balance/report.{txt,json} (full per-area metrics) and, with --write, tools/mm1-on-mm2/tables/balance.ts (integers only).
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { retailFiles } from '../../mm1/remake/node-files.ts';
import { Mm1Engine, type Mm1World } from '../../mm1/remake/engine.ts';
import { builtWorld, mm2World, mm1Data } from '../node-files.ts';
import { buildMonstersRaw } from '../content.ts';
import { BALANCE, IDENTITY, IDENTITY_BAND, NO_KNOBS, type BalanceTable, type BandFactors, type AreaKnobs } from '../tables/balance.ts';
import { mm1Party, mm2Party, type Mm1Party } from './party.ts';
import { mm1Area, mm1Fight, mm2Area, mm2Fight, aggregate, areaLoss, within, fightSeed, type Metrics, type Policy } from './sim.ts';
import { walkScreen, wanderKnobs } from './wander.ts';
import type { M1m2World } from '../world.ts';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const N = Number(arg('n', '400')), NFIT = Number(arg('nfit', '60')), NLEV = Number(arg('nlev', '60')), SWEEPS = Number(arg('sweeps', '2'));
const WRITE = process.argv.includes('--write');
const POLICY = arg('policy', 'cast') as Policy;
const PRIOR: BalanceTable = JSON.parse(JSON.stringify(BALANCE));   // the committed table at start (R5's when refitting it)
const OUT = resolve('build/m1m2-balance');
const SALT_AFTER = 0x5a5a5a5a;
/** the factor grid; `--fmin` / `--fmax` bound it (default: R5's whole grid, 20..400; R5b's bounded run at 50..200 did worse on every aggregate: design 8 R5b) */
const FMIN = Number(arg('fmin', '20')), FMAX = Number(arg('fmax', '400'));
const GRID = [20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 115, 130, 150, 175, 200, 250, 300, 350, 400].filter(v => v >= FMIN && v <= FMAX);
const TARGET_WIN = 0.8, MAX_LEVEL = 20;
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const w1 = Mm1Engine.load(retailFiles(), 'dosega') as Mm1World;
const d = mm1Data();
const W: M1m2World = builtWorld({ roster: 'mm2', balance: IDENTITY });
const mm2Raw = mm2World().monstersRaw;
const baseAttrib = W.attribRaw.slice();
const SCREENS = d.screens.length;
const AREAS = arg('areas', '') ? arg('areas', '').split(',').map(Number) : Array.from({ length: SCREENS }, (_, s) => s);

const parties = new Map<number, Mm1Party>();
const party1 = (L: number) => { let p = parties.get(L); if (!p) { p = mm1Party(w1, L); parties.set(L, p); } return p; };

function mm1Metrics(s: number, L: number, n: number, salt = 0): Metrics {
  const a = mm1Area(party1(L).mem, w1.files, s);
  return aggregate(Array.from({ length: n }, (_, k) => mm1Fight(a, fightSeed(s, k, salt), POLICY)));
}
/** apply a table to the shared world: the monster records (band factors) and screen s's attrib knobs */
function applyTable(t: BalanceTable) { W.monstersRaw = buildMonstersRaw(d.exe, mm2Raw, t); }
function applyKnobs(s: number, k: AreaKnobs) {
  const r = s * 64;
  W.attribRaw[r + 0x09] = k.wander || baseAttrib[r + 0x09];
  W.attribRaw[r + 0x0a] = k.limit || baseAttrib[r + 0x0a];
  W.attribRaw[r + 0x0b] = k.ceil || baseAttrib[r + 0x0b];
  W.attribRaw[r + 0x0c] = k.floor || baseAttrib[r + 0x0c];
}
function mm2Metrics(t: BalanceTable, s: number, L: number, n: number, salt = 0, applied = false, variant: 'KR' | 'NB' = 'KR'): Metrics {
  if (!applied) applyTable(t);
  applyKnobs(s, t.areas[s]);
  const a = mm2Area(mm2Party(W, party1(L).gear, L, s, 1, { variant }).st);
  return aggregate(Array.from({ length: n }, (_, k) => mm2Fight(a, fightSeed(s, k, salt), 100, POLICY)));
}

// ---- 1. levels -----------------------------------------------------------------------------------------------------------------------------------------------
const table: BalanceTable = JSON.parse(JSON.stringify(IDENTITY));
table.seed = 0; table.n = N;
const level: number[] = new Array(SCREENS).fill(0);
const LEVELS = arg('levels', 'prior');
for (const s of AREAS) {
  let L = 1;
  if (LEVELS === 'prior' && PRIOR.areas[s].level) L = PRIOR.areas[s].level;
  else for (; L < MAX_LEVEL; L++) if (mm1Metrics(s, L, NLEV).win >= TARGET_WIN) break;
  level[s] = L;
  table.areas[s] = { ...NO_KNOBS, level: L };
}
log('levels', AREAS.map(s => `${s}:${level[s]}`).join(' '));

// ---- 2. before -----------------------------------------------------------------------------------------------------------------------------------------------
const ref = new Map<number, Metrics>(), refFit = new Map<number, Metrics>(), before = new Map<number, Metrics>();
for (const s of AREAS) {
  ref.set(s, mm1Metrics(s, level[s], N, SALT_AFTER));
  refFit.set(s, mm1Metrics(s, level[s], NFIT));
  before.set(s, mm2Metrics(IDENTITY, s, level[s], N, SALT_AFTER));
}
log('before done');

// ---- 3. band factors --------------------------------------------------------------------------------------------------------------------------------------------
const cur = new Map<number, Metrics>();
applyTable(table);
for (const s of AREAS) cur.set(s, mm2Metrics(table, s, level[s], NFIT, 0, true));
const share = (m: Metrics, b: number) => { const t = m.bands.reduce((a, x) => a + x, 0); return t ? m.bands[b] / t : 0; };
/** a band's regulariser: 0.01 per area per squared doubling away from 100% (the descent otherwise trades HP for damage without bound to match rounds) */
const reg = (t: BalanceTable, b: number, n: number) => 0.01 * n * (['hp', 'dmg', 'ac', 'spd'] as const).reduce((x, k) => x + Math.log2(t.bands[b][k] / 100) ** 2, 0);
function score(t: BalanceTable, areas: number[], b = -1): { loss: number; ms: Map<number, Metrics> } {
  applyTable(t);
  const ms = new Map<number, Metrics>();
  let loss = b >= 0 ? reg(t, b, areas.length) : 0;
  for (const s of areas) { const m = mm2Metrics(t, s, level[s], NFIT, 0, true); ms.set(s, m); loss += areaLoss(refFit.get(s)!, m); }
  return { loss, ms };
}
for (let sweep = 0; sweep < SWEEPS; sweep++) {
  for (let b = 0; b < 12; b++) {
    const areas = AREAS.filter(s => share(cur.get(s)!, b) >= 0.03);
    if (!areas.length) continue;
    for (const key of ['hp', 'dmg', 'ac', 'spd'] as (keyof BandFactors)[]) {
      let best = score(table, areas, b);
      for (const dir of [1, -1]) {
        for (;;) {
          const i = GRID.indexOf(table.bands[b][key]) + dir;
          if (i < 0 || i >= GRID.length) break;
          const t2: BalanceTable = { ...table, bands: table.bands.map((x, k) => (k === b ? { ...x, [key]: GRID[i] } : x)) };
          const r = score(t2, areas, b);
          if (r.loss < best.loss - 1e-9) { best = r; table.bands = t2.bands; } else break;
        }
      }
      for (const [s, m] of best.ms) cur.set(s, m);
      log(`sweep ${sweep} band ${b + 1} ${key} = ${table.bands[b][key]} (areas ${areas.length}, loss ${best.loss.toFixed(4)})`);
    }
  }
}
applyTable(table);

// ---- 4. per-area knobs --------------------------------------------------------------------------------------------------------------------------------------------
for (const s of AREAS) {
  const r = s * 64, ceil0 = baseAttrib[r + 0x0b], floor0 = baseAttrib[r + 0x0c], lim0 = baseAttrib[r + 0x0a];
  const k = table.areas[s];
  let best = areaLoss(refFit.get(s)!, mm2Metrics(table, s, level[s], NFIT, 0, true));
  const tryK = (k2: AreaKnobs) => {
    const t2 = { ...table, areas: table.areas.map((x, i) => (i === s ? k2 : x)) };
    const l = areaLoss(refFit.get(s)!, mm2Metrics(t2, s, level[s], NFIT, 0, true));
    if (l < best - 0.002) { best = l; table.areas[s] = k2; }
  };
  for (const lim of [2, 3, 4, 5, 6, 8, 10, 12, 15]) if (lim !== lim0) tryK({ ...table.areas[s], limit: lim });
  for (const c of [ceil0 - 2, ceil0 - 1, ceil0 + 1, ceil0 + 2]) if (c >= Math.max(1, floor0) && c <= 14) tryK({ ...table.areas[s], ceil: c });
  const c1 = table.areas[s].ceil || ceil0;
  for (const f of [floor0 - 1, floor0 + 1]) if (f >= 1 && f <= c1) tryK({ ...table.areas[s], floor: f });
  void k;
  cur.set(s, mm2Metrics(table, s, level[s], NFIT, 0, true));
}
log('areas done', AREAS.map(s => { const a = table.areas[s]; return a.limit || a.ceil || a.floor ? `${s}:${a.limit}/${a.ceil}/${a.floor}` : ''; }).filter(Boolean).join(' '));

// ---- 5. XP pace --------------------------------------------------------------------------------------------------------------------------------------------------
for (let b = 0; b < 12; b++) {
  let num = 0, den = 0;
  for (const s of AREAS) { const sh = share(cur.get(s)!, b); num += sh * refFit.get(s)!.xp; den += sh * cur.get(s)!.xp; }
  if (num > 0 && den > 0) {
    const f = Math.max(10, Math.min(1000, Math.round((100 * num) / den / 5) * 5));
    table.bands[b].xp = f;
  }
}
log('xp', table.bands.map(x => x.xp).join(' '));

// ---- 6. wandering ---------------------------------------------------------------------------------------------------------------------------------------------------
const walks: Record<number, ReturnType<typeof walkScreen>> = {};
for (const s of AREAS) {
  const at = W.attrib[s], wk = walkScreen(d, s, W.map, W.ext.info.classOf, [at.entryCoord & 15, at.entryCoord >> 4], s + 1);
  walks[s] = wk;
  const n1 = d.screens[s].od[0x1d] || 1;
  const kn = wanderKnobs(n1, wk, W.ext.info.screens[s].set);
  table.areas[s].wander = kn.wander === n1 ? 0 : kn.wander;
  table.areas[s].extra = kn.extra;
}
log('wander done');

// ---- 7. after ----------------------------------------------------------------------------------------------------------------------------------------------------------
applyTable(table);
const after = new Map<number, Metrics>(), nb = new Map<number, Metrics>(), prior = new Map<number, Metrics>();
for (const s of AREAS) after.set(s, mm2Metrics(table, s, level[s], N, SALT_AFTER, true));
for (const s of AREAS) nb.set(s, mm2Metrics(table, s, level[s], N, SALT_AFTER, true, 'NB'));
log('after done');
// the prior table (R5's) under this policy at its own reference levels' MM1 metrics: its knobs and factors, this run's levels
applyTable(PRIOR);
for (const s of AREAS) prior.set(s, mm2Metrics(PRIOR, s, level[s], N, SALT_AFTER, true));
applyTable(table);
for (const s of AREAS) applyKnobs(s, table.areas[s]);
const pm = (v: number) => Math.round(v * 1000);
table.metrics = Array.from({ length: SCREENS }, (_, s) => {
  const a = ref.get(s), b = before.get(s), c = after.get(s);
  return a && b && c ? [pm(a.win), pm(b.win), pm(c.win), pm(a.hpLost), pm(b.hpLost), pm(c.hpLost), Math.round(a.rounds * 10), Math.round(b.rounds * 10), Math.round(c.rounds * 10)] : [];
});
table.version = 2;

// ---- report -----------------------------------------------------------------------------------------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
const f2 = (v: number) => v.toFixed(2);
const lines = [
  `MM1 on MM2, R5b balance fit (${new Date().toISOString()}): policy ${POLICY}, levels ${LEVELS}, n ${N} a side (resample), nfit ${NFIT}, nlev ${NLEV}, sweeps ${SWEEPS}, factors ${FMIN}..${FMAX}%`,
  'area slug       L  | MM1 win hp  rnd cast run | before win hp  rnd | prior win hp  rnd | after win hp  rnd cast run | NB win hp | ok b/p/a/nb knobs',
];
let okB = 0, okA = 0, okP = 0, okN = 0;
for (const s of AREAS) {
  const a = ref.get(s)!, b = before.get(s)!, c = after.get(s)!, p = prior.get(s)!, v = nb.get(s)!, k = table.areas[s];
  const ok = within(a, c); if (ok) okA++; if (within(a, b)) okB++; if (within(a, p)) okP++; if (within(a, v)) okN++;
  const row = (m: Metrics) => `${f2(m.win)} ${f2(m.hpLost)} ${m.rounds.toFixed(1).padStart(4)}`;
  const pol = (m: Metrics) => `${m.casts.toFixed(1).padStart(4)} ${m.runs.toFixed(1)}`;
  const yn = (x: boolean) => (x ? 'y' : 'n');
  lines.push(`${String(s).padStart(4)} ${d.screens[s].slug.padEnd(9)} ${String(level[s]).padStart(2)} | ${row(a)} ${pol(a)} | ${row(b)} | ${row(p)} | ${row(c)} ${pol(c)} | ${f2(v.win)} ${f2(v.hpLost)} | ${yn(within(a, b))}${yn(within(a, p))}${yn(ok)}${yn(within(a, v))}  lim ${k.limit} ceil ${k.ceil} floor ${k.floor} wander ${k.wander} extra ${k.extra}`);
}
const meanAbs = (ms: Map<number, Metrics>, f: (m: Metrics) => number) => AREAS.reduce((x, s) => x + Math.abs(f(ms.get(s)!) - f(ref.get(s)!)), 0) / AREAS.length;
lines.push(`within tolerance: before ${okB} / ${AREAS.length}, prior table ${okP}, after ${okA}, after N/B ${okN}`);
const agg = (k: (m: Metrics) => number, f: (v: number) => string) => [before, prior, after, nb].map(ms => f(meanAbs(ms, k))).join(' / ');
lines.push(`mean |win diff| (before / prior / after / N-B): ${agg(m => m.win, f2)}`);
lines.push(`mean |hp diff|: ${agg(m => m.hpLost, f2)}`);
lines.push(`mean |rounds diff|: ${agg(m => m.rounds, v => v.toFixed(1))}`);
lines.push(`mean signed (MM2 - MM1) after: win ${f2(AREAS.reduce((x, s) => x + after.get(s)!.win - ref.get(s)!.win, 0) / AREAS.length)}, hp ${f2(AREAS.reduce((x, s) => x + after.get(s)!.hpLost - ref.get(s)!.hpLost, 0) / AREAS.length)}, rounds ${(AREAS.reduce((x, s) => x + after.get(s)!.rounds - ref.get(s)!.rounds, 0) / AREAS.length).toFixed(1)}`);
lines.push('bands (MM1 level: hp ac dmg spd xp %): ' + table.bands.map((x, b) => `${b + 1}: ${x.hp} ${x.ac} ${x.dmg} ${x.spd} ${x.xp}`).join(' | '));
lines.push('walks (screen: squares steps turns turnsOff stepsLand): ' + AREAS.map(s => `${s}: ${walks[s].squares} ${walks[s].steps} ${walks[s].turns} ${walks[s].turnsOff} ${walks[s].stepsLand}`).join(' | '));
lines.push(`time ${((Date.now() - t0) / 1000).toFixed(0)} s`);
writeFileSync(resolve(OUT, 'report.txt'), lines.join('\n') + '\n');
writeFileSync(resolve(OUT, 'report.json'), JSON.stringify({ policy: POLICY, n: N, nfit: NFIT, level, table, ref: Object.fromEntries(ref), before: Object.fromEntries(before), prior: Object.fromEntries(prior), after: Object.fromEntries(after), nb: Object.fromEntries(nb), walks }, null, 1));
console.log(lines.join('\n'));

if (WRITE) {
  const p = resolve('tools/mm1-on-mm2/tables/balance.ts');
  const src = readFileSync(p, 'utf8');
  const head = src.slice(0, src.indexOf('// ---- written by balance/fit.ts'));
  const body = [
    '// ---- written by balance/fit.ts --------------------------------------------------------------------------------------------------------------------------------',
    `export const BALANCE: BalanceTable = {`,
    `  version: ${table.version}, seed: ${table.seed}, n: ${table.n},`,
    `  bands: [`,
    ...table.bands.map(x => `    { hp: ${x.hp}, ac: ${x.ac}, dmg: ${x.dmg}, spd: ${x.spd}, xp: ${x.xp} },`),
    `  ],`,
    `  areas: [`,
    ...table.areas.map((x, s) => `    { level: ${x.level}, wander: ${x.wander}, limit: ${x.limit}, ceil: ${x.ceil}, floor: ${x.floor}, extra: ${x.extra} },   // ${s}`),
    `  ],`,
    `  metrics: [`,
    ...table.metrics.map(r => `    [${r.join(', ')}],`),
    `  ],`,
    `};`,
    '',
  ];
  writeFileSync(p, head + body.join('\n'));
  log('wrote', p);
}
void IDENTITY_BAND;
