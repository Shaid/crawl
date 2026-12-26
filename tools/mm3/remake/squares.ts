/**
 * The host of the square events in play: what the event runner and the field routines call, answered by the ports that
 * exist, by the remake's own messages, or said out loud to be missing. Input the program waits for is asked for through
 * `ask`; the engine replays the whole command once it has the answer.
 */
import { runSquareEvents, BUF, FMT, LOCAL, type EventHost } from '../events.ts';
import { learnSpell, setField, takeGive, testField, type FieldHost } from '../stats.ts';
import { g } from '../rules-mem.ts';
import { armourClass, charLevel, getStat, maxHp, maxSp, randRange, CHAR0, CHAR_SIZE } from '../rules.ts';
import { generateItem, pay } from '../rules2.ts';
import { trapDamage } from '../rules4.ts';
import { compactPack, handOut } from '../loot.ts';
import { removeItem } from '../items.ts';
import { eventActions } from '../rules5.ts';
import { endingItems } from '../rules7.ts';
import { runTown } from './town.ts';
import { partySkill } from '../rules6.ts';
import { crossEdges, setWall, startSquare, wallAt, type CrossHost } from '../walk.ts';
import type { ImageMem } from '../image-mem.ts';

/** 'svc': a key of a town service's screen; 'shop': one of the smithy's item screen */
export type AskKind = 'pick' | 'yesno' | 'text' | 'svc' | 'shop' | 'inn' | 'create';
export interface SquareIo {
  /** an answer the player gave, or a request for one (throws) */
  ask(kind: AskKind, label: string): number | string;
  say(text: string): void;
  /** the text window over the view: opened, added to */
  window(text: string, more: boolean): void;
  sound(n: number): void;
  /** the whole text of a service's screen, in place of the window */
  screen(lines: string[]): void;
  /** the inn's roster screen, after signing in; absent in a host without a roster */
  inn?(): void;
  /** the game is finished: what the program does before and after its ending film */
  ending?(): void;
  /** every pack is full and a needed thing was found (`OV4+0x13FD0`): the item screen until there is room */
  discard?(): void;
  /** the arena (`OV5+0x2858`) */
  arena?(): void;
  /** the tavern's strings (`tavern.bin`) */
  tavern: Uint8Array; spldesc: Uint8Array; jester: Uint8Array; spellName(id: number): string;
  time(minutes: number): void;
  /** `OV4+0xFE5C`: the clock goes on by so many minutes, without the members' ageing tick */
  advance(minutes: number): void;
  endEffects(mode: number): void;
  itemName(id: number): string;
  /** the destination words a typed answer is compared with: read from the user's executable, never shown or kept */
  words: readonly string[];
  /** move the party to a map (teleports and stairs) */
  loadMap(map: number): void;
  cross: CrossHost;
}

/* eslint-disable no-control-regex -- the program's text codes are control characters */
const BLANK = /[\x00-\x08\x0e-\x1f]/g;
/** the program's text codes (position, colour, justification) out of a string */
export const plain = (s: string) => s
  .replace(/[\x09\x0b]\d{3}/g, ' ').replace(/\x0c(\d\d|[dD])/g, '').replace(/\x03./g, ' ').replace(/[\r\n\x0a]/g, ' ').replace(BLANK, '').replace(/\s+/g, ' ').trim();
/* eslint-enable no-control-regex */

/** `OV4+0x13E14` after a square's script: what it gave goes into the packs and the purse */
export function takeFinds(m: ImageMem, io: Pick<SquareIo, 'say' | 'itemName' | 'discard'>): void {
  handOut(m, {
    redraw: () => {},
    discard: () => {
      if (!io.discard) return false;
      io.discard();
      return true;
    },
    note: e => {
      const c = g(CHAR0);
      if (e.e === 'gold') io.say(`You find ${e.gold} gold and ${e.gems} gems.`);
      else {
        let who = '';
        for (let k = 0; k < 16 && m.r8(c + e.member * CHAR_SIZE + k); k++) who += String.fromCharCode(m.r8(c + e.member * CHAR_SIZE + k));
        io.say(`${who} takes: ${io.itemName(e.item)}.`);
      }
    },
  });
}

