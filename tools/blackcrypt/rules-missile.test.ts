import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { A4Mem } from './rules-spell';
import { BcRng, type RuleTables, type WeaponBase } from './rules';
import { monsterDeath } from './rules-death';
import { weaponBoxClick, scrollRead, detectRoutine, stoneToFlesh, possessionWard, type MissileHooks } from './rules-missile';

// Harness: rules_oracle/vectors_missile.json.gz (make_vectors_missile.py; the real click +0x13768 with its missile paths, the scroll reader +0x10BCE and the routines
// +0x641E / +0x62D0 / +0x61B0 in musashi; every changed A4 byte, the hooked calls and the RNG state). game-rules section 21.
const here = dirname(fileURLToPath(import.meta.url));
const VJ = JSON.parse(readFileSync(resolve(here, 'rules_oracle/vectors.json'), 'utf8'));
const T: RuleTables = VJ.tables; const WB: WeaponBase = VJ.weaponBase;
const gen = resolve(here, 'rules_oracle/generated/vectors_missile.json.gz');
const V = JSON.parse(gunzipSync(readFileSync(existsSync(gen) ? gen : resolve(here, 'rules_oracle/vectors_missile.json.gz'))).toString());
const fam = (f: string) => (V.cases as any[]).filter(c => c.fam === f);
const hex = (r: BcRng) => (r as any).s.map((b: number) => b.toString(16).padStart(2, '0')).join('');
const build = (c: any): A4Mem => {
  const a = new A4Mem();
  // the implicit part of every world: the empty event queue (active head 0x96, free list 0..149)
  a.setB(0x173f, 0x96); a.setB(0x173e, 0);
  for (let i = 0; i < 150; i++) a.setB(0x1036 + 12 * i + 9, i < 149 ? i + 1 : 0x96);
  for (const [k, o, v] of c.pokes as [string, number, number][]) { if (k === 'b') a.setB(o, v); else if (k === 'w') a.setW(o, v); else { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); } }
  return a;
};
/** the oracle's hook log in a comparable form */
function oracleLog(c: any): (string | number)[][] {
  const out: (string | number)[][] = [];
  for (const e of c.out.log as number[][]) {
    const [off, w0, w1, w2, w3, w4, w5, w6, w7] = e;
    switch (off) {
      case 0x4ae: out.push(['sfx', w0]); break;
      case 0x5ea: out.push(['sched', w0 >> 8, ((w1 << 16) | w2) >>> 0, w3 >> 8, w4 >> 8, w5 >> 8, w6 >> 8, w7]); break;
      case 0x1451e: out.push(['melee', w0, w1, w2 >> 8, w3, w4]); break;
      case 0x12fea: out.push(['zap', w0, w1]); break;
      case 0x10bce: out.push(['scroll', w0]); break;
      case 0x17d2a: out.push(['lv', w0]); break;
      case 0xb614: out.push(['scan']); break;
      case 0x1f3a8: out.push(['msg']); break;
      case 0x1fac4: out.push(['cursor']); break;
      case 0x10852: out.push(['pick']); break;
      default: out.push(['call', off, w0, w1, w2, w3, w4]);
    }
  }
  return out;
}
function diffAgainst(c: any, a: A4Mem, before: Map<number, number>, ignore: (o: number) => boolean = () => false): string[] {
  const d: string[] = [];
  const mine = new Map<number, number>();
  for (const [o, v] of a.m) if ((before.get(o) ?? 0) !== v) mine.set(o, v);
  const theirs = new Map<number, number>(Object.entries<number>(c.out.diff).map(([k, v]) => [+k, v]));
  for (const [o, v] of theirs) if (!ignore(o) && mine.get(o) !== v && !(v === 0 && (before.get(o) ?? 0) === 0)) d.push(`mem ${o.toString(16)}: oracle ${v} ts ${mine.get(o)}`);
  for (const [o, v] of mine) if (!ignore(o) && !theirs.has(o) && o >= -0x8000 && o < 0x2000)   // the oracle's diff window is A4-0x8000 .. A4+0x2000
    d.push(`mem ${o.toString(16)}: ts ${v} oracle none`);
  return d;
}
type Log = (string | number)[][];
/** the number-to-text buffer the hit display fills (C runtime helper +0x28012, real in the oracle): UI */
const uiText = (o: number) => (o >= 0x19a8 && o <= 0x19ae) || (o >= 0x1dad && o < 0x1dc8) || (o >= 0x1a00 && o <= 0x1a03);   // + the picker's prompt pointer A4+0x1A00
function hooks(a: A4Mem, rng: BcRng, log: Log, ret: { zap: number; scroll: number }): MissileHooks {
  return {
    sfx: id => log.push(['sfx', id]),
    sched: (type, due, a1, a2, a3, a4, wd) => log.push(['sched', type & 0xff, due >>> 0, a1 & 0xff, a2 & 0xff, a3 & 0xff, a4 & 0xff, wd]),
    melee: (item, ch, first, pos, cd) => log.push(['melee', item, ch, first, pos, cd & 0xffff]),
    useItem: (ch, item) => { log.push(['zap', ch, item]); return ret.zap; },
    scroll: item => { log.push(['scroll', item]); return ret.scroll; },
    death: (P, x, y) => {
      const tmp: Log = [];
      const r = monsterDeath(a, rng, P, x, y, k => tmp.push(['lv', k]));
      if (r.dead) log.push(['sfx', 0], ['scan'], ...tmp);
    },
    ui: (what) => { if (what === 'cursor') log.push(['cursor']); if (what === 'refused') log.push(['msg']); },
  };
}
export function runClick(c: any, mut?: (a: A4Mem) => void, opt: { button?: number; pos?: number } = {}): string[] {
  const a = build(c); const before = new Map(a.m); const rng = new BcRng(c.seed); const log: Log = [];
  if (mut) mut(a);
  weaponBoxClick(a, rng, T, WB, opt.pos ?? c.pos, opt.button ?? c.btn, hooks(a, rng, log, c.ret));
  const d: string[] = [];
  if (hex(rng) !== c.out.seed) d.push('seed');
  const want = JSON.stringify(oracleLog(c)), got = JSON.stringify(log);
  if (want !== got) d.push(`log ${want} vs ${got}`);
  return d.concat(diffAgainst(c, a, before, uiText));
}
/** the scroll reader with its routines hooked: the test returns the oracle's drawn result per routine */
export function runScroll(c: any, alt?: (line: number, off: number, arg: number) => number): string[] {
  const a = build(c); const before = new Map(a.m); const log: Log = [];
  const r = scrollRead(a, c.item, c.pick, alt ?? ((_line, off, arg) => { log.push(['call', off, arg]); return c.rets[off.toString(16)]; }), () => log.push(['msg']));
  const d: string[] = [];
  const want = oracleLog(c).filter(e => e[0] !== 'msg' || true).map(e => e[0] === 'call' ? ['call', e[1], [0x4c46, 0x4e0a, 0x641e].includes(e[1] as number) ? e[2] : e[1] === 0x5070 ? e[2] : 0] : e);
  // the routines without an argument log stack junk in the oracle: compare the argument only where the routine takes one (0x5070: the first word, 2)
  const got = log.map(e => e[0] === 'call' && ![0x4c46, 0x4e0a, 0x641e, 0x5070].includes(e[1] as number) ? ['call', e[1], 0] : e);
  if (JSON.stringify(want) !== JSON.stringify(got)) d.push(`log ${JSON.stringify(want)} vs ${JSON.stringify(got)}`);
  if (((c.out.d0 << 16) >> 16) !== r.ret) d.push(`ret ${c.out.d0} vs ${r.ret}`);
  return d.concat(diffAgainst(c, a, before, uiText));
}
export function runFx(c: any, mut?: (a: A4Mem) => void): string[] {
  const a = build(c); const before = new Map(a.m); const log: Log = [];
  if (mut) mut(a);
  const h = { sfx: (id: number) => log.push(['sfx', id]), sched: (type: number, due: number, a1: number, a2: number, a3: number, a4: number, wd: number) => log.push(['sched', type, due >>> 0, a1, a2, a3, a4, wd]) };
  let ret: number;
  if (c.routine === '641e') { ret = detectRoutine(a, c.level, h); }
  else if (c.routine === '62d0') ret = stoneToFlesh(a, T.statBonusT1, h).ret;
  else { log.push(['pick']); ret = possessionWard(a, c.pick, h); }
  const d: string[] = [];
  const want = oracleLog(c).filter(e => e[0] !== 'call');
  if (JSON.stringify(want) !== JSON.stringify(log)) d.push(`log ${JSON.stringify(want)} vs ${JSON.stringify(log)}`);
  if (((c.out.d0 << 16) >> 16) !== ret) d.push(`ret ${c.out.d0} vs ${ret}`);
  return d.concat(diffAgainst(c, a, before, uiText));
}
const FULL = V.cases.length > 2500;   // coverage floors scale with the set (the committed subset or the generated full set)
const bad = (cs: any[], f: (c: any) => string[]) => cs.map(c => ({ c: { arm: c.arm, pos: c.pos, btn: c.btn, routine: c.routine, pick: c.pick }, d: f(c) })).filter(x => x.d.length);
/** the TS click on a case, for the coverage counts */
function tsClick(c: any) {
  const a = build(c), rng = new BcRng(c.seed), log: Log = [];
  return { r: weaponBoxClick(a, rng, T, WB, c.pos, c.btn, hooks(a, rng, log, c.ret)), log, px: a.w(0x1742), py: a.w(0x1740) };
}
const isMissile = (c: any) => c.arm === 'bow' || c.arm === 'throw' || c.arm === 'throwarrow';

