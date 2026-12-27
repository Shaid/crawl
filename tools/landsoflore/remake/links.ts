/**
 * The links of `questgraph.ts`, walked in one carried-on game with a player's commands.
 *
 *   npx tsx tools/landsoflore/remake/links.ts [--seconds 600] [--resume] [--aids] [--walk FILE]
 *
 * A link is one effect of one square's function. It counts as working when the function ran in the game and made that
 * call (seen at the interpreter: the script's call of the game's own is watched, nothing is changed).
 *
 * Debug aids, each counted and printed: health refilled before a command; the level's monsters made to die (their own
 * death state, so what they carry falls and their script runs); the party placed beside the square it is to act on (no
 * path is walked); the remake's level key when no link leads to a level not yet seen. A try that changed nothing is
 * taken back by loading the state from before it, as is one that left the level (the level is left later, on purpose).
 *
 * With `--aids`, more of them, counted too: money topped up, every spell known, a thing a function asks for put in the
 * pack when the party has none, and, when every level has been seen, the level key back to a level where a flag or thing
 * an open link asks for has since become as it asks. Timed scripts (.TIM) set no flags, so the graph holds none.
 *
 * This is no proof that the game can be finished: nothing is fought, no way is walked, and what a level's puzzles need
 * beyond the functions of its squares is not looked for. Counts are printed; the rest goes to `build/lol-remake/`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EmcState, type Native } from '../emc.ts';
import { learnSpell } from '../magic.ts';
import { giveItem } from '../level-natives.ts';
import { SCROLL, HAND, ROW, ROW_PLACES } from '../inventory.ts';
import { makeLolEngine, type LolCmd, type LolState } from './engine.ts';
import { assets, effectOf, OUT, type Site } from './questgraph.ts';

const walkAt = process.argv.indexOf('--walk');
const WALK = walkAt < 0 ? 'build/lol-remake/walk.json' : process.argv[walkAt + 1]!;
const AIDS = process.argv.includes('--aids');
const arg = (name: string, d: number) => { const i = process.argv.indexOf(name); return i < 0 ? d : Number(process.argv[i + 1]); };

/** every call of the game's own the scripts make, as it is made */
let calls: { fn: number; block: number; key: string }[] = [];
const step = EmcState.prototype.step;
EmcState.prototype.step = function (this: EmcState, native: Native) {
  return step.call(this, (fn, s) => {
    const key = effectOf(fn, [s.arg(0), s.arg(1)]);
    if (key) calls.push({ fn, block: s.variable(5), key });
    return native(fn, s);
  });
};

const a = await assets();
const sites = JSON.parse(readFileSync(OUT, 'utf8')) as Site[];
const engine = makeLolEngine(a.levels, a);
const world = { exe: readFileSync('data/landsoflore/dosvga/MAIN.EXE'), ...a };
const t0 = Date.now(), LIMIT = arg('--seconds', 600) * 1000;
const late = () => Date.now() - t0 > LIMIT;

const MEMBER = (m: number) => 0x362d + 0x82 * m, ITEM = (i: number) => 0x1cfd + 16 * i, MONSTER = (i: number) => 0x15fa + 0x2e * i;

/** the links to look for; an argument the walk of the graph left open matches any */
const links = new Map<string, { level: number; block: number; key: string }>();
for (const s of sites) for (const e of s.effects) {
  if (e.key === 'money' || e.key.startsWith('wall:?')) continue;
  links.set(`${s.level}/${s.block}/${e.key}`, { level: s.level, block: s.block, key: e.key });
}
const patterns = [...links].filter(([, l]) => l.key.includes('?')).map(([id, l]) => ({ id, level: l.level, block: l.block, re: new RegExp(`^${l.key.replace(/\?/g, '[0-9]+')}$`) }));
const worked = new Set<string>();
const aids = { refills: 0, deaths: 0, placed: 0, jumps: 0, money: 0, given: 0, spells: 0, returns: 0 };
const problems = new Map<string, number>();
const exits = new Map<string, { from: number; to: number; block: number; bit: number; how: number }>();

let s = engine.newGame(world, 11) as LolState;

