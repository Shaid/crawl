/**
 * MM1 on the MM2 engine, round R5 "balance": the calibration fit (docs/mm1-on-mm2/design.md 4.5, 8 R5 / R5b / R5c). Run by hand, needs both titles' files:
 *
 *   npx tsx tools/mm1-on-mm2/balance/fit.ts [--n 200] [--nfit 40] [--sweeps 2] [--areas 0,5,9] [--policy cast|attack] [--spread 6,3] [--weights 1,2,4]
 *                                           [--knobs loose|r5] [--diff fit|1|2] [--write]
 *
 * R5b: the policy is policy.ts's (cast / heal / run; `--policy attack` = R5's); the speed factor joins the band descent; the report adds the committed
 * table's metrics under the same policy (the R5 table when run before a rewrite) and the N / B party variant's metrics at the fitted table.
 *
 * R5c (design 8 R5c note): MM2's generator does scale the group to the party (game-rules 10.1 / 4.8: groups are added until the tier budget reaches the
 * party power, sum of max HP / 8 by the difficulty byte A4-31150; the tier window rises with half the highest level). R5's per-area knobs (monster limit
 * 2..6 on most areas), fitted at one level, clamped that scaling, so an over-levelled party won everything. Now:
 * - every area is scored at a level set around its reference level L_a (`--spread 6,3` = L_a - 6, - 3, + 0, + 3, + 6, levels outside 1..20 dropped;
 *   `--weights 1,2,4` = the weights of the outer, inner and centre levels; `--spread 0` = R5b's single level);
 * - `--grid 1,3,6,9,12,15,20`: the level set is that grid plus L_a instead, weight 1 + 3 x max(0, 1 - |L - L_a| / 6);
 * - the monster limit (+0x0A), tier ceiling (+0x0B) and floor (+0x0C) start at MM1's own bytes (getod 0x22 / 0x21 / 0x2F, MM1 level b + 1 = MM2
 *   tier b + 1); `--knobs loose` (default) lets the fit lower the limit only to 8 / 10 / 12 and move the ceiling and floor by one tier, scored over
 *   the level set; `--knobs r5` = R5's search;
 * - the difficulty byte A4-31150 (the converted world's start value, `BalanceTable.difficulty`) is a fit output (`--diff fit`, 0, 1 or 2, chosen at
 *   factor 1 over the level sets), or fixed.
 *
 * Phases:
 * 1. levels: `--levels prior` (default) keeps the committed table's reference levels; `--levels fit` = R5's search, per MM1 screen the lowest level
 *    1..20 at which MM1's policy party wins >= 80% of the area's random fights (`--nlev` fights a level; 20 when none).
 * 2. before: MM1 and MM2 (R4: factor 1, MM1's attrib bytes, difficulty 2) metrics at each area's level set, `--n` fights a side and level.
 * 3. difficulty, then band factors: coordinate descent over the band factors (HP, damage, AC, speed; percent grid), low bands first, each candidate scored
 *    on the areas where the band meets at least 3% of the monsters (`--nfit` fights a level, the same seeds for every candidate), plus a regulariser on the
 *    factors' doublings.
 * 4. areas: per area, the knobs (`--knobs`), kept only when they lower that area's loss.
 * 5. XP: per band, the factor that brings MM2's XP pace to MM1's (closed form over the areas and levels, weighted by the band's share).
 * 6. wandering: the scripted walk (wander.ts): +0x09 and the set-10 extra squares.
 * 7. after: a resample (other seeds) at `--n` a side and level; the tolerance (win 5 points, HP lost 10 points) per area at L_a and averaged over the set.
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
import { TIER_BASE, type M1m2World } from '../world.ts';
import { g } from '../../mm2/rules-mem.ts';
import { DATA_BASE } from '../../mm2/remake/image.ts';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const N = Number(arg('n', '200')), NFIT = Number(arg('nfit', '40')), NLEV = Number(arg('nlev', '60')), SWEEPS = Number(arg('sweeps', '2'));
const WRITE = process.argv.includes('--write');
const POLICY = arg('policy', 'cast') as Policy;
const PRIOR: BalanceTable = JSON.parse(JSON.stringify(BALANCE));   // the committed table at start (R5b's when refitting it)
const OUT = resolve('build/m1m2-balance');
const SALT_AFTER = 0x5a5a5a5a;
/** the factor grid; `--fmin` / `--fmax` bound it (default: R5's whole grid, 20..400; R5b's bounded run at 50..200 did worse on every aggregate: design 8 R5b) */
const FMIN = Number(arg('fmin', '20')), FMAX = Number(arg('fmax', '400'));
const GRID = [20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 115, 130, 150, 175, 200, 250, 300, 350, 400].filter(v => v >= FMIN && v <= FMAX);
const TARGET_WIN = 0.8, MAX_LEVEL = 20;
/** R5c: the level set's offsets (outer first) and the weights (outer .. centre) */
const SPREAD = arg('spread', '6,3').split(',').map(Number).filter(x => x > 0);
const WEIGHTS = arg('weights', '1,2,4').split(',').map(Number);
const KNOBS = arg('knobs', 'loose') as 'loose' | 'r5';
/** R5f: the tier-base shift (tables/balance.ts `tierShift`; default the committed table's), the bands the descent visits (1-based, default all),
 *  the weight multiplier of the level set's cells at L <= 6 (default 1 = R5c's grid weights) and whether a knob may raise the tier floor above MM1's
 *  getod 0x2F (`--floorup yes`, R5c; default no: a raised floor removes the lowest tier MM1 draws at low levels) */
