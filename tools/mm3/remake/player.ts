/**
 * A player for the MM3 engine that tries to get on: it maps what it walks, fights or runs by how fights have gone,
 * rests, heals, trains, buys food, gear and spells, saves, and loads after a lost party.
 *
 *   npx tsx tools/mm3/remake/player.ts [--seed N] [--steps N] [--seconds N] [--made N] [--verbose]
 *
 * A player's keys only: no warps, no topped-up health or money, no search on copies of the game. What it decides by is
 * the view: the lines of the screens it opens, the log, the party strip and the fight's names. Two shortcuts a player
 * has less exactly: the strip's numbers (hit points, spell points, level, condition) are taken from the view without
 * opening a page, and the square and facing the view carries are used for its own map. It never types an answer.
 * Spells are told apart by words in their names, read from the user's files at run time. Saves are the engine's.
 * What it writes goes to gitignored `build/mm3-longplay/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Mm3State, Mm3View } from './engine.ts';
import { keyCommand, loadEngine } from './longplay.ts';

const SAVE = '@save', LOAD = '@load';
type Brain = Generator<string, void, Mm3View>;
/** facing 0..3 and the step it makes */
const DX = [0, 0, 1, -1], DY = [1, -1, 0, 0];
const HEALS = /aid|heal|cure wounds|revit/i;

interface Cell { blocked: Set<number>; tried: Map<number, number>; visits: number }
interface Door { cell: string; facing: number }
export interface Memory {
  rnd: (n: number) => number;
  cells: Map<string, Cell>;
  /** where a step from a square in a direction led */
  trans: Map<string, string>;
  doors: Map<string, Door>;
  /** the lowest level of the party at which a kind of foes still beat or chased it */
  danger: Map<string, number>;
  /** squares where it went badly, with the level at the time */
  bad: Map<string, number>;
  spells: Map<number, string[]>;
  useless: Set<string>;
  maxHp: number[]; maxSp: number[]; xp: number[]; need: number[]; food: number; gold: number; ac: number[];
  bought: Set<string>;
  /** maps where the party has been lost: how often, and the lowest level it has been lost at last */
  badMaps: Map<number, { times: number; level: number }>;
  outdoors: Set<number>;
  /** where a yes at a square's question led, and the one answered last */
  leads: Map<string, number>; asked: { key: string; map: number } | null;
  /** the last fight met, for what a player remembers after loading */
  last_fight: { foes: string; cell: string; map: number; level: number } | null;
  /** how often each thing was done */
  did: Record<string, number>;
  savedLevel?: number;
  /** training has been refused for money: finds are to be sold */
  poor?: boolean;
  /** something has been bought since the party was made */
  geared?: boolean;
  made: number;
  keys: number;
  last: Record<string, number>;
}

export function newMemory(seed: number): Memory {
  let r = seed * 2654435761 >>> 0 || 1;
  const rnd = (n: number) => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r % n; };
  return { rnd, cells: new Map(), trans: new Map(), doors: new Map(), danger: new Map(), bad: new Map(), spells: new Map(), useless: new Set(), maxHp: [], maxSp: [], xp: [], need: [], food: 1, gold: 0, ac: [], bought: new Set(), badMaps: new Map(), outdoors: new Set(), leads: new Map(), asked: null, last_fight: null, did: {}, made: 0, keys: 0, last: {} };
}

const here = (v: Mm3View) => `${v.map}:${v.x},${v.y}`;
const down = (p: Mm3View['party'][number]) => p.dead || p.hp <= 0 || p.condition !== '';
const lowest = (v: Mm3View) => Math.min(...v.party.map(p => p.level));
const foesOf = (v: Mm3View) => [...new Set((v.fight?.foes ?? []).flatMap(f => (f ? [f.name] : [])))].sort().join('+');
const screenLines = (v: Mm3View) => v.screen?.lines ?? [];
const text = (v: Mm3View) => [...v.window, ...screenLines(v)].join('\n');