/** what was called since the last look, credited to its links; how many are new */
const ran = new Set<string>();
function credit(level: number): number {
  let n = 0;
  for (const c of calls) {
    ran.add(`${level}/${c.block}`); ran.add(`${level}/${-1 - c.block}`);
    // the start-up function and the death function carry their own numbers; the `.INI` one is block -1 - number
    const ids = [`${level}/${c.block}/${c.key}`, `${level}/${-1 - c.block}/${c.key}`];
    for (const p of patterns) if (p.level === level && p.block === c.block && p.re.test(c.key)) ids.push(p.id);
    for (const id of ids) if (links.has(id) && !worked.has(id)) { worked.add(id); n++; }
  }
  calls = [];
  return n;
}

function refill(): void {
  const g = s.g;
  if (AIDS && g.u16(0x81e0) < 20000) { g.w16(0x81e0, 30000); aids.money++; }
  for (let m = 0; m < 4; m++) {
    const at = MEMBER(m);
    if (!(g.f16(at) & 1)) continue;
    const put = (o: number, v: number) => { g.fw8(at + o, v); g.fw8(at + o + 1, v >> 8); };
    if (g.f16(at + 0x39) !== g.f16(at + 0x3b) || g.f16(at) & 0x08) aids.refills++;
    put(0, g.f16(at) & ~0x08);
    put(0x39, g.f16(at + 0x3b)); put(0x3d, g.f16(at + 0x3f));
  }
}

function send(c: LolCmd): void {
  refill();
  const level = s.level;
  for (const e of engine.step(s, [c]) as { type: string; text?: string }[]) {
    if (e.type === 'error') problems.set(`level ${level}: ${e.text}`, (problems.get(`level ${level}: ${e.text}`) ?? 0) + 1);
  }
}

const busy = () => !!s.held || s.talk.pages.length > 0;
/** read on and answer with `button` until nothing waits; false: it never stopped */
function settle(button: number): boolean {
  for (let i = 0; i < 400; i++) {
    if (!busy()) return true;
    const buttons = s.talk.buttons?.labels.length ?? 0;
    send(s.talk.pages.length ? { kind: 'more' } : buttons ? { kind: 'answer', button: Math.min(button, buttons) } : i % 2 ? { kind: 'answer' } : { kind: 'more' });
  }
  return false;
}

/** what a player could tell has changed: flags, words, walls, members, things */
function signature(): string {
  const g = s.g, walls: number[] = [];
  let h = 0;
  for (let b = 0; b < 0x400; b++) for (let i = 0; i < 4; i++) h = (Math.imul(h, 31) + g.u8(g.block(b) + i)) | 0;
  walls.push(h);
  const flags = Buffer.from(g.ds.subarray(0x804c, 0x8134)).toString('base64');
  const members = [0, 1, 2, 3].map(m => (g.f16(MEMBER(m)) & 1 ? Array.from({ length: 11 }, (_, k) => g.f16(MEMBER(m) + 0x50 + 2 * k)).join('.') : '-'));
  const row = Array.from({ length: ROW_PLACES }, (_, i) => g.u16(ROW + 2 * i)).filter(Boolean).sort((x, y) => x - y);
  return `${s.level}|${flags}|${walls}|${members}|${row}|${g.u16(HAND)}`;
}

const at = () => s.g.u16(0x7fd0);
function place(block: number, dir: number): void {
  const g = s.g;
  g.w16(0x7fd0, block); g.w16(0x7fdf, dir);
  const [x, y] = g.coords(block, 0x80, 0x80); g.w16(0x7fd2, x); g.w16(0x7fd4, y);
  aids.placed++;
}

/** the level's monsters die in their own way, so that what they carry falls and their script runs */
function clearLevel(): void {
  const g = s.g, level = s.level;
  const alive = () => Array.from({ length: 30 }, (_, i) => i).filter(i => g.f16(MONSTER(i) + 0x1d) && g.f8(MONSTER(i) + 0x14) < 13);
  const found = alive();
  if (!found.length) return;
  for (const i of found) { g.fw8(MONSTER(i) + 0x14, 12); g.fw8(MONSTER(i) + 0x15, 0); }
  aids.deaths += found.length;
  for (let i = 0; i < 80 && alive().length && s.level === level; i++) { settle(1); send({ kind: 'more' }); }
  settle(1);
  credit(level);
}