export function runSquare(m: ImageMem, io: SquareIo): boolean {
  if (m.r16(g(0x334a)) === 0) return false;
  const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
  const who = (ptr: number) => (ptr - g(CHAR0)) / CHAR_SIZE;
  let local = '';
  let missing = false;
  const read = (a: number, n = 400) => {
    let s = '';
    for (let i = 0; i < n; i++) { const c = m.r8(a + i); if (!c) break; s += String.fromCharCode(c); }
    return s;
  };
  const str = (a: number) => (a === LOCAL ? local : read(a));
  const write = (a: number, s: string, n: number) => {
    if (a === LOCAL) { local = s.slice(0, n); return; }
    for (let i = 0; i < n; i++) m.w8(a + i, i < s.length ? s.charCodeAt(i) : 0);
  };
  const absent = (what: string) => { io.say(`Not in the remake yet: ${what}.`); missing = true; };
  const flag = (base: number, id: number) => ({ at: base + (id >> 3), bit: 0x80 >> (id & 7) });
  const number = (label: string) => Math.max(0, Math.trunc(Number(io.ask('text', label)) || 0));

  const field: FieldHost = {
    call(name, a) {
      const c = () => chr(who(a[0]!));
      switch (name) {
        case 'yesno': return Number(io.ask('yesno', 'Yes or no? (Y / N)'));
        case 'skill': return partySkill(m, a[0]!) !== 0 ? 1 : 0;
        case 'askNumber': return number('How much? Type a number.');
        case 'fade6': return armourClass(m, c(), 0);
        case 'fce8e': return charLevel(m, c());
        case 'fad56': return maxHp(m, c());
        case 'fac46': return maxSp(m, c());
        case 'fd064': return getStat(m, c(), a[1]!, 0);
        case 'flagGet': { const f = flag(a[0]!, a[1]!); return m.r8(f.at) & f.bit; }
        case 'flagSet': { const f = flag(a[0]!, a[1]!); m.w8(f.at, a[2] ? m.r8(f.at) | f.bit : m.r8(f.at) & ~f.bit); return 0; }
        case 'pay': return pay(m, a[0]!, a[1]!, a[2]!).ok;
        case 'rand': return randRange(m, a[0]!, a[1]!);
        case 'trap': trapDamage(m, a[0]!, a[1]!, a[2]!); return 0;
        case 'fb83a': generateItem(m, a[0]!, chr(who(a[1]!)), a[2]!); return 0;
        case 'fc934': return 0;
        case 'efba': compactPack(m, a[0]!); return 0;
        case 'f08a': removeItem(m, a[0]!, a[1]!); return 0;
        case 'ffe5c': io.advance(a[0]!); return 0;
        case 'fc382': return learnSpell(m, a[0]!, {
          nobody: () => { io.say('No one here can learn what is taught at this place.'); },
          wants: () => Number(io.ask('yesno', 'A spell is taught here. Will one of you learn it? (Y / N)')) !== 0,
          pick: () => Number(io.ask('pick', 'Who learns it? (1-8, Esc)')),
          cannot: i => io.say(`${read(chr(i), 16)} cannot learn it.`),
          learned: i => io.say(`${read(chr(i), 16)} learns ${io.spellName(a[0]!)}.`),
        });
        default: absent('a change to the party'); return 0;
      }
    },
  };

  const lock = (a: number[]): number => {
    const [code0, p0, code1, p1, code2, p2, extra] = a as [number, number, number, number, number, number, number];
    const acts = [[code0, p0], [code1, p1], [code2, p2]] as const;
    const scripted = acts.filter(([c]) => ![0x15, 0x22, 0x23, 0x42].includes(c));
    let k = 0;
    const ask = () => { const v = Number(io.ask('pick', 'Who tries the lock? (1-8, Esc)')); return v < 0 ? 0xffff : v; };
    const r = eventActions(m, {
      picks: { length: 1, shift: ask } as unknown as number[],
      cb: { length: 1, shift: () => { const [c, v] = scripted[k++]!; return takeGive(m, field, 0, 0, c, v, extra); } } as unknown as number[],
      gen: (type, buf) => generateItem(m, type, buf, 0),
    }, acts, extra);
    for (const [name, args] of r.calls) {
      if (name === 'trap') { io.say('A trap springs!'); trapDamage(m, args[0] as number, args[1] as number, args[2] as number); }
      else if (name === 'cue') { io.say('The lock gives way.'); io.sound(args[0] as number); }
      else if (name === 'msg') io.say('The lock holds.');
    }
    return r.ret;
  };

  const host: EventHost = {
    call(name, a) {
      switch (name) {
        case 'copy': write(a[0]!, read(a[1]!, a[2]!), a[2]!); return 0;
        case 'strcpy': write(a[0]!, a[1] === FMT.prompt ? 'Answer:' : str(a[1]!), a[0] === LOCAL ? 100 : 250); return 0;
        case 'format': {
          const [dest, f, arg] = a as [number, number, number];
          if (dest === g(BUF.sign)) io.say(`A sign: ${plain(read(f === FMT.sign ? g(BUF.line) : arg))}`);
          else if (f === FMT.again) write(dest, `\n${read(arg)}`, 400);
          else if (f === FMT.arrive) write(dest, 'You travel on.', 250);      // the program names the place here
          else write(dest, read(f).replace('%s', read(chr((arg - g(CHAR0)) / CHAR_SIZE), 16)), 400);  // the line with a member's name in it
          return 0;
        }
        case 'open': io.window(plain(str(a[8]!)), false); return 0;
        case 'print': io.window(plain(str(a[0]!)), true); return 0;
        case 'sound': io.sound(a[0]!); return 0;
        case 'rand': return randRange(m, a[0]!, a[1]!);
        case 'cross': crossEdges(m, io.cross); return 0;
        case 'loadmap': io.loadMap(a[0]!); return 0;
        case 'startsq': startSquare(m); return 0;
        case 'setwall': setWall(m, a[0]!, a[1]!, a[2]!, a[3]!); return 0;
        case 'wall': return wallAt(m, a[0]!, a[1]!, a[2]!);
        case 'pick': { const v = Number(io.ask('pick', 'Who? (1-8, Esc)')); return v < 0 ? 0xffff : v; }
        case 'cond': return testField(m, field, a[0]!, a[1]!, a[2]!, a[3]!, host.at ?? 0);
        case 'take': return takeGive(m, field, a[0]!, a[1]!, a[2]!, a[3]!, a[4]!);
        case 'set': setField(m, field, a[0]!, a[1]!, a[2]!); return 0;
        case 'trap': trapDamage(m, a[0]!, a[1]!, a[2]!); return 0;
        case 'lock': return lock(a);
        case 'answer': {
          // compared in memory only, as the program does: a yes gives 1, or the number of the destination word
          const typed = String(io.ask('text', `${plain(local) || 'Answer:'}`)).trim().toLowerCase();
          if (!typed) return 0;
          if (a[0] !== 0) return [BUF.line, BUF.title].some(d => read(g(d)).trim().toLowerCase() === typed) ? 1 : 0;
          return io.words.findIndex(w => w.toLowerCase() === typed) + 1;
        }
        case 'talk':
          // OV5+0x23B2 (code): the speaker's name is the line's text; a zero second argument asks yes or no
          io.window(`${plain(read(g(BUF.line)))}: ${plain(read(g(BUF.title)))}`, false);
          return a[1] === 0 ? Number(io.ask('yesno', 'Yes or no? (Y / N)')) : 0;
        case 'reward': takeFinds(m, io); return 0;
        case 'ebcc': return endingItems(m) ? 1 : 0;
        case 'fbef6': io.say('Something is still missing: what is wanted here has not all been brought.'); return 0;
        default:
          if (name === 'svc7' && io.arena) { io.arena(); return 0; }
          if (name.startsWith('svc')) return runTown(m, io, Number(name.slice(3)), { time: io.time, endEffects: io.endEffects, itemName: io.itemName, spellName: io.spellName });
          return 0;                                          // screen redraws and buffers of the program's own screen
      }
    },
  };

  if (runSquareEvents(m, host).ending) { if (io.ending) io.ending(); else absent('the end of the game'); }
  return missing;
}