export function* brain(mem: Memory, made: number, first: Mm3View): Brain {
  let v = first;
  // read through calls: the view changes at every key, which the compiler cannot see
  const sk = (): string | undefined => v.screen?.kind, ak = (): string | undefined => v.ask?.kind;
  const creation = () => (v.inn?.screen === 'create' ? v.inn : null), listed = () => (v.inn?.screen === 'roster' ? v.inn : null);
  const did = (k: string) => { mem.did[k] = (mem.did[k] ?? 0) + 1; };
  const since = (k: string) => mem.keys - (mem.last[k] ?? -1e9);
  const stamp = (k: string) => { mem.last[k] = mem.keys; };
  let last = '';
  function* press(k: string): Generator<string, Mm3View, Mm3View> { mem.keys++; last = k; v = yield k; return v; }
  const interrupted = () => v.lost || v.fight !== null || v.ask !== null;
  function* close() { for (let i = 0; i < 8 && v.screen && !v.ask; i++) yield* press('Escape'); }
  const cell = (k: string) => { let c = mem.cells.get(k); if (!c) { c = { blocked: new Set(), tried: new Map(), visits: 0 }; mem.cells.set(k, c); } return c; };
  const hpShare = () => v.party.reduce((s, p, i) => s + Math.max(0, p.hp) / Math.max(p.hp, mem.maxHp[i] ?? p.hp, 1), 0) / v.party.length;

  // ---------------------------------------------------------------- pages
  function* page(i: number) {
    yield* press(`F${i + 1}`);
    if (sk() !== 'page') return false;
    const t = screenLines(v).join('\n');
    const hp = /M HP (-?\d+)\/(\d+)/.exec(t), sp = /N SP (\d+)\/(\d+)/.exec(t), xp = /R XP (\d+)/.exec(t), gold = /S Gold (\d+)/.exec(t), food = /U Food (\d+)/.exec(t), ac = /L AC (\d+)/.exec(t);
    if (hp) mem.maxHp[i] = Number(hp[2]);
    if (sp) mem.maxSp[i] = Number(sp[2]);
    if (xp) mem.xp[i] = Number(xp[1]);
    if (gold) mem.gold = Number(gold[1]);
    if (food) mem.food = Number(food[1]);
    if (ac) mem.ac[i] = Number(ac[1]);
    return true;
  }
  function* look() {
    stamp('look');
    for (let i = 0; i < v.party.length; i++) {
      if (interrupted()) return;
      if (yield* page(i)) yield* close();
    }
  }

  // ---------------------------------------------------------------- items
  // a service's screens come as window lines, a member's item screen as a screen of its own
  const rows = () => [...v.window, ...screenLines(v)].flatMap(l => { const m = /^([1-9])[ >](.*?)(?: \((.*)\))?(?: {2}(\d+))?$/.exec(l); return m ? [{ n: Number(m[1]), name: m[2]!, state: m[3] ?? '', price: Number(m[4] ?? 0) }] : []; });
  /** wear what can be worn; a thing in the way is swapped and swapped back when the armour class got no better */
  function* equip(i: number) {
    if (!(yield* page(i))) return;
    yield* press('KeyI');
    const refused = new Set<string>();
    for (let turn = 0; turn < 8 && sk() === 'items' && !interrupted(); turn++) {
      const free = rows().find(r => !/held|worn|ring|medal|broken/.test(r.state) && !refused.has(r.name));
      if (!free) break;
      refused.add(free.name);
      yield* press('KeyE');
      yield* press(`Digit${free.n}`);
      const said = text(v);
      const other = /Take off the (.+) first/.exec(said)?.[1];
      if (/Press Enter/.test(said)) yield* press('Enter');
      if (rows().some(r => r.name === free.name && /held|worn|ring|medal/.test(r.state))) { did('wore'); continue; }
      if (other && mem.bought.has(`${i}:${free.name}`)) {
        const old = rows().find(r => r.name === other && /held|worn/.test(r.state));
        if (!old) continue;
        yield* press('KeyR'); yield* press(`Digit${old.n}`);
        if (/Press Enter/.test(text(v))) yield* press('Enter');
        yield* press('KeyE'); yield* press(`Digit${free.n}`);
        if (/Press Enter/.test(text(v))) yield* press('Enter');
        did('swapped');
      }
    }
    yield* close();
  }

  // ---------------------------------------------------------------- spells
  const spellsOf = (i: number) => mem.spells.get(i) ?? [];
  const bookRows = () => screenLines(v).flatMap(l => { const m = /^(\d)[ >](.*) \((\d+) sp/.exec(l); return m ? [{ key: `Digit${m[1]}`, name: m[2]!, sp: Number(m[3]) }] : []; });
  function* readBook(i: number) {
    yield* press('KeyC');
    if (sk() !== 'spell') return;
    if (!v.fight) yield* press(`F${i + 1}`);
    if (sk() !== 'spell' || !screenLines(v)[0]?.startsWith(v.party[i]!.name)) { yield* close(); return; }
    yield* press('KeyN');
    const all: string[] = [];
    for (let p = 0; p < 4 && sk() === 'book'; p++) {
      const found = bookRows().map(r => `${r.name}|${r.sp}`).filter(x => !all.includes(x));
      if (!found.length) break;
      all.push(...found);
      yield* press('PageDown');
    }
    mem.spells.set(i, all);
    yield* press('Escape');
    yield* press('Escape');
  }
  /** cast by the caster's own screens; `true` when the cast was sent */
  function* cast(i: number, name: string, target: number) {
    yield* press('KeyC');
    if (sk() !== 'spell') return false;
    if (!v.fight) yield* press(`F${i + 1}`);
    if (sk() !== 'spell' || !screenLines(v)[0]?.startsWith(v.party[i]!.name)) { yield* close(); return false; }
    if (!screenLines(v)[1]?.startsWith(`${name} (`)) {
      yield* press('KeyN');
      for (let p = 0; p < 5 && sk() === 'book'; p++) {
        const row = bookRows().find(r => r.name === name);
        if (row) { yield* press(row.key); yield* press('Enter'); break; }
        yield* press('PageDown');
      }
    }
    for (let t = 0; t < 3 && v.screen && v.screen.kind !== 'spell'; t++) yield* press('Escape');
    if (sk() !== 'spell' || !screenLines(v)[1]?.startsWith(`${name} (`)) { yield* close(); return false; }
    yield* press('KeyC');
    for (let t = 0; t < 4 && v.screen && !v.ask; t++) {
      const kind: string = v.screen.kind;
      yield* press(kind === 'member' ? `Digit${target + 1}` : kind === 'element' ? 'KeyF' : kind === 'message' || kind === 'number' ? 'Enter' : 'Escape');
    }
    return true;
  }
  const affordable = (i: number, want: (name: string) => boolean) => spellsOf(i).map(x => x.split('|')).filter(([n, c]) => want(n!) && Number(c) <= (v.party[i]?.sp ?? 0)).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0];
  const mostHurt = (share: number) => {
    let best = -1, at = share;
    v.party.forEach((p, i) => { const s = p.dead ? 1 : p.hp / Math.max(p.hp, mem.maxHp[i] ?? 1, 1); if (s < at) { best = i; at = s; } });
    return best;
  };

  // ---------------------------------------------------------------- fights
  let fighting = '', running = false, tries = 0;
  function* fightTurn() {
    const key = foesOf(v), at = here(v);
    if (!fighting) { fighting = key || '?'; did('fights'); running = false; tries = 0; mem.last_fight = { foes: key, cell: at, map: v.map, level: lowest(v) }; }
    const count = v.fight!.foes.filter(f => f).length;
    const lost = v.party.filter(down).length;
    const feared = (mem.danger.get(key) ?? 0) >= lowest(v);
    // running is tried while it can help; after many tries in vain the party fights on
    if (!running && tries < 2 * v.party.length && (lost >= Math.ceil(v.party.length / 2) || hpShare() < (feared ? 0.5 : 0.3))) {
      running = true;
      did('ran');
      mem.danger.set(key, Math.max(mem.danger.get(key) ?? 0, lowest(v)));
      mem.bad.set(at, lowest(v));
    }
    if (running && ++tries > 2 * v.party.length) running = false;
    const i = v.fight!.actor;
    if (v.screen) { yield* close(); return; }
    if (running) { yield* press('KeyR'); return; }
    if (i >= 0 && spellsOf(i).length) {
      const hurt = mostHurt(0.45), heal = affordable(i, n => HEALS.test(n));
      if (hurt >= 0 && heal && (yield* cast(i, heal, hurt))) { did('healed in a fight'); return; }
      const attack = count >= 2 || hpShare() < 0.7 ? affordable(i, n => !HEALS.test(n) && !mem.useless.has(n) && !/light|detect|awaken|walk|jump|beacon|portal|location|eagle|wizard|levitate|food|create|protect|bless|power|heroism|shield|holy bonus/i.test(n)) : undefined;
      if (attack) {
        const before = JSON.stringify(v.fight?.foes), sp = v.party[i]!.sp;
        if (yield* cast(i, attack, 0)) {
          did('cast at foes');
          if (v.fight && JSON.stringify(v.fight.foes) === before && v.party[i]!.sp < sp && mem.rnd(3) === 0) mem.useless.add(attack);
          return;
        }
      }
    }
    yield* press('KeyA');
  }
  function fightOver() {
    if (!fighting) return;
    fighting = '';
    if (hpShare() < 0.55) did('hard fights');
  }

  // ---------------------------------------------------------------- services
  function* door(kind: string) {
    const k = `${kind}@${v.map}`;
    did(`door of ${kind}`);
    // while the question stands the view is the party before the step: the door is ahead
    mem.doors.set(k, { cell: here(v), facing: v.facing });
    // a service leaves the party outside again: the way ahead is no road
    cell(here(v)).blocked.add(v.facing);
    const trainable = v.party.some((p, i) => (mem.need[i] ?? 0) <= (mem.xp[i] ?? 0) && !p.dead);
    const sick = v.party.some(p => p.dead || /dead|stone|confused|paralysed/.test(p.condition));
    const want = kind === 'inn' ? made > mem.made
      : kind === 'temple' ? (sick || hpShare() < 0.5) && since('temple') > 600
      : kind === 'training hall' ? trainable
      : kind === 'tavern' ? mem.food < 40 && mem.gold > 20
      : kind === 'smithy' ? since('smithy') > 2500 || (made > 0 && !mem.geared)
      : kind === 'guild' ? since('guild') > 3000 && mem.gold > 500 : false;
    if (!want) { yield* press('KeyN'); return; }
    stamp(kind);
    yield* press('KeyY');
    if (ak() === 'svc' && kind === 'training hall') yield* training();
    else if (ak() === 'svc' && kind === 'temple') yield* temple();
    else if (ak() === 'svc' && kind === 'tavern') yield* tavern();
    else if (ak() === 'svc' && kind === 'smithy') yield* smithy();
    else if (ak() === 'svc' && kind === 'guild') yield* guild();
    else if (kind === 'inn') yield* inn();
    for (let t = 0; t < 8 && (ak() === 'svc' || ak() === 'shop'); t++) yield* press('Escape');
  }
  function* training() {
    for (let i = 0; i < v.party.length && ak() === 'svc'; i++) {
      yield* press(`F${i + 1}`);
      for (let t = 0; t < 4 && ak() === 'svc'; t++) {
        const s = text(v);
        const cost = /T: train for (\d+) gold/.exec(s), more = /(\d+) more experience/.exec(s), gold = /Gold (\d+)/.exec(s);
        if (gold) mem.gold = Number(gold[1]);
        if (more) { mem.need[i] = (mem.xp[i] ?? 0) + Number(more[1]); break; }
        if (!cost) { if (/no higher level/.test(s)) mem.need[i] = (mem.xp[i] ?? 0) + 1500; break; }
        if (Number(cost[1]) > mem.gold) { did('too poor to train'); mem.poor = true; break; }
        const level = v.party[i]!.level;
        yield* press('KeyT');
        if (v.party[i]!.level === level && !/gold|experience/.test(text(v))) break;
        did('trained');
        mem.need[i] = 0;
      }
    }
  }
  function* temple() {
    for (let i = 0; i < v.party.length && ak() === 'svc'; i++) {
      const p = v.party[i]!;
      if (!p.dead && !p.condition && p.hp >= (mem.maxHp[i] ?? p.hp) / 2) continue;
      yield* press(`F${i + 1}`);
      const cost = /H: healing, (\d+) gold/.exec(text(v)), gold = /Gold (\d+)/.exec(text(v));
      if (gold) mem.gold = Number(gold[1]);
      if (cost && Number(cost[1]) <= mem.gold) { yield* press('KeyH'); did('temple heal'); } else if (cost) did('too poor for the temple');
    }
  }
  function* tavern() {
    yield* press('KeyF');
    if (ak() === 'yesno') { yield* press('KeyY'); did('bought food'); mem.food = 40; }
    else if (/full already/.test(text(v))) mem.food = 40;
  }
  function* smithy() {
    mem.poor = false;
    for (let i = 0; i < v.party.length && ak() === 'svc'; i++) {
      yield* press(`F${i + 1}`);
      // sell what is not worn
      yield* press('KeyI');
      for (let t = 0; t < 6 && ak() === 'shop'; t++) {
        const spare = rows().find(r => !/held|worn|ring|medal|cursed/.test(r.state));
        if (!spare || t > 4) break;
        yield* press('KeyS'); yield* press(`Digit${spare.n}`);
        if (!/\(Y \/ N\)/.test(text(v))) { if (/Press Enter/.test(text(v))) yield* press('Enter'); break; }
        yield* press('KeyY'); did('sold');
        if (/Press Enter/.test(text(v))) yield* press('Enter');
      }
      if (ak() === 'shop') yield* press('Escape');
      // and buy: the dearest thing not tried yet that leaves enough for training
      if (ak() !== 'svc') break;
      yield* press('KeyB');
      for (const shelf of ['KeyW', 'KeyA']) {
        if (ak() !== 'shop') break;
        yield* press(shelf);
        const gold = /Gold (\d+)/.exec(text(v));
        if (gold) mem.gold = Number(gold[1]);
        // shared out, so the first in line does not take it all
        const spare = Math.floor((mem.gold - 300) / Math.max(1, v.party.length - i));
        const best = rows().filter(r => r.price > 0 && r.price <= spare && !mem.bought.has(`${i}:${r.name}`)).sort((a, b) => b.price - a.price)[0];
        if (!best) continue;
        mem.bought.add(`${i}:${best.name}`);
        yield* press(`Digit${best.n}`);
        if (/\(Y \/ N\)/.test(text(v))) { yield* press('KeyY'); did('bought'); mem.geared = true; mem.gold -= best.price; }
        if (/Press Enter/.test(text(v))) yield* press('Enter');
      }
      if (ak() === 'shop') yield* press('Escape');
    }
    for (let t = 0; t < 4 && (ak() === 'svc' || ak() === 'shop'); t++) yield* press('Escape');
    for (let i = 0; i < v.party.length && !interrupted(); i++) yield* equip(i);
  }
  function* guild() {
    for (let i = 0; i < v.party.length && ak() === 'svc'; i++) {
      if (!(mem.maxSp[i] ?? 0)) continue;
      yield* press(`F${i + 1}`);
      if (/Not a member/.test(text(v))) { did('not a guild member'); continue; }
      yield* press('KeyB');
      for (let t = 0; t < 4 && ak() === 'shop'; t++) {
        const gold = /Gold (\d+)/.exec(text(v));
        if (gold) mem.gold = Number(gold[1]);
        const list = screenLines(v).concat(v.window).flatMap(l => { const m = /^(\d) {2}(.*) {2}(\d+)$/.exec(l); return m ? [{ n: m[1]!, name: m[2]!, price: Number(m[3]) }] : []; });
        const pick = list.filter(r => r.price <= mem.gold - 300).sort((a, b) => Number(HEALS.test(b.name)) - Number(HEALS.test(a.name)) || a.price - b.price)[0];
        if (!pick) break;
        yield* press(`Digit${pick.n}`);
        if (/\(Y \/ N\)/.test(text(v))) { yield* press('KeyY'); did('bought a spell'); }
        else { yield* press('Escape'); break; }
      }
      if (ak() === 'shop') yield* press('Escape');
      mem.spells.delete(i);
      stamp('books-stale');
    }
  }

  /** sign in: put off shipped members and make `made` characters in their places */
  function* inn() {
    const wanted = [/knight/i, /paladin/i, /cleric/i, /sorcerer/i, /robber/i, /archer/i];
    for (let k = mem.made; k < made && ak() === 'inn'; k++) {
      yield* press('KeyR'); yield* press('F1');
      yield* press('KeyC');
      const want = wanted[k % wanted.length]!;
      const offered = () => !!creation()?.classes.some(c => c.offered && want.test(c.name));
      // as a player does, roll again until the attributes are fair too: endurance, speed and the sum
      const good = () => { const st = creation()?.stats; return offered() && !!st && st[3]! >= 13 && st[4]! >= 11 && st.reduce((a, b) => a + b, 0) >= 90; };
      for (let t = 0; t < 400 && ak() === 'create' && !good(); t++) yield* press('Space');
      for (let t = 0; t < 100 && ak() === 'create' && !offered(); t++) yield* press('Space');
      for (let t = 0; t < 12 && creation() && !want.test(creation()!.classes[creation()!.cursor]?.name ?? ''); t++) yield* press('ArrowDown');
      yield* press('Enter'); yield* press('Enter'); yield* press('KeyC');
      const name = `MADE${String.fromCharCode(65 + k)}`;
      if (ak() === 'text') { yield* press(`@name:${name}`); mem.made++; }
      if (ak() === 'create') yield* press('Escape');
      for (let t = 0; t < 8 && listed(); t++) {
        const j = listed()!.rows.findIndex(r => r.name === name);
        if (j >= 0) { yield* press(`Digit${j + 1}`); break; }
        yield* press('ArrowDown');
      }
    }
    if (ak() === 'inn') yield* press('KeyE');
    mem.spells.clear();
    mem.maxHp = []; mem.maxSp = []; mem.xp = []; mem.need = [];
  }

  // ---------------------------------------------------------------- walking
  /** the first step's direction towards the nearest square `goal` takes; `null` if none is known */
  function route(goal: (k: string, unknown: boolean) => boolean, careful: boolean): number | null {
    const start = here(v), done = new Set([start]), queue: [string, number][] = [[start, -1]];
    const level = lowest(v);
    const order = [0, 1, 2, 3].sort(() => mem.rnd(3) - 1);
    for (let n = 0; n < queue.length && n < 6000; n++) {
      const [k, first] = queue[n]!;
      const c = mem.cells.get(k);
      const [map, xy] = k.split(':') as [string, string], [x, y] = xy.split(',').map(Number) as [number, number];
      for (const d of order) {
        if (c?.blocked.has(d)) continue;
        let to = mem.trans.get(`${k}/${d}`);
        if (!to) {
          const a = x + DX[d]!, b = y + DY[d]!;
          to = a < 0 || a > 15 || b < 0 || b > 15 ? `${map}:edge${d},${a},${b}` : `${map}:${a},${b}`;
        }
        if (done.has(to)) continue;
        done.add(to);
        const lostOn = mem.badMaps.get(Number(to.split(':')[0]));
        if (careful && ((mem.bad.get(to) ?? 0) >= level || (lostOn && lostOn.times >= 2 && lostOn.level >= level && Number(map) !== Number(to.split(':')[0])))) continue;
        const step = first < 0 ? d : first, unknown = !mem.cells.get(to)?.visits;
        if (goal(to, unknown)) return step;
        if (!unknown) queue.push([to, step]);
      }
    }
    return null;
  }
  function* step(d: number) {
    for (let t = 0; t < 4 && v.facing !== d && !interrupted(); t++) yield* press('KeyE');
    if (v.facing !== d || interrupted()) return;
    const from = here(v), c = cell(from);
    yield* press('KeyW');
    if (here(v) !== from) { mem.trans.set(`${from}/${d}`, here(v)); c.blocked.delete(d); return; }
    // a shut door is a notice to dismiss: a try that led nowhere, like a wall
    if (v.ask?.kind === 'svc' && v.log.slice(-2).some(t => t.includes('shut at this hour'))) yield* press('Escape');
    if (v.fight || v.lost || (v.ask && v.ask.kind !== 'pick')) return;
    const tries = (c.tried.get(d) ?? 0) + 1;
    c.tried.set(d, tries);
    if (ak() === 'pick') {
      const robber = Math.max(0, v.party.findIndex((p, i) => !down(p) && i === (tries - 1) % v.party.length));
      yield* press(tries > 4 || hpShare() < 0.6 ? 'Escape' : `Digit${robber + 1}`);
      if (here(v) !== from) { mem.trans.set(`${from}/${d}`, here(v)); return; }
    }
    if (tries >= 3) c.blocked.add(d);
  }
  function* walk() {
    const at = here(v);
    cell(at).visits++;
    // a square no step leaves (ground that wants a skill the party lacks lets it in but not out): load, keep off
    pinned = at === pinnedAt ? pinned + 1 : 0;
    pinnedAt = at;
    if (pinned > 40) { pinned = 0; mem.bad.set(at, 999); did('walled in'); yield* press(LOAD); return; }
    const there = (to: string) => Number(to.split(':')[0]);
    const sick = v.party.some(p => p.dead || /dead|stone|paralysed/.test(p.condition));
    const trainable = v.party.some((p, i) => mem.need[i] !== undefined && mem.need[i]! > 0 && mem.need[i]! <= (mem.xp[i] ?? 0) && !p.dead);
    // a party with nothing in its hands looks for a smithy before anything else
    const bare = made > 0 && mem.made >= made && !mem.geared;
    if (bare && ![...mem.doors.keys()].some(k => k.startsWith('smithy@'))) {
      const roofed = route((to, unknown) => unknown && there(to) === v.map && !to.includes('edge'), false);
      if (roofed !== null) { yield* step(roofed); return; }
    }
    const wants = [
      bare && mem.gold > 300 ? 'smithy' : null,
      sick && mem.gold > 0 && since('temple') > 1500 ? 'temple' : null,
      trainable && since('training hall') > 300 ? 'training hall' : null,
      mem.food < 12 && mem.gold > 100 && since('tavern') > 500 ? 'tavern' : null,
      (mem.gold > 2500 || mem.poor) && since('smithy') > 2500 ? 'smithy' : null,
    ].filter(Boolean) as string[];
    for (const kind of wants) {
      const doors = [...mem.doors].filter(([k]) => k.startsWith(`${kind}@`)).map(([, d]) => d);
      if (!doors.length) continue;
      const before = doors.find(x => x.cell === at);
      // (a door shut at this hour asks nothing: note the try, or it is walked into for ever)
      if (before) {
        if (since(`at ${kind}`) < 400) continue;
        stamp(`at ${kind}`); yield* step(before.facing); return;
      }
      const d = route(k => doors.some(x => x.cell === k), false);
      if (d !== null) { yield* step(d); return; }
    }
    // this map first, then other places under a roof, then anywhere not shunned, then anywhere
    if (v.outdoor) mem.outdoors.add(v.map);
    const d = route((to, unknown) => unknown && there(to) === v.map && !to.includes('edge'), true)
      ?? route((to, unknown) => unknown && (lowest(v) >= 4 || !mem.outdoors.has(there(to))), true)
      ?? route((_, unknown) => unknown, true) ?? route((_, unknown) => unknown, false);
    if (d !== null) { yield* step(d); return; }
    // all that can be reached is known: go somewhere far off now and then, or wander, and forget what was shut
    const far = route((to, unknown) => !unknown && there(to) !== v.map && mem.rnd(20) === 0, false);
    if (far !== null && mem.rnd(3) === 0) { yield* step(far); return; }
    if (mem.rnd(60) === 0) for (const c of mem.cells.values()) { c.blocked.clear(); c.tried.clear(); }
    yield* step(mem.rnd(4));
  }

  // ---------------------------------------------------------------- the loop
  let restAfter = 0, restTried = 0, arrived = '';
  let pinned = 0, pinnedAt = '';
  for (;;) {
    if (v.lost) { yield* press(LOAD); continue; }
    if (v.ask) {
      if (v.ask.kind === 'text') yield* press('Enter');
      else if (v.ask.kind === 'yesno') {
        const key = `${here(v)}/${v.facing}`, to = mem.leads.get(key), shunned = to !== undefined && (mem.badMaps.get(to)?.times ?? 0) >= 2 && mem.badMaps.get(to)!.level >= lowest(v);
        // a question raised by turning round on the spot is not wanted
        const turned = last === 'KeyE' && here(v) === arrived && mem.rnd(4) > 0;
        const no = turned || /rest anyway/i.test(v.ask.label) || shunned;
        if (!no) mem.asked = { key, map: v.map };
        else if (!turned) cell(here(v)).blocked.add(v.facing);
        const from = here(v), facing = v.facing;
        yield* press(no ? 'KeyN' : 'KeyY');
        if (!no && !v.ask && here(v) !== from) { arrived = here(v); }
        if (!no && !v.ask && here(v) !== from) mem.trans.set(`${from}/${facing}`, here(v));
      }
      else if (v.ask.kind === 'pick') yield* press(hpShare() < 0.6 ? 'Escape' : 'Digit1');
      else if (v.ask.kind === 'svc') {
        const kind = /This is the (.+?)\. Go in\?/.exec(text(v))?.[1];
        if (kind) yield* door(kind); else yield* press('Escape');
      } else yield* press('Escape');
      continue;
    }
    if (mem.asked && v.map !== mem.asked.map) { mem.leads.set(mem.asked.key, v.map); mem.asked = null; }
    if (v.fight) { yield* fightTurn(); continue; }
    fightOver();
    if (v.screen) { yield* close(); continue; }
    // the dead need the temple; with none known or no money a player loads
    const dead = v.party.filter(p => p.dead || /dead|stone/.test(p.condition)).length;
    if (dead && since('loaded-for-dead') > 50 && (![...mem.doors.keys()].some(k => k.startsWith('temple@')) || since('dead-since') > 800)) {
      if (mem.last['dead-since'] === undefined) stamp('dead-since');
      else { stamp('loaded-for-dead'); delete mem.last['dead-since']; yield* press(LOAD); continue; }
    }
    if (!dead) delete mem.last['dead-since']; else if (mem.last['dead-since'] === undefined) stamp('dead-since');
    if (since('look') > 250) { yield* look(); continue; }
    const casters = v.party.map((_, i) => i).filter(i => (mem.maxSp[i] ?? 0) > 0);
    const unread = casters.find(i => !mem.spells.has(i) && !down(v.party[i]!) && since(`book${i}`) > 200);
    if (unread !== undefined) { stamp(`book${unread}`); yield* readBook(unread); continue; }
    const hurt = mostHurt(0.7);
    if (hurt >= 0) {
      const healer = casters.find(i => !down(v.party[i]!) && affordable(i, n => HEALS.test(n)));
      if (healer !== undefined) {
        const sp = v.party[healer]!.sp;
        yield* cast(healer, affordable(healer, n => HEALS.test(n))!, hurt);
        if (v.party[healer]!.sp < sp) { did('healed by a spell'); continue; }
      }
    }
    const tired = casters.some(i => v.party[i]!.sp < (mem.maxSp[i] ?? 0) * 0.3);
    if ((hpShare() < 0.75 || mostHurt(0.4) >= 0 || tired || v.party.some(p => /out cold|asleep/.test(p.condition))) && mem.keys > restAfter && mem.food > 0) {
      yield* press('KeyR');
      if (v.ask) { yield* press('KeyN'); }
      const said = v.log.join(' ');
      if (/eats \d+ food/.test(said) && hpShare() >= 0.7) { did('rests'); restTried = 0; restAfter = mem.keys + 80; yield* look(); }
      else { did('rest refused'); restAfter = mem.keys + 8 + Math.min(200, 8 * ++restTried); }
      continue;
    }
    // saved under a roof, where the party has not been lost, or just after a level
    const safe = (!v.outdoor && !mem.badMaps.has(v.map)) || v.party.some(p => p.level > (mem.savedLevel ?? 1));
    if (safe && !dead && hpShare() > 0.7 && v.party.every(p => !p.condition && p.hp > 0) && since('save') > 200) { stamp('save'); mem.savedLevel = Math.max(...v.party.map(p => p.level)); yield* press(SAVE); }
    yield* walk();
  }
}

