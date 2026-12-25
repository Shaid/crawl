/**
 * A player bot: plays from the user's saved party with ordinary commands only
 * and lists what stops it. Typed questions get a made-up answer, never the
 * right one; it reads no script text to decide anything.
 *
 *     npx tsx tools/gatewaytothesavagefrontier/remake/longplay.ts [--seeds 4] [--steps 3000] [--heal] [--new]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gameData, makeGatewayEngine, type Cmd, type State, type World } from './engine.ts';

const DATA = resolve('data/ssi/GatewayToSavageFrontier/data');
const ASSETS = resolve('public/assets/gatewaytothesavagefrontier/amiga');
const arg = (name: string, value: number) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? value : Number(process.argv[at + 1]);
};

if (!existsSync(resolve(ASSETS, 'engine/game.json')) || !existsSync(resolve(DATA, 'Save'))) {
  console.log('needs the user\'s files and npm run gsf:extract');
  process.exit(0);
}

const load = (p: string) => JSON.parse(readFileSync(resolve(ASSETS, p), 'utf8'));
const engine = makeGatewayEngine(gameData(load('engine/game.json'), load('view/view.json')));
const names = ['GateWay', 'DiskC/ECL.glb', 'DiskC/Geo.glb', ...readdirSync(resolve(DATA, 'Save')).map((n) => `Save/${n}`)];
const world = engine.load({ has: (n) => names.includes(n), read: (n) => (names.includes(n) ? new Uint8Array(readFileSync(resolve(DATA, n))) : undefined), size: () => 1 }, 'amiga') as World;

/** what a class buys first: a weapon, armour, a shield */
const OUTFIT: Record<string, string[]> = {
  Cleric: ['Mace', 'Chain Mail', 'Shield'], Fighter: ['Long Sword', 'Chain Mail', 'Shield'], Paladin: ['Long Sword', 'Chain Mail', 'Shield'],
  Ranger: ['Long Sword', 'Chain Mail', 'Shield'], 'Magic-User': ['Dagger'], Thief: ['Short Sword', 'Leather Armor'],
};

/** clear the pages and questions a step raised; false: something else waits */
function settle(s: State): void {
  for (let i = 0; i < 40; i++) {
    const w = engine.view(s).wait;
    if (w?.kind === 'key') engine.step(s, [{ kind: 'key' }]);
    else if (w?.kind === 'yesno') engine.step(s, [{ kind: 'answer', yes: true }]);
    else return;
  }
}

/** walk to the nearest state that `found` accepts: looked for on copies, then walked for real */
function walkTo(s: State, found: (x: State) => boolean): boolean {
  if (found(s)) return true;
  const moves = ['forward', 'left', 'right', 'about'] as const;
  const at = (x: State) => `${x.block}:${x.mem.globals.mapX},${x.mem.globals.mapY},${x.mem.globals.facing}`;
  const seen = new Set([at(s)]);
  let edge: { save: Uint8Array; path: Cmd[] }[] = [{ save: engine.save(s), path: [] }];
  for (let depth = 0; depth < 40 && edge.length; depth++) {
    const next: typeof edge = [];
    for (const node of edge) {
      for (const dir of moves) {
        const copy = engine.restore(world, node.save);
        const cmd: Cmd = { kind: 'move', dir };
        engine.step(copy, [cmd]);
        settle(copy);
        const wait = engine.view(copy).wait;
        const path = [...node.path, cmd];
        if (found(copy)) {
          for (const c of path) { engine.step(s, [c]); settle(s); }
          return found(s);
        }
        if (wait || seen.has(at(copy))) continue;
        seen.add(at(copy));
        next.push({ save: engine.save(copy), path });
      }
    }
    edge = next;
  }
  return false;
}