const TIERSHIFT = Number(arg('tiershift', String(PRIOR.tierShift ?? 0)));
const BANDS = arg('bands', '') ? arg('bands', '').split(',').map(x => Number(x) - 1) : Array.from({ length: 12 }, (_, b) => b);
const LOWW = Number(arg('lowweight', '1'));
const FLOORUP = arg('floorup', 'no') === 'yes';
/** R5f: the level cap on the encounter limit (tables/balance.ts `limitCap`, hook H8): `--cap b,f,s` fixed, `--cap none`, or `--cap fit` (chosen among
 *  CAP_CANDIDATES after the difficulty, the lowest loss over the level sets); default the committed table's */
const CAP_ARG = arg('cap', PRIOR.limitCap ? PRIOR.limitCap.join(',') : 'none');
const CAP_CANDIDATES: ([number, number, number] | undefined)[] = [undefined, [5, 4, 1], [5, 3, 1], [6, 4, 2], [6, 6, 3], [5, 5, 2]];
const DIFF = arg('diff', 'fit');
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const w1 = Mm1Engine.load(retailFiles(), 'dosega') as Mm1World;
const d = mm1Data();
const W: M1m2World = builtWorld({ roster: 'mm2', balance: IDENTITY });
const mm2Raw = mm2World().monstersRaw;
const baseAttrib = W.attribRaw.slice();
const baseTier = Array.from({ length: 4 }, (_, i) => W.img[g(TIER_BASE + i) - DATA_BASE]);
const SCREENS = d.screens.length;
const AREAS = arg('areas', '') ? arg('areas', '').split(',').map(Number) : Array.from({ length: SCREENS }, (_, s) => s);

const parties = new Map<number, Mm1Party>();
const party1 = (L: number) => { let p = parties.get(L); if (!p) { p = mm1Party(w1, L); parties.set(L, p); } return p; };