export interface PlayerReport {
  seed: number; made: number; keys: number; seconds: number; loads: number; lost: number; back: number; restarts: number; waits: number; exceptions: string[]; stuck: string[]; absent: Record<string, number>;
  levels: number[]; xp: number; lostOn: [map: number, times: number][]; gold: number; maps: number[]; squares: number; did: Record<string, number>;
  timeline: [keys: number, lowest: number, highest: number, xp: number, gold: number, maps: number, loads: number][];
}

export function playOn(seed: number, steps: number, seconds: number, made = 0, loaded = loadEngine(), verbose = false): PlayerReport {
  const { engine, world } = loaded;
  let st: Mm3State = engine.newGame(world, seed);
  const mem = newMemory(seed);
  const report: PlayerReport = { seed, made, keys: 0, seconds: 0, loads: 0, lost: 0, back: 0, restarts: 0, waits: 0, exceptions: [], stuck: [], absent: {}, levels: [], lostOn: [], xp: 0, gold: 0, maps: [], squares: 0, did: mem.did, timeline: [] };
  // earlier saves, the newest last: one that keeps ending in a lost party is given up
  const saves: { bytes: Uint8Array; lost: number }[] = [];
  let saved = engine.save(st), view = engine.view(st), sig = '', same = 0, keys: string[] = [];
  let mind = brain(mem, made, view);
  let key = mind.next().value as string;
  const restart = () => { mind = brain(mem, made, view); key = mind.next().value as string; };
  const load = () => { st = engine.restore(world, saved); view = engine.view(st); report.loads++; };
  const maps = new Set<number>(), began = Date.now();
  let lostHere = 0;
  /** the states before the last commands of a fight, for a repro */
  const before: { key: string; at: number; fight: boolean; state: Uint8Array }[] = [];
  const watch = Number(process.env.MM3_WATCH ?? Infinity);
  while (report.keys < steps && Date.now() - began < seconds * 1000) {
    report.keys++;
    try {
      if (key === SAVE) { saves.push({ bytes: saved, lost: 0 }); if (saves.length > 40) saves.splice(1, 1); saved = engine.save(st); lostHere = 0; keys = []; }
      else if (key === LOAD) {
        if (verbose) console.log(key, view.lost ? "lost" : "given up", view.map, view.log.slice(-4).join(" | "));
        if (view.lost) {
          report.lost++;
          const f = mem.last_fight;
          if (f) {
            const was = mem.badMaps.get(f.map);
            mem.badMaps.set(f.map, { times: (was?.times ?? 0) + 1, level: f.level });
            mem.bad.set(f.cell, f.level);
            mem.danger.set(f.foes, f.level);
          }
        }
        if (view.lost && ++lostHere >= 4 && saves.length) { saved = saves.pop()!.bytes; lostHere = 0; report.back++; }
        if (view.lost && !saves.length && lostHere >= 8) {
          // nothing earlier to go back to: a player starts again
          st = engine.newGame(world, seed * 1000 + ++report.restarts);
          saved = engine.save(st); view = engine.view(st); lostHere = 0; keys = [];
          mem.spells.clear(); mem.maxHp = []; mem.maxSp = []; mem.xp = []; mem.need = []; mem.made = 0; mem.savedLevel = 1; mem.geared = false;
          restart();
          continue;
        }
        load();
        restart();
        continue;
      } else {
        keys.push(key);
        if (view.fight || report.keys >= watch) { before.push({ key, at: report.keys, fight: !!view.fight, state: engine.save(st) }); if (before.length > 40) before.shift(); }
        const cmd = key.startsWith('@name:') ? { kind: 'type' as const, text: key.slice(6) } : keyCommand(view, key);
        if (cmd) {
          const events = engine.step(st, [cmd]);
          for (const e of events) if (e.type === 'message' && /not (yet )?in|in the remake/i.test(e.text)) report.absent[e.text] = (report.absent[e.text] ?? 0) + 1;
          view = engine.view(st);
          // the windows that wait for any key (finds, reports) take any: answered here, so the bot's own keys are the same with and without them
          for (let i = 0; i < 40 && (view.ask?.kind === 'key' || view.screen?.kind === 'key'); i++) {
            report.waits++;
            engine.step(st, [{ kind: 'fight', code: 13 }]);
            view = engine.view(st);
          }
        }
      }
      if (verbose) console.log(key, view.map, view.x, view.y, view.facing, view.ask?.kind ?? '', view.screen?.kind ?? '', view.fight ? 'fight' : '', view.party.map(p => p.hp).join('/'));
      const s = JSON.stringify([view.map, view.x, view.y, view.facing, view.minutes, view.party, view.ask, view.screen, view.window, view.fight]);
      same = s === sig ? same + 1 : 0;
      sig = s;
      maps.add(view.map);
      if (same === 300) {
        report.stuck.push(`at ${report.keys}: map ${view.map} ask ${view.ask?.kind ?? '-'} screen ${view.screen?.kind ?? '-'} ${view.fight ? 'fight' : ''}`);
        writeRepro(seed, report.stuck.length, { seed, made, keys, state: Buffer.from(engine.save(st)).toString('base64') });
        load(); restart(); same = 0;
        continue;
      }
      key = mind.next(view).value as string;
    } catch (e) {
      writeRepro(seed, 200 + report.exceptions.length, { seed, made, states: before.map(b => [b.key, Buffer.from(b.state).toString("base64"), b.at, b.fight]) });
      report.exceptions.push(`${report.keys} ${key}: ${(e as Error).message} @ ${(e as Error).stack?.split('\n').slice(1, 4).map(l => l.trim()).join(' | ')}`);
      writeRepro(seed, 100 + report.exceptions.length, { seed, made, keys, state: Buffer.from(saved).toString('base64') });
      if (report.exceptions.length > 5) break;
      load(); restart();
    }
    if (report.keys % 2000 === 0) report.timeline.push([report.keys, lowest(view), Math.max(...view.party.map(p => p.level)), mem.xp.reduce((a, b) => a + (b ?? 0), 0), mem.gold, maps.size, report.loads]);
  }
  mkdirSync('build/mm3-longplay', { recursive: true });
  writeFileSync(`build/mm3-longplay/player-${seed}-${made}.save`, saved);
  writeFileSync(`build/mm3-longplay/player-${seed}-${made}.final`, engine.save(st));
  report.seconds = Math.round((Date.now() - began) / 1000);
  report.levels = view.party.map(p => p.level);
  report.xp = mem.xp.reduce((a, b) => a + (b ?? 0), 0);
  report.gold = mem.gold;
  report.maps = [...maps].sort((a, b) => a - b);
  report.squares = mem.cells.size;
  report.lostOn = [...mem.badMaps].map(([m, b]) => [m, b.times] as [number, number]);
  return report;
}

function writeRepro(seed: number, n: number, what: object) {
  mkdirSync('build/mm3-longplay', { recursive: true });
  writeFileSync(`build/mm3-longplay/player-repro-${seed}-${n}.json`, JSON.stringify(what));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (n: string, d: number) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : Number(process.argv[i + 1]); };
  const report = playOn(arg('seed', 1), arg('steps', 1e9), arg('seconds', 50), arg('made', 0), loadEngine(), process.argv.includes('--verbose'));
  writeFileSync(`build/mm3-longplay/player-${report.seed}-${report.made}.json`, JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report));
}
