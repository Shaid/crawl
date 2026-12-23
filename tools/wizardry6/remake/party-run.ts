/**
 * The W6 remake's party menu (LAB_043B, party-menu.ts, game-rules section 35, pass 30): the game's menu driven by the player's keys and clicks.
 *
 * As the options menu (options-run.ts) a run sits on a copy-on-write layer over the engine's memory and on its own copy of the generator, from the
 * state it began in with the inputs given so far. Each time the menu comes back to its head everything before it is final: the run reports that
 * commit point (`at`) with the layer, and the engine writes the layer and drops those inputs. A save holds only `PartyInfo`; a restore replays it.
 *
 * REVIEW hands over to the character sheet (sheet.ts) in the same run; the sheet's end returns to the menu (the game's state 0x11 and back).
 *
 * With `screen: 'training'` the run is the roster maintenance menu instead (state 0x10, LAB_1285, training.ts, game-rules section 36). Its roster
 * writes go to the run's own copy of the roster file; the engine takes that copy at a commit point. It ends at the menu's exit item. Its create
 * item runs the creation screens (LAB_123C, creation-screens.ts, game-rules section 37) in the same run, so a creation in progress is saved and
 * restored as the menu's inputs. Without the user's creation tables the run ends there instead (`create`).
 *
 * Engine choice: the game's input mode (A4-18598, mouse or keys) follows the player's last input, so that a key player sees the menu's highlight
 * and a mouse player gets the game's mouse layout. The game's timed pause (a refused name) has no clock here: it lasts until the next input. The
 * karma roll, which the game runs as fast as it can until a key or a click, is run by the shell (the wait's `spin`); the input that stops it says
 * how many passes ran (`polls`, 0 headless).
 */
import { W6Rng } from '../rules';
import type { Effect } from '../combat';
import type { W6Bytes } from '../combat-screen';
import { W6PicBank } from '../combat-screen';
import { W6Fonts, W6Screen, setupWindows, loadPortrait, statusTablesFrom, type W6PlayWindows } from '../screen';
import { MD, type MenuInput } from '../combat-menu';
import { PM, partyMenu, idleTick, pictureBank, type PmCtx, type PmGen, type PmPictures, type PmResult, type PmWait } from '../party-menu';
import { trainingMenu, type TrStep, type TrWait } from '../training';
import { creationScreens, type CreationDeps } from '../creation-screens';
import { pcRecord, readPcHeader } from '../chargen';
import { reviewState, type SheetWait } from '../sheet';
import type { W6Cels } from '../msgwin';
import { MenuBytes } from './menu';
import type { OptDeps } from './options-run';
import { A4 } from './image';

/** one input to the party menus; `polls`: the passes of the karma roll that ran before it */
export type PartyInput = MenuInput & { polls?: number };

export interface PartyInfo {
  /** 'menu': the party menu (state 4); 'training': the roster maintenance menu (state 0x10) */
  screen: 'menu' | 'training';
  /** the menu item the cursor starts on (null: the game's choice on entry) */
  cursor: number | null;
  rng0: [number, number, number];
  inputs: PartyInput[];
  /** the input mode at the run's start: 1 = mouse */
  mouse: number;
}

export interface PartyDeps {
  msg: (id: number) => string | undefined;
  /** the roster file (PCFILE.DBS layout); a run works on a copy */
  roster: () => Uint8Array;
  cels?: W6Cels;
  pics?: PmPictures | null;
  wport?: readonly Uint8Array[];
  sheet?: OptDeps['sheet'];
  /** the creation tables and item records from the user's files (the run's generator is added here) */
  creation?: Omit<CreationDeps, 'rng'>;
}

/** the game's timed pause, shown until the next input */
export interface DelayWait { kind: 'delay'; prompt: 'delay'; regions: [number, number, number, number][] }
export type PartyWait = PmWait | SheetWait | TrWait | DelayWait;
export type PartyResult = Exclude<PmResult, { item: 'review' }> | { item: 'exit' } | { item: 'create'; name: string; slot: number };

export interface PartyRun {
  mem: MenuBytes; rng: W6Rng; wait: PartyWait | null; fx: Effect[];
  /** the roster file as this run leaves it (the training menu's rename and portrait write records) */
  roster: Uint8Array;
  /** the wait is the character sheet's (REVIEW): the menu's picture is covered */
  review: boolean;
  /** the menu was left (start, resume, training, quit; from training: exit, create) */
  result: PartyResult | null;
  /** the last commit point passed: how many inputs it covers, the cursor there, the input mode there */
  at: { inputs: number; cursor: number; mouse: number };
  ctx: PmCtx; screen: W6Screen; windows: W6PlayWindows;
}