/** buy for everybody, leave, and take it all in hand */
function outfit(s: State): void {
  const press = (label: string) => {
    const i = (engine.view(s).wait?.options ?? []).findIndex((o) => o === label || o.startsWith(`${label} (`));
    if (i >= 0) engine.step(s, [{ kind: 'choose', index: i }]);
    return i >= 0;
  };
  if (!walkTo(s, (x) => engine.view(x).wait?.kind === 'trade' && (x.wait as { place: string }).place === 'shop')) { count('(no shop found)'); return; }
  for (let m = 0; m < s.members.length; m++) {
    // the list of names shows four at a time
    press('Who');
    for (let k = 0; k < Math.floor(m / 4); k++) press('More');
    engine.step(s, [{ kind: 'choose', index: m % 4 }]);
    const words = world.game.json.words;
    const cls = words.classes[s.members[s.current].record[0x75]] ?? '';
    for (const thing of OUTFIT[cls.split('/')[0]] ?? OUTFIT.Fighter) {
      press('Buy');
      let got = false;
      for (let page = 0; page < 20 && !got; page++) {
        got = press(thing);
        if (!got) press('More');
      }
      press('Back');
    }
  }
  press('Exit');
  press('Yes');
  settle(s);
  engine.step(s, [{ kind: 'sheet' }]);
  for (let m = 0; m < s.members.length; m++) {
    press('Items');
    const c = s.members[(s.wait as { member: number }).member];
    for (let i = 0; i < c.items.length; i++) {
      engine.step(s, [{ kind: 'select', index: i }]);
      press('Ready');
    }
    count(`(a ${world.game.json.words.classes[c.record[0x75]]}: readied ${c.items.filter((i) => i[0x35]).length} of ${c.items.length})`);
    press('Exit');
    if (m + 1 < s.members.length) press('Next');
  }
  press('Exit');
}

const STEP = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const stops = new Map<string, number>();
const count = (what: string) => stops.set(what, (stops.get(what) ?? 0) + 1);
const places = new Set<string>();
const blocks = new Set<number>();
const dumpAt = process.argv.indexOf('--dump');
const dump = dumpAt > 0 ? resolve(process.argv[dumpAt + 1]) : null;
if (dump) mkdirSync(dump, { recursive: true });
const dumped = new Set<string>();
let fights = 0, won = 0, lost = 0, fled = 0, casts = 0;

