/**
 * A player bot for EOB1: from a new game, with the commands a player has and nothing else, as deep as it gets. It reads
 * the maze to find its way (it may look at the map, not change it), saves now and then and loads after a death. What
 * stops it is listed: errors, calls into code that is not ported, screens that do not move on, places it cannot pass.
 * It types no answers to anything.
 *
 *   npx tsx tools/eotb/remake/longplay.ts [--seed N] [--steps N] [--seconds N] [--warp LEVEL] [--trace]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeEotb1Engine, type EotbCmd, type EotbState } from './engine.ts';
import { levelFiles, graphics, meetingData, gameText, readPaks } from './extract.ts';
import { parseGfx } from './levels.ts';
import { fileSetFromMap } from '../../remake/engine.ts';
import { A } from '../rules.ts';

export interface Result { level: number; levels: number[]; steps: number; deaths: number; stops: Map<string, number>; log: string[]; walked: string[]; walls: Set<string> }

/** `warp` starts a new party straight on a deeper level: a labelled shortcut for finding what stops play there */
/** for fault finding on a warp: where to arrive, a party that does not fall, and a look at the state now and then */
export interface Probe { block?: number; dir?: number; strong?: boolean; every?: number; look?: (eng: ReturnType<typeof makeEotb1Engine>, st: EotbState, step: number) => EotbState | void }