const kindOf = (item: number) => s.g.f16(ITEM(item) + 0x0c);
/** take a thing of `kind` from the row into the hand; true when the hand holds one */
function hold(kind: number | null): boolean {
  const g = s.g, hand = g.u16(HAND);
  if (kind !== null && hand && kindOf(hand) === kind) return true;
  const find = (want: (item: number) => boolean) => Array.from({ length: ROW_PLACES }, (_, i) => i).find(i => want(g.u16(ROW + 2 * i)));
  const click = (i: number) => {
    for (let n = 0; n < 60 && (((i - g.u16(SCROLL)) % ROW_PLACES + ROW_PLACES) % ROW_PLACES) > 8; n++) send({ kind: 'rowScroll', step: 1 });
    send({ kind: 'row', place: ((i - g.u16(SCROLL)) % ROW_PLACES + ROW_PLACES) % ROW_PLACES });
  };
  if (kind === null) { if (hand) { const i = find(v => !v); if (i !== undefined) click(i); } return !g.u16(HAND); }
  const i = find(v => !!v && kindOf(v) === kind);
  if (i !== undefined) click(i);
  return !!g.u16(HAND) && kindOf(g.u16(HAND)) === kind;
}

/** points of the view a click is tried at */
const POINTS = [60, 30, 100].flatMap(y => [200, 160, 240, 130, 270].map(x => ({ x, y })));
const FLOOR = [{ x: 150, y: 112 }, { x: 250, y: 112 }, { x: 170, y: 100 }, { x: 230, y: 100 }];

/** the things lying on the level: the party is put beside each and takes it with a click */
/** the aid: a thing of this kind in the pack when there is none */
function supply(kind: number): void {
  const g = s.g;
  if ([...Array.from({ length: ROW_PLACES }, (_, i) => g.u16(ROW + 2 * i)), g.u16(HAND)].some(v => v && kindOf(v) === kind)) return;
  if (!Array.from({ length: ROW_PLACES }, (_, i) => g.u16(ROW + 2 * i)).some(v => !v)) return;
  giveItem(g, kind, 0, 0);
  aids.given++;
}

function collect(): void {
  const g = s.g, level = s.level;
  for (let b = 0; b < 0x400 && !late(); b++) {
    let id = g.u16(g.block(b) + 4);
    const here: number[] = [];
    for (let n = 0; id && n < 40; n++) {
      if (!(id & 0x8000)) here.push(id);
      id = g.f16(id & 0x8000 ? MONSTER(id & 0x7fff) : ITEM(id));
    }
    for (const item of here) {
      if (Array.from({ length: ROW_PLACES }, (_, i) => g.u16(ROW + 2 * i)).includes(item) || !hold(null)) continue;
      const before = engine.save(s);
      let got = false;
      for (let d = 0; d < 4 && !got; d++) {
        place(g.newBlock(b, d ^ 2), d);
        for (let x = 100; x < 300 && !got; x += 12) for (let y = 118; y > 76 && !got; y -= 6) {
          send({ kind: 'click', at: { x, y } });
          if (s.level !== level || busy()) { settle(1); break; }
          got = !!g.u16(HAND);
          if (s.g !== g) return;
        }
      }
      if (got) hold(null);
      else { s = engine.restore(world, before) as LolState; return; }
    }
  }
}

