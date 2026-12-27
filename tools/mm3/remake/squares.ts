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
import { compactPack, handOut, type LootView } from '../loot.ts';
import { BOTTOM, cannotText, learnedText, lockText, nobodyText, offerText, type ReportWords } from '../learn-windows.ts';
import { notice } from '../item-windows.ts';
import { turnedBack } from '../notice-windows.ts';
import { itemWords } from './item-boxes.ts';
import { removeItem } from '../items.ts';
import { pickMember } from '../panel-buttons.ts';
import { eventActions } from '../rules5.ts';
import { endingItems } from '../rules7.ts';
import { runTown } from './town.ts';
import { partySkill } from '../rules6.ts';
import { crossEdges, setWall, startSquare, wallAt, type CrossHost } from '../walk.ts';
import type { ImageMem } from '../image-mem.ts';
import { FORMAT, format, readList, type Box } from './boxes.ts';

/** 'svc': a key of a town service's screen; 'shop': one of the smithy's item screen */
export type AskKind = 'pick' | 'yesno' | 'text' | 'svc' | 'shop' | 'inn' | 'create' | 'key';
export interface SquareIo {
  /** an answer the player gave, or a request for one (throws) */
  ask(kind: AskKind, label: string): number | string;
  say(text: string, told?: boolean): void;
  /** the party's square goes on the map (`R+0xC934`) */
  mark?(): void;
  /** the text window over the view: opened, added to */
  window(text: string, more: boolean): void;
  /** the program's own windows, when the host draws them: texts as the program composes them */
  boxes?: {
    open(box: Box): void;
    /** into the newest window */
    print(text: string, lists?: Box['lists']): void;
    /** a window over the lines of ours, which stay */
    over(box: Box): void;
    /** the item screen's windows over what stands now; `done` puts that back */
    pages(): { show(page: { boxes: Box[]; areas?: { rect: [number, number, number, number]; code: number }[] | undefined }): void; done(): void };
    /** the user's executable, for windows composed elsewhere */
    exe?: Uint8Array;
    close(count: number): void;
    /** a town service's windows in place of what stood; `alone`: nothing of ours beside them */
    service(shown: import('./town-windows.ts').TownShown, alone: boolean): void;
    /** what a question is asked with is on screen; `any` = any key answers */
    prompt(any?: boolean): void;
    /** the sign's buffer over the view */
    sign(text: string): void;
    /** a string of an overlay */
    string(overlay: number, at: number): string;
    /** a name the data segment holds a pointer to */
    name(disp: number): string;
  };
  sound(n: number): void;
  /** the whole text of a service's screen, in place of the window */
  screen(lines: string[]): void;
  /** the inn's roster screen, after signing in; absent in a host without a roster */
  inn?(): void;
  /** the game is finished: what the program does before and after its ending film */
  ending?(): void;
  /** every pack is full and a needed thing was found (`OV4+0x13FD0`): the item screen until there is room */
  discard?(): void;
  /** the hand-out's window and its key waits */
  finds?: LootView | undefined;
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
export function takeFinds(m: ImageMem, io: Pick<SquareIo, 'say' | 'itemName' | 'discard' | 'finds'>): void {
  handOut(m, {
    view: io.finds,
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
  if (m.r16(g(0x334a)) === 0) { io.mark?.(); return false; }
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
  const boxes = io.boxes;
  const form = (at: number, ...args: (string | number)[]) => format(boxes!.string(FORMAT.events, at), args);
  const SIGN = 1, SPEAKER = 2, BUTTONS = 3;
  /** `R+0x188A` with the program's arguments */
  const open = (a: number[], text: string, lists?: Box['lists']) => {
    const [x, y, w, h, pen, , style, frame] = a as number[];
    boxes?.open({ x: x!, y: y!, w: w!, h: h!, pen: pen!, style: (style! << 16) >> 16, frame: frame !== 0xffff, texts: [text], ...(lists ? { lists } : {}) });
  };
  /** the two buttons `OV4+0x13C2E` and a speaker put in the control panel's place (the list at `A4-0x2A56`) */
  const buttons = () => ({ [BUTTONS]: readList(m, -0x2a56, ['global.icn', 'confirm2.icn']) });
  /** a trap's harm, with the sounds it asks for */
  const trap = (damage: number, kind: number, who: number) => { for (const [what, [n]] of trapDamage(m, damage, kind, who)) if (what === 'cue') io.sound(n as number); };
  /** the program's member picker (`OV4+0xC222`, `../panel-buttons.ts`): one who cannot act is refused, and it asks again */
  const askPick = (label: string) => pickMember(m, {
    words: boxes?.exe ? itemWords(boxes.exe) : { string: () => '', name: () => '', list: () => 0 },
    emit: op => {
      if (op[0] === 'w') open(op[1], op[2]);
      else if (op[0] === 'p') boxes?.print(op[1]);
      else boxes?.close(op[1]);
    },
    key: want => {
      boxes?.prompt(want === 'any');
      if (want === 'any') { io.say('That one cannot do it now.', !!boxes); io.ask('key', 'Press a key.'); return 13; }
      const who = Number(io.ask('pick', label));
      return who < 0 ? 27 : 201 + who;
    },
  });
  // the words of the lock's report and of an offered spell (`../learn-windows.ts`)
  const words: ReportWords | null = boxes ? { string: at => boxes.string(FORMAT.events, at), name: disp => boxes.name(disp) } : null;
  /** a window of the program's that any key closes; the wait is there without the window too, so play is the same */
  const waitKey = (a: number[] | null, text: string) => {
    if (a) { open(a, text); boxes!.prompt(true); }
    io.ask('key', 'Press a key.');
    if (a) boxes!.close(1);
  };
  const absent = (what: string) => { io.say(`Not in the remake yet: ${what}.`); missing = true; };
  const flag = (base: number, id: number) => ({ at: base + (id >> 3), bit: 0x80 >> (id & 7) });
  const number = (label: string) => Math.max(0, Math.trunc(Number(io.ask('text', label)) || 0));

  const field: FieldHost = {
    call(name, a) {
      const c = () => chr(who(a[0]!));
      switch (name) {
        case 'yesno': {
          // `OV4+0x13C2E`: with a value it only waits for a key; without, two buttons take the panel's place
          const any = (a[0] ?? 0) !== 0;
          if (boxes) {
            if (!any) boxes.print(format(boxes.string(FORMAT.events, FORMAT.buttons), [BUTTONS]), buttons());
            boxes.prompt(any);
          }
          return Number(io.ask('yesno', any ? 'Press a key.' : 'Yes or no? (Y / N)'));
        }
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
        case 'trap': trap(a[0]!, a[1]!, a[2]!); return 0;
        case 'fb83a': generateItem(m, a[0]!, chr(who(a[1]!)), a[2]!); return 0;
        case 'fc934': io.mark?.(); return 0;
        case 'efba': compactPack(m, a[0]!); return 0;
        case 'f08a': removeItem(m, a[0]!, a[1]!); return 0;
        case 'ffe5c': io.advance(a[0]!); return 0;
        case 'fc382': return learnSpell(m, a[0]!, {
          nobody: () => { io.say('No one here can learn what is taught at this place.'); waitKey(words && BOTTOM, words ? nobodyText(words) : ''); },
          wants: () => {
            if (words) {
              open(BOTTOM, offerText(words, a[0]!));
              boxes!.print(format(boxes!.string(FORMAT.events, FORMAT.buttons), [BUTTONS]), buttons());
              boxes!.prompt(false);
            }
            const yes = Number(io.ask('yesno', 'A spell is taught here. Will one of you learn it? (Y / N)')) !== 0;
            boxes?.close(1);
            return yes;
          },
          pick: () => askPick('Who learns it? (1-8, Esc)'),
          cannot: i => { io.say(`${read(chr(i), 16)} cannot learn it.`); waitKey(words && BOTTOM, words ? cannotText(words, read(chr(i), 16)) : ''); },
          learned: i => { io.say(`${read(chr(i), 16)} learns ${io.spellName(a[0]!)}.`); waitKey(words && BOTTOM, words ? learnedText(words, read(chr(i), 16), a[0]!) : ''); },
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
    const ask = () => { const v = askPick('Who tries the lock? (1-8, Esc)'); return v < 0 ? 0xffff : v; };
    const r = eventActions(m, {
      picks: { length: 1, shift: ask } as unknown as number[],
      cb: { length: 1, shift: () => { const [c, v] = scripted[k++]!; return takeGive(m, field, 0, 0, c, v, extra); } } as unknown as number[],
      gen: (type, buf) => generateItem(m, type, buf, 0),
      report: (opened, c) => {
        io.say(opened ? 'The lock gives way.' : 'The lock holds.');
        const text = words && lockText(words, opened, read(c, 16));
        if (opened) return waitKey(text === null ? null : BOTTOM, text ?? '');
        // the failure is the notice `R+0xBEF6`
        if (text !== null) { const n = notice(itemWords(boxes!.exe!), text); open(n.open as number[], n.texts[0]!); boxes!.print(n.texts[1]!); boxes!.prompt(true); }
        io.ask('key', 'Press a key.');
        if (text !== null) boxes!.close(1);
      },
    }, acts, extra);
    for (const [name, args] of r.calls) {
      if (name === 'trap') { io.say('A trap springs!'); trap(args[0] as number, args[1] as number, args[2] as number); }
      else if (name === 'cue') io.sound(args[0] as number);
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
          const member = () => read(chr((arg - g(CHAR0)) / CHAR_SIZE), 16);
          if (dest === g(BUF.sign)) {
            io.say(`A sign: ${plain(read(f === FMT.sign ? g(BUF.line) : arg))}`);
            // the sign's buffer, over the view: with a board (the list the program keeps at `A4-0x32C2`) or without
            if (boxes) {
              if (f === FMT.sign) boxes.sign(form(FORMAT.sign, SIGN, read(g(BUF.line))));
              else boxes.sign(form(f, read(arg)));
            }
          } else if (f === FMT.again) write(dest, boxes ? form(FORMAT.again, read(arg)) : `\n${read(arg)}`, 400);
          else if (f === FMT.arrive) {
            // `%s %s.`: entering or leaving, and the place's name
            const [, , what, name] = a as number[];
            const here = m.r8(g(0xdb8)), map = m.r8(g(-0x1665));
            write(dest, boxes ? form(FORMAT.arrive, boxes.string(FORMAT.events, what!), name === FMT.special ? boxes.string(FORMAT.events, FMT.special)
              : boxes.name(-0x4946 + 4 * ((map < 0x29 ? map : here) - 1))) : 'You travel on.', 250);
          } else write(dest, read(f).replace('%s', member()), 400);  // the line with a member's name in it
          return 0;
        }
        case 'open': {
          const text = str(a[8]!);
          io.window(plain(text), false);
          open(a.slice(0, 8), text);
          return 0;
        }
        case 'print': io.window(plain(str(a[0]!)), true); boxes?.print(str(a[0]!)); return 0;
        case 'close': boxes?.close(a[0]!); return 0;
        case 'sound': io.sound(a[0]!); return 0;
        case 'rand': return randRange(m, a[0]!, a[1]!);
        case 'cross': crossEdges(m, io.cross); return 0;
        case 'loadmap': io.loadMap(a[0]!); return 0;
        case 'startsq': startSquare(m); return 0;
        case 'setwall': setWall(m, a[0]!, a[1]!, a[2]!, a[3]!); return 0;
        case 'wall': return wallAt(m, a[0]!, a[1]!, a[2]!);
        case 'pick': { const v = askPick('Who? (1-8, Esc)'); return v < 0 ? 0xffff : v; }
        case 'cond': return testField(m, field, a[0]!, a[1]!, a[2]!, a[3]!, host.at ?? 0);
        case 'take': return takeGive(m, field, a[0]!, a[1]!, a[2]!, a[3]!, a[4]!);
        case 'set': setField(m, field, a[0]!, a[1]!, a[2]!); return 0;
        case 'trap': trap(a[0]!, a[1]!, a[2]!); return 0;
        case 'fc934': io.mark?.(); return 0;
        case 'lock': return lock(a);
        case 'answer': {
          // compared in memory only, as the program does: a yes gives 1, or the number of the destination word
          // `OV4+0x13B36`: the prompt opens the bottom window, or goes into the one that stands
          if (boxes) {
            const prompt = form(FORMAT.answer, local);
            if (m.r16(g(0x7158)) === 0 || m.r8(g(0x7163)) !== 0) open([0, 0x8f, 0x140, 0x38, 1, 0x96, 4, 0x18], prompt);
            else boxes.print(prompt);
            boxes.prompt();
          }
          const typed = String(io.ask('text', `${plain(local) || 'Answer:'}`)).trim().toLowerCase();
          if (!typed) return 0;
          if (a[0] !== 0) return [BUF.line, BUF.title].some(d => read(g(d)).trim().toLowerCase() === typed) ? 1 : 0;
          return io.words.findIndex(w => w.toLowerCase() === typed) + 1;
        }
        case 'talk': {
          // `OV5+0x23B2`: the speaker's window with the face in its frame; a first talk asks yes or no, every talk waits
          io.window(`${plain(read(g(BUF.line)))}: ${plain(read(g(BUF.title)))}`, false);
          const [face, only, more] = a as [number, number, number];
          if (boxes) {
            const file = face > 30 ? `hire${face - 31}.fac` : `eface${String(face).padStart(2, '0')}.out`;
            // the list at `A4-0x3B64`: the frame and the face, placed by the routine
            const list = readList(m, -0x3b64, ['frame.out', file], n => (n === 0 ? { x: 1, y: 1, frame: 0 } : { y: 7, frame: 0 }));
            const said = format(boxes.string(FORMAT.speaker, FORMAT.talk), [read(g(BUF.line)), read(g(BUF.title)), SPEAKER]);
            if (more) boxes.print(said, { [SPEAKER]: list });
            else open([8, 8, 0xd8, 0x84, 1, 0, 4, 0x18], said, { [SPEAKER]: list });
            if (only === 0) boxes.print(format(boxes.string(FORMAT.speaker, FORMAT.talkButtons), [BUTTONS]), buttons());
            boxes.prompt(only !== 0);
          } else if (only !== 0) return 0;
          const answer = Number(io.ask('yesno', only === 0 ? 'Yes or no? (Y / N)' : 'Press a key.'));
          return only === 0 ? answer : 0;
        }
        case 'reward': takeFinds(m, io); return 0;
        case 'ebcc': return endingItems(m) ? 1 : 0;
        case 'fbef6': {
          io.say('Something is still missing: what is wanted here has not all been brought.', !!boxes?.exe);
          const n = boxes?.exe ? turnedBack(itemWords(boxes.exe), 'gate') : null;
          if (n) { open(n.open as number[], n.texts[0]!); boxes!.print(n.texts[1]!); boxes!.prompt(true); io.ask('key', 'Press a key.'); boxes!.close(1); }
          return 0;
        }
        default:
          if (name === 'svc7' && io.arena) { io.arena(); return 0; }
          if (name.startsWith('svc')) return runTown(m, io, Number(name.slice(3)), { time: io.time, endEffects: io.endEffects, itemName: io.itemName, spellName: io.spellName, exe: io.boxes?.exe });
          return 0;                                          // screen redraws and buffers of the program's own screen
      }
    },
  };

  if (runSquareEvents(m, host).ending) { if (io.ending) io.ending(); else absent('the end of the game'); }
  return missing;
}