function mm1Metrics(s: number, L: number, n: number, salt = 0): Metrics {
  const a = mm1Area(party1(L).mem, w1.files, s);
  return aggregate(Array.from({ length: n }, (_, k) => mm1Fight(a, fightSeed(s, k, salt), POLICY)));
}
/** apply a table to the shared world: the monster records (band factors), the difficulty byte and screen s's attrib knobs */
function applyTable(t: BalanceTable) {
  W.monstersRaw = buildMonstersRaw(d.exe, mm2Raw, t); W.difficulty = t.difficulty ?? 2;
  // R5f: the tier-base row as world.ts writes it (the user's entries + the shift, floored at 0)
  for (let i = 0; i < 4; i++) W.img[g(TIER_BASE + i) - DATA_BASE] = Math.max(0, Math.min(13, baseTier[i] + (t.tierShift ?? 0)));
  W.ext.limitCap = t.limitCap ?? null;   // R5f: hook H8 reads it
}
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
// R5f `--start prior`: the descent starts from the committed table's band factors (a targeted refit of some bands); default factor 1 (R5c)
if (arg('start', 'identity') === 'prior') table.bands = JSON.parse(JSON.stringify(PRIOR.bands));
table.seed = 0; table.n = N; table.tierShift = TIERSHIFT;
if (CAP_ARG !== 'none' && CAP_ARG !== 'fit') table.limitCap = CAP_ARG.split(',').map(Number) as [number, number, number];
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
/** R5c: area s's level set [level, weight] (weights sum to 1; the centre is L_a) */
const GRIDL = arg('grid', '') ? arg('grid', '').split(',').map(Number) : null;
const levelSet = (s: number): [number, number][] => {
  if (GRIDL) {
    // R5c `--grid`: a fixed level grid plus L_a, weight 1 + 3 x max(0, 1 - |L - L_a| / 6) (the player is anywhere on the grid, most often near L_a)
    const ls = [...new Set([...GRIDL, level[s]])].filter(L => L >= 1 && L <= MAX_LEVEL);
    const ws = ls.map(L => (1 + 3 * Math.max(0, 1 - Math.abs(L - level[s]) / 6)) * (L <= 6 ? LOWW : 1)), tot = ws.reduce((a, b) => a + b, 0);
    return ls.map((L, i) => [L, ws[i] / tot]);
  }
  const out: [number, number][] = [[level[s], WEIGHTS[WEIGHTS.length - 1] ?? 1]];
  SPREAD.forEach((o, i) => { for (const L of [level[s] - o, level[s] + o]) if (L >= 1 && L <= MAX_LEVEL) out.push([L, WEIGHTS[i] ?? 1]); });
  const tot = out.reduce((x, [, w]) => x + w, 0);
  return out.map(([L, w]) => [L, w / tot]);
};
const LSET = new Map(AREAS.map(s => [s, levelSet(s)]));
const key = (s: number, L: number) => `${s}:${L}`;
type PerLevel = Map<string, Metrics>;
/** the weighted loss of area s over its level set */
const setLoss = (ref: PerLevel, ms: PerLevel, s: number) => LSET.get(s)!.reduce((x, [L, w]) => x + w * areaLoss(ref.get(key(s, L))!, ms.get(key(s, L))!), 0);
const setWithin = (ref: PerLevel, ms: PerLevel, s: number) => LSET.get(s)!.reduce((x, [L, w]) => x + w * (within(ref.get(key(s, L))!, ms.get(key(s, L))!) ? 1 : 0), 0);
function mm2Set(t: BalanceTable, s: number, n: number, salt = 0, applied = true): PerLevel {
  const out: PerLevel = new Map();
  for (const [L] of LSET.get(s)!) out.set(key(s, L), mm2Metrics(t, s, L, n, salt, applied));
  return out;
}

// ---- 2. before -----------------------------------------------------------------------------------------------------------------------------------------------
const ref: PerLevel = new Map(), refFit: PerLevel = new Map(), before: PerLevel = new Map();
applyTable(IDENTITY);
for (const s of AREAS) for (const [L] of LSET.get(s)!) {
  ref.set(key(s, L), mm1Metrics(s, L, N, SALT_AFTER));
  refFit.set(key(s, L), mm1Metrics(s, L, NFIT));
  before.set(key(s, L), mm2Metrics(IDENTITY, s, L, N, SALT_AFTER, true));
}
log('before done');