export function play(dir: string, seed: number, steps: number, seconds: number, trace = false, warp = 0, probe: Probe = {}): Result {
  const paks = readPaks(dir), exe = readFileSync(resolve(dir, 'EOB.EXE'));
  const files = fileSetFromMap(new Map(['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK'].map(n => [n, new Uint8Array(readFileSync(resolve(dir, n)))])));
  const gfx = parseGfx({ ...graphics(paks), text: gameText(exe), meetings: meetingData(paks, exe) });
  const eng = makeEotb1Engine(levelFiles(paks), gfx);
  let rnd = seed >>> 0;
  const pick = (n: number) => { rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0; return (rnd >>> 8) % n; };
  const world = eng.load(files, 'dosvga') as EotbState['world'];
  let st: EotbState = eng.newGame(world, seed, warp ? { level: warp, ...(probe.block === undefined ? {} : { block: probe.block, dir: probe.dir }) } : {}), saved: Uint8Array | null = null;
  const out: Result = { level: warp || 1, levels: [warp || 1], steps: 0, deaths: 0, stops: new Map(), log: [], walked: [], walls: new Set() };
  const stop = (what: string) => { out.stops.set(what, (out.stops.get(what) ?? 0) + 1); if (trace && out.stops.get(what) === 1) console.log(out.steps, what); };

  const send = (c: EotbCmd | null) => {
    out.steps++;
    for (const e of eng.step(st, c ? [c] : [])) {
      if (e.type === 'error') stop(`error: ${e.text}`);
      else if (e.type === 'unported') stop(`unported: ${e.what} (level ${st.g.u16(A.level)})`);
      else if (e.type === 'message') { out.log.push(e.text); if (out.log.length > 40) out.log.shift(); }
    }
  };
  const idle = (n: number) => { for (let i = 0; i < n; i++) send(null); };

  const chr = (c: number) => 0xf580 + 0xf3 * c, hp = (c: number) => st.g.s8(chr(c) + 0x1b), max = (c: number) => st.g.s8(chr(c) + 0x1c);
  const up = (c: number) => !!(st.g.u8(chr(c) + 1) & 1) && hp(c) > 0;
  const monsterAt = (b: number) => { for (let i = 0; i < 30; i++) if (st.g.u16(A.monsters + 0x1c * i + 2) === b && st.g.s16(A.monsters + 0x1c * i + 0xe) > 0) return true; return false; };
  const anyOn = (b: number) => (st.g.u8(st.g.block(b) + 4) & 7) !== 0;

  /** squares walked and walls tried, by level */
  const walked = new Map<number, Set<number>>(), ever = new Map<number, Set<number>>(), tried = new Map<string, number>();
  const of = (m: Map<number, Set<number>>) => { const l = st.g.u16(A.level); if (!m.has(l)) m.set(l, new Set()); return m.get(l)!; };
  const seen = () => of(walked);

  /** the way to the nearest square `want` accepts: directions, through open walls and doors that have a way to open */
  function way(want: (b: number) => boolean): number[] | null {
    const g = st.g, from = g.u16(A.party), prev = new Map<number, [number, number]>([[from, [-1, -1]]]), q = [from];
    for (let h = 0; h < q.length; h++) {
      const b = q[h]!;
      if (b !== from && want(b)) { const p: number[] = []; for (let c = b; c !== from; c = prev.get(c)![0]) p.unshift(prev.get(c)![1]); return p; }
      for (let d = 0; d < 4; d++) {
        const n = g.step(b, d);
        if (prev.has(n)) continue;
        const w = g.wall(n, d ^ 2), f = g.flagsOf(w), sp = g.s8(A.wallSpecial + w);
        if (!(f & 1) && !((f & 8) && (sp === 1 || sp === 5) && (tried.get(`${g.u16(A.level)}:${n}:${d}`) ?? 0) < 30)) continue;
        prev.set(n, [b, d]);
        q.push(n);
      }
    }
    return null;
  }
  const face = (d: number) => { const diff = (d - st.g.u16(A.dir)) & 3; if (diff) send({ kind: 'turn', dir: diff === 3 ? 'left' : 'right' }); return !diff; };

  function make() {
    const s = st.create!;
    // two fighters, a cleric, a mage
    if (s.at === 'pick') { const n = [0, 1, 2, 3].find(c => !st.g.u8(A.chars + 0xf3 * c + 2)); send({ kind: 'camp-line', line: n ?? 4 }); return; }
    if (s.at === 'name') { for (const k of `BOT${'ABCD'[s.slot]}`) send({ kind: 'name-key', key: k }); send({ kind: 'camp-line', line: 0 }); return; }
    if (s.at === 'sheet') { send({ kind: 'camp-line', line: 3 }); return; }
    const lines = eng.view(st).create!.lines.length, want = [0, 0, 4, 3][s.slot]!;
    send({ kind: 'camp-line', line: s.at === 'class' ? Math.min(want, lines - 1) : s.at === 'alignment' ? pick(Math.min(lines, 3)) : 0 });
  }

  /** memorise and pray what there is room for, then rest; the windows are worked line by line */
  function camp() {
    send({ kind: 'camp' });
    if (!st.camp) return;
    for (const job of [1, 2]) {
      if (st.camp?.at !== 'menu') break;
      send({ kind: 'camp-line', line: job });
      if ((st.camp as { at: string } | null)?.at === 'who') send({ kind: 'camp-line', line: 0 });
      for (let i = 0; i < 6 && (st.camp as { at: string } | null)?.at === 'memorise'; i++) {
        const lines = eng.view(st).camp!.lines.length;
        send({ kind: 'camp-line', line: 1 + pick(Math.max(1, lines - 3)) });
      }
      if ((st.camp as { at: string } | null)?.at !== 'menu') send({ kind: 'close' });
    }
    if (st.camp?.at !== 'menu') return;
    send({ kind: 'camp-line', line: 0 });
    const at = () => (st.camp as { at: string } | null)?.at;      // the commands move it: read it afresh each time
    for (let i = 0; i < 3000 && (at() === 'rest' || at() === 'ask'); i++) send(at() === 'ask' ? { kind: 'camp-line', line: 0 } : null);
    if (at() && at() !== 'menu') stop(`camp does not leave ${at()}`);
    if (st.camp) send({ kind: 'close' });
  }

  const started = Date.now();
  let looked = 0;
  let since = 0, lastPlace = '', restAt = 0, saveAt = 0, unmoved = 0;
  while (out.steps < steps && Date.now() - started < seconds * 1000) {
    if (st.create) { make(); continue; }
    if (probe.strong) for (let c = 0; c < 6; c++) if (st.g.u8(chr(c) + 1) & 1) { st.g.w8(chr(c) + 0x1b, 120); st.g.w8(chr(c) + 0x1c, 120); st.g.w8(chr(c) + 0x23, 100); }
    if (probe.look && out.steps - looked >= (probe.every ?? 500)) { looked = out.steps; st = probe.look(eng, st, out.steps) || st; }
    if (st.meeting) {
      const v = eng.view(st).meeting!;
      send(v.more ? { kind: 'click' } : { kind: 'camp-line', line: pick(Math.max(1, v.choices.length)) });
      if (++since > 200) { stop(`meeting ${v.n} does not end`); break; }
      continue;
    }
    since = 0;
    if (st.camp) { send({ kind: 'close' }); if (st.camp) { stop(`camp stays open at ${(st.camp as { at: string }).at}`); break; } continue; }
    if (st.pick || st.book) { send(st.pick ? { kind: 'target', char: -1 } : { kind: 'book-close' }); if (st.pick || st.book) { st.pick = false; stop('a choice of member that cannot be closed'); } continue; }
    const g = st.g, level = g.u16(A.level), here = g.u16(A.party);
    if (level !== out.level) { out.level = level; if (!out.levels.includes(level)) { out.levels.push(level); if (trace) console.log(out.steps, 'level', level); } saveAt = 0; }
    const alive = [0, 1, 2, 3, 4, 5].filter(up);
    if (!alive.length) {
      out.deaths++;
      if (!saved || out.deaths > 25) { stop(`the party dies on level ${level}`); break; }
      st = eng.restore(world, saved);
      st.g.w32(A.clock, st.g.u32(A.clock) + pick(500));      // another try goes another way
      for (let i = pick(20); i > 0; i--) st.g.rand();
      continue;
    }
    seen().add(here);
    of(ever).add(here);

    const threat = [0, 1, 2, 3].find(d => monsterAt(g.step(here, d)));
    if (threat !== undefined) {
      if (!face(threat)) continue;
      for (const c of [0, 1]) if (up(c)) send({ kind: 'use', char: c, hand: 0 });
      for (const c of [2, 3]) if (up(c) && pick(3) === 0) {
        send({ kind: 'use', char: c, hand: pick(2) });
        const b = eng.view(st).book;
        if (b?.spells.length) send({ kind: 'cast', level: b.spells[0]!.level, index: b.spells[0]!.index });
        if (st.pick) send({ kind: 'target', char: alive[pick(alive.length)]! });
        if (st.book) send({ kind: 'book-close' });
      }
      idle(6);
      continue;
    }
    const hurt = alive.some(c => hp(c) * 2 < max(c));
    if (hurt && out.steps - restAt > 400) { restAt = out.steps; camp(); continue; }
    if (!saved || (out.steps - saveAt > 250 && alive.length >= 4)) { saveAt = out.steps; saved = eng.save(st); }

    // try each wall beside the party that answers to a click, a few times
    let did = false;
    for (let d = 0; d < 4 && !did; d++) {
      const n = g.step(here, d), w = g.wall(n, d ^ 2), sp = g.s8(A.wallSpecial + w), key = `${level}:${n}:${d}`;
      const times = tried.get(key) ?? 0, door = !!(g.flagsOf(w) & 8), open = !!(g.flagsOf(w) & 1);
      if (!sp || open || (times >= (door ? 30 : 1) && pick(door ? 200 : 40))) continue;
      did = true;
      if (!face(d)) break;
      tried.set(key, times + 1);
      send({ kind: 'click' });
      idle(door ? 30 : 4);
    }
    if (did) continue;
    // things lying here are picked up and dropped again: plates react to that as to a step
    let path = way(b => !seen().has(b) && !anyOn(b)) ?? way(b => !seen().has(b));
    if (!path) {
      // nothing new: walk to some square walked before, scripts may have changed the maze
      const all = [...seen()];
      const goal = all[pick(all.length)]!;
      path = way(b => b === goal);
      if (pick(6) === 0) walked.get(level)!.clear();
      if (!path) { send({ kind: 'turn', dir: 'left' }); send({ kind: 'move', dir: 'forward' }); idle(4); if (++unmoved > 200) { stop(`nowhere left to go on level ${level}`); break; } continue; }
    }
    const d = path[0]!;
    if (!face(d)) continue;
    send({ kind: 'move', dir: 'forward' });
    idle(3);
    const place = `${st.g.u16(A.level)}:${st.g.u16(A.party)}`;
    if (place === lastPlace) {
      if (++unmoved % 40 === 0) { walked.get(level)!.add(g.step(here, d)); }
      if (unmoved > 600) { stop(`cannot move on level ${level} (square ${here} heading ${d})`); break; }
    } else unmoved = 0;
    lastPlace = place;
  }
  // where the bot ended: how much of each level it walked, and the walls beside it that answer to something
  for (const [l, set] of ever) out.walked.push(`level ${l}: ${set.size} squares`);
  const level = st.g.u16(A.level);
  for (const b of ever.get(level) ?? []) for (let d = 0; d < 4; d++) {
    const g = st.g, n = g.step(b, d), w = g.wall(n, d ^ 2), sp = g.s8(A.wallSpecial + w);
    if (sp) out.walls.add(`square ${n} from ${b}: special ${sp}, flags ${g.flagsOf(w).toString(16)}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = (n: string, d: number) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : Number(process.argv[i + 1]); };
  const r = play(resolve(import.meta.dirname, '../../../data/eotb/dosvga'), arg('seed', 1), arg('steps', 200000), arg('seconds', 60), process.argv.includes('--trace'), arg('warp', 0));
  console.log(`seed ${arg('seed', 1)}${arg('warp', 0) ? ` (WARPED to level ${arg('warp', 0)})` : ''}: levels ${r.levels.join(',')}, ${r.steps} steps, ${r.deaths} deaths`);
  for (const [k, n] of r.stops) console.log(`  ${n} x ${k}`);
  for (const w of r.walked) console.log(`  ${w}`);
  console.log(`  walls of the last level: ${[...r.walls].slice(0, 30).join('; ')}`);
  console.log('  last words:', r.log.slice(-4).join(' / '));
}
