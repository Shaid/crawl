/**
 * A player bot for the MM3 engine: a new game, the party as it comes, a player's keys only.
 *
 *   npx tsx tools/mm3/remake/longplay.ts [--seed N] [--seeds K] [--steps N] [--made N]
 *
 * It walks, answers yes / no (never a typed answer), fights, rests, opens services and member pages and now and then
 * searches (on copies of the game, commands a player has) for a service, the way out or a map it has not seen. It
 * reports exceptions, stuck waits, save / load drift and what says it is not in the remake. What it writes goes to
 * gitignored `build/mm3-longplay/` (a repro is the seed and the key list).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fileSetFromMap } from '../../remake/engine';
import { ImageMem } from '../image-mem.ts';
import { g } from '../rules-mem.ts';
import { trainEligibility } from '../rules4.ts';
import { makeMm3Engine, type Mm3Cmd, type Mm3Event, type Mm3State, type Mm3View, type Mm3World, type WorldJson } from './engine.ts';
import { panelKey } from './keys.ts';
import { MM3_KEYMAP } from './shell-entry.ts';

const ASSETS = 'public/assets/mm3/amiga/engine';
export interface Report {
  seed: number; steps: number; games: number; failures: { kind: 'exception' | 'stuck' | 'drift'; step: number; game: number; detail: string }[];
  absent: Record<string, number>; maps: number[]; services: Record<string, number>; screens: Record<string, number>;
  made?: number; fights: number; deaths: number; topLevel: number; xp: number; trained: number; rests: number;
}

export function loadEngine() {
  const engine = makeMm3Engine(JSON.parse(readFileSync(`${ASSETS}/world.json`, 'utf8')) as WorldJson);
  const world = engine.load(fileSetFromMap(new Map([['Might&MagicIII', new Uint8Array(readFileSync('data/mm3/amiga/Might&MagicIII'))], ['global.cc', new Uint8Array(1)]])), 'amiga') as Mm3World;
  return { engine, world };
}

/** the key a player presses, as the shell reads it: the view's screens first, then the key map */
export function keyCommand(v: Mm3View, code: string): Mm3Cmd | null {
  if (v.ask?.kind === 'text') return code === 'Enter' ? { kind: 'type', text: '' } : code === 'KeyX' ? { kind: 'type', text: 'x' } : null;
  const p = panelKey({ ask: v.ask?.kind ?? null, screen: v.screen?.kind ?? (v.inn?.screen === 'roster' ? v.inn.stage : null), fight: v.fight !== null }, code);
  return p !== undefined ? p : MM3_KEYMAP[code]?.cmd ?? null;
}

