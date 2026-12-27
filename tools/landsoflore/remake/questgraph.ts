/**
 * What the game's level scripts need and give, worked out from the user's own script files (never by playing).
 *
 *   npx tsx tools/landsoflore/remake/questgraph.ts
 *
 * Every square's function (and the start-up and monster-death functions) is run symbolically, once for each event of its
 * mask, through all ways of its tests. A call of the game's own with constant arguments that changes the world is an
 * effect; the tests passed on the way to it are its needs. Counts are printed; anything that names a level, a square or
 * a number of the game goes to the gitignored `build/lol-remake/graph.json`.
 *
 * Read from the code, not run: what a function of the game's gives back is left open unless the same way set it before,
 * so ways the game can never take are kept. Item scripts and timed scripts (`.TIM`) are not walked.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { disassembleEmc, type EmcInstruction } from '../decode-emc.ts';
import { loadEmc } from '../emc.ts';
import { loadAssets } from './level-data.ts';

type Assets = NonNullable<Awaited<ReturnType<typeof loadAssets>>>;

export const ENG = 'public/assets/landsoflore/dosvga/engine';
export const OUT = 'build/lol-remake/graph.json';

export type Val = number | ['c', number, Val[]] | ['o', number, Val, Val] | ['u', number, Val] | ['v', string];
export interface Atom { key: string; value: number; op: 'eq' | 'ne' | 'lt' | 'ge' | 'le' | 'gt' }
export interface Effect { key: string; fn: number; args: (number | null)[]; needs: Atom[]; /** for the parts search: a wall value worked out from walls as they stand */ expr?: Val }
export interface Site { level: number; block: number; bit: number; effects: Effect[]; truncated: boolean }

/** an expression that has grown past reading is forgotten (a sum in a loop) */
const depths = new WeakMap<object, number>();
function capped(v: Val): Val {
  if (typeof v === 'number') return v;
  const parts = v[0] === 'c' ? v[2] : v[0] === 'o' ? [v[2], v[3]] : v[0] === 'u' ? [v[2]] : [];
  const d = 1 + parts.reduce<number>((m, x) => Math.max(m, typeof x === 'number' ? 0 : depths.get(x) ?? 1), 0);
  if (d > 5) return ['v', 'deep'];
  depths.set(v, d);
  return v;
}

const BINARY = ['and', 'or', 'eq', 'ne', 'lt', 'le', 'gt', 'ge'] as const;
const s16 = (v: number) => (v << 16) >> 16;

/** `partsgraph.ts` asks for more: tests of a wall and of the party's square, and the effects that move the party or
 *  change a wall. The other users of the graph get what they got before */
let EXT = false;

/** the fact a value reads, or null */
function fact(v: Val): string | null {
  if (typeof v === 'number') return null;
  if (v[0] !== 'c') return null;
  const [, fn, a] = v, n = (i: number) => (typeof a[i] === 'number' ? (a[i] as number) & 0xffff : null);
  if (fn === 8 && n(0) !== null) return `flag:${n(0)}`;
  if (EXT && fn === 1 && n(0) !== null && n(1) !== null) return `wall:${n(0)}:${n(1)! & 3}`;
  if (EXT && fn === 47 && n(0) === 0) return 'party';
  if (fn === 45 && n(0) !== null) return `global:${n(0)}`;
  if (fn === 83) return 'hand';
  if (fn === 18 && n(1) === 4 && typeof a[0] !== 'number' && a[0]![0] === 'c' && a[0]![1] === 83) return 'handkind';
  // the kind of the thing the function was told of (a blow's weapon): for the search it is one that is had
  if (EXT && fn === 18 && n(1) === 4 && typeof a[0] !== 'number' && a[0]![0] === 'v' && a[0]![1] === 'item') return 'handkind';
  if (fn === 133 && n(1) !== null) return `has:${n(1)}`;
  if (fn === 165 && n(2) !== null) return `has:${n(2)}`;
  if (fn === 172 && n(0) !== null) return `has:${n(0)}`;
  if (fn === 160 && n(0) !== null) return `has:${n(0)}`;
  if (fn === 110 && n(0) !== null) return `member:${n(0)}`;
  return null;
}