/** the ways of setting a square's function off, by the bit of its mask */
function ways(site: Site): (() => void)[] {
  const out: (() => void)[] = [], b = site.block, bit = site.bit, g = () => s.g;
  const stopper = (n: number) => () => calls.slice(n).some(c => c.block === b);
  const beside = (act: () => void) => { for (let d = 0; d < 4; d++) out.push(() => { place(g().newBlock(b, d ^ 2), d); if (at() !== b) act(); }); };
  if (bit === 0x40) beside(() => { const done = stopper(calls.length); for (const p of POINTS) { send({ kind: 'click', at: p }); if (done() || busy()) break; } });
  else if (bit === 0x80 || bit === 0x8000) beside(() => { for (const p of FLOOR) { if (!g().u16(HAND)) break; send({ kind: 'click', at: { x: p.x, y: 40 } }); settle(1); for (let i = 0; i < 12; i++) send({ kind: 'more' }); } });
  else if (bit === 0x20) out.push(() => { place(b, 0); for (let line = 0; line < 6; line++) { send({ kind: 'magic', member: 0 }); send({ kind: 'spell', line }); send({ kind: 'strength', member: 0, power: 0 }); settle(1); } });
  else {
    beside(() => { if (g().passable(g().newBlock(at(), g().u16(0x7fdf)), g().u16(0x7fdf))) { send({ kind: 'move', dir: 'forward' }); settle(1); send({ kind: 'move', dir: 'back' }); } });
    out.push(() => { place(b, 0); send({ kind: 'turn', dir: 'left' }); settle(1); send({ kind: 'turn', dir: 'right' }); });
    out.push(() => { place(b, 0); for (const p of FLOOR) { send({ kind: 'click', at: p }); settle(1); } });
    if (bit === 0x400) out.push(() => { place(b, 0); for (let m = 0; m < 3; m++) { send({ kind: 'use', member: m }); settle(1); send({ kind: 'attack', member: m }); settle(1); } });
  }
  return out;
}

const wantedKinds = (list: Site[]) => new Set(list.flatMap(x => x.effects.flatMap(e => e.needs))
  .filter(n => (n.key.startsWith('has:') || n.key === 'handkind') && n.op !== 'eq' || n.key === 'handkind')
  .map(n => (n.key === 'handkind' ? n.value & 0xffff : Number(n.key.slice(4)))));
const holds = (site: Site): (number | null)[] => [null, ...wantedKinds([site]),
  // a function that asks for a thing in hand: every kind in the pack is tried
  ...(site.effects.some(e => e.needs.some(n => n.key === 'hand' && n.op !== 'eq'))
    ? [...new Set(Array.from({ length: ROW_PLACES }, (_, i) => s.g.u16(ROW + 2 * i)).filter(Boolean).map(kindOf))] : [])];
const idsOf = (site: Site) => site.effects.filter(e => e.key !== 'money' && !e.key.startsWith('wall:?')).map(e => `${site.level}/${site.block}/${e.key}`);

let version = 0;
const seenAt = new Map<number, number>();

/** every function of the level, until a whole round changes nothing */
function visit(level: number): void {
  const list = sites.filter(x => x.level === level && x.block >= 0 && x.block < 0x400 && x.effects.length);
  seenAt.set(level, version);
  // first with the monsters as they are (what they are doing is read by scripts), then with the aid
  for (const aided of [false, true]) {
    if (aided && [...exits.values()].some(x => x.from === level && !seenAt.has(x.to))) { seenAt.set(level, -1); return; }
    for (let round = 0; round < 6 && !late() && s.level === level; round++) {
      let changed = false;
      collect();
      for (const site of list) {
        if (late()) break;
      const levels = site.effects.filter(e => e.key.startsWith('level:'));
      const open = idsOf(site).some(id => !worked.has(id));
      if (!open && !(levels.length && ![...exits.values()].some(x => x.from === level && x.block === site.block))) continue;
      const kinds = holds(site);
      const list2 = ways(site);
      search: for (const kind of kinds) {
        for (let how = 0; how < list2.length; how++) for (const button of [1, 2, 3]) {
          const before = engine.save(s), was = signature();
          settle(1);
          if (AIDS && kind !== null) supply(kind);
          if (!hold(kind)) break;
          calls = [];
          if (aided) clearLevel();
          list2[how]!();
          const asked = s.talk.buttons?.labels.length ?? 0;
          const stopped = settle(button);
          if (!stopped) problems.set(`level ${level}: a wait that did not end`, (problems.get(`level ${level}: a wait that did not end`) ?? 0) + 1);
          const ran = calls.some(c => c.block === site.block || c.block < 0);
          const credited = credit(level);
          if (s.level !== level) {
            exits.set(`${level}>${s.level}`, { from: level, to: s.level, block: site.block, bit: site.bit, how });
            s = engine.restore(world, before) as LolState;
            break search;
          }
          const moved = signature() !== was;
          if (credited && moved) { changed = true; version++; }
          else s = engine.restore(world, before) as LolState;
          if (idsOf(site).every(id => worked.has(id))) break search;
          if (!ran || (!asked && button === 1)) break;           // nothing ran, or nothing to choose
          if (late()) break search;
        }
      }
    }
      if (!changed) break;
    }
    if (aided && s.level === level && !late()) {
      // the monsters' death function, kept when it made a link work
      const before = engine.save(s);
      calls = [];
      clearLevel();
      settle(1);
      if (credit(level)) version++; else if (s.level !== level) s = engine.restore(world, before) as LolState;
    }
  }
  seenAt.set(level, version);
}

