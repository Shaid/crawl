/**
 * MM1 on the MM2 engine, round R1: the overland reachability analysis behind the solid-edge choice (docs/mm1-on-mm2/design.md 1.2). From Sorpigal's overland
 * arrival, a breadth-first walk over the 20 sectors under (a) MM1's own refusals (Step, harness) and (b) the hybrid world for each set of MM2 movement
 * skills, with the gates solid (the build's default) or open. Numbers only (screens, squares, region ids, step counts); the report script prints them and
 * writes them into the gitignored build/ directory.
 *
 * `hybridOpen` is the hybrid world's step rule as data (the wall bit MM1's refusal set, the terrain class MM2's check uses, the solid-edge hook);
 * `__tests__/world.test.ts` checks it face by face against MM2's harnessed passability CODE+0x9424 (rules10) on the built bytes plus the hook.
 */
import { mm1Blocked, moveFrom, faceKey, isOverland, overlandArrivals, START_SQUARE, OVERLAND_LO, OVERLAND_HI, type M1m2World } from './world.ts';
import { CLASS_MOUNTAIN, CLASS_FOREST, CLASS_WATER, WATER_SET } from './tables/overland.ts';

export type Skill = 'M' | 'P' | 'W';
export const SKILL_SETS: readonly (readonly Skill[])[] = [[], ['M'], ['P'], ['W'], ['M', 'P'], ['M', 'P', 'W']];
const CLASS_SKILL: Record<number, Skill> = { [CLASS_MOUNTAIN]: 'M', [CLASS_FOREST]: 'P', [CLASS_WATER]: 'W' };
export const START = START_SQUARE;

/** the hybrid world's forward step through face `f` of square `c` on overland screen `s` with these skills (the model `world.test.ts` checks against MM2) */
export function hybridOpen(w: M1m2World, s: number, c: number, f: number, skills: readonly Skill[]): boolean {
  const sc = w.mm1.screens[s];
  if (!mm1Blocked(sc, c, f)) return true;
  if (w.ext.solid.has(faceKey(s, c, f))) return false;
  const [t, x, y] = moveFrom(w.mm1, s, c & 15, c >> 4, f);
  const set = w.ext.info.screens[s].set;
  for (const k of [t * 256 + y * 16 + x, s * 256 + c]) {
    const cl = isOverland(k >> 8) ? w.ext.info.classOf[k] : 0;
    if (cl === CLASS_MOUNTAIN || cl === CLASS_FOREST || (cl === CLASS_WATER && set === WATER_SET)) return skills.includes(CLASS_SKILL[cl]);
  }
  return true;
}

export interface Walk { dist: Int32Array; squares: number; screens: number[]; regions: Map<number, number> }
/** breadth-first from START; `open(s, c, f)` decides a step; dist = steps (-1 unreached) per global square (screen * 256 + cell) */
export function walk(w: M1m2World, open: (s: number, c: number, f: number) => boolean): Walk {
  const dist = new Int32Array(55 * 256).fill(-1);
  const q: number[] = [];
  const [s0, x0, y0] = START;
  dist[s0 * 256 + y0 * 16 + x0] = 0; q.push(s0 * 256 + y0 * 16 + x0);
  for (let h = 0; h < q.length; h++) {
    const i = q[h], s = i >> 8, c = i & 255;
    for (let f = 0; f < 4; f++) {
      if (!open(s, c, f)) continue;
      const [t, x, y] = moveFrom(w.mm1, s, c & 15, c >> 4, f);
      const j = t * 256 + y * 16 + x;
      if (dist[j] < 0) { dist[j] = dist[i] + 1; q.push(j); }
    }
  }
  const screens = new Set<number>(), regions = new Map<number, number>();
  let squares = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] >= 0) {
    squares++; screens.add(i >> 8);
    const r = w.ext.info.regions[i];
    if (!regions.has(r) || dist[i] < regions.get(r)!) regions.set(r, dist[i]);
  }
  return { dist, squares, screens: [...screens].sort((a, b) => a - b), regions };
}

export interface ReachRow { mode: 'mm1' | 'mm1-pass-flag' | 'hybrid' | 'hybrid-gates-open'; skills: string; squares: number; screens: number[]; landRegions: number; newLand: { region: number; size: number; at: number; screens: number[] }[] }
export interface GateGroup { to: number; from: number[]; faces: number; screens: number[]; toSize: number; classes: number[]; firstStep: number }
export interface ReachReport { start: readonly number[]; overland: { squares: number; landRegions: number; pockets: number; arrivals: number }; rows: ReachRow[]; gates: GateGroup[] }