/** what a test says when its value is true or false; tests of anything else say nothing */
function atoms(v: Val, truth: boolean): Atom[] {
  const f = fact(v);
  if (f) return [{ key: f, value: 0, op: truth ? 'ne' : 'eq' }];
  if (typeof v === 'number') return [];
  if (v[0] === 'u' && v[1] === 0) return atoms(v[2], !truth);
  if (v[0] !== 'o') return [];
  const [, p, a, b] = v;
  if (p === 0) return truth ? [...atoms(a, true), ...atoms(b, true)] : [];
  if (p === 1) return truth ? [] : [...atoms(a, false), ...atoms(b, false)];
  const op = BINARY[p] as Atom['op'] | undefined;
  if (!op) return [];
  const [x, y, flip] = typeof b === 'number' ? [a, b, false] : typeof a === 'number' ? [b, a, true] : [null, 0, false];
  if (x === null) return [];
  const key = fact(x);
  if (!key) return [];
  const mirrored = { eq: 'eq', ne: 'ne', lt: 'gt', gt: 'lt', le: 'ge', ge: 'le' } as const;
  const not = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', le: 'gt', gt: 'le' } as const;
  let o: Atom['op'] = flip ? mirrored[op] : op;
  if (!truth) o = not[o];
  return [{ key, value: s16(y as number), op: o }];
}

export function effectOf(fn: number, a: (number | null)[]): string | null {
  const u = (i: number) => (a[i] === null || a[i] === undefined ? '?' : String(a[i]! & 0xffff));
  switch (fn) {
    case 7: return `flag:${u(0)}=${a[1] === null ? '?' : a[1] ? 1 : 0}`;
    case 46: return `global:${u(0)}`;
    case 60: return `level:${u(0)}@${u(1)}`;
    case 73: case 76: return `give:${u(0)}`;
    case 17: return `put:${u(0)}`;
    case 0: return `wall:${u(0)}`;
    case 52: return `wall:${u(0)}`;
    case 49: return `door:${u(0)}`;
    case 75: return `join:${u(0)}`;
    case 120: return `spell:${u(0)}`;
    case 105: return 'ending';
    case 70: return 'money';
    default: return EXT ? extEffect(fn, a) : null;
  }
}
function extEffect(fn: number, a: (number | null)[]): string | null {
  if (fn === 15) return a[0] === null || a[0] === undefined ? null : `give:${a[0]! & 0xffff}`;   // made, then put or carried
  if (fn === 48 && a[0] === 0) return 'move';
  if (fn === 72) return 'timer';
  if (fn === 132) return 'wall:next';
  return null;
}

interface Run { i: number; sp: number; frame: number; result: Val; st: Val[]; vars: Val[]; needs: Atom[]; known: Map<string, Val>; /** this way told the door's button to leave the door alone (function 134) */ held?: boolean; /** backward jumps taken, by target */ back?: Record<number, number> }