/** go through a known link to another level; false: it no longer leads there */
function leave(x: { from: number; to: number; block: number; bit: number; how: number }): boolean {
  const site = sites.find(v => v.level === x.from && v.block === x.block && v.bit === x.bit)!;
  for (const kind of holds(site)) for (const button of [1, 2, 3]) {
    const before = engine.save(s);
    settle(1);
    if (!hold(kind)) continue;
    calls = [];
    ways(site)[x.how]!();
    settle(button);
    credit(x.from);
    if (s.level === x.to) return true;
    s = engine.restore(world, before) as LolState;
  }
  return false;
}

/** the first link of the shortest way to a level not yet seen, or seen before the last change */
function next(): { from: number; to: number; block: number; bit: number; how: number } | null {
  for (const stale of [false, true]) {
    const queue: [number, ReturnType<typeof next>][] = [[s.level, null]], seen = new Set([s.level]);
    while (queue.length) {
      const [level, first] = queue.shift()!;
      for (const x of exits.values()) {
        if (x.from !== level || seen.has(x.to)) continue;
        seen.add(x.to);
        const way = first ?? x;
        if (!seenAt.has(x.to) || (stale && seenAt.get(x.to)! < version)) return way;
        queue.push([x.to, way]);
      }
    }
  }
  return null;
}

if (process.argv.includes('--resume') && existsSync(WALK)) {
  const w = JSON.parse(readFileSync(WALK, 'utf8')) as { save: string; worked: string[]; aids: typeof aids; exits: [string, { from: number; to: number; block: number; bit: number; how: number }][]; seenAt: [number, number][]; version: number; broken: string[]; ran?: string[] };
  for (const id of w.ran ?? []) ran.add(id);
  s = engine.restore(world, Buffer.from(w.save, 'base64')) as LolState;
  for (const id of w.worked) worked.add(id);
  Object.assign(aids, w.aids);
  for (const [k, v] of w.exits) exits.set(k, v);
  for (const [k, v] of w.seenAt) seenAt.set(k, v);
  version = w.version;
} else {
  send({ kind: 'champion', n: 0 });
  settle(1);
  if (AIDS) for (let n = 0; n < 7; n++) { learnSpell(s.g, n, () => {}); aids.spells++; }
  credit(s.level);
}

/** a level with an open link whose flags are now as it asks, not tried since the last change */
const triedBack = new Map<number, number>();
function returnTo(): number | undefined {
  const flag = (n: { key: string; value: number; op: string }) => !n.key.startsWith('flag:')
    || (!!((s.g.u16(0x804c + 2 * (+n.key.slice(5) >> 4)) >> (+n.key.slice(5) & 15)) & 1)) === ((n.op === 'ne') === (n.value === 0));
  for (const x of sites) {
    if (x.block < 0 || x.block >= 0x400 || triedBack.get(x.level) === version) continue;
    if (x.effects.some(e => links.has(`${x.level}/${x.block}/${e.key}`) && !worked.has(`${x.level}/${x.block}/${e.key}`)
      && e.needs.some(n => n.key.startsWith('flag:') && n.op === 'ne' && n.value === 0) && e.needs.every(flag))) {
      triedBack.set(x.level, version);
      return x.level;
    }
  }
  return undefined;
}