for (let seed = 1; seed <= arg('seeds', 4); seed++) {
  let r = seed * 2654435761;
  const pick = (n: number) => {
    r = (Math.imul(r, 1103515245) + 12345) >>> 0;
    return (r >>> 16) % n;
  };
  // --new: begin at the choice of a party and make one (the bot takes pages at random)
  let s: State = engine.newGame(world, seed, process.argv.includes('--new') ? { party: 'menu' } : undefined);
  const visits = new Map<string, number>();
  let inFight = false, turns = 0, step = 0;
  /** what the camp visit in hand has done */
  let camped = { members: 0, added: 0, rested: false, days: 0 };
  let trading = false;
  let outfitted = !process.argv.includes('--new');
  // where the game began: a square where a rest is not broken off
  let home: { block: number; x: number; y: number } | null = null;
  const hurtParty = () => s.members.some((c) => c.record[0x1a9] * 2 < c.record[0x78]);
  try {
    for (; step < arg('steps', 3000); step++) {
      // --heal: keep the party whole (not play: only to see where the bot gets to)
      if (process.argv.includes('--heal')) for (const c of s.members) { c.record[0x1a9] = c.record[0x78]; c.record[0x19a] = 0; c.record[0x19b] = 1; }
      const v = engine.view(s);
      if (s.over) {
        // the fight that ends the game is a lost one
        if (inFight) lost++;
        inFight = false;
        count(`ended: ${s.over}`);
        break;
      }
      blocks.add(s.block);
      const g = s.mem.globals;
      const here = `${s.block}:${g.mapX},${g.mapY}`;
      places.add(here);
      if (v.fight && !inFight) { fights++; turns = 0; }
      if (!v.fight && inFight) {
        const word = s.mem.party[0x7ec7 - 0x7c00];
        if (word === 0x80) lost++;
        else if (word === 0x81) fled++;
        else won++;
      }
      inFight = !!v.fight;
      const wait = v.wait;
      if (!wait && !home && s.members.length) home = { block: s.block, x: s.mem.globals.mapX, y: s.mem.globals.mapY };
      if (!wait && home && s.block === home.block && hurtParty() && pick(8) === 0) {
        const at = home;
        if (walkTo(s, (x) => !engine.view(x).wait && x.mem.globals.mapX === at.x && x.mem.globals.mapY === at.y)) {
          camped = { members: 0, added: 0, rested: false, days: 0 };
          engine.step(s, [{ kind: 'camp' }]);
          count('(walked home to rest)');
          continue;
        }
      }
      if (!wait && !outfitted && s.members.length) {
        outfitted = true;
        outfit(s);
        continue;
      }
      // --dump DIR: keep a save at the first spell choice and the first shop, to look at in a browser
      const moment = wait?.kind === 'fight' && v.fight!.asking === 'turn' && v.outdoor ? 'outdoor-fight' : wait?.kind === 'fight' && v.fight!.asking === 'turn' && v.fight!.dungeon ? 'dungeon-fight' : wait?.kind === 'party' && wait.options?.includes('Train') ? 'training' : wait?.kind === 'fight' && v.fight!.asking === 'turn' && wait.options?.includes('Cast') ? 'cast' : wait?.kind === 'trade' ? (s.wait as { place: string }).place : null;
      if (dump && moment && !dumped.has(moment)) {
        dumped.add(moment);
        writeFileSync(`${dump}/${moment}.save`, engine.save(s));
      }
      if (wait?.options?.includes('Turn') && v.fight?.asking === 'turn') count('(turned undead)');
      let cmd: Cmd;
      if (!wait) {
        // to the least visited side, with some wandering; search and look now and then
        visits.set(here, (visits.get(here) ?? 0) + 1);
        const facing = g.facing as number;
        const ahead = `${s.block}:${g.mapX + STEP[facing][0]},${g.mapY + STEP[facing][1]}`;
        // the badly hurt are rested, a day or two
        const hurt = s.members.some((c) => c.record[0x1a9] * 2 < c.record[0x78]);
        const camp = pick(hurt ? 6 : 120) === 0;
        if (camp) camped = { members: 0, added: 0, rested: false, days: 0 };
        cmd = camp ? { kind: 'camp' } : pick(40) === 0 ? { kind: 'look' } : (visits.get(ahead) ?? 0) <= (visits.get(here) ?? 0) && pick(5) ? { kind: 'move', dir: 'forward' }
          : { kind: 'move', dir: (['left', 'right', 'forward', 'about'] as const)[pick(4)] };
      } else if (wait.kind === 'camp') {
        // memorise what each can, rest once, leave
        const o = wait.options ?? [];
        const take = (label: string): Cmd => ({ kind: 'choose', index: o.indexOf(label) });
        if (o.includes('Add')) {
          if (v.sheet!.items.length && camped.added < 6) { camped.added++; cmd = take('Add'); }
          else { camped.members++; camped.added = -1; cmd = take('Exit'); }
        } else if (o.includes('Begin')) {
          if (!camped.rested && camped.days < (s.members.some((c) => c.record[0x1a9] < c.record[0x78]) ? 3 : 0)) {
            camped.days++;
            cmd = take('Day');
          } else
          // with nothing to study the screen suggests no time: then go back
          cmd = take(camped.rested ? 'Exit' : 'Begin');
          if (cmd.kind === 'choose' && cmd.index === o.indexOf('Begin')) {
            if (!v.sheet!.lines[0].includes(' 0 days 0 hours 0 minutes')) count('(rested)');
            camped.rested = true;
          }
        } else if (o.includes('Memorise')) {
          if (camped.added === -1) { camped.added = 0; cmd = take('Next'); }
          else if (camped.members < s.members.length) cmd = take('Memorise');
          else cmd = take(camped.rested ? 'Exit' : 'Rest');
        } else cmd = take('Exit');
      } else if (wait.kind === 'yesno') cmd = { kind: 'answer', yes: pick(2) === 0 };
      else if (wait.kind === 'string') cmd = { kind: 'text', value: (s.wait as { kind: string }).kind === 'make' ? `BOT${pick(99)}` : 'zzz' };
      else if (wait.kind === 'number') cmd = { kind: 'text', value: '0' };
      else if (wait.kind === 'stub') {
        count(`stand-in: ${wait.what}`);
        cmd = { kind: 'key' };
      } else if (wait.kind === 'key' || wait.kind === 'ending') cmd = { kind: 'key' };
      else if (wait.kind === 'make') {
        const o = wait.options ?? [];
        const w = s.wait as { page: string };
        count(`(company: ${w.page})`);
        // leave the company once there is one of six or a few
        const go = o.indexOf('Set out') >= 0 ? o.indexOf('Set out') : o.indexOf('Back');
        cmd = { kind: 'choose', index: w.page === 'hall' && go >= 0 && s.members.length >= 6 ? go : w.page === 'hall' ? Math.max(0, o.indexOf(o.includes('Add') ? 'Add' : 'Create')) : o.includes('Make a party') ? o.indexOf('Make a party') : o.includes('Keep') ? o.indexOf('Keep') : o.includes('Save') ? o.indexOf('Save') : pick(o.length) };
      }
      else if (wait.kind === 'party') {
        const o = wait.options ?? [];
        const w = s.wait as { page: string };
        if (w.page === 'agree') count('(training offered)');
        if (w.page === 'learn') count('(a spell learnt)');
        if (w.page !== 'menu') cmd = { kind: 'choose', index: w.page === 'agree' ? 0 : pick(o.length) };
        else {
          count(`(the party menu${o.includes('Train') ? ', a training hall' : ''})`);
          cmd = { kind: 'choose', index: pick(o.length) };
        }
      }
      else if (wait.kind === 'fight') {
        const o = wait.options ?? [];
        const asking = v.fight!.asking;
        const take = (label: string): Cmd => ({ kind: 'choose', index: o.indexOf(label) });
        if (++turns > 2000) throw new Error(`a fight that does not end (${asking})`);
        if (asking === 'after') cmd = { kind: 'key' };
        else if (asking === 'turn') cmd = o.includes('Turn') ? take('Turn') : o.includes('Cast') && pick(3) === 0 ? take('Cast') : take('Quick');
        else if (asking === 'spell' || asking === 'use' || asking === 'scroll') cmd = { kind: 'choose', index: pick(o.length) };
        else if (asking === 'target') {
          if (o.includes('Pick')) { casts++; cmd = take('Pick'); }
          else cmd = take(o.includes('Done') ? 'Done' : 'Exit');
        } else if (asking === 'treasure') cmd = take(o.includes('Share') ? 'Share' : 'Exit');
        else cmd = take(['Done', 'No', 'Exit', 'Guard', 'Quit', 'Delay'].find((l) => o.includes(l))!);
      } else cmd = { kind: 'choose', index: pick(wait.options?.length || 1) };
      if (wait?.kind === 'trade' && !trading) count(`(a ${(s.wait as { place: string }).place} opened)`);
      trading = wait?.kind === 'trade';
      for (const e of engine.step(s, [cmd])) {
        if (e.type === 'error') count(`error: ${e.text}`);
        if (e.type === 'unported') count(`not ported: ${e.what}`);
      }
      // a save and a load now and then, which must change nothing
      if (step % 251 === 250) {
        const bytes = engine.save(s);
        s = engine.restore(world, bytes);
        if (engine.save(s).join() !== bytes.join()) count('a save that loads differently');
      }
    }
  } catch (e) {
    count(`thrown (seed ${seed}, step ${step}): ${(e as Error).message.slice(0, 120)}`);
  }
}

console.log(`places ${places.size}, script blocks ${[...blocks].sort((a, b) => a - b).join(' ')}`);
console.log(`fights ${fights}: won ${won}, lost ${lost}, fled ${fled}; spells aimed ${casts}`);
for (const [what, n] of [...stops].sort((a, b) => b[1] - a[1])) console.log(`${n}\t${what}`);