/** all ways through one function for one event */
function walk(code: EmcInstruction[], at: Map<number, number>, start: number, block: number, bit: number): { effects: Effect[]; truncated: boolean } {
  const effects = new Map<string, Effect>();
  const seen = new Set<string>();
  const first: Run = { i: start, sp: 100, frame: 102, result: 0, st: Array<Val>(128).fill(0), vars: Array<Val>(30).fill(0), needs: [], known: new Map() };
  first.vars[0] = bit;
  first.vars[1] = ['v', 'member']; first.vars[2] = ['v', 'item']; first.vars[3] = ['v', 'target']; first.vars[4] = ['v', 'wait'];
  first.vars[5] = block; first.vars[6] = ['v', 'lastDir'];
  const todo: Run[] = [first];
  let steps = 0, truncated = false;
  /** for the parts search: the tests already passed on arriving at a branch in one same state */
  const arrived = new Map<string, Set<string>[]>();
  const covered = (r: Run): boolean => {
    const key = `${r.i}|${r.held ? 1 : 0}|${JSON.stringify([r.st.slice(r.sp, 100), r.vars, r.result])}`;
    const now = new Set(r.needs.map(n => `${n.key} ${n.op} ${n.value}`)), list = arrived.get(key) ?? arrived.set(key, []).get(key)!;
    if (list.some(old => [...old].every(n => now.has(n)))) return true;
    list.push(now);
    return false;
  };
  while (todo.length) {
    const r = todo.pop()!;
    for (;;) {
      if (++steps > 600000) return { effects: [...effects.values()], truncated: true };
      const x = code[r.i];
      if (!x) {
        // a way that ends without having kept the door's button from working
        if (EXT && !r.held && effects.size < 2000) effects.set(`free|${JSON.stringify(r.needs)}`, { key: 'free', fn: -1, args: [], needs: [...r.needs] });
        break;
      }
      r.i++;
      const p = x.param, push = (v: Val) => { r.sp--; r.st[r.sp] = capped(v); }, pop = (): Val => r.st[r.sp++] ?? 0;
      const jump = (to: number) => { r.i = at.get(to) ?? code.length; };
      const stop = () => { r.i = code.length; };
      const slot = (n: number) => n & 127;
      if (r.sp < 1 || r.sp > 120) { truncated = true; break; }
      switch (x.opcode) {
        case 0: {
          // for the parts search a way goes round a loop a bounded number of times: enough for a counted loop, few for a wait
          if (EXT && (at.get(p & 0x7fff) ?? code.length) < r.i - 1) {
            const n = (r.back?.[p] ?? 0) + 1;
            if (n > 24) { stop(); r.held = true; break; }
            r.back = { ...r.back, [p]: n };
          }
          // a loop: the same place in the same state has been walked
          const key = `${p}|${r.sp}|${JSON.stringify([r.st.slice(r.sp, 100), r.vars, r.result, r.needs.length])}`;
          if (seen.has(key)) stop(); else { seen.add(key); jump(p & 0x7fff); }
          break;
        }
        case 1: r.result = s16(p); break;
        case 2:
          if (p === 0) push(r.result);
          else if (p === 1) { const next = code[r.i + 1]?.offset ?? -1; push(next); push(r.frame); r.frame = r.sp + 2; }
          else stop();
          break;
        case 3: case 4: push(s16(p)); break;
        case 5: push(r.vars[p] ?? 0); break;
        case 6: push(r.st[slot(r.frame - (p + 2))]!); break;
        case 7: push(r.st[slot(r.frame + p - 1)]!); break;
        case 8:
          if (p === 0) r.result = pop();
          else if (p === 1) {
            if (r.sp >= 100) { stop(); break; }
            const f = pop(), ret = pop();
            if (typeof f !== 'number' || typeof ret !== 'number') { stop(); break; }
            r.frame = f; jump(ret & 0x7fff);
          } else stop();
          break;
        case 9: r.vars[p] = pop(); break;
        case 10: r.st[slot(r.frame - (p + 2))] = pop(); break;
        case 11: r.st[slot(r.frame + p - 1)] = pop(); break;
        case 12: r.sp += p; break;
        case 13: r.sp -= p; break;
        case 14: {
          const fn = p & 0xff, next = code[r.i], count = next?.opcode === 12 ? next.param : 0;
          const args = Array.from({ length: count }, (_, k) => r.st[r.sp + k] ?? 0);
          const consts = args.map(v => (typeof v === 'number' ? v & 0xffff : null));
          const key = effectOf(fn, consts);
          if (key) {
            const expr = EXT && fn === 0 && consts[2] === null && consts[0] != null ? args[2]! : undefined;
            const id = `${key}|${JSON.stringify(r.needs)}${expr === undefined ? '' : JSON.stringify(expr)}`;
            if (!effects.has(id) && effects.size < 2000) effects.set(id, { key, fn, args: consts, needs: [...r.needs], ...(expr === undefined ? {} : { expr }) });
          }
          if (fn === 7 && consts[0] != null) r.known.set(`flag:${consts[0]}`, consts[1] ? 1 : 0);
          if (fn === 46 && consts[0] != null && typeof args[1] === 'number') r.known.set(`global:${consts[0]}`, args[1]);
          // a wall set by this way is not tested against what it was before
          if (EXT && (fn === 0 || fn === 52 || fn === 132) && consts[0] != null) for (let i = 0; i < 4; i++) r.known.delete(`wall:${consts[0]}:${i}`);
          if (EXT && fn === 134) r.held = consts[0] !== 0;
          const call = capped(['c', fn, args]);
          const f = fact(call);
          r.result = f && r.known.has(f) ? r.known.get(f)! : call;
          break;
        }
        case 15: {
          // a way that has passed every test an earlier one passed here, in the same state, finds nothing new
          if (EXT && covered(r)) { stop(); r.held = true; break; }
          const v = pop();
          if (typeof v === 'number') { if (v === 0) jump(p & 0x7fff); break; }
          const id = JSON.stringify(v);
          if (r.known.has(id)) { if (r.known.get(id) === 0) jump(p & 0x7fff); break; }
          if (todo.length > 4000) { truncated = true; break; }
          const other: Run = { ...r, st: [...r.st], vars: [...r.vars], needs: [...r.needs, ...atoms(v, false)], known: new Map(r.known).set(id, 0) };
          other.i = at.get(p & 0x7fff) ?? code.length;
          const k = `${other.i}|${other.sp}|${JSON.stringify([other.st.slice(other.sp, 100), other.vars, other.needs])}`;
          if (!seen.has(k)) { seen.add(k); todo.push(other); }
          r.needs.push(...atoms(v, true));
          r.known.set(id, 1);
          break;
        }
        case 16: {
          const v = pop();
          if (typeof v === 'number') push(p === 0 ? +!v : p === 1 ? s16(-v) : s16(~v));
          else push(['u', p, v]);
          break;
        }
        case 17: {
          const b = pop(), a = pop();
          if (typeof a === 'number' && typeof b === 'number') {
            const ops = [+(!!a && !!b), +(!!a || !!b), +(a === b), +(a !== b), +(a < b), +(a <= b), +(a > b), +(a >= b), a + b, a - b,
              Math.imul(a, b), b ? Math.trunc(a / b) : 0, a >> (b & 15), a << (b & 15), a & b, a | b, b ? a % b : 0, a ^ b];
            push(s16(ops[p] ?? 0));
          } else push(['o', p, a, b]);
          break;
        }
        case 18: {
          if (r.sp >= 100) { stop(); break; }
          r.result = pop();
          const ret = pop();
          if (typeof ret !== 'number') { stop(); break; }
          jump(ret & 0x7fff);
          break;
        }
        default: stop();
      }
    }
  }
  return { effects: [...effects.values()], truncated };
}