// ---- 3. difficulty, band factors -----------------------------------------------------------------------------------------------------------------------------
const cur: PerLevel = new Map();
const share = (ms: PerLevel, s: number, b: number) => {
  let x = 0;
  for (const [L, w] of LSET.get(s)!) { const m = ms.get(key(s, L))!; const t = m.bands.reduce((a, v) => a + v, 0); if (t) x += (w * m.bands[b]) / t; }
  return x;
};
/** a band's regulariser: 0.01 per area per squared doubling away from 100% (the descent otherwise trades HP for damage without bound to match rounds) */
const reg = (t: BalanceTable, b: number, n: number) => 0.01 * n * (['hp', 'dmg', 'ac', 'spd'] as const).reduce((x, k) => x + Math.log2(t.bands[b][k] / 100) ** 2, 0);
function score(t: BalanceTable, areas: number[], b = -1): { loss: number; ms: PerLevel } {
  applyTable(t);
  const ms: PerLevel = new Map();
  let loss = b >= 0 ? reg(t, b, areas.length) : 0;
  for (const s of areas) { const m = mm2Set(t, s, NFIT); for (const [k, v] of m) ms.set(k, v); loss += setLoss(refFit, m, s); }
  return { loss, ms };
}
if (DIFF === 'fit') {
  let best = Infinity;
  for (const dv of [2, 1, 0]) {
    const r = score({ ...table, difficulty: dv }, AREAS);
    log(`difficulty ${dv}: loss ${r.loss.toFixed(4)}`);
    if (r.loss < best - 1e-9) { best = r.loss; table.difficulty = dv; for (const [k, v] of r.ms) cur.set(k, v); }
  }
} else {
  table.difficulty = Number(DIFF);
  const r = score(table, AREAS);
  for (const [k, v] of r.ms) cur.set(k, v);
}
log('difficulty', table.difficulty);
if (CAP_ARG === 'fit') {
  let best = Infinity;
  for (const c of CAP_CANDIDATES) {
    const r = score({ ...table, limitCap: c }, AREAS);
    log(`cap ${c ? c.join(',') : 'none'}: loss ${r.loss.toFixed(4)}`);
    if (r.loss < best - 1e-9) { best = r.loss; table.limitCap = c; for (const [k, v] of r.ms) cur.set(k, v); }
  }
  log('cap', table.limitCap?.join(',') ?? 'none');
}
for (let sweep = 0; sweep < SWEEPS; sweep++) {
  for (const b of BANDS) {
    const areas = AREAS.filter(s => share(cur, s, b) >= 0.03);
    if (!areas.length) continue;
    for (const k of ['hp', 'dmg', 'ac', 'spd'] as (keyof BandFactors)[]) {
      let best = score(table, areas, b);
      for (const dir of [1, -1]) {
        for (;;) {
          const i = GRID.indexOf(table.bands[b][k]) + dir;
          if (i < 0 || i >= GRID.length) break;
          const t2: BalanceTable = { ...table, bands: table.bands.map((x, j) => (j === b ? { ...x, [k]: GRID[i] } : x)) };
          const r = score(t2, areas, b);
          if (r.loss < best.loss - 1e-9) { best = r; table.bands = t2.bands; } else break;
        }
      }
      for (const [s, m] of best.ms) cur.set(s, m);
      log(`sweep ${sweep} band ${b + 1} ${k} = ${table.bands[b][k]} (areas ${areas.length}, loss ${best.loss.toFixed(4)})`);
    }
  }
}
applyTable(table);

// ---- 4. per-area knobs --------------------------------------------------------------------------------------------------------------------------------------------
for (const s of AREAS) {
  const r = s * 64, ceil0 = baseAttrib[r + 0x0b], floor0 = baseAttrib[r + 0x0c], lim0 = baseAttrib[r + 0x0a];
  let best = setLoss(refFit, mm2Set(table, s, NFIT), s);
  const tryK = (k2: AreaKnobs) => {
    const t2 = { ...table, areas: table.areas.map((x, i) => (i === s ? k2 : x)) };
    const l = setLoss(refFit, mm2Set(t2, s, NFIT), s);
    if (l < best - 0.002) { best = l; table.areas[s] = k2; }
  };
  if (KNOBS === 'r5') {
    for (const lim of [2, 3, 4, 5, 6, 8, 10, 12, 15]) if (lim !== lim0) tryK({ ...table.areas[s], limit: lim });
    for (const c of [ceil0 - 2, ceil0 - 1, ceil0 + 1, ceil0 + 2]) if (c >= Math.max(1, floor0) && c <= 14) tryK({ ...table.areas[s], ceil: c });
  } else {
    // R5c: loose bounds, MM1's own: the limit stays getod 0x22 (or, scored over the level set, 8 / 10 / 12 when MM1's is higher: never the 2..6
    // that clamped MM2's scaling in R5 / R5b); the ceiling and floor may move one tier (never past each other, 1..14)
    for (const lim of [8, 10, 12]) if (lim < lim0) tryK({ ...table.areas[s], limit: lim });
    for (const c of [ceil0 - 1, ceil0 + 1]) if (c >= Math.max(1, floor0) && c <= 14) tryK({ ...table.areas[s], ceil: c });
  }
  const c1 = table.areas[s].ceil || ceil0;
  for (const f of FLOORUP ? [floor0 - 1, floor0 + 1] : [floor0 - 1]) if (f >= 1 && f <= c1) tryK({ ...table.areas[s], floor: f });
  for (const [k, v] of mm2Set(table, s, NFIT)) cur.set(k, v);
}
log('areas done', AREAS.map(s => { const a = table.areas[s]; return a.limit || a.ceil || a.floor ? `${s}:${a.limit}/${a.ceil}/${a.floor}` : ''; }).filter(Boolean).join(' '));