/** the whole report; `gatesOpen` = the same world built with `gates: 'terrain'` (the faces the gates would open) */
export function reachReport(w: M1m2World, gatesOpen: M1m2World): ReachReport {
  const reg = w.ext.info.regions;
  const size = new Map<number, number>(), scr = new Map<number, Set<number>>();
  for (let i = OVERLAND_LO * 256; i < (OVERLAND_HI + 1) * 256; i++) {
    size.set(reg[i], (size.get(reg[i]) ?? 0) + 1);
    if (!scr.has(reg[i])) scr.set(reg[i], new Set()); scr.get(reg[i])!.add(i >> 8);
  }
  const arrivals = new Set(overlandArrivals(w.mm1).map(([s, x, y]) => reg[s * 256 + y * 16 + x]));
  const land = (r: number) => (size.get(r) ?? 0) >= 2 || arrivals.has(r);
  const base = walk(w, (s, c, f) => !mm1Blocked(w.mm1.screens[s], c, f));
  const row = (mode: ReachRow['mode'], skills: readonly Skill[], r: Walk): ReachRow => {
    const lands = [...r.regions].filter(([k]) => land(k));
    return {
      mode, skills: skills.join('') || '-', squares: r.squares, screens: r.screens, landRegions: lands.length,
      newLand: lands.filter(([k]) => !base.regions.has(k)).map(([k, at]) => ({ region: k, size: size.get(k) ?? 0, at, screens: [...(scr.get(k) ?? [])].sort((a, b) => a - b) })).sort((a, b) => a.at - b.at),
    };
  };
  const rows: ReachRow[] = [row('mm1', [], base)];
  // MM1's own wall pass: DS:3C9F non-zero lets the step through wall codes whose getod(0x1E + kind) is 4 (on the overland only the water lanes of seven
  // sectors; the flag is raised by the non-combat spell handler CODE+0x8C77, world.ts QCast): what MM1 itself opens with it
  rows.push(row('mm1-pass-flag', [], walk(w, (s, c, f) => !mm1Blocked(w.mm1.screens[s], c, f, false, true))));
  for (const sk of SKILL_SETS) rows.push(row('hybrid', sk, walk(w, (s, c, f) => hybridOpen(w, s, c, f, sk))));
  const full = walk(gatesOpen, (s, c, f) => hybridOpen(gatesOpen, s, c, f, ['M', 'P', 'W']));
  for (const sk of SKILL_SETS.slice(1)) rows.push(row('hybrid-gates-open', sk, sk.length === 3 ? full : walk(gatesOpen, (s, c, f) => hybridOpen(gatesOpen, s, c, f, sk))));
  // gate groups: by the land region the gated faces enter; `from` = the land regions the faces start from (directly, or behind the pockets they cross)
  const groups = new Map<number, GateGroup>();
  for (const [s, c, f] of w.ext.info.overland.gates) {
    const [t, x, y] = moveFrom(w.mm1, s, c & 15, c >> 4, f);
    const b = t * 256 + y * 16 + x, a = s * 256 + c, to = reg[b];
    let gg = groups.get(to);
    if (!gg) groups.set(to, (gg = { to, from: [], faces: 0, screens: [], toSize: size.get(to) ?? 0, classes: [], firstStep: full.regions.get(to) ?? -1 }));
    gg.faces++;
    if (!gg.screens.includes(s)) gg.screens.push(s);
    for (const r of land(reg[a]) ? [reg[a]] : (w.ext.info.pocketReach.get(a) ?? [])) if (r !== to && !gg.from.includes(r)) gg.from.push(r);
    const cl = w.ext.info.classOf[b] || w.ext.info.classOf[a];
    if (!gg.classes.includes(cl)) gg.classes.push(cl);
  }
  for (const gg of groups.values()) { gg.from.sort((p, q) => p - q); gg.screens.sort((p, q) => p - q); gg.classes.sort((p, q) => p - q); }
  const gates = [...groups.values()].sort((p, q) => (p.firstStep < 0 ? 1e9 : p.firstStep) - (q.firstStep < 0 ? 1e9 : q.firstStep) || p.to - q.to);
  let lands = 0, pockets = 0; for (const [r] of size) { if (land(r)) lands++; else pockets++; }
  return { start: START, overland: { squares: (OVERLAND_HI - OVERLAND_LO + 1) * 256, landRegions: lands, pockets, arrivals: arrivals.size }, rows, gates };
}

/** the report as plain text (integers and screen ids only) */
export function reportText(r: ReachReport): string {
  const L: string[] = [];
  L.push(`MM1 on MM2, overland reachability from screen ${r.start[0]} (${r.start[1]}, ${r.start[2]}); ${r.overland.squares} squares, ${r.overland.landRegions} MM1 land regions, ${r.overland.pockets} pockets, ${r.overland.arrivals} arrival regions`);
  L.push('mode               skills squares screens  land  new land regions (region:size@step)');
  for (const x of r.rows) L.push(`${x.mode.padEnd(18)} ${x.skills.padEnd(6)} ${String(x.squares).padStart(7)} ${String(x.screens.length).padStart(7)} ${String(x.landRegions).padStart(5)}  ${x.newLand.map(n => `${n.region}:${n.size}@${n.at}`).join(' ')}`);
  L.push('', 'gated regions (solid by default; regions are named by their lowest square, screen * 256 + 16 y + x): region, size, gated faces into it, screens of those faces,');
  L.push('classes (1 M, 3 P, 4 W), first step from the start with all skills and the gates open, source regions (count: first five)');
  for (const gg of r.gates) L.push(`${gg.to}  size ${gg.toSize}  faces ${gg.faces}  screens ${gg.screens.join('/')}  classes ${gg.classes.join('/')}  step ${gg.firstStep}  from ${gg.from.length}: ${gg.from.slice(0, 5).join(' ')}`);
  return L.join('\n');
}