export const INIT_FN = 0x400, DEATH_FN = 0x404;

export function graph(a: Assets, ext = false): Site[] {
  EXT = ext;
  const sites: Site[] = [];
  for (const level of a.levels) {
    for (const file of [level.inf, level.ini]) {
      const code = disassembleEmc(file), at = new Map(code.map((c, i) => [c.offset, i])), script = loadEmc(file);
      script.order.forEach((word, block) => {
        if (word === 0xffff) return;
        const mask = (script.code[2 * word]! << 8) | script.code[2 * word + 1]!;
        const from = at.get(word + 1);
        if (from === undefined) return;
        const special = file === level.ini || block >= 0x400;
        const bits = special ? [0xffff] : Array.from({ length: 16 }, (_, i) => 1 << i).filter(b => mask & b);
        for (const bit of bits) {
          const { effects, truncated } = walk(code, at, from, block, bit);
          sites.push({ level: level.level, block: file === level.ini ? -1 - block : block, bit, effects, truncated });
        }
      });
    }
  }
  // what things do when used: the functions of the things' own script, under level 0 (they run on any level). The
  // block number is the function's: a kind names it
  if (a.itemScript) {
    const code = disassembleEmc(a.itemScript), at = new Map(code.map((c, i) => [c.offset, i])), script = loadEmc(a.itemScript);
    script.order.forEach((word, fn) => {
      if (word === 0xffff) return;
      const from = at.get(word + 1);
      if (from === undefined) return;
      const mask = (script.code[2 * word]! << 8) | script.code[2 * word + 1]!;
      for (const bit of Array.from({ length: 16 }, (_, i) => 1 << i).filter(b => mask & b)) {
        const { effects, truncated } = walk(code, at, from, fn, bit);
        sites.push({ level: 0, block: fn, bit, effects, truncated });
      }
    });
  }
  return sites;
}

export async function assets(): Promise<Assets> {
  return (await loadAssets(async <T>(p: string) => JSON.parse(readFileSync(`${ENG}/${p}`, 'utf8')) as T))!;
}

async function main(): Promise<void> {
  const a = await assets();
  const sites = graph(a);
  mkdirSync('build/lol-remake', { recursive: true });
  writeFileSync(OUT, JSON.stringify(sites));
  const kind = (k: string) => k.split(':')[0]!;
  const links = new Map<string, Set<string>>(), open = new Map<string, number>(), facts = new Set<string>(), needed = new Set<string>();
  for (const s of sites) for (const e of s.effects) {
    const set = links.get(kind(e.key)) ?? links.set(kind(e.key), new Set()).get(kind(e.key))!;
    set.add(`${s.level}/${s.block}/${e.key}`);
    if (e.key.includes('?')) open.set(kind(e.key), (open.get(kind(e.key)) ?? 0) + 1);
    facts.add(e.key);
    for (const n of e.needs) needed.add(n.key);
  }
  console.log('levels', a.levels.length, 'functions walked (by event)', sites.length, 'cut short', sites.filter(s => s.truncated).length);
  console.log('links (square, effect):', [...links].map(([k, v]) => `${k} ${v.size}`).join(', '));
  console.log('effects with an argument left open:', [...open].map(([k, v]) => `${k} ${v}`).join(', ') || 'none');
  const by = new Map<string, number>();
  for (const n of needed) by.set(kind(n), (by.get(kind(n)) ?? 0) + 1);
  console.log('different needs:', [...by].map(([k, v]) => `${k} ${v}`).join(', '));
  const given = new Set([...facts].filter(f => /^flag:\d+=1/.test(f)).map(f => f.replace(/=.*/, '')));
  console.log('flags needed set that no walked script sets:', [...needed].filter(n => n.startsWith('flag:') && !given.has(n)).length);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