export interface PartyTarget { screen: W6Screen; windows: W6PlayWindows; fonts?: W6Fonts }

export function headlessPartyTarget(): PartyTarget {
  const screen = new W6Screen(new W6Fonts());
  return { screen, windows: setupWindows(screen) };
}

const NO_CELS: W6Cels = { dirs: [], compose: [] };
const noPictures = (): PmPictures => ({ bank: new W6PicBank(), rec2: new Uint8Array(314), rec4: new Uint8Array(314) });

export { pictureBank, idleTick };

export function runPartyMenu(base: W6Bytes, info: PartyInfo, deps: PartyDeps, target: PartyTarget = headlessPartyTarget()): PartyRun {
  const m = new MenuBytes(base);
  const rng = new W6Rng(info.rng0);
  const fx: Effect[] = [];
  m.w16(A4 + MD.mouse, info.mouse);
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
  const { screen: s, windows: ws } = target;
  const roster = deps.roster().slice();
  const record = (slot: number) => pcRecord(roster, slot);
  const portrait = (id: number, pos: number) => { if (target.fonts && deps.wport) loadPortrait(target.fonts, deps.wport as Uint8Array[], id, pos); };
  const c: PmCtx = { s, ws, m, a4: A4, msg: deps.msg, tables, cels: deps.cels ?? NO_CELS, pics: deps.pics ?? noPictures(), record, portrait };
  let at = { inputs: 0, cursor: -1, mouse: info.mouse }, used = 0, review = false;
  type Step = PmWait | SheetWait | Exclude<TrStep, { kind: 'loop' }> | { kind: 'loop'; cursor?: number };
  const party = function* (): PmGen<PartyResult> {
    let cursor = info.cursor ?? undefined;
    for (;;) {
      const r = yield* partyMenu(c, cursor);
      if (r.item !== 'review') return r;
      cursor = undefined;
      if (!deps.sheet) { fx.push(['LAB_1294', '']); }
      else {
        // LAB_1294 and the sheet: its waits take keys and clicks only
        review = true;
        yield* reviewState({ s, ws, m, a4: A4, rng, msg: deps.msg, tables, fx, ...deps.sheet }) as unknown as PmGen<void>;
      }
      review = false;
      m.w16(A4 + PM.state, 4);
    }
  };
  const training = function* () {
    yield* trainingMenu({
      s, m, a4: A4, msg: deps.msg, fx, record,
      write: (slot, rec) => { const h = readPcHeader(roster); roster.set(rec.subarray(0, h.recSize), h.dataOff + slot * h.recSize); },
      portrait: id => portrait(id, 0),
      ...(deps.creation ? { createScreens: creationScreens({ ...deps.creation, rng }) } : {}),
    });
    m.w16(A4 + PM.state, 4);   // LAB_1042
    return { item: 'exit' } as const;
  };
  const g = (info.screen === 'training' ? training() : party()) as unknown as Generator<Step, PartyResult, MenuInput>;
  const done = (result: PartyResult | null, wait: PartyWait | null): PartyRun => ({ mem: m, rng, wait, fx, roster, result, review, at, ctx: c, screen: s, windows: ws });
  for (let r = g.next(); ;) {
    if (r.done) { at = { inputs: used, cursor: -1, mouse: m.u16(A4 + MD.mouse) }; return done(r.value, null); }
    const w = r.value;
    if (w.kind === 'loop') {
      at = { inputs: used, cursor: w.cursor ?? -1, mouse: m.u16(A4 + MD.mouse) };
      r = g.next(undefined as never);
      continue;
    }
    if (w.kind === 'create') { at = { inputs: used, cursor: -1, mouse: m.u16(A4 + MD.mouse) }; return done({ item: 'create', name: w.name, slot: w.slot }, null); }
    if (w.kind === 'delay') {
      if (used >= info.inputs.length) return done(null, { kind: 'delay', prompt: 'delay', regions: [] });
      used++;
      r = g.next(undefined as never);
      continue;
    }
    if (used >= info.inputs.length) return done(null, w);
    const inp = info.inputs[used++]!;
    m.w16(A4 + MD.mouse, 'click' in inp ? 1 : 0);
    r = g.next(inp);
  }
}