// ---- 5. XP pace --------------------------------------------------------------------------------------------------------------------------------------------------
for (let b = 0; b < 12; b++) {
  let num = 0, den = 0;
  for (const s of AREAS) for (const [L, w] of LSET.get(s)!) {
    const m = cur.get(key(s, L))!, t = m.bands.reduce((a, v) => a + v, 0), sh = t ? (w * m.bands[b]) / t : 0;
    num += sh * refFit.get(key(s, L))!.xp; den += sh * m.xp;
  }
  if (num > 0 && den > 0) table.bands[b].xp = Math.max(10, Math.min(1000, Math.round((100 * num) / den / 5) * 5));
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
const after: PerLevel = new Map(), prior: PerLevel = new Map(), nb = new Map<number, Metrics>();
for (const s of AREAS) for (const [k, v] of mm2Set(table, s, N, SALT_AFTER)) after.set(k, v);
for (const s of AREAS) nb.set(s, mm2Metrics(table, s, level[s], N, SALT_AFTER, true, 'NB'));
log('after done');
// the prior table (R5b's) under this policy, at the same level sets
applyTable(PRIOR);
for (const s of AREAS) for (const [k, v] of mm2Set(PRIOR, s, N, SALT_AFTER)) prior.set(k, v);
applyTable(table);
for (const s of AREAS) applyKnobs(s, table.areas[s]);
const pm = (v: number) => Math.round(v * 1000);
table.metrics = Array.from({ length: SCREENS }, (_, s) => {
  if (!LSET.has(s)) return [];
  const k = key(s, level[s]), a = ref.get(k), b = before.get(k), c = after.get(k);
  return a && b && c ? [pm(a.win), pm(b.win), pm(c.win), pm(a.hpLost), pm(b.hpLost), pm(c.hpLost), Math.round(a.rounds * 10), Math.round(b.rounds * 10), Math.round(c.rounds * 10),
    pm(setWithin(ref, before, s)), pm(setWithin(ref, after, s))] : [];
});
table.version = 4;   // R5f: tierShift

// ---- report -----------------------------------------------------------------------------------------------------------------------------------------------------------
mkdirSync(OUT, { recursive: true });
const f2 = (v: number) => v.toFixed(2);
const lines = [
  `MM1 on MM2, R5f balance fit (${new Date().toISOString()}): policy ${POLICY}, levels ${LEVELS}, ${GRIDL ? `grid ${GRIDL.join(',')}` : `spread ${SPREAD.join(',') || '0'} weights ${WEIGHTS.join(',')}`}, knobs ${KNOBS}, difficulty ${table.difficulty} (${DIFF}), n ${N} a side and level (resample), nfit ${NFIT}, sweeps ${SWEEPS}, factors ${FMIN}..${FMAX}%`,
  'At L_a: area slug       L  | MM1 win hp  rnd | before win hp  rnd | prior win hp  rnd | after win hp  rnd | NB win hp | ok@L b/p/a/nb | set-avg in tol b/p/a | knobs',
];
const at = (ms: PerLevel, s: number) => ms.get(key(s, level[s]))!;
let okB = 0, okA = 0, okP = 0, okN = 0, avB = 0, avP = 0, avA = 0;
for (const s of AREAS) {
  const a = at(ref, s), b = at(before, s), c = at(after, s), p = at(prior, s), v = nb.get(s)!, k = table.areas[s];
  const ok = within(a, c); if (ok) okA++; if (within(a, b)) okB++; if (within(a, p)) okP++; if (within(a, v)) okN++;
  const sb = setWithin(ref, before, s), sp = setWithin(ref, prior, s), sa = setWithin(ref, after, s);
  avB += sb; avP += sp; avA += sa;
  const row = (m: Metrics) => `${f2(m.win)} ${f2(m.hpLost)} ${m.rounds.toFixed(1).padStart(4)}`;
  const yn = (x: boolean) => (x ? 'y' : 'n');
  lines.push(`${String(s).padStart(4)} ${d.screens[s].slug.padEnd(9)} ${String(level[s]).padStart(2)} | ${row(a)} | ${row(b)} | ${row(p)} | ${row(c)} | ${f2(v.win)} ${f2(v.hpLost)} | ${yn(within(a, b))}${yn(within(a, p))}${yn(ok)}${yn(within(a, v))} | ${f2(sb)} ${f2(sp)} ${f2(sa)} | lim ${k.limit} ceil ${k.ceil} floor ${k.floor} wander ${k.wander} extra ${k.extra}`);
}
lines.push('Per level (area L: MM1 win/hp | prior win/hp | after win/hp):');
for (const s of AREAS) lines.push(`${String(s).padStart(4)} ${d.screens[s].slug.padEnd(9)} ` + LSET.get(s)!.slice().sort((x, y) => x[0] - y[0]).map(([L]) => {
  const k = key(s, L), a = ref.get(k)!, p = prior.get(k)!, c = after.get(k)!;
  return `L${L}: ${f2(a.win)}/${f2(a.hpLost)} | ${f2(p.win)}/${f2(p.hpLost)} | ${f2(c.win)}/${f2(c.hpLost)}`;
}).join('  ;  '));
const allKeys = AREAS.flatMap(s => LSET.get(s)!.map(([L, w]) => [key(s, L), w] as [string, number]));
const meanAbsAt = (ms: PerLevel, f: (m: Metrics) => number) => AREAS.reduce((x, s) => x + Math.abs(f(at(ms, s)) - f(at(ref, s))), 0) / AREAS.length;
const meanAbsSet = (ms: PerLevel, f: (m: Metrics) => number) => allKeys.reduce((x, [k, w]) => x + w * Math.abs(f(ms.get(k)!) - f(ref.get(k)!)), 0) / AREAS.length;
lines.push(`within tolerance at L_a: before ${okB} / ${AREAS.length}, prior table ${okP}, after ${okA}, after N/B ${okN}`);
lines.push(`within tolerance, weighted over the level sets (sum of per-area fractions): before ${avB.toFixed(1)}, prior ${avP.toFixed(1)}, after ${avA.toFixed(1)} / ${AREAS.length}`);
for (const [name, f, fmt] of [['win', (m: Metrics) => m.win, f2], ['hp', (m: Metrics) => m.hpLost, f2], ['rounds', (m: Metrics) => m.rounds, (v: number) => v.toFixed(1)]] as const) {
  lines.push(`mean |${name} diff| at L_a (before / prior / after): ${[before, prior, after].map(ms => fmt(meanAbsAt(ms, f))).join(' / ')}; over the sets: ${[before, prior, after].map(ms => fmt(meanAbsSet(ms, f))).join(' / ')}`);
}
lines.push(`mean signed (MM2 - MM1) after, over the sets: win ${f2(allKeys.reduce((x, [k, w]) => x + w * (after.get(k)!.win - ref.get(k)!.win), 0) / AREAS.length)}, hp ${f2(allKeys.reduce((x, [k, w]) => x + w * (after.get(k)!.hpLost - ref.get(k)!.hpLost), 0) / AREAS.length)}`);
lines.push('bands (MM1 level: hp ac dmg spd xp %): ' + table.bands.map((x, b) => `${b + 1}: ${x.hp} ${x.ac} ${x.dmg} ${x.spd} ${x.xp}`).join(' | '));
lines.push(`R5f: tier shift ${table.tierShift ?? 0}, limit cap ${table.limitCap?.join(',') ?? 'none'}, low-level weight ${LOWW}, floor up ${FLOORUP ? 'yes' : 'no'}`);
lines.push('walks (screen: squares steps turns turnsOff stepsLand): ' + AREAS.map(s => `${s}: ${walks[s].squares} ${walks[s].steps} ${walks[s].turns} ${walks[s].turnsOff} ${walks[s].stepsLand}`).join(' | '));
lines.push(`time ${((Date.now() - t0) / 1000).toFixed(0)} s`);
writeFileSync(resolve(OUT, 'report.txt'), lines.join('\n') + '\n');
writeFileSync(resolve(OUT, 'report.json'), JSON.stringify({ policy: POLICY, n: N, nfit: NFIT, level, sets: Object.fromEntries(LSET), table, ref: Object.fromEntries(ref), before: Object.fromEntries(before), prior: Object.fromEntries(prior), after: Object.fromEntries(after), nb: Object.fromEntries(nb), walks }, null, 1));
console.log(lines.join('\n'));

if (WRITE) {
  const p = resolve('tools/mm1-on-mm2/tables/balance.ts');
  const src = readFileSync(p, 'utf8');
  const head = src.slice(0, src.indexOf('// ---- written by balance/fit.ts'));
  const body = [
    '// ---- written by balance/fit.ts --------------------------------------------------------------------------------------------------------------------------------',
    `export const BALANCE: BalanceTable = {`,
    `  version: ${table.version}, seed: ${table.seed}, n: ${table.n}, difficulty: ${table.difficulty ?? 2}, tierShift: ${table.tierShift ?? 0},${table.limitCap ? ` limitCap: [${table.limitCap.join(', ')}],` : ''}`,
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