const letters = (s: string) => [...s].map(c => `Key${c}`);
const digits = (n: number) => Array.from({ length: n }, (_, i) => `Digit${i + 1}`);
const fkeys = Array.from({ length: 8 }, (_, i) => `F${i + 1}`);
const PANEL = [...letters('ABCDEFGHIKLMNOPRSTUWXY'), ...digits(9), 'Digit0', ...fkeys, 'Enter', 'Space', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'];

export function play(seed: number, steps: number, loaded = loadEngine(), made = 0, buttons = false): Report {
  const { engine, world } = loaded;
  let r = seed * 2654435761 >>> 0 || 1;
  const rnd = (n: number) => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r % n; };
  const pick = <T>(a: readonly T[]) => a[rnd(a.length)]!;
  const report: Report = { seed, steps, games: 0, failures: [], absent: {}, maps: [], services: {}, screens: {}, fights: 0, deaths: 0, topLevel: 0, xp: 0, trained: 0, rests: 0 };
  const maps = new Set<number>(), seen = new Map<string, number>();
  let st!: Mm3State, keys: string[] = [], plan: string[] = [], held = 0, lastSig = '', same = 0, inScreen = 0, lastRest = 0, was: Mm3View;
  const start = () => { report.games++; st = engine.newGame(world, seed * 100 + report.games); keys = []; plan = []; was = engine.view(st); same = 0; };
  const clone = (s: Mm3State): Mm3State => { const m = new ImageMem(); m.bytes.set(s.m.bytes); return { ...s, m, roster: s.roster.slice(), log: [...s.log], told: [...s.told], kept: { ...s.kept } }; };
  /** the keys to the nearest place where `goal` holds, searched on copies */
  const search = (goal: (v: Mm3View) => boolean, limit: number): string[] => {
    const queue: [Mm3State, string[]][] = [[clone(st), []]], done = new Set<string>();
    for (let n = 0; queue.length && n < limit; n++) {
      const [s, path] = queue.shift()!;
      for (const k of s.ask ? ['KeyY'] : ['KeyW', 'KeyQ', 'KeyE']) {
        const c = clone(s), cmd = keyCommand(engine.view(c), k);
        if (!cmd) continue;
        try { engine.step(c, [cmd]); } catch { continue; }          // met again, and reported, if the bot walks there
        const v = engine.view(c), p = [...path, k];
        if (goal(v)) return p;
        if (v.fight || v.screen || v.lost || (v.ask && v.ask.kind !== 'yesno')) continue;
        const at = `${v.map},${v.x},${v.y},${v.facing},${c.ask?.label ?? ''}`;
        if (!done.has(at)) { done.add(at); queue.push([c, p]); }
      }
    }
    return [];
  };
  /** the members the training hall would take (the sum it shows), read from the game */
  const eligible = () => Array.from({ length: st.m.r8(g(-0x1672)) }, (_, i) => i).filter(i => trainEligibility(st.m, g(-0xc78) + i * 0x130).ret === 0 && st.m.r16(g(-0xc78) + i * 0x130 + 0x126) !== 0);
  const choose = (v: Mm3View): string => {
    // the inn's roster and creation: a player's keys for those screens; mostly out again after a while
    if (v.ask?.kind === 'inn') return ++inScreen > 6 + rnd(30) ? 'KeyE' : pick(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyC', 'KeyR', 'KeyD', 'ArrowUp', 'ArrowDown', 'F1', 'F6', 'Escape']);
    if (v.ask?.kind === 'create') return ++inScreen > 10 + rnd(30) ? 'Escape' : pick(['Space', 'Enter', 'Enter', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'KeyM', 'KeyS', 'KeyL']);
    if (v.screen || v.ask?.kind === 'svc' || v.ask?.kind === 'shop') {
      // a door is mostly taken; in the hall the one who can train is chosen and trained
      const text = [...v.window, ...(v.screen?.lines ?? [])].join(' ');
      if (/Go in\?/.test(text) && rnd(4) > 0) return 'KeyY';
      const who = eligible();
      if (/Training\./.test(text) && who.length && inScreen < 8) { inScreen++; return /T: train/.test(text) ? 'KeyT' : `F${pick(who) + 1}`; }
      // leave a screen after a while
      if (++inScreen > 4 + rnd(30) || rnd(8) === 0) return 'Escape';
      return pick(PANEL);
    }
    inScreen = 0;
    if (v.ask?.kind === 'text') return rnd(2) ? 'Enter' : 'KeyX';
    if (v.ask?.kind === 'yesno') return rnd(4) ? 'KeyY' : 'KeyN';
    if (v.ask) return rnd(5) ? pick(digits(6)) : 'Escape';
    const low = v.party.filter(p => p.hp > 0).length < v.party.length / 2 + 1;
    if (v.fight) {
      const x = rnd(100);
      if (low && x < 40) return 'KeyR';
      return x < 45 ? 'KeyA' : x < 80 ? 'KeyF' : x < 86 ? 'KeyC' : x < 89 ? 'KeyB' : x < 92 ? 'KeyO' : x < 94 ? 'KeyU' : x < 97 ? pick(digits(3)) : pick(['KeyI', 'ArrowLeft', 'KeyR']);
    }
    const hurt = v.party.some(p => p.condition || p.hp < 5);
    if ((hurt && held - lastRest > 60) || rnd(400) === 0) { lastRest = held; plan = []; report.rests++; return 'KeyR'; }
    if (rnd(60) === 0) { plan = []; return rnd(3) ? pick(fkeys) : 'KeyC'; }
    // the panel's Bash, View, Map and (seldom) Dismiss, when asked for: other keys would change what a seed plays
    if (buttons && rnd(12) === 0) { plan = []; return pick(['KeyB', 'KeyB', 'KeyB', 'KeyM', 'KeyV', rnd(4) ? 'KeyB' : 'KeyX']); }
    // someone has the experience: look for the training hall
    if (!plan.length && eligible().length && rnd(20) === 0) plan = search(n => n.ask?.kind === 'svc' && /training/i.test(n.window.join(' ')), 2000);
    if (!plan.length && rnd(50) === 0) {
      const x = rnd(3);
      plan = x === 0 ? search(n => n.ask?.kind === 'svc' || n.ask?.kind === 'shop', 500) : x === 1 ? search(n => !maps.has(n.map), 700) : search(n => n.outdoor !== v.outdoor, 500);
    }
    if (plan.length) return plan.shift()!;
    // wander, towards squares less trodden
    const ahead = `${v.map},${v.x + [0, 0, 1, -1][v.facing]!},${v.y + [1, -1, 0, 0][v.facing]!}`;
    const x = rnd(100);
    return (seen.get(ahead) ?? 0) <= rnd(3) && x < 75 ? 'KeyW' : x < 85 ? pick(['KeyQ', 'KeyE']) : x < 90 ? 'KeyW' : pick(['KeyA', 'KeyD', 'KeyS', 'Space']);
  };
  const tally = (into: Record<string, number>, k: string) => { into[k] = (into[k] ?? 0) + 1; };
  const note = (events: Mm3Event[], v: Mm3View) => {
    for (const e of events) if (e.type === 'message') {
      if (/not (yet )?in|not ported|in the remake/i.test(e.text)) tally(report.absent, e.text);
    }
    for (const line of [...v.window, ...(v.screen?.lines ?? [])]) if (/not (yet )?in the|in the remake/i.test(line)) tally(report.absent, line);
  };
  /**
   * `made`: before the bot takes over, sign in at the first town's inn (put at its door: a debug warp), make `made`
   * characters and take them in place of as many of the shipped party, all with a player's commands
   */
  const prologue = () => {
    const ev = st.world.events.get(st.m.r8(g(-0x1665)))!;
    let at = 0;
    while (at < ev.length && !(ev[at + 5] === 0x11 && ev[at + 6] === 3)) at += ev[at]! + 1;
    st.m.w8(g(-0x1667), ev[at + 1]!); st.m.w8(g(-0x1666), ev[at + 2]!); st.m.w8(g(-0x1668), ev[at + 3]! < 4 ? ev[at + 3]! : 0);
    st.m.w16(g(-0x131a), 600); st.m.w8(g(0x715e), 0);
    const go = (code: string) => { keys.push(code); const c = keyCommand(engine.view(st), code); if (c) engine.step(st, [c]); };
    for (let t = 0; t < 5 && !st.ask; t++) go('KeyQ');
    go('KeyY');
    for (let k = 0; k < made; k++) {
      go('KeyR'); go('F1');
      go('KeyC');
      for (let i = 0; i < 40; i++) { const p = engine.view(st).inn; if (p?.screen === 'create' && p.classes.some(c => c.offered)) break; go('Space'); }
      go('Enter'); go('Enter'); go('KeyC');
      const name = `MADE${String.fromCharCode(65 + k)}`;
      const c = keyCommand(engine.view(st), 'Enter');
      if (c) engine.step(st, [{ kind: 'type', text: name }]);
      go('Escape');
      for (let i = 0; i < 8; i++) {
        const p = engine.view(st).inn;
        if (p?.screen !== 'roster') break;
        const j = p.rows.findIndex(r => r.name === name);
        if (j >= 0) { go(`Digit${j + 1}`); break; }
        go('ArrowDown');
      }
    }
    go('KeyE');
    report.made = engine.view(st).party.filter(p => p.name.startsWith('MADE')).length;
    was = engine.view(st);
  };
  start();
  if (made) prologue();
  for (held = 0; held < steps; held++) {
    if (was!.lost) { report.deaths++; start(); continue; }
    const code = choose(was!);
    const cmd = keyCommand(was!, code);
    if (!cmd) { same++; if (same < 600) continue; }
    keys.push(code);
    const fail = (kind: Report['failures'][number]['kind'], detail: string) => {
      report.failures.push({ kind, step: held, game: report.games, detail });
      mkdirSync('build/mm3-longplay', { recursive: true });
      writeFileSync(`build/mm3-longplay/repro-${seed}-${report.failures.length}.json`, JSON.stringify({ seed: seed * 100 + report.games, kind, detail, keys }));
    };
    // save / load: the restored game must save the same and answer the next command the same
    const twin = held % 97 === 0 ? engine.restore(world, engine.save(st)) : null;
    let events: Mm3Event[] = [];
    try {
      if (cmd) {
        events = engine.step(st, [cmd]);
        if (twin) {
          engine.step(twin, [cmd]);
          if (Buffer.compare(Buffer.from(engine.save(st)), Buffer.from(engine.save(twin))) !== 0) fail('drift', `after ${code}`);
        }
      }
      const v = engine.view(st);
      note(events, v);
      if (v.fight && !was!.fight) report.fights++;
      if (v.screen && v.screen.kind !== was!.screen?.kind) tally(report.screens, v.screen.kind);
      if ((v.ask?.kind === 'svc' || v.ask?.kind === 'shop') && !(was!.ask?.kind === 'svc' || was!.ask?.kind === 'shop')) tally(report.services, v.window[0]?.slice(0, 24) ?? v.ask.kind);
      v.party.forEach((p, i) => { report.topLevel = Math.max(report.topLevel, p.level); if (was!.party[i] && p.level > was!.party[i]!.level) report.trained++; });
      for (let i = 0; i < v.party.length; i++) report.xp = Math.max(report.xp, st.m.r32(g(-0xc78) + i * 0x130 + 0x12c));
      maps.add(v.map);
      seen.set(`${v.map},${v.x},${v.y}`, (seen.get(`${v.map},${v.x},${v.y}`) ?? 0) + 1);
      const sig = JSON.stringify([v.map, v.x, v.y, v.facing, v.minutes, v.party, v.ask, v.screen, v.window, v.fight]);
      same = sig === lastSig ? same + 1 : 0;
      lastSig = sig;
      was = v;
      if (same >= 500) { fail('stuck', `map ${v.map}: ${v.fight ? 'fight' : ''} ask ${v.ask?.kind ?? '-'} screen ${v.screen?.kind ?? '-'} ${v.window[0] ?? ''}`); start(); }
    } catch (e) {
      fail('exception', `${code}: ${(e as Error).message} @ ${(e as Error).stack?.split('\n').slice(1, 4).map(l => l.trim()).join(' | ')}`);
      start();
    }
  }
  report.maps = [...maps].sort((a, b) => a - b);
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (n: string, d: number) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : Number(process.argv[i + 1]); };
  const loaded = loadEngine();
  for (let k = 0; k < arg('seeds', 1); k++) {
    const report = play(arg('seed', 1) + k, arg('steps', 3000), loaded, arg('made', 0), process.argv.includes('--buttons'));
    mkdirSync('build/mm3-longplay', { recursive: true });
    writeFileSync(`build/mm3-longplay/report-${report.seed}.json`, JSON.stringify(report, null, 1));
    console.log(JSON.stringify(report));
  }
}