const broken: string[] = [], order: number[] = [];
let visits = 0;
while (!late() && visits < 200) {
  const level = s.level;
  order.push(level);
  visits++;
  visit(level);
  if (late()) { seenAt.delete(level); break; }
  writeFileSync(WALK, JSON.stringify({ save: Buffer.from(engine.save(s)).toString('base64'), worked: [...worked], aids, exits: [...exits], seenAt: [...seenAt], version, broken, ran: [...ran] }));
  console.log(`visit ${visits}: level ${s.level}, links ${worked.size}/${links.size}, levels ${seenAt.size}, ${Math.round((Date.now() - t0) / 1000)}s`);
  const x = next();
  if (x && leave(x)) { settle(1); continue; }
  if (x) { broken.push(`${x.from}>${x.to}`); exits.delete(`${x.from}>${x.to}`); continue; }
  const unseen = a.levels.map(l => l.level).filter(n => !seenAt.has(n)).sort((p, q) => p - q)[0];
  if (unseen === undefined) {
    const back = AIDS ? returnTo() : undefined;
    if (back === undefined) break;
    aids.returns++;
    seenAt.delete(back);
    console.log(`  back to level ${back}`);
    for (let i = 0; i < 40 && s.level !== back; i++) { settle(1); send({ kind: 'level', step: s.level < back ? 1 : -1 }); }
    settle(1);
    credit(s.level);
    continue;
  }
  // the remake's own level key: no link found leads there from what has been walked
  aids.jumps++;
  console.log(`  jump to level ${unseen}`);
  for (let i = 0; i < 40 && s.level !== unseen; i++) { settle(1); send({ kind: 'level', step: s.level < unseen ? 1 : -1 }); }
  settle(1);
  credit(s.level);
}
writeFileSync(WALK, JSON.stringify({ save: Buffer.from(engine.save(s)).toString('base64'), worked: [...worked], aids, exits: [...exits], seenAt: [...seenAt], version, broken, ran: [...ran] }));

const by = new Map<string, [number, number]>();
for (const [id, l] of links) {
  const k = l.key.split(':')[0]!.replace(/=.*/, '');
  const v = by.get(k) ?? by.set(k, [0, 0]).get(k)!;
  v[1]++; if (worked.has(id)) v[0]++;
}
console.log('links working', worked.size, 'of', links.size, [...by].map(([k, v]) => `${k} ${v[0]}/${v[1]}`).join(', '));
console.log('levels walked', seenAt.size, 'level changes by a link', exits.size, 'links that stopped leading there', broken.length);
console.log('aids', JSON.stringify(aids));
console.log('errors', [...problems].reduce((n, [, v]) => n + v, 0), [...problems].slice(0, 8));

// why a link is open. A function is "seen to run" when any call of its that could be an effect was watched
const needsOf = new Map<string, { key: string; value: number; op: string }[][]>();
for (const x of sites) for (const e of x.effects) {
  const id = `${x.level}/${x.block}/${e.key}`;
  (needsOf.get(id) ?? needsOf.set(id, []).get(id)!).push(e.needs);
}
const g = s.g;
const kinds = new Set([...Array.from({ length: ROW_PLACES }, (_, i) => g.u16(ROW + 2 * i)), g.u16(HAND)].filter(Boolean).map(kindOf));
const met = (n: { key: string; value: number; op: string }) => {
  const [k, v] = n.key.split(':') as [string, string];
  if (k === 'flag') return (!!((g.u16(0x804c + 2 * (+v >> 4)) >> (+v & 15)) & 1)) === ((n.op === 'ne') === (n.value === 0));
  if (k === 'has') return kinds.has(+v) || n.op === 'eq';
  return true;                                             // words, members and the hand change as they go
};
const why = new Map<string, number>();
const open = [...links].filter(([id]) => !worked.has(id)).map(([id, l]) => {
  const reason = !seenAt.has(l.level) ? 'level not walked'
    : l.block < 0 || l.block >= 0x400 ? 'start-up or death function, not set off'
    : !ran.has(`${l.level}/${l.block}`) ? 'function not seen to make any such call'
    : needsOf.get(id)!.every(list => list.some(n => !met(n))) ? 'it ran; a flag or thing it tests is not as this way needs'
    : 'it ran; another way through it was taken';
  why.set(reason, (why.get(reason) ?? 0) + 1);
  return { id, reason };
});
console.log('open, by reason', JSON.stringify([...why]));
writeFileSync('build/lol-remake/walk-open.json', JSON.stringify(open));