describe('the weapon-box click +0x13768 whole, the missile +0x12E20 / +0x13F10, the scroll reader +0x10BCE vs the real 68k', () => {
  it(`click: ${fam('click').length} cases byte for byte (A4 diff, hook log, RNG)`, () => { expect(bad(fam('click'), c => runClick(c)).slice(0, 3)).toEqual([]); });
  it(`scroll reader: ${fam('scroll').length} cases`, () => { expect(bad(fam('scroll'), c => runScroll(c)).slice(0, 3)).toEqual([]); });
  it(`stone to flesh / detect / possession ward: ${fam('fx').length} cases`, () => { expect(bad(fam('fx'), c => runFx(c)).slice(0, 3)).toEqual([]); });
  it('the vectors exercise every path (shots, throws, hits, kills, stuck arrows, redirected landings, silent flights, wall tails, scrolls, zaps)', () => {
    const k = FULL ? 3 : 1, st: Record<string, number> = {};
    const inc = (n: string) => { st[n] = (st[n] ?? 0) + 1; };
    for (const c of fam('click')) {
      const { r, log, px, py } = tsClick(c);
      inc(r.act + (r.tail ? '+tail' : ''));
      const m = r.missile;
      if (!m) continue;
      if (m.stuck) inc('stuck'); if (m.landed) inc('landed'); if (m.ret & 0x100) inc('hit'); if (log.some(e => e[0] === 'scan')) inc('kill');
      if (m.landed && Math.abs(m.x - px) + Math.abs(m.y - py) > 12) inc('redirected');
      inc(log.some(e => e[0] === 'sfx' && e[1] === 0xb) ? 'sfx11' : 'silent'); inc('blocked' + m.blocked);
    }
    for (const [n, min] of Object.entries({ bow: 0, 'bow+tail': 20, 'throw+tail': 40, 'wall+tail': 10, 'melee+tail': 20, 'zap+tail': 8, zap: 5, 'scroll+tail': 8, scroll: 8, stuck: 8, landed: 40, hit: 10, kill: 3, redirected: 3, sfx11: 30, silent: 20, blocked0: 20, blocked1: 30, blocked2: 4 }))
      expect([n, (st[n] ?? 0) >= min * k, st[n] ?? 0]).toEqual([n, true, st[n] ?? 0]);
  });
  it('the scroll reader and the routines exercise every outcome', () => {
    const sc = fam('scroll');
    expect(sc.filter(c => c.pick === 4).length).toBeGreaterThan(5);
    expect(sc.filter(c => Object.keys(c.out.diff).some(o => +o === -0x6e7a + 0x14 * c.item + 0xc || +o === -0x6e7a + 0x14 * c.item + 0xd || +o === -0x6e7a + 0x14 * c.item + 0xe || +o === -0x6e7a + 0x14 * c.item + 0xf)).length).toBeGreaterThan(10);
    const fx = fam('fx');
    for (const r of ['641e', '62d0', '61b0']) expect(fx.filter(c => c.routine === r).length).toBeGreaterThan(10);
    expect(fx.filter(c => c.routine === '62d0' && Object.keys(c.out.diff).length > 4).length).toBeGreaterThan(5);   // a statue revived
  });
  it('null controls: the side ignored, the STR term of the range ignored, an arrow treated as a dagger, the flight sound without its gate, no tail at a wall all disagree', () => {
    const ms = fam('click').filter(isMissile);
    const side = ms.filter(c => runClick(c, a => { for (let k = 0; k < 4; k++) a.setW(0x19f8 + 2 * k, 0); }).length).length;
    expect(side).toBeGreaterThan(10);
    const str = ms.filter(c => runClick(c, a => { for (let k = 0; k < 4; k++) a.setB(0x1758 + 0xa8 * k + 0x64, 25); }).length).length;
    expect(str).toBeGreaterThan(10);
    const arrow = ms.filter(c => runClick(c, a => { for (let id = 1; id < 200; id++) if (a.b(-0x6e7a + 0x14 * id + 5) === 0x25) a.setB(-0x6e7a + 0x14 * id + 5, 0x28); }).length).length;
    expect(arrow).toBeGreaterThan(10);
    const gate = ms.filter(c => runClick(c, a => { a.setW(0x1e5e, 1); a.setW(0x1754, 50); }).length).length;
    expect(gate).toBeGreaterThan(10);
    // the old sim rule (no cooldown after a blow into a wall): every wall case of the oracle schedules the event 0x14
    const walls = fam('click').filter(c => tsClick(c).r.act === 'wall');
    expect(walls.length).toBeGreaterThan(5);
    expect(walls.every(c => oracleLog(c).some(e => e[0] === 'sched' && e[1] === 0x14))).toBe(true);
  }, 30000);   // five passes over the full generated set when it is present (about 5 s on an idle machine)
});
