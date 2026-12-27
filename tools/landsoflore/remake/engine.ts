/**
 * Lands of Lore (DOS CD), first round: walking. Steps, turns, passability, doors, wall clicks and the level's own
 * scripts, on the ported rules (`../rules.ts`) and script interpreter (`../emc.ts`), over byte images of the program's
 * two data segments. Scripts and level files are extracted before play (`npm run lol:extract`); constants come from
 * the user's `MAIN.EXE`. What a script calls that is not ported is counted and said in the log.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { LolRules, L, loadSegments, DGROUP } from '../rules.ts';
import { EMC, EmcState, loadEmc, type EmcScript } from '../emc.ts';
import { NATIVES, NATIVE_INFO } from '../natives.ts';
import type { Decos, LevelFiles } from './level-data.ts';
import { decorationHit, loadDecoration, tileLayers, view as viewDraw, type ViewMemory, type ViewOp } from '../view-draw.ts';
import { sceneSetUp, sceneTakeDown } from '../scene-state.ts';
import { campButton, floorButtons, throwAreas, inArea, needleTable, padAt, padButtons, rowAt, rowButtons, type PadButton } from '../frame.ts';
import { giveItem, levelNative, setWall, killInBlock, swingSound, scriptTimers, setParty, useUp, lockParty, lookNative, padAction } from '../level-natives.ts';
import { campEnd, campPass, campStart, type CampHost, type CampState } from '../camp.ts';
import { slotUpkeep, startSlot, stopSlot, SLOTS, SLOT_CLOCK, SLOT_COUNT, SLOT_SIZE } from '../slots.ts';
import { clearAt, clearMonsters, monsterTimer, MONSTER_TIMERS, TURN_STATE } from '../monster-turn.ts';
import { changePoints, experience, hurt, monsterBlow, partyLost, shockAll, timedTick } from '../monster-blow.ts';
import { attack, attackNative } from '../attack.ts';
import { breath, scriptNative, type ScriptHost } from '../script-natives.ts';
import { flyingTimer, landThrown, launchNative, monsterShot, moveContents, throwHand, FLYING, FLY_PERIOD, FLY_SLOT, FLY_SLOTS, type FlyHost } from '../flying.ts';
import { BLOOD, moveMonster, setState, type MonsterHost } from '../monsters.ts';
import { deleteItem } from '../inventory.ts';
import { defineKind, drawMonster, placeMonster, setShapes, ANIM, FRAMES, KIND, KINDS, MONSTERS, PARTS, SLOT, VARIANTS, type MonsterView } from '../monsters.ts';
import { drawItems, drop, placeOf, unlink, pickAt, pickDraws, pickUp, placeInLevel, placeLevel, putDown, storeLevel, type FloorHost, type FloorView } from '../floor.ts';
import { drawItemShape, SCREEN_H, SCREEN_W } from '../blit.ts';
import { newCompass, swingCompass, type Compass, type CompassOp } from '../compass.ts';
import { chosenSpell, closeList, itemFunction, learnSpell, magicButton, newList, pickMember, pickNone, spellTable, strengthButton, within, type MagicHost, type Spell } from '../magic.ts';
import { breakIce, thaw, SINE_AT } from '../spells.ts';
import { healTables, healTint, wsaHead, type PicCall } from '../spell-picture.ts';
import { BUTTON as BUTTON_BOX, buttonPlaces, textWidth, type Spacing } from '../text.ts';
import { addMember, removeMember, startGoods, clearItems, drawPanel, makeItem, ITEMS, ITEM, ITEM_COUNT, panelPlaces, partySize, partyTables, record, RECORD, RECORDS, type PanelOp } from '../party.ts';
import { backdrop, classFromImage, drawPage, drawSlot, memberField, PLACES, setMemberField, slotClick, type PageOp } from '../invpage.ts';
import { MONEY, pay, PILES, price, receive, rowFull, swapFromRow } from '../money.ts';
import { clickPlace, deleteHand, drawRow, HAND, itemIcon, itemProperty, kindOf, makeInHand, ROW, scrollRow, setHand, useOnMember, type HandHost, type RowOp } from '../inventory.ts';
import { loudness, letterOf, speakerOf, type MemberSeen } from '../sound/request.ts';
import { champions, named, emptyTalk, fontOf, getString, say, textNative, windowOf, type BoxLine, type Buttons, type Talk, type TextAssets } from './talk.ts';
import { copyRegion, openPicture, emptyTimRun, timArm, timLoad, timStep, TIM_TICKS, type Part, type Picture, type TimPorts, type TimRun } from './tim-run.ts';

export type LolCmd =
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' }
  | { kind: 'turn'; dir: 'left' | 'right' }
  /** the camp's button */
  | { kind: 'rest' }
  /** the magic button of a member's panel, one of its four strength buttons, a line of the spell list, and the member
   *  chosen for a healing (-1: none) */
  | { kind: 'magic'; member: number }
  | { kind: 'strength'; member: number; power: number }
  | { kind: 'spell'; line: number }
  | { kind: 'who'; member: number }
  /** use the thing in hand on a member (the right button on its panel in the program) */
  | { kind: 'use'; member: number }
  | { kind: 'click'; at?: { x: number; y: number }; alt?: boolean }
  /** a labelled addition for looking around: the game changes level by script, which is not ported */
  | { kind: 'level'; step: 1 | -1 }
  /** read on: the next screenful, or the end of a wait that has no buttons */
  | { kind: 'more' }
  /** answer button 1 to 3; `select` moves the highlight as the arrow keys do */
  | { kind: 'answer'; button?: number }
  | { kind: 'champion'; n: number }
  /** a place of the inventory row (0 to 8 of those shown), or one of its arrows */
  | { kind: 'row'; place: number }
  /** the weapon button of a member's panel (the program's button records 7 to 10: a left click) */
  | { kind: 'attack'; member: number }
  | { kind: 'rowScroll'; step: -1 | 1 }
  | { kind: 'select'; step: 1 | -1 };
/** `sound`: an effect by its number, with the loudness of one heard from a square (0 to 240; none: full). `music` plays
 *  a number from 250 on (0 stops), `load-music` only loads its file (the FM effects are played from it). `speech`: a
 *  recorded line by level, string number and speaker's letter; `hush`: the reader has read on (the remake's rule) */
export type LolEvent = { type: 'blocked' } | { type: 'sound'; id: number; volume?: number } | { type: 'music'; track: number } | { type: 'load-music'; track: number } | { type: 'speech'; level: number; id: number; ch: number } | { type: 'hush' } | { type: 'note'; text: string } | { type: 'error'; text: string }
  /** the game is finished: the closing program starts, with what the game passes it */
  | { type: 'finale'; champion: number; difficulty: number };

export interface LolView {
  /** the closing program has been started (`LolState.finished`) */
  finished: boolean;
  level: number; wallSet: string; block: number; x: number; y: number; facing: number;
  /** level 11 while a freeze lasts: the view's colours are the icy ones (`2d1b:0112`) */
  frozen: boolean;
  /** the view's two layers of tile words (the walls, then the backdrop) and what is drawn over them, in order */
  tiles: Uint16Array; ops: ViewOp[];
  /** the level's tables for see-through monsters */
  ghost?: Uint8Array;
  /** the pictures the shape operations name (a pointer is a place in this list, from 1) */
  shapes: ShapeRef[];
  /** the distance shading the level's script asks for: the colour things fade to, the percent lost per level. A
   *  shape operation's `table` is its light level counted from 1 */
  shade: [number, number];
  /** the pictures the timed scripts show over the view */
  pictures: Picture[];
  /** the compass as last drawn (empty until the party has one), and the movement areas of the program's buttons */
  compass: CompassOp[]; pad: PadButton[];
  /** the party has the compass: the program then also copies its housing onto the frame */
  hasCompass: boolean;
  /** the button function 98 draws: its box, its text and where the text starts */
  label: { x: number; y: number; w: number; h: number; text: number[]; tx: number; ty: number } | null;
  /** each member's panel: where it stands, whose faces, and what is drawn in it */
  panels: { x: number; face: number; ops: (PanelOp & { text?: number[] })[] }[];
  /** the nine places of the inventory row, and the picture of the thing in the hand (0: empty) */
  row: RowOp[]; hand: number;
  /** the credits and how many coins lie in each of the five piles of the money panel */
  money: { amount: number; piles: number[] };
  /** a member's inventory page: which backdrop, and what is written and drawn on it, in page coordinates */
  page: { backdrop: number; ops: (PageOp & { text?: number[]; picture?: number })[] } | null;
  /** the spells the party knows, as the list at the top left names them, the chosen one marked */
  spells: { text: number[]; selected: boolean }[];
  /** a healing waits for a click on the member it is for */
  pick: boolean;
  /** the last spell picture: the program's drawing calls, the members' panels as they stood at each panel call (by the
   *  call's place in the list) and the healing's tint. `n` counts up: the shell plays a picture once */
  spell: (SpellPicture & { tint: { mul: number; add: number[] } }) | null;
  /** the champions' names while none is chosen */
  choose: number[][] | null;
  /** the dialogue window while a conversation is open, cleared to its colour */
  textBack: { x: number; y: number; w: number; h: number; colour: number } | null;
  /** parts of a scene picture copied onto the screen (under the animations), and the picture whose colours they have */
  parts: Part[]; palette: string | null;
  /** the text box: the lines to show, whether more follows, the answer buttons while one is asked for */
  box: { lines: BoxLine[]; more: boolean; waiting: boolean; /** the font's 16 colours and its spacing */ colours: number[]; spacing: Spacing; buttons: (Buttons & { places: { x: number; y: number }[] }) | null };
}
export interface ShapeRef { file: string; index: number }
export interface SpellPicture { n: number; calls: PicCall[]; panels: Record<number, LolView['panels'][number]> }

export interface LolWorld { levels: LevelFiles[]; exe: Uint8Array; decos: Decos; vmps: Record<string, Uint16Array>; text: TextAssets; /** the timed scripts and their pictures */ tims?: Record<string, Uint8Array>; /** the kinds of item, and the face pictures for the view */ kinds?: Uint8Array[]; faces?: unknown; /** the things' own scripts (`ITEM.INF`), and the members' page backdrops */ itemScript?: Uint8Array; pages?: Uint8Array[] }

export interface LolState {
  /** the member whose inventory page is open, or -1 */
  page: number;
  world: LolWorld; level: number; /** the wall set on the walls: a level script may change to the second one */ wallSet: string; g: LolRules; script: EmcScript; emc: EmcState | null;
  events: LolEvent[]; tick: number; doorsAt: number;
  /** the program's 60 Hz clock as the monster timers see it, and when each of the two is next due */
  clock: number; due: [number, number]; /** the members' timed effects (record 3, period 15) */ effectsDue: number; /** the flying things (record 4, period 1) */ flyDue: number; /** a rest under way */ camp: CampState | null; missing: Record<number, number>; told: Set<string>;
  /** what a level left behind keeps: its squares and its 16 global words, by level number */
  kept: Record<number, { blocks: Uint8Array; globals: Uint8Array; monsters?: Uint8Array; flying?: Uint8Array }>;
  /** a level change a script asked for; done when the script has ended */
  pending: number | null;
  /** the pictures loaded so far, the loaded decoration set and the program's cache of it */
  shapes: ShapeRef[]; cache: Uint8Array; datName: string; shpName: string; doorName: string;
  shade: [number, number];
  talk: Talk;
  /** a script stopped in function 88: which script and where */
  held: Held | null;
  tim: TimRun;
  /** which of the four champions leads the party; -1 until chosen (any other command takes the first) */
  champion: number;
  /** script function 105 has run. The program's process is then replaced by the closing program's, so nothing here moves
   * or sounds any more; only a new or an earlier saved game goes on */
  finished: boolean;
  /** a healing waits for the member to be chosen; who cast last */
  pick: boolean; caster: number;
  /** the spell picture recorded last, and the tick it was recorded in (not saved) */
  spell: (SpellPicture & { tick: number }) | null;
  /** the compass needle and what it last drew (not saved: it settles again) */
  compass: Compass; compassOps: CompassOp[];
  /** where the pointer was when a click came */
  pointer: { x: number; y: number } | null;
}

/** a moving door's timer: record 0 of the program's timer table (DS:2298) has a period of 15 of the 60 Hz ticks
 *  (2db6:0000 asks the sound library for that rate), so a quarter of a second; read from the code */
const DOOR_TICKS = 5;
const BUTTON = { flags: 0, needsMember: 0 };
/** the level-start function of a level script (the program calls it with every event bit) */
const INIT = 0x400;
/** the function that loads a named file, which the export has already taken out */
const LOADING = new Set([148]);

function host(st: () => LolState) {
  return (name: string, args: number[]): number => {
    const s = st();
    switch (name) {
      case 'script': runScript(s, args[0]!, args[1]!); return 0;
      case 'blocked': s.events.push({ type: 'blocked' }); return 0;
      case 'sound': s.events.push({ type: 'sound', id: args[0]! }); return 0;
      case 'soundAt': heard(s, args[0]!, args[1]!); return 0;
      case 'doorSwitch': s.g.doorSwitch(args[0]!, args[2]!); return 0;
      case 'setHand': s.g.w16(0x8048, args[0]!); return 0;
      // is the pointer on the wall's decoration? A key press (no pointer) counts as a hit (ours)
      case 'hitTest': {
        const p = s.pointer;
        return !p || decorationHit({ g: s.g, shape: ptr => shapeSize(s, ptr) }, args[0]!,
          (x1, y1, x2, y2) => p.x >= s16(x1) && p.x <= s16(x2) && p.y >= s16(y1) && p.y <= s16(y2)) ? 1 : 0;
      }
      case 'decoration': return decoration(s, args[0]!);
      case 'decoSet': openDecos(s, scriptText(s, args[1]!), scriptText(s, args[0]!)); return 0;
      case 'doorFile': s.doorName = scriptText(s, args[0]!); return 0;
      case 'doorShape': return addShape(s, s.doorName, args[0]!);
      case 'special1': return s.g.wallScript(args[0]!, args[1]!);
      case 'special2': return s.g.lever(args[0]!, args[1]!, 1);
      case 'special3': return s.g.lever(args[0]!, args[1]!, -1);
      case 'special4': return s.g.niche(args[0]!);
      case 'special5': return s.g.doorButton(args[0]!, args[1]!);
      case 'special6': return s.g.wallTakes(args[0]!, args[1]!);
      case 'wallTakes': {
        const [x, y] = placeOf(args[0]!, args[1]!, args[2]!);
        drop(s.g, s.g.u16(HAND), x, y, 8, true, floor(s));
        setHand(s.g, 0, hand(s));
        return 0;
      }
      case 'killMonsters': {
        const g = s.g, to: MonsterHost = { ...floor(s), sound: (id, b) => heard(s, id, b) };
        killInBlock(g, args[0]!, { state: (at, v) => setState(g, at, v, farByte(s.world.exe), to), move: (at, x, y) => moveMonster(g, at, x, y, to) });
        return 0;
      }
      case 'keepLevel': keepLevel(s); return 0;
      case 'loadLevel': s.pending = args[0]!; return 0;
      // drawing, animation, button lights, timers and the automap: the shell draws from the state each frame
      default: return 0;
    }
  };
}

const s16 = (v: number) => (v << 16) >> 16;

/** what the later levels' functions have done by routines ported elsewhere */
function scriptHost(s: LolState): ScriptHost {
  return {
    sound: id => { if (id !== 0xffff) s.events.push({ type: 'sound', id }); },
    soundAt: (id, b) => heard(s, id, b),
    unlink: (item, b) => unlink(s.g, item, b, floor(s)),
    crush: b => s.g.call('killMonsters', b),
    setWall: (b, side, wall) => setWall(s.g, b, side, wall),
    experience: (m, skill, amount) => experience(s.g, m, skill, amount, fighting(s)),
    kindByte: (kind, at) => s.world.kinds?.[kind]?.[at] ?? 0,
    message: (id, args) => { const m = named(getString(s.g, s.world.text, s.level, id), args, [partyName(s)]); say(s.g, s.world.text, s.talk, m.line, m.args); },
    turn: dir => s.g.turn(dir, BUTTON),
    // function 105 (`0fbe:3282`, code): the champion who leads, told by the first member's flags word, and the
    // difficulty setting go to the closing program
    finale: () => {
      const flags = s.g.f16(0x363b), champion = flags === 0xfff7 ? 1 : flags === 0xfffb ? 3 : flags === 0xffff ? 2 : 0;
      s.events.push({ type: 'finale', champion, difficulty: (s.g.u16(0x7fda) & 0x30) >> 4 });
      s.finished = true;
    },
  };
}

/** `067a:02f5`: an effect from a block, fainter with the distance and behind walls, not heard past fifteen squares */
function heard(s: LolState, id: number, block?: number): void {
  if (block === undefined) { s.events.push({ type: 'sound', id }); return; }
  const volume = loudness(s.g, farByte(s.world.exe), s.g.u16(L.party), block);
  if (volume !== null) s.events.push({ type: 'sound', id, volume });
}

const members = (s: LolState): MemberSeen[] => [0, 1, 2, 3].map(m => {
  const r = record(s.g, m);
  return { active: !!(r[0]! & 1), initial: r[2]!, who: s16(r[0x0e]! | (r[0x0f]! << 8)) };
});

/** a recorded line: of the script's speaker (null: the character is not there), or of the first member */
function voice(s: LolState, speaker: number | null, id: number): boolean {
  const party = members(s);
  const who = speaker === null ? 0 : speakerOf(speaker, s.g.ds[0x7fe3]!, party);
  if (who === null) return false;
  s.events.push({ type: 'speech', level: s.level, id, ch: letterOf(who, party) });
  return true;
}

/** the lost party's music (`2d56:13a9`) and the level's (`2d2c`: the end of loading a level plays DS:0cf4) */
const LOST_MUSIC = 0x145;

/** a string of the running script's text table */
function scriptText(s: LolState, n: number): string {
  const t = s.emc!.script.text;
  let out = '';
  for (let at = (t[2 * n]! << 8) | t[2 * n + 1]!; t[at]; at++) out += String.fromCharCode(t[at]!);
  return out.toUpperCase();
}

function addShape(s: LolState, file: string, index: number): number {
  const at = s.shapes.findIndex(r => r.file === file && r.index === index);
  return at >= 0 ? at + 1 : s.shapes.push({ file, index });
}

export function shapeSize(s: LolState, ptr: number): { width: number; height: number } {
  const r = s.shapes[ptr - 1];
  return (r && s.world.decos.shps[r.file]?.[r.index]) || { width: 0, height: 0 };
}

/** 2d2c:0130: a set of decoration records and pictures replaces the one loaded */
function openDecos(s: LolState, dat: string, shp: string): void {
  s.datName = dat; s.shpName = shp;
  s.cache.fill(0);
}

function decoration(s: LolState, n: number): number {
  const dat = s.world.decos.dats[s.datName];
  if (!dat || 0x48 * (n + 1) > dat.length) { note(s, 'A wall decoration is missing from the extracted files.'); return 0; }
  return loadDecoration(s.g, n, dat, s.cache, i => addShape(s, s.shpName, i));
}

/** 2d2c:14a0: the wall table's first word names the level's decoration set, by the program's two name lists */
function wallTableSet(s: LolState, n: number): void {
  const exe = s.world.exe, u16 = (o: number) => exe[o]! | (exe[o + 1]! << 8);
  const name = (table: number) => {
    const at = 0x3800 + DGROUP * 16 + table + 4 * n;
    let o = 0x3800 + u16(at + 2) * 16 + u16(at), out = '';
    while (exe[o]) out += String.fromCharCode(exe[o++]!);
    return out.toUpperCase();
  };
  openDecos(s, name(0xd26), name(0xcf6));
  s.g.w16(0x4b46, 1); s.g.w16(0x4b48, 1);
}

function note(s: LolState, text: string): void {
  if (s.told.has(text)) return;
  s.told.add(text);
  s.events.push({ type: 'note', text });
}

interface Held { ini: boolean; level: number; ip: number; w: [number, number][]; what: string; /** waiting for a timed script */ tim?: { slot: number; loop: boolean }; /** the scripts this one was run from, innermost first: each goes on when this has ended */ after?: Held[] }

function timPorts(s: LolState): TimPorts {
  const text = (id: number) => getString(s.g, s.world.text, s.level, id);
  return {
    file: name => s.world.tims?.[name],
    say: (id, args = []) => { const m = named(text(id), args, [partyName(s)]); say(s.g, s.world.text, s.talk, m.line, m.args); },
    music: (id, play) => { s.events.push({ type: play ? 'music' : 'load-music', track: id }); },
    voice: (speaker, id) => voice(s, speaker, id),
    clearText: () => { s.talk.lines = []; s.talk.x = 0; s.talk.line = 0; },
    buttons: ids => { s.talk.buttons = ids.length ? { labels: ids.map(id => [...text(id)]), selected: 1 } : null; },
    buttonCount: () => s.talk.buttons?.labels.length ?? 0,
    give: (kind, flags, more) => { giveItem(s.g, kind, flags, more); },
    party: (what, value) => setParty(s.g, what, value),
    sound: id => s.events.push({ type: 'sound', id }),
    scene: on => scene(s, on),
    random: () => s.g.rand(),
    // `057f:08cd`: 0 and 2 fade out (the word is 1 or 2), 1 and 5 in (0); 3 and 4 leave it (code)
    fade: what => { const word = [1, 0, 2, null, null, 0][what]; if (word !== null && word !== undefined) s.g.w16(0x20d5, word); },
    skipped: what => { s.missing[79] = (s.missing[79] ?? 0) + 1; note(s, `${what}.`); },
  };
}

/** `2d5f:179b`: table DS:1218 (x / 2, y, padding) places the button right-aligned; its text is string 0x4033 (code) */
function exitLabel(s: LolState, i: number): LolView['label'] {
  const [hx, y, pad] = [0, 1, 2].map(k => s.g.ds[0x1218 + 3 * i + k]!) as [number, number, number];
  const text = getString(s.g, s.world.text, s.level, 0x4033), font = fontOf(s.world.text);
  const tw = textWidth(font, text, { letter: s.g.u16(0x3624), line: s.g.u16(0x3626) }), x = 2 * hx;
  return { x: x - pad - tw, y: y - 9, w: pad + tw, h: 9, text: [...text], tx: x - (pad >> 1) - tw + 1, ty: y - 7 };
}

/** the far byte that says a person or a shop is on the screen */
const SCENE = 0x44;

/** the start and the end of a conversation: the text window changes, and what was drawn over the view goes */
function scene(s: LolState, on: boolean): void {
  s.g.fs[SCENE] = on ? 1 : 0;
  s.g.w16(0x7fd6, on ? s.g.u16(0x7fd6) | 3 : 0);
  if (!on) wipeScene(s);
}

/** what a conversation left on the screen and in the text window */
function wipeScene(s: LolState): void {
  s.tim.pics = {}; s.tim.parts = []; s.tim.palette = null; s.tim.label = null; s.talk.buttons = null; s.talk.lines = []; s.talk.x = 0; s.talk.line = 0;
}

/** script functions 41, 55, 78 to 81, 134 and 135; null for any other */
function timNative(k: number, s: LolState, e: EmcState, ask: { tim: Held['tim'] | null }): number | null {
  if (k === 78) { timLoad(s.tim, timPorts(s), e.arg(0), `${scriptText(s, e.arg(1)).toUpperCase()}.TIM`); return 1; }
  if (k === 79) {
    const slot = e.arg(0), loop = !!e.arg(1), r = timStep(s.tim, timPorts(s), slot);
    if (r.ended) return r.choice;
    ask.tim = { slot, loop };
    return r.choice;
  }
  if (k === 80) { delete s.tim.slots[e.arg(0)]; return 1; }
  // 41 (0fbe:0c8a) loads a scene picture into the hidden page, 55 (0fbe:1126) copies a part of a page,
  // 81 (2d5f:160a) opens the conversation
  if (k === 41) { const n = scriptText(s, e.arg(0)).toUpperCase(); s.tim.page = s.tim.palette = n.includes('.') ? n : `${n}.CPS`; return 1; }
  if (k === 55) { copyRegion(s.tim, [0, 1, 2, 3, 4, 5, 6, 7].map(i => e.sarg(i))); return 1; }
  if (k === 81) { scene(s, true); return 1; }
  if (k === 82) { scene(s, false); return 1; }        // 2d5f:1645
  // the far byte 0x44 is set while the screen is a person's or a shop's: 81 and 146 set it, 82 and 147 clear it,
  // 154 and 155 do only that, 156 reads it (code). 146 and 147 also hold and free the controls: a person's screen
  // locks the movement pad, so its own buttons low in the view can be clicked (harness)
  if (k === 146) { sceneSetUp(s.g, [0, 1, 2, 3, 4, 5].map(i => e.arg(i))); return 1; }
  if (k === 147) { if (sceneTakeDown(s.g, [0, 1, 2, 3].map(i => e.arg(i)))) wipeScene(s); return 1; }
  if (k === 154) { s.g.fs[SCENE] = 1; return 1; }
  if (k === 155) { s.g.fs[SCENE] = 0; return 1; }
  if (k === 156) return s.g.fs[SCENE]!;
  if (k === 33) {                                        // `0845:038e`: is the pointer inside, edges included
    const p = s.pointer;
    return p && p.x >= e.sarg(0) && p.x <= e.sarg(2) && p.y >= e.sarg(1) && p.y <= e.sarg(3) ? 1 : 0;
  }
  // 25 (2d5f:1135) opens an animation (name, slot, x, y, ?, flags); 27 frees it (the picture stays, as above)
  if (k === 25 && e.arg(1) < SLOT_COUNT) {               // `5eb5:0998`: the slot is stopped, no run has ended
    const at = SLOTS + SLOT_SIZE * e.arg(1);
    s.g.w8(at + 0xc, 0); s.g.w8(at + 0x14, 0xff); s.g.w8(at + 0xe, e.arg(4));
  }
  if (k === 25) { openPicture(s.tim, timPorts(s), e.arg(1), `${scriptText(s, e.arg(0)).toUpperCase()}.WSA`, e.sarg(2), e.sarg(3), e.arg(5)); return 1; }
  if (k === 27) return 1;
  // 98 (2d5f:179b) draws the button that says how to leave
  if (k === 98) { s.tim.label = e.arg(0); return 1; }
  // 122 (0fbe:24e9): a spoken line with its text; 34 (0fbe:0aa2): the text window cleared
  // the numbers its text takes follow it on the script's stack (seen with a shop's price; code)
  if (k === 122) { voice(s, null, e.arg(0)); timPorts(s).say(e.arg(0), [1, 2, 3, 4, 5, 6, 7].map(i => e.arg(i))); return 1; }
  if (k === 34) { timPorts(s).clearText(); return 1; }
  if (k === 89) return 1;                                // lets go of a timed script's picture buffer (hyp): nothing to do
  if (k === 134) return 1;                               // the script the click handler of 13e8:0200 runs
  if (k === 135) { timArm(s.tim, timPorts(s), e.arg(0)); return 1; }
  return null;
}

/** one function of a script, run to its end or to a wait for the reader */
function runFunction(s: LolState, e: EmcState, what: string, ini = false): void {
  if (s.held) return;                                    // one script waits at a time
  const outer = s.emc;
  s.emc = e;
  const ask: { tim: Held['tim'] | null } = { tim: null };
  try {
    for (let n = 0; n < 20000; n++) {
      const live = e.step((k, state) => {
        const native = NATIVES[k];
        if (native) return native(s.g, state);
        // 2d2c:1613 loads the wall set: the files are chosen at export, its second and third word are the shading
        if (k === 9) {
          s.shade = [state.arg(1), state.arg(2)];
          const set = scriptText(s, state.arg(0)).toLowerCase();
          if (s.world.vmps[set]) s.wallSet = set;
          return 1;
        }
        // a sound (ITEM.INF's swing and miss), by its number
        if (k === 87) { s.events.push({ type: 'sound', id: state.arg(0) }); return 1; }
        // picture and timing only, nothing read back: 2 redraws the view, 6 waits, 138 and 139 show pictures, 178 sets
        // the speed of one
        if (k === 2 || k === 6 || k === 138 || k === 139 || k === 178) return 1;
        // the frame runs of the animation slots are rules: 36 starts one, 42 stops it, 95 (the screen's upkeep) steps
        // them, and a script waits for function 163 to name the run that ended
        if (k === 36) { if (state.arg(0) < SLOT_COUNT) startSlot(s.g, state.arg(0), state.arg(1)); return 1; }
        if (k === 42) { if (state.arg(0) < SLOT_COUNT) stopSlot(s.g, state.arg(0)); return 1; }
        if (k === 95) { slotUpkeep(s.g, id => s.events.push({ type: 'sound', id }), true); return 1; }
        if (k === 74) { const kind = state.arg(0); s.events.push({ type: 'sound', id: swingSound(s.g, kind, s.world.kinds?.[kind]?.[9] ?? 0) }); return 1; }
        const strike = attackNative(s.g, k, state, fighting(s));
        if (strike !== null) return strike;
        const beast = monsterNative(k, s, state);
        if (beast !== null) return beast;
        setClock(s);
        const host = (): MonsterHost => ({ ...floor(s), sound: id => { s.events.push({ type: 'sound', id }); } });
        const set = levelNative(s.g, k, state, farByte(s.world.exe), {
          state: (at, to) => setState(s.g, at, to, farByte(s.world.exe), host()),
          clear: (x, y, at) => clearAt(s.g, x, y, at),
          move: (at, x, y) => moveMonster(s.g, at, x, y, host()),
        });
        if (set !== null) return set;
        const later = scriptNative(s.g, k, state, scriptHost(s));
        if (later !== null) return later;
        // 93 (`0fbe:333f`) frees the monsters' shapes: nothing to do here
        if (LOADING.has(k) || k === 93) return 0;
        const item = itemNative(k, s, state);
        if (item !== null) return item;
        if (k === 122) s.tim.said = false;               // a new spoken line
        const timed = timNative(k, s, state, ask);
        if (timed !== null) return timed;
        // 94 (`0fbe:1cf7`): a character's line; one who is not in the party says nothing (`130a:03cd`)
        if (k === 94 && !voice(s, state.sarg(0), state.arg(2))) return 1;
        const text = textNative(k, state, s.g, s.world.text, s.talk, s.level, id => s.events.push({ type: 'sound', id }), [partyName(s)]);
        if (text !== null) return text;
        s.missing[k] = (s.missing[k] ?? 0) + 1;
        const info = NATIVE_INFO[k];
        note(s, `Script function ${k}${info ? ` (${info[0]})` : ''} is not ported yet.`);
        return 0;
      });
      const inner = s.held as Held | null;
      if (inner) {
        // a script run from inside this one waits for the reader: this one goes on after it
        const w: [number, number][] = [];
        e.w.forEach((v, i) => { if (v) w.push([i, v]); });
        (inner.after ??= []).push({ ini, level: s.level, ip: e.ip, w, what });
        return;
      }
      if (s.talk.waiting || ask.tim) {
        const w: [number, number][] = [];
        e.w.forEach((v, i) => { if (v) w.push([i, v]); });
        s.held = { ini, level: s.level, ip: e.ip, w, what, ...(ask.tim ? { tim: ask.tim } : {}) };
        return;
      }
      if (!live) return;
    }
    s.events.push({ type: 'error', text: `${what} did not end` });
  } catch (err) {
    s.events.push({ type: 'error', text: `${what}: ${err instanceof Error ? err.message : String(err)}` });
  } finally {
    s.emc = outer;
  }
}

/** the waiting script goes on: function 88 gives the chosen button's number (1 without buttons) */
function resume(s: LolState, chosen: number): void {
  const h = s.held;
  if (!h) return;
  s.held = null;
  s.talk.waiting = false;
  s.talk.buttons = null;
  const goOn = (from: Held, result: number | null) => {
    const files = s.world.levels.find(l => l.level === from.level)!;
    const e = new EmcState(from.ini ? loadEmc(files.ini) : from.level === s.level ? s.script : loadEmc(files.inf));
    for (const [i, v] of from.w) e.w[i] = v;
    e.ip = from.ip;
    if (result !== null) e.set(EMC.result, result);
    runFunction(s, e, from.what, from.ini);
  };
  goOn(h, chosen);
  // then the scripts it was run from, one after another
  const rest = [...(h.after ?? [])];
  while (rest.length && !s.held) goOn(rest.shift()!, null);
  const waits = s.held as Held | null;
  if (waits && rest.length) (waits.after ??= []).push(...rest);
  changeLevel(s);
}

/** how deep one script may run another before the remake stops (ours: the program's stack would end first) */
const DEEPEST = 8;
let depth = 0;

/** 0845:1343: a level function runs when its event mask holds one of the flags */
function runScript(s: LolState, fn: number, flags: number, item = 0, member = 0xffff, target = 0, wait = 0): void {
  // a script may run another: a step, a turn or a thing put down by a script runs the square's own (`0845:1343`
  // gives each run a state of its own, code). A change of level asked for waits for the outermost one (ours)
  if (depth >= DEEPEST) return;
  const e = new EmcState(s.script);
  e.reset();
  if (!e.start(fn) || !(flags & e.mask())) return;
  e.setVariable(0, flags);
  e.setVariable(1, member);
  e.setVariable(2, item);
  e.setVariable(3, target);
  e.setVariable(4, wait & 0xffff);
  e.setVariable(5, fn);
  e.setVariable(6, (s.g.u8(L.lastDir) << 24) >> 24);
  const nested = !!s.emc;
  // one run from inside another, after an earlier one of them began to wait: it is run when that one has ended
  const waits = s.held as Held | null;
  if (nested && waits) {
    const w: [number, number][] = [];
    e.w.forEach((v, i) => { if (v) w.push([i, v]); });
    (waits.after ??= []).push({ ini: false, level: s.level, ip: e.ip, w, what: `script ${fn}` });
    return;
  }
  depth++;
  try { runFunction(s, e, `script ${fn}`); }
  finally { depth--; }
  if (!nested) changeLevel(s);
}

function changeLevel(s: LolState): void {
  const n = s.pending;
  if (n === null) return;
  s.pending = null;
  if (!s.world.levels.some(l => l.level === n)) { note(s, `Level ${n} is not extracted; the party stays in the level's files it has.`); return; }
  enter(s, n);
}

const GLOBALS = 0x8114;
const FLY_END = FLYING + FLY_SLOT * FLY_SLOTS;
function keepLevel(s: LolState): void {
  if (!s.level) return;
  landThrown(s.g, fighting(s));                          // what was thrown comes down; a spell's thing stays in flight
  storeLevel(s.g);                                       // the floor's things are kept with the items, not the squares
  // the monsters stay in their squares' lists, so their records are kept with the squares (ours)
  const monsters = s.g.fs.slice(MONSTERS, KINDS);
  s.kept[s.level] = { blocks: s.g.ds.slice(L.blocks, L.blocks + 0x2800), globals: s.g.ds.slice(GLOBALS, GLOBALS + 32), monsters, flying: s.g.ds.slice(FLYING, FLY_END) };
}

/** `2d2c:057c` once the file is unpacked: the four walls of each block, and the automap's mark on a kind of wall */
export function loadGrid(g: LolRules, cmz: Uint8Array): void {
  const size = cmz[4]! | (cmz[5]! << 8);
  for (let b = 0; b < 0x400; b++) {
    for (let side = 0; side < 4; side++) g.setWall(b, side, cmz[6 + b * size + side] ?? 0);
    const at = g.block(b);
    g.w8(at + 8, 5);
    if (g.f8(L.wallAutomap + ((g.wall(b, 0) << 24) >> 24)) === 0x11) g.w8(at + 9, (g.u8(at + 9) & 0xef) | 0x20);
  }
}

/** the wall tables (2d2c:14a0) and the grid (2d2c:057c) of a level, over cleared blocks */
function loadLevel(s: LolState, n: number): void {
  const files = s.world.levels.find(l => l.level === n);
  if (!files) throw new Error(`level ${n} is not extracted`);
  const g = s.g;
  s.level = n;
  s.wallSet = files.wallSet;
  g.w8(0x7fe5, n);
  s.script = loadEmc(files.inf);
  g.ds.fill(0, L.blocks, L.blocks + 0x2800);
  g.ds.fill(0, FLYING, FLY_END);
  g.ds.fill(0, L.doors, L.doors + 12);
  g.ds.fill(0, GLOBALS, GLOBALS + 32);
  // the wall tables start empty here (the program clears part of them by script)
  for (const at of [L.wallFlags, L.wallShape, L.wallVmp]) g.ds.fill(0, at, at + 80);
  g.fs.fill(0, L.wallSpecial, L.wallSpecial + 80);
  g.fs.fill(0, L.wallAutomap, L.wallAutomap + 80);
  // the monsters, kinds and pictures of the level left go (ours: where the program clears them is not traced)
  g.fs.fill(0, MONSTERS, KINDS + 5 * KIND);
  clearMonsters(g);
  g.fs.fill(0, VARIANTS, FRAMES + 3 * SLOT);
  g.ds.fill(0, PARTS, PARTS + 3 * 512);
  // the pictures and records of the level left are dropped, then the wall table's own set is loaded
  s.shapes = [];
  setMark(s);
  g.ds.fill(0, 0x5412, 0x5a52 + 0x48 * 64);
  wallTableSet(s, files.wll[0]! | (files.wll[1]! << 8));
  g.loadWalls(files.wll, 1);
  loadGrid(g, files.cmz);
  runIni(s, n, 0);
}

function runIni(s: LolState, n: number, fn: number): void {
  const e = new EmcState(loadEmc(s.world.levels.find(l => l.level === n)!.ini));
  e.reset();
  if (e.start(fn)) runFunction(s, e, `set-up script ${fn} of level ${n}`, true);
}

/** a place to stand when the level's scripts name none: the first open square with an open neighbour (ours) */
function openSquare(g: LolRules): [number, number] {
  for (let b = 0; b < 0x400; b++) {
    if (g.wall(b, 0) || g.wall(b, 1) || g.wall(b, 2) || g.wall(b, 3)) continue;
    for (let d = 0; d < 4; d++) if (g.passable(g.newBlock(b, d), d)) return [b, d];
  }
  return [0, 0];
}

/**
 * A level's start, in the order of 2d2c:11d6 (code): the wall table, the `.INI` script (function 0, and function 1 on
 * the first visit, which places a new game's party), then on a return what the level was left with, then the `.INF`
 * script's start function. A script asking for another level from here is obeyed afterwards.
 */
function enter(s: LolState, n: number): void {
  const kept = s.kept[n];
  loadLevel(s, n);
  if (!kept) runIni(s, n, 1);
  if (kept) { s.g.ds.set(kept.blocks, L.blocks); s.g.ds.set(kept.globals, GLOBALS); }
  placeLevel(s.g);
  if (kept?.monsters) s.g.fs.set(kept.monsters, MONSTERS);
  if (kept?.flying) s.g.ds.set(kept.flying, FLYING);
  runScript(s, INIT, 0xffff);
  s.events.push({ type: 'music', track: s.g.u16(0x0cf4) });
}

/** the remake's own jump to another level: the party keeps its square if it can stand there */
function jump(s: LolState, n: number): void {
  keepLevel(s);
  s.g.w16(L.party, 0);
  enter(s, n);
  if (!s.g.u16(L.party)) {
    const [b, d] = openSquare(s.g);
    s.g.w16(L.party, b); s.g.w16(L.dir, d);
  }
  // the party's place in map coordinates, which flight and the floor's pictures are measured from (this jump of ours
  // sets the square without it)
  const [x, y] = s.g.coords(s.g.u16(L.party), 0x80, 0x80);
  s.g.w16(0x7fd2, x); s.g.w16(0x7fd4, y);
}

function makeState(world: LolWorld): LolState {
  const { ds, fs } = loadSegments(world.exe);
  const g = new LolRules({ call: host(() => st) }, ds, fs);
  const st: LolState = { world, level: 0, wallSet: '', g, script: { code: new Uint8Array(0), order: [], text: new Uint8Array(0) }, emc: null, events: [], tick: 0, doorsAt: 0, clock: 0, due: [...MONSTER_TIMERS.first], effectsDue: 0, flyDue: 0, camp: null, missing: {}, told: new Set(), kept: {}, pending: null,
    shapes: [], cache: new Uint8Array(0x1388), datName: '', shpName: '', doorName: '', shade: [0, 0], talk: emptyTalk(), held: null, champion: -1, pick: false, spell: null, caster: 0, finished: false, tim: emptyTimRun(), compass: newCompass(), compassOps: [], pointer: null, page: -1 };
  return st;
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
/** the fields of the data segment a game in progress changes and a save holds */
const PAGE_X = 112;

const SAVED: [number, number][] = [[L.blocks, 0x2800], [0x804c, 0x100], [L.party, 0x20], [L.doors, 12], [L.seed, 4], [0x8048, 2],
  [GLOBALS, 32], [0x81d8, 0x30], [0x20d7, 2], [SLOTS, SLOT_COUNT * SLOT_SIZE],
  // the wall tables, and the decorations' slots, pictures and counts (a level script may load more)
  [0x531e, 0xf0], [0x5412, 0x640 + 0x48 * 64], [0x4b46, 4], [0x9bc, 6],
  // the cast under way and whose list is open (the list of spells and the line chosen lie in the parts above)
  [0x4d78, 12], [0x23ba, 2],
  // the light of the second spell on its level
  [0x8080, 2]];

/** what the scripts have made of the monsters' looks and kinds (far memory: how each shape slot chooses its frames,
 *  its frame and variant pointers, its worn parts, the kind records). A later script may have changed them, and the
 *  level's set-up, run again by a load, does not see the saved flags */
const LOOKS: [number, number][] = [[ANIM, 3], [VARIANTS, FRAMES + 3 * SLOT - VARIANTS], [PARTS, 3 * 512], [KINDS, 5 * KIND]];

const partyName = (s: LolState): Uint8Array => champions(s.world.exe)[Math.max(0, s.champion)]!;

/** the template numbers of the four champions, in the order of the list (`2d2c` +0x1470: code) */
export const CHAMPION_IDS = [-9, -1, -8, -5];

/** `2d2c:135f` (code): the starting money, three things in the first places of the carried row, and the eight words of
 *  variable 6. The numbers are read from the program, not written here */
function newGoods(s: LolState): void {
  const g = s.g, goods = startGoods(s.world.exe);
  receive(g, goods.money);
  goods.kinds.forEach((kind, i) => g.w16(ROW + 2 * i, makeItem(g, kind)));
  for (let i = 0; i < 8; i++) g.w16(0x81e2 + 2 * i, goods.word);
}

/** the chosen champion joins, as the program's new game has it */
const spellCache = new WeakMap<Uint8Array, Spell[]>();
const spellsOf = (exe: Uint8Array) => spellCache.get(exe) ?? spellCache.set(exe, spellTable(exe)).get(exe)!;

/** a line of the game's own about magic, with the caster's name where it asks for one */
function magicLine(s: LolState, id: number, member = -1): void {
  const g = s.g, name = member < 0 ? null : g.fs.subarray(RECORDS + RECORD * member + 2, RECORDS + RECORD * member + 13);
  say(g, s.world.text, s.talk, getString(g, s.world.text, s.level, id), name ? [name.subarray(0, Math.max(0, name.indexOf(0)))] : []);
}

/** the panels wait for who is healed while the flag is set (the program swaps its buttons for those of the choice) */
function magic(s: LolState): MagicHost {
  const h = fighting(s), exe = s.world.exe;
  // the panels' places, where the program keeps them for the pictures (2803:3625)
  panelPlaces(partySize(s.g)).forEach((x, m) => { s.g.fw8(0x3625 + 2 * m, x); s.g.fw8(0x3626 + 2 * m, x >> 8); });
  const heads = ['SPARK1.WSA', 'SPARK2.WSA'].map(n => s.world.tims?.[n]);
  const out = (call: PicCall) => {
    if (s.spell?.tick !== s.tick) s.spell = { n: (s.spell?.n ?? 0) + 1, tick: s.tick, calls: [], panels: {} };
    if (call[0] === 'sound') s.events.push({ type: 'sound', id: Number(call[1]) });
    if (call[0] === 'panel') s.spell.panels[s.spell.calls.length] = panels(s)[Number(call[1])]!;
    s.spell.calls.push(call);
  };
  return {
    picture: { out, heads: heads[0] && heads[1] ? [wsaHead(heads[0]), wsaHead(heads[1])] : null, tables: healTables(exe) },
    ...h, cry: h.cry!, spells: spellsOf(s.world.exe),
    sine: angle => { const p = SINE_AT + 2 * (angle & 0xff); return (((exe[p]! | (exe[p + 1]! << 8)) << 16) >> 16); },
    shapeHead: i => s.world.decos.shps['FIREBALL.SHP']?.[i] ?? { width: 1, height: 1 },
    magicOn: (block, member, what) => { const outer = s.emc; s.emc = null; runScript(s, block, 0x20, what, member); s.emc = outer; },
    frames: name => { const file = s.world.tims?.[name.toUpperCase()]; return file ? wsaHead(file).count : 0; },
    message: id => magicLine(s, id, id === 0x4043 ? s.caster : -1),
    chosen: () => {}, levels: () => {}, restore: () => { s.pick = false; }, pick: () => { s.pick = true; },
    unported: () => note(s, 'This spell does not work in the remake yet.'),
  };
}

/** the magic commands; true when the command was one of them or is held back by a choice that waits */
function cast(s: LolState, c: LolCmd): boolean {
  if (s.pick) {                       // only the choice of a member counts; anything else gives it up
    if (c.kind === 'who' && c.member >= 0 && c.member < partySize(s.g)) pickMember(s.g, c.member, magic(s));
    else pickNone(s.g, magic(s));
    return true;
  }
  if (c.kind === 'who') return true;
  if (c.kind !== 'magic' && c.kind !== 'strength' && c.kind !== 'spell') return false;
  if (s.held || s.talk.pages.length || s.g.fs[SCENE] || s.page >= 0) return true;
  if (c.kind === 'spell') {           // `0ca0:0630`: a line of the list is chosen
    if (s.g.u8(0x81f2 + c.line) !== 0xff) s.g.w8(0x7fd9, c.line);
    return true;
  }
  if (c.member >= partySize(s.g)) return true;
  s.caster = c.member;
  if (c.kind === 'magic') magicButton(s.g, c.member, magic(s));
  else {
    const g = s.g, hp = () => Array.from({ length: 30 }, (_, i) => (g.f16(0x15fa + 0x2e * i + 0x1d) << 16) >> 16), before = hp(), had = g.f16(RECORDS + RECORD * c.member + 0x3d);
    strengthButton(g, c.member, c.power & 3, magic(s));
    // what came of the cast, in the log (ours)
    if (g.f16(RECORDS + RECORD * c.member + 0x3d) !== had) {
      const harm = hp().reduce((n, v, i) => n + Math.max(0, before[i]! - v), 0);
      s.events.push({ type: 'note', text: harm ? `A spell is thrown and takes ${harm} points from what stands ahead.` : 'A spell is thrown.' });
    }
  }
  return true;
}

/** a click on the magic controls, by the program's button records (11 to 15, 71 to 74 and 81 to 84) */
function magicClick(s: LolState, x: number, y: number): LolCmd | null {
  const places = panelPlaces(partySize(s.g));
  if (s.pick) return { kind: 'who', member: y >= 0x8f && y < 0x8f + 0x22 ? places.findIndex(p => x >= p && x < p + 0x42) : -1 };
  const open = s.g.u16(0x23ba);
  if (open < 4 && s.g.f16(RECORDS + RECORD * open) & 0x10) {
    const p = places[open]!;
    if (x >= p + 0x2c && x < p + 0x42 && y >= 0x90 && y < 0xb0) return { kind: 'strength', member: open, power: (y - 0x90) >> 3 };
    closeList(s.g);                   // any other click shuts it and counts as usual
    return null;
  }
  const m = places.findIndex(p => x >= p + 0x2c && x < p + 0x42);
  if (m >= 0 && y >= 0xa0 && y < 0xb1) return { kind: 'magic', member: m };
  if (x >= 0x18 && x < 0x18 + 0x3d && y >= 0x0f && y < 0x0f + 4 * 9) {
    const line = Math.floor((y - 0x0f) / 9);
    if (s.g.u8(0x81f2 + line) !== 0xff) return { kind: 'spell', line };
  }
  return null;
}

function join(s: LolState, n: number): void {
  s.champion = n;
  newList(s.g);
  s.g.w8(0x7fd9, 0);
  addMember(s.g, partyTables(s.world.exe), CHAMPION_IDS[n]!, {
    dice: (times, sides) => s.g.roll(times, sides),
    faces: () => { /* the faces are extracted before play */ },
    // the program tells each of a joining member's things that it has been put on (`2d74` +0x28: code)
    itemScript: (m, item) => itemScript(s, m, item, 0x80),
  });
}

/** script function 75: the template of that number joins (as a champion does, harness), or the member of the number
 *  taken away from nought leaves (code; the places of those who stay are not moved up, as in the program) */
export function companion(s: LolState, id: number): void {
  if (id >= 0) {
    addMember(s.g, partyTables(s.world.exe), id, {
      dice: (times, sides) => s.g.roll(times, sides),
      faces: () => {},
      itemScript: (m, item) => itemScript(s, m, item, 0x80),
    });
    return;
  }
  removeMember(s.g, -id);
}

function hand(s: LolState): HandHost {
  return {
    kind: k => s.world.kinds?.[k],
    itemScript: (m, item) => itemScript(s, m, item, 0x400),      // `0845:0acf` tells it of being taken up (code)
    // the program's own line (string 0x403e) with the thing's name in it
    taken: name => say(s.g, s.world.text, s.talk, getString(s.g, s.world.text, s.level, 0x403e), [getString(s.g, s.world.text, s.level, name)]),
  };
}

const itemCode = new WeakMap<Uint8Array, EmcScript>();

/** `0ca0:04dc`: the thing in hand is used on a member; its own script hears of it, then the square's (harness) */
function useOn(s: LolState, member: number): void {
  const g = s.g;
  useOnMember(g, member, {
    kind: k => s.world.kinds?.[k],
    line: (id, name) => say(g, s.world.text, s.talk, getString(g, s.world.text, s.level, id), name ? [name] : []),
    itemScript: (m, item, flags) => itemScript(s, m, item, flags),
    blockScript: (b, f, i) => floor(s).blockScript(b, f, i),
  });
}

/** `07bc:047f`: a kind's own script, with an interpreter of its own */
export function itemScript(s: LolState, member: number, item: number, flags: number, target = 0, wait = 0): void {
  const file = s.world.itemScript;
  if (!file) return;
  let code = itemCode.get(file);
  if (!code) itemCode.set(file, code = loadEmc(file));
  const e = new EmcState(code), outer = s.emc, waiting = s.held;
  e.reset();
  const fn = item ? s.world.kinds?.[kindOf(s.g, item)]?.[7] ?? 0 : 3;
  if (fn === 0xff || !e.start(fn) || !(flags & e.mask())) return;
  [flags, member, item, target, wait].forEach((v, i) => e.setVariable(i, v & 0xffff));
  s.emc = null; s.held = null;
  runFunction(s, e, `item script ${fn}`);
  if (s.held) note(s, 'What this thing does waits for something the remake cannot give it here.');
  s.emc = outer; s.held = waiting;
}

const imageByte = (exe: Uint8Array) => (seg: number, at: number) => exe[0x3800 + seg * 16 + at] ?? 0;

/** where the places of the open page stand on the screen (the program's table; the page is 112 to the right) */
export function pagePlaces(s: LolState): { slot: number; x: number; y: number }[] {
  const out: { slot: number; x: number; y: number }[] = [];
  for (let slot = 0; slot < PLACES; slot++) {
    const ops: PageOp[] = [];
    drawSlot(s.g, s.page, slot, ops, imageByte(s.world.exe));
    const o = ops[0];
    if (o?.op === 'shape') out.push({ slot, x: o.x + PAGE_X, y: o.y });
  }
  return out;
}

function openPage(s: LolState, m: number): void {
  s.page = m;
  s.g.ds[0x7fe3] = m;
  s.g.w16(0x4d66, 1);
  s.g.w16(0x7fd6, s.g.u16(0x7fd6) | 0xc);
}

function closePage(s: LolState): void {
  s.page = -1;
  s.g.w16(0x4d66, 0);
  s.g.w16(0x7fd6, s.g.u16(0x7fd6) & ~0xc);
}

/** a click that belongs to the members' faces or to the open page; false when it is for something else */
function pageClick(s: LolState, x: number, y: number): boolean {
  const n = partySize(s.g), at = panelPlaces(n);
  const face = at.findIndex(p => y >= 143 && y < 177 && x >= p && x < p + 33);
  if (face >= 0) { openPage(s, face); return true; }
  if (s.page < 0) return false;
  // the button that says how to leave (its place in the backdrop picture; the box is read off the picture)
  if (x >= PAGE_X + 161 && x < PAGE_X + 203 && y >= 99 && y < 115) { closePage(s); return true; }
  const hit = pagePlaces(s).find(p => x >= p.x && x < p.x + (p.slot < 9 ? 20 : 12) && y >= p.y && y < p.y + (p.slot < 9 ? 19 : 12));
  if (!hit) return x >= PAGE_X && x < PAGE_X + 208 && y < 120;
  const text = (id: number) => getString(s.g, s.world.text, s.level, id);
  const r = slotClick(s.g, s.page, s.page, hit.slot, {
    kind: k => s.world.kinds?.[k], hold: i => setHand(s.g, i, hand(s)), script: (m, i, flags) => itemScript(s, m, i, flags),
  });
  if (r.kind !== 'swap') for (const [fmt, ...args] of r.lines) say(s.g, s.world.text, s.talk, text(fmt!), args.map(text));
  return true;
}

/** the open page as it is drawn, with the program's strings */
function pageView(s: LolState): LolView['page'] {
  if (s.page < 0) return null;
  const text = (id: number) => [...getString(s.g, s.world.text, s.level, id)];
  const r = record(s.g, s.page), end = r.indexOf(0, 2);
  // a mark's width is taken as 16 (the conditions that show marks do not arise yet)
  const ops = drawPage(s.g, s.page, classFromImage(s.g, s.world.exe), imageByte(s.world.exe), () => 16);
  return {
    backdrop: backdrop(s.g, s.page),
    ops: ops.map(o => o.op === 'text' ? { ...o, text: text(o.string) }
      : o.op === 'name' ? { ...o, text: [...r.subarray(2, end < 0 ? 13 : end)] }
      : o.op === 'icon' ? { ...o, picture: itemIcon(s.g, o.item, hand(s)) } : o),
  };
}

/** what a thing coming to or leaving a square asks of the engine: the square's own level script, as `0845:1343` */
function floor(s: LolState): FloorHost {
  return {
    ...hand(s),
    blockScript: (block, flags, item) => {
      const outer = s.emc;                               // the program gives the call an interpreter of its own
      s.emc = null;
      runScript(s, block, flags, item);
      s.emc = outer;
    },
  };
}

function viewMemory(s: LolState): ViewMemory {
  const exe = s.world.exe, g = s.g;
  // the eight light tables are not built here: their pointers carry the level, counted from 1, to the painter
  for (let i = 0; i < 8; i++) { g.w16(0x7c72 + 4 * i, i + 1); g.w16(0x7c74 + 4 * i, 0); }
  return { g, vmp: s.world.vmps[s.wallSet]!, far: (seg, ofs) => exe[0x3800 + seg * 16 + ofs] ?? 0, shape: ptr => shapeSize(s, ptr) };
}

function floorView(s: LolState, m: ViewMemory): FloorView {
  return {
    g: s.g, far: m.far, kind: hand(s).kind,
    height: ptr => shapeSize(s, ptr).height,
    picture: (game, n) => addShape(s, game ? 'GAMESHP.SHP' : 'ITEMSHP.SHP', n),
    flyer: n => addShape(s, 'THROWN.SHP', n),
  };
}

/** `0ca0:07e9`: the pick page is painted, the colour under the mouse read, and that thing taken up */
function takeFromView(s: LolState, at: { x: number; y: number }): boolean {
  const g = s.g;
  if (g.u16(0x7fd6) & 1 || g.u16(HAND)) return false;
  const m = viewMemory(s), draw = viewDraw(m);
  draw.walls(g.u16(L.party), g.u16(L.dir));
  draw.scene();
  const page = new Uint8Array(SCREEN_W * SCREEN_H);
  let win = { x: 0, y: 0, w: 0, h: 0 };
  pickDraws(floorView(s, m), slot => {
    draw.span(slot, 13);
    const w = (i: number) => g.u16(0x1f3b + 16 * 13 + 2 * i);
    win = { x: w(0), y: w(1), w: w(2), h: w(3) };
  }, (_, d) => {
    const ref = s.shapes[d.ptr - 1], shape = ref && s.world.decos.shps[ref.file]?.[ref.index];
    if (shape) drawItemShape(page, shape, d.x, d.y, win, null, d.sw, d.sh, null, d.value);
  });
  const value = pickAt(g, (x, y) => page[y * SCREEN_W + x] ?? 0, at.x, at.y);
  return !!value && pickUp(g, value, g.newBlock(g.u16(L.party), g.u16(L.dir)), floor(s));
}

/** script functions 11, 63 and 56, a level's monsters; null for any other */
function monsterNative(k: number, s: LolState, e: EmcState): number | null {
  if (k === 11) {                                        // the shapes of a kind: file, slot, how its frames are chosen
    loadMonsterShapes(s, scriptText(s, e.arg(0)), e.arg(1), e.arg(2));
    return 1;
  }
  if (k === 63) {
    const slot = e.arg(1) & 0xff;
    const widths = Array.from({ length: 16 }, (_, i) => shapeSize(s, s.g.f16(SLOT * slot + FRAMES + 4 * i)).width);
    defineKind(s.g, Array.from({ length: 42 }, (_, i) => e.arg(i)), widths);
    return 1;
  }
  if (k === 56) {
    const host = { ...floor(s), sound: (id: number, b?: number) => heard(s, id, b) };
    return placeMonster(s.g, Array.from({ length: 11 }, (_, i) => e.arg(i)), farByte(s.world.exe), host);
  }
  return null;
}

/** what the ported fighting rules (`monster-blow.ts`, `attack.ts`) call out to */
function fighting(s: LolState): FlyHost {
  const g = s.g, sound = (id: number) => { s.events.push({ type: 'sound', id }); };
  const h: FlyHost = {
    ...floor(s), sound: (id, b) => heard(s, id, b), cry: sound, soundAt: (id, b) => heard(s, id, b), levelGained: (m, skill) => { sound(0x76); note(s, `A level is gained (member ${m + 1}, skill ${skill + 1}).`); },
    far: farByte(s.world.exe),
    door: b => g.doorStart(b, 1),
    classWord: classFromImage(g, s.world.exe),
    kindByte: (kind, at) => s.world.kinds?.[kind]?.[at] ?? 0,
    memberItemScript: (m, item, event) => itemScript(s, m, item, event),
    deleteItem: item => deleteItem(g, item),
    blow: at => monsterBlow(g, at, h),
    struck: (m, item, target) => itemScript(s, m, item, 0x8000, target, 0),
    shot: (at, code, facing) => {
      if (code & 0xc000) monsterShot(g, at, code, facing, h);
      else if (code === 1) shockAll(g, h);
      // the call for help prints its line (`0845:01c4`)
        else if (code === 3) say(g, s.world.text, s.talk, getString(g, s.world.text, s.level, 0x401a), [], g.u8(0x21db + 2));
        else if (code === 4) breath(g, { roll: (times, sides) => g.roll(times, sides), sound, hurt: (m, damage, by, skill, type) => { hurt(g, m, damage, by, skill, type, h); } });
    },
    attackScript: (m, item, target, wait) => itemScript(s, m, item, 0x400, target, wait),
    blockBlow: (block, member, item, target, wait) => runScript(s, block, 0x400, item, member, target, wait),
    barrier: () => breakIce(g, magic(s)),
    timedEnd: () => thaw(g, magic(s)),
  };
  return h;
}

/** `0ca0:0012`: a click on a weapon button */
function strike(s: LolState, member: number): void {
  attack(s.g, member, fighting(s));
}

/** the mark of a blow is shape 6 of `GAMESHP.SHP`, held at far 00be (the program's shape list starts at far 00a6) */
function setMark(s: LolState): void {
  if (!s.world.decos.shps['GAMESHP.SHP']) return;
  const id = addShape(s, 'GAMESHP.SHP', 6);
  s.g.fs.set([id & 0xff, id >> 8, id >>> 16, id >>> 24], BLOOD);
}

const EFFECTS_PERIOD = 15;

/** the two monster timers and the one of the members' timed effects, run on the program's clock (`0c21:000a`: due when
 *  behind the clock, then a period on). The program starts and stops the third as effects come and go; here it always
 *  runs, which changes nothing but its phase (ours) */
/** records 5 to 7 of the program's timers, set by the level's script */
const SCRIPT_TIMERS: [number, number] = [0x2298 + 19 * 5, 0x2298 + 19 * 8];

/** the program's clock, which the records of the script's timers point at */
function setClock(s: LolState): void {
  s.g.w16(0x3858, s.clock & 0xffff); s.g.w16(0x385a, s.clock >>> 16);
}

/** the program's lines of the camp, in our own words */
const CAMP_LINES: Record<number, string> = {
  0x4057: 'The party settles down to rest.', 0x4058: 'Nobody needs rest.',
  0x4059: 'The party gets up.', 0x405a: 'Rest does not help the poisoned.',
};

function campHost(s: LolState, stirred: () => boolean): CampHost {
  const g = s.g, far = farByte(s.world.exe);
  let host: FlyHost | null = null;
  const blows = (): FlyHost => host ?? (host = noticing(s));
  return {
    // the camp counts the program's tick count, which the remake keeps as one with its timers' clock
    now: () => s.clock,
    turn: half => { if (!partyLost(g)) monsterTimer(g, half, far, blows()); },
    doors: () => g.doorTimer(),
    flying: () => flyingTimer(g, blows()),
    stirred,
    poison: m => { hurt(g, m, 1, 0x8000, 1, 0x80, blows()); },
    cry: m => { s.events.push({ type: 'sound', id: g.fs[RECORDS + RECORD * m + 0x12]! }); },
    message: id => { s.events.push({ type: 'note', text: CAMP_LINES[id] ?? '' }); },
  };
}

/** the camp's loop for one of the remake's ticks. The program runs a pass as fast as the machine does; here one pass
 *  goes to each program tick (ours), so its monsters take their turns at that pace too */
function campTick(s: LolState, stirred: boolean): void {
  const g = s.g, h = campHost(s, () => stirred);
  for (let t = 0; t < TIM_TICKS && s.camp; t++) {
    s.clock++;
    setClock(s);
    if (campPass(g, s.camp, h) || partyLost(g)) {
      campEnd(g, h);
      s.camp = null;
      s.due = [s.clock + MONSTER_TIMERS.period, s.clock + MONSTER_TIMERS.period];
    }
  }
  if (partyLost(g)) note(s, 'The party has fallen. Load a saved game or start a new one.');
}

/** noticing reads the columns the party's view left open (the program draws as it goes; here: before the turns) */
function noticing(s: LolState): FlyHost {
  const view = viewDraw(viewMemory(s));
  view.walls(s.g.u16(L.party), s.g.u16(L.dir));
  view.scene();
  return fighting(s);
}

function runTimers(s: LolState): void {
  const g = s.g, far = farByte(s.world.exe);
  let host: FlyHost | null = null;
  const blows = (): FlyHost => host ?? (host = noticing(s));
  for (let t = 0; t < TIM_TICKS; t++) {
    s.clock++;
    setClock(s);
    g.w16(SLOT_CLOCK, s.clock & 0xffff); g.w16(SLOT_CLOCK + 2, s.clock >>> 16);
    slotUpkeep(g, id => s.events.push({ type: 'sound', id }));
    for (let i = 0; i < 2 && !partyLost(g); i++) {
      if (s.due[i]! >= s.clock) continue;
      monsterTimer(g, i, far, blows());
      s.due[i] = s.clock + MONSTER_TIMERS.period;
    }
    if (s.flyDue < s.clock && !partyLost(g)) {
      flyingTimer(g, blows());
      s.flyDue = s.clock + FLY_PERIOD;
    }
    for (const fn of scriptTimers(g, s.clock)) runScript(s, fn, 0xffff);
    if (s.effectsDue < s.clock && !partyLost(g)) {
      timedTick(g, blows());
      s.effectsDue = s.clock + EFFECTS_PERIOD;
    }
    if (partyLost(g)) {
      note(s, 'The party has fallen. Load a saved game or start a new one.');
      return;
    }
  }
}

const farByte = (exe: Uint8Array) => (seg: number, ofs: number) => exe[0x3800 + seg * 16 + ofs] ?? 0;

/** `58bb:0baa`: a shape file's sixteen frames, the variant tables of each and the parts a monster may wear. A frame is
 *  named by its place in the list of shapes; a variant table by the frame's name in the high word */
function loadMonsterShapes(s: LolState, file: string, slot: number, anim: number): void {
  const shapes = s.world.decos.shps[file];
  if (!shapes) { note(s, 'A monster picture file is not extracted (run the export again).'); return; }
  const frames = Array.from({ length: 16 }, (_, i) => (shapes[i] ? addShape(s, file, i) : 0));
  setShapes(s.g, slot, anim, {
    frames, variants: frames.map(f => (f << 16) >>> 0),
    parts: Array.from({ length: 64 }, (_, i) => [shapes[17 + i] ? addShape(s, file, 17 + i) : 0, 0, 0] as const),
  });
}

/** script functions 12, 15 to 18 and 73; null for any other */
const SHOW_ONLY = new Set([26, 37, 38, 106, 142, 143, 152, 159, 164, 177, 181, 182, 185, 188]);

function itemNative(k: number, s: LolState, e: EmcState): number | null {
  if (k === 114) return launchNative(s.g, Array.from({ length: 9 }, (_, i) => e.arg(i)), fighting(s));
  if (k === 117) return moveContents(s.g, e.arg(0), e.arg(1), e.arg(2), e.arg(3), e.arg(4), e.arg(5), farByte(s.world.exe), fighting(s));
  if (k === 16) {                                        // an item that exists (the offsets are bytes)
    placeInLevel(s.g, e.arg(0), e.arg(1), e.arg(2), e.arg(3) & 0xff, e.arg(4) & 0xff, e.arg(5), floor(s));
    return 1;
  }
  if (k === 17) {                                        // a new one: kind, flags, more flags, then where
    const item = makeItem(s.g, e.arg(0), e.arg(1), e.arg(2));
    if (item) placeInLevel(s.g, item, e.arg(3), e.arg(4), e.arg(5), e.arg(6), e.arg(7), floor(s));
    return item;
  }
  if (k === 12) return deleteHand(s.g, hand(s));
  // 75 (2d74:0162): somebody joins the party, or (a negative number) leaves it
  if (k === 75) { companion(s, e.sarg(0)); return 1; }
  if (k === 120) { learnSpell(s.g, e.arg(0), id => magicLine(s, id)); return 1; }
  // a thing's own script heals, changes a thing, casts, asks a price or looks beside a block (harness)
  // 176 (0fbe:2f7d) flashes the view in a colour, 184 (0fbe:336f) redraws it (both code: picture only)
  if (k === 176) { magic(s).picture!.out(['flash', e.arg(0)]); return 0; }
  if (k === 184) return 1;
  if ([62, 97, 115, 150, 158, 167, 170, 171, 173, 84].includes(k)) return itemFunction(s.g, k, i => e.arg(i), magic(s));
  // a wait that a key or click cuts short, some of them without any other end: here it has come at once (ours; the
  // words stay in the text window)
  if (k === 129) return 1;
  // the play screen comes back after a full picture (code: drawing and this word)
  // 40 (0fbe:0c6a) is the same after a fade; 125 (2d77:0020) only answers 1; 126 (0fbe:25c4) redraws (code)
  if (k === 59 || k === 40) { s.g.w16(0x20d5, 0); return 1; }
  if (k === 125 || k === 126) return 1;
  if (k === 169) { setHand(s.g, e.arg(0), hand(s)); return 1; }
  const seen = lookNative(s.g, k, i => e.arg(i), { size: () => partySize(s.g), roll: (times, sides) => s.g.roll(times, sides) });
  if (seen !== null) return seen;
  if (k === 76) return giveItem(s.g, e.arg(0), e.arg(1), e.arg(2)) ? 1 : 0;
  // 4 presses a movement button; a script that a step would start does not run inside this one (ours)
  if (k === 4) {
    const a = padAction(e.sarg(0), s.g.u16(L.dir));
    if (a === null) note(s, 'A scripted action of another kind is not ported yet.');
    else if (a === 'turnLeft' || a === 'turnRight') s.g.turn(a === 'turnLeft' ? 'left' : 'right', BUTTON);
    else s.g.step(a, BUTTON);
    return 1;
  }
  if (k === 179) return lockParty(s.g, e.arg(0));
  if (k === 180) return lockParty(s.g, null);
  // 31 and 32 set up and take down a clickable picture area with its own pointer: drawing only, stood in for (code)
  if (k === 31 || k === 32) return 1;
  // somebody's words (code; who is shown speaking is not worked out)
  if (k === 130) { say(s.g, s.world.text, s.talk, getString(s.g, s.world.text, s.level, e.arg(2)), []); return 1; }
  if (k === 112) return useUp(s.g, e.arg(0), floor(s));
  // a recorded voice (`0fbe:33b5`, code): -2 asks whether one is playing, -1 stops it and answers 1. The scripts wait
  // in a loop on the question, so a wrong 'yes' freezes them. The answer here is always no (ours): a script does not
  // wait for the sound of a line, so the state does not depend on the clips, and the lines wait for one another in the
  // mixer instead
  if (k === 187) { if (e.arg(0) !== 0xfffe) { s.events.push({ type: 'hush' }); return 1; } return 0; }
  if (k === 15) return makeItem(s.g, e.arg(0), e.arg(1), e.arg(2));
  if (k === 73) return makeInHand(s.g, e.arg(0), e.arg(1), hand(s));
  if (k === 18) return itemProperty(s.g, e.arg(0), e.arg(1), hand(s));
  if (k === 19) return memberField(s.g, e.arg(0), e.arg(1), e.arg(2));
  if (k === 20) {
    // hit points and magic are set through `0a21:06fd`
    if (!setMemberField(s.g, e.arg(0), e.arg(1), e.arg(2), e.arg(3))) changePoints(s.g, e.arg(0), e.arg(1) === 7, e.arg(3), 0);
    return 0;
  }
  if (k === 70) { if (e.sarg(0) < 0) pay(s.g, -e.arg(0)); else receive(s.g, e.arg(0)); return 1; }
  if (k === 189) return price(s.world.exe, e.arg(0));
  if (k === 116) return rowFull(s.g) ? 1 : 0;
  if (k === 172) return swapFromRow(s.g, e.arg(0), i => setHand(s.g, i, hand(s)), i => kindOf(s.g, i));
  // the script asks for a piece of music by its number (100; 99 loads it, which the remake has no need of)
  if (k === 100) { s.events.push({ type: 'music', track: e.arg(0) }); return 1; }
  if (k === 99) { s.events.push({ type: 'load-music', track: e.arg(0) }); return 1; }
  // pictures the remake does not show: portraits (26), screen pages (37, 38, 159, 185), a scene's buttons
  // (142, 143), a burst of particles (152), a picture over the view (164), pictures and animations that wait
  // (177, 182), a shake (181); a spoken sum (188) and stopping speech (106). Read from the code: none of them answers
  // or writes anything a script reads
  if (SHOW_ONLY.has(k)) { if (k === 106) s.events.push({ type: 'hush' }); return 1; }
  return null;
}

/** the panels of the members present, as the program draws them (`2d2c`: the play screen) */
function panels(s: LolState): LolView['panels'] {
  const exe = s.world.exe, at = panelPlaces(partySize(s.g)), icons = partyTables(exe).icons;
  return at.map((x, m) => ({
    x, face: Math.abs((record(s.g, m)[14]! | (record(s.g, m)[15]! << 8)) << 16 >> 16),
    ops: drawPanel(s.g, m, icons, { window: s.g.u16(0x7fd6), current: s.g.ds[0x7fe3]!, casting: s.g.u16(0x4d66), reach: within(s.g, m, chosenSpell(s.g), spellsOf(exe)), kinds: k => s.world.kinds?.[k] })
      .map(o => (o.op === 'label' ? { ...o, text: [...getString(s.g, s.world.text, s.level, o.string)] } : o)),
  }));
}


/** where the remake lists the champions, inside the text window's ground */
export function championRow(x: number, y: number): number {
  const i = Math.floor((y - 133) / 9);
  return x >= 112 && x < 288 && i >= 0 && i < 4 ? i : -1;
}

export function makeLolEngine(levels: LevelFiles[] | null, assets?: Pick<LolWorld, 'decos' | 'vmps' | 'text' | 'tims' | 'kinds'>): Engine<LolWorld, LolState, LolCmd, LolEvent, LolView> {
  return {
    id: 'lol',
    timing: { tickMs: 50 },
    detect(files: FileSet) {
      if (!files.has('MAIN.EXE') || !files.has('GAME.DAT')) return null;
      return { engine: 'lol', variant: 'dosvga', title: 'Lands of Lore', evidence: ['MAIN.EXE', 'GAME.DAT'].map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('MAIN.EXE');
      if (!exe) throw new Error('MAIN.EXE is missing');
      if (!levels || !assets) throw new Error('Lands of Lore levels are not extracted: run `npm run lol:extract`');
      return { exe, levels, ...assets };
    },
    newGame(world, seed, opts) {
      const s = makeState(world), o = (opts ?? {}) as { level?: number };
      s.g.w16(L.seed, seed); s.g.w16(L.seed + 2, seed >>> 16);
      // the program's new game (2d2c:135f, code): the party flags, the purse, the things the party starts with, the
      // words of variable 6, then level 1; the level's set-up places the party
      clearItems(s.g);
      s.g.w16(0x7fda, s.g.u16(0x7fda) | 0x1b);
      newGoods(s);
      if ((o.level ?? 1) === 1) enter(s, 1);
      else jump(s, o.level!);
      if (!s.g.u16(L.party)) {
        const [b, d] = openSquare(s.g);
        s.g.w16(L.party, b); s.g.w16(L.dir, d);
        note(s, 'The party stands on a square the remake chose.');
      }
      note(s, 'Choose your champion: click a name. Walking on without doing so takes the first.');
      return s;
    },
    step(s, cmds) {
      // events of the start (before the first tick) reach the shell with the first tick
      if (s.tick > 0) s.events = [];
      s.tick++;
      if (s.finished || (s.champion >= 0 && partyLost(s.g))) return s.events;
      const lost = (): LolEvent[] => {
        if (s.champion >= 0 && partyLost(s.g)) s.events.push({ type: 'music', track: LOST_MUSIC });
        return s.events;
      };
      try {
        // while the party rests, anything the player does gets it up and does nothing else
        const resting = !!s.camp, woken = resting && cmds.length > 0;
        for (const given of resting ? [] : cmds) {
          if (s.finished) break;
          let c = given;
          if (s.champion < 0) {
            // the choice the program gets from its opening (made there by a picture; here by a line of the remake)
            const row = c.kind === 'click' && c.at ? championRow(c.at.x, c.at.y) : c.kind === 'champion' ? c.n : -1;
            if (c.kind === 'click' || c.kind === 'champion') { if (row >= 0 && row < 4) join(s, row); continue; }
            join(s, 0);
          }
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held && s.page < 0) c = magicClick(s, c.at.x, c.at.y) ?? c;
          if (cast(s, c)) continue;
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held && pageClick(s, c.at.x, c.at.y)) continue;
          // the inventory row, by the program's own areas
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held) {
            const b = rowAt(rowButtons(s.world.exe), c.at.x, c.at.y);
            if (b) c = b.place === null ? { kind: 'rowScroll', step: b.step as -1 | 1 } : { kind: 'row', place: b.place };
          }
          if (c.kind === 'click' && c.alt && c.at) {      // the right button: a panel takes the thing in hand
            const { x, y } = c.at, m = y >= 143 && y < 177 && !s.talk.pages.length && !s.held && s.page < 0 ? panelPlaces(partySize(s.g)).findIndex(p => x >= p && x < p + 0x42) : -1;
            if (m < 0) continue;
            c = { kind: 'use', member: m };
          }
          if (c.kind === 'use') { if (!s.held && !s.talk.pages.length && !s.g.fs[SCENE] && c.member < partySize(s.g)) useOn(s, c.member); continue; }
          // the camp's button in the frame, by the program's own record
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held && s.page < 0) {
            const b = campButton(s.world.exe), { x, y } = c.at;
            if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) c = { kind: 'rest' };
          }
          if (c.kind === 'rest') {
            if (!s.held && !s.talk.pages.length && !s.g.fs[SCENE] && s.page < 0) { setClock(s); s.camp = campStart(s.g, campHost(s, () => false)); }
            if (s.camp) break;
            continue;
          }
          // the weapon buttons of the panels (the program puts records 7 to 10 at the panel's +0x2c, row 0x8f)
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held && s.page < 0) {
            const { x, y } = c.at, m = panelPlaces(partySize(s.g)).findIndex(p => x >= p + 0x2c && x < p + 0x42 && y >= 0x8f && y < 0xa0);
            if (m >= 0) c = { kind: 'attack', member: m };
          }
          if (c.kind === 'attack') { if (!s.held && !s.talk.pages.length && !s.g.fs[SCENE] && c.member < partySize(s.g)) strike(s, c.member); continue; }
          if (c.kind === 'row') { clickPlace(s.g, c.place, hand(s)); continue; }
          if (c.kind === 'rowScroll') { scrollRow(s.g, c.step); continue; }
          if (s.page >= 0) {                              // the page is in front: no walking and no view
            if (c.kind === 'level') closePage(s);
            else if (!s.talk.pages.length && !s.held) { if (c.kind === 'move' || c.kind === 'turn') closePage(s); continue; }
          }
          // a click on one of the program's movement areas is that move (not while text or a conversation waits)
          if (c.kind === 'click' && c.at && !s.talk.pages.length && !s.held && !(s.g.u16(0x7fd6) & 2)) {
            const b = padAt(padButtons(s.world.exe), c.at.x, c.at.y);
            if (b) c = b.move === 'turnLeft' || b.move === 'turnRight' ? { kind: 'turn', dir: b.move === 'turnLeft' ? 'left' : 'right' } : { kind: 'move', dir: b.move };
          }
          if (s.talk.pages.length) {                     // the reader has not read on yet: nothing else happens
            if (c.kind === 'more' || c.kind === 'click') { s.talk.pages.shift(); s.events.push({ type: 'hush' }); }
          } else if (s.held) {
            // the answer goes to the level script's function 88, or to the timed script's next pass
            const answer = (n: number) => { s.events.push({ type: 'hush' }); if (s.held?.tim) { s.tim.input = n; s.talk.buttons = null; } else resume(s, n); };
            const b = s.talk.buttons;
            if (!b) { if (c.kind === 'more' || c.kind === 'click' || c.kind === 'answer') answer(1); }
            else if (c.kind === 'select' || c.kind === 'turn') {      // the arrow keys move the highlight
              const step = c.kind === 'select' ? c.step : c.dir === 'left' ? -1 : 1;
              b.selected = ((b.selected - 1 + step + b.labels.length) % b.labels.length) + 1;
            }
            else if (c.kind === 'answer') { const n = c.button ?? b.selected; if (n >= 1 && n <= b.labels.length) answer(n); }
            else if (c.kind === 'click' && !c.at) answer(b.selected);
            else if (c.kind === 'click' && c.at) {
              const at = c.at;
              const i = buttonPlaces(b.labels.length, windowOf(s.g, 5)).findIndex(p => at.x >= p.x && at.x <= p.x + BUTTON_BOX.w && at.y >= p.y && at.y <= p.y + BUTTON_BOX.h);
              if (i >= 0) answer(i + 1);
            }
          } else if (s.g.fs[SCENE] && c.kind === 'click') {
            // a scene left on the screen (a shop): a click goes to the script of the square ahead, which looks where
            // the pointer is (`2d5f:002a`, code)
            s.pointer = c.at ?? null;
            runScript(s, s.g.newBlock(s.g.u16(L.party), s.g.u16(L.dir)), 0x40);
            s.pointer = null;
          } else if (s.g.fs[SCENE] && (c.kind === 'move' || c.kind === 'turn')) {
            // the program's movement does not look at the scene byte (code): the party steps or turns, and the
            // scripts for leaving or turning run (the opening of level 1 starts that way)
            const at = s.g.u16(L.party), locked = !!s.g.fs[SCENE] && !!(s.g.u16(0x7fd6) & 2);
            if (c.kind === 'move') s.g.step(c.dir, BUTTON);
            else s.g.turn(c.dir, BUTTON);
            if (!s.held && !s.talk.pages.length && s.g.fs[SCENE]) {
              s.tim.pics = {}; s.tim.parts = [];                  // the program draws the view over them
              // a conversation no script ended ends when the party leaves the square (ours). The byte alone (function
              // 154) is the scripts' to clear: ending it here would zero DS:7fd6, and the script that then unlocks
              // the controls would find its bit gone
              // (only one that locked the pad before this step: a screen the step itself opened stays)
              if (locked && s.g.u16(L.party) !== at) scene(s, false);
            }
          } else if (c.kind === 'more' || c.kind === 'answer' || c.kind === 'select' || c.kind === 'champion') continue;
          else if (c.kind === 'move') s.g.step(c.dir, BUTTON);
          else if (c.kind === 'turn') s.g.turn(c.dir, BUTTON);
          else if (c.kind === 'click') {
            // the program's list order (code): the view takes a thing up (record 49), then the wall ahead has the click
            // (62), then a held thing is put down in a quarter of the floor (45..48)
            const at = c.at, areas = floorButtons(s.world.exe);
            const inView = !!at && inArea(areas.view, at.x, at.y);
            if (inView && takeFromView(s, at!)) continue;
            s.pointer = at ?? null;
            const used = s.g.clickAhead();
            s.pointer = null;
            const q = inView ? areas.quarters.findIndex(k => inArea(k, at!.x, at!.y)) : -1;
            if (!used && q >= 0 && s.g.u16(HAND)) putDown(floorView(s, viewMemory(s)), q, s.g.newBlock(s.g.u16(L.party), s.g.u16(L.dir)), floor(s));
            else if (!used && at && s.g.u16(HAND) && throwAreas(s.world.exe).some(a => inArea(a, at.x, at.y))) throwHand(s.g, fighting(s));
          }
          else if (c.kind === 'level') {
            if (s.g.fs[SCENE]) scene(s, false);               // the remake's level keys leave a shop too
            const i = s.world.levels.findIndex(l => l.level === s.level);
            const next = s.world.levels[(i + c.step + s.world.levels.length) % s.world.levels.length]!;
            jump(s, next.level);
            s.events.push({ type: 'note', text: `Level ${next.level} (jumped to: the remake's own key).` });
          }
        }
        const ops = swingCompass(s.compass, {
          flags: s.g.u16(0x806a), window: s.g.u16(0x7fd6), facing: s.g.u16(L.dir) & 3, now: s.tick * TIM_TICKS, language: 0, needle: needleTable(s.world.exe),
        });
        if (ops.length) s.compassOps = ops;
        // the closing program was started by a command: nothing else of this tick happens
        if (s.finished) return s.events;
        const tim = s.held?.tim;
        if (tim && !s.talk.pages.length) {               // the printer holds the script while there is more to read
          s.tim.now += TIM_TICKS;
          const r = timStep(s.tim, timPorts(s), tim.slot);
          if (r.ended || !tim.loop) resume(s, r.choice);
        }
        if (!s.held && !s.talk.pages.length && !(s.g.u16(0x7fd6) & 2) && !s.g.fs[SCENE]) { s.tim.pics = {}; s.tim.parts = []; }
        if (s.camp) { if (resting) campTick(s, woken); return lost(); }
        if (!s.held && !s.talk.pages.length && s.tick - s.doorsAt >= DOOR_TICKS) { s.doorsAt = s.tick; s.g.doorTimer(); }
        // monsters wait while text, a question or a shop is in front, and until a champion is chosen (ours)
        if (s.champion >= 0 && !s.finished && !s.held && !s.talk.pages.length && !s.g.fs[SCENE] && !(s.g.u16(0x7fd6) & 2)) runTimers(s);
      } catch (e) {
        s.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      return lost();
    },
    view(s) {
      const g = s.g, block = g.u16(L.party);
      const exe = s.world.exe;
      const draw = viewDraw(viewMemory(s));
      draw.walls(block, g.u16(L.dir));
      draw.scene();
      // the item pass, in its place among the other draws (the drawer's own order; it sorts a square's list anew)
      const memory = viewMemory(s), floorOps = floorView(s, memory);
      // the light tables of the monsters' pass, named as the items' are (the darkening one is level 4's)
      g.w16(0x7c82, 5); g.w16(0x7c84, 0);
      const monsterOps: MonsterView = {
        g, far: memory.far, width: p => shapeSize(s, p).width, height: p => shapeSize(s, p).height,
        colours: p => (shapeSize(s, p) as { table?: Uint8Array | null }).table?.length ?? 0,
      };
      const drawn = draw.ops.flatMap((o): ViewOp[] => {
        if (o.op !== 'items') return [o];
        const out: ViewOp[] = [];
        floorOps.monster = i => drawMonster(monsterOps, i, d => out.push({ op: 'shape', d: { ...d, page: 0 } }));
        drawItems(floorOps, o.slot, d => out.push({ op: 'shape', d: { ...d, page: 0 } }));
        return out;
      });
      return {
        finished: s.finished, level: s.level, wallSet: s.wallSet, block, x: block & 31, y: block >> 5, facing: g.u16(L.dir) & 3,
        tiles: tileLayers(g.ds), ops: drawn, compass: g.u16(0x806a) & 0x4000 ? s.compassOps.slice() : [], pad: padButtons(exe), hasCompass: !!(g.u16(0x806a) & 0x4000),
        label: s.tim.label === null ? null : exitLabel(s, s.tim.label),
        spells: s.champion < 0 ? [] : [0, 1, 2, 3].flatMap(i => {
          const n = g.u8(0x81f2 + i), r = n === 0xff ? undefined : spellsOf(exe)[n];
          return r ? [{ text: [...getString(g, s.world.text, s.level, r.name)], selected: g.u8(0x7fd9) === i }] : [];
        }),
        frozen: s.level === 11 && !!(s.g.u16(0x8080) & 4),
        spell: s.spell ? { n: s.spell.n, calls: s.spell.calls, panels: s.spell.panels, tint: healTint(exe) } : null,
        pick: s.pick, choose: s.champion < 0 ? champions(exe).map(n => [...n]) : null, panels: panels(s), page: pageView(s), row: drawRow(g, hand(s)), hand: itemIcon(g, g.u16(HAND), hand(s)),
        money: { amount: s16(g.u16(MONEY)), piles: [0, 1, 2, 3, 4].map(i => (g.u8(PILES + i) << 24) >> 24) },
        textBack: g.u16(0x7fd6) & 2 && (s.talk.lines.length || s.talk.pages.length || s.talk.buttons) ? { ...windowOf(g, 4), colour: windowOf(g, 4).bg } : null,
        pictures: Object.values(s.tim.pics).filter(p => p.frame >= 0), parts: s.tim.parts.slice(), palette: s.tim.palette, shapes: s.shapes.slice(), shade: s.shade, ghost: s.world.levels.find(l => l.level === s.level)!.tlc,
        box: {
          lines: s.talk.pages[0] ?? s.talk.lines, more: s.talk.pages.length > 0, waiting: !!s.held,
          colours: [...exe.subarray(0x3800 + 0x1e07 * 16 + 0xe, 0x3800 + 0x1e07 * 16 + 0x1e)],
          spacing: { letter: g.u16(0x3624), line: g.u16(0x3626) },
          buttons: s.held && !s.talk.pages.length && s.talk.buttons ? { ...s.talk.buttons, places: buttonPlaces(s.talk.buttons.labels.length, windowOf(g, 5)) } : null,
        },
      };
    },
    save(s) {
      return new TextEncoder().encode(JSON.stringify({
        v: 5, ...(s.finished ? { finished: true } : {}), pick: s.pick, caster: s.caster, page: s.page, set: s.wallSet, scene: s.g.fs[SCENE], layout: [s.g.fs[0x45], s.g.fs[0x46], s.g.fs[0x47], s.g.fs[0x48]], words: [s.g.u16(0x20d5), s.g.u16(0x2794), s.g.u16(0x2796), s.g.u16(0x20d1)], champion: s.champion, party: [b64(s.g.fs.slice(RECORDS, RECORDS + 4 * RECORD)), b64(s.g.fs.slice(ITEMS, ITEMS + ITEM_COUNT * ITEM))], row: b64(s.g.ds.slice(ROW, HAND + 2)), talk: s.talk, held: s.held, shade: s.shade, tim: s.tim, level: s.level, shapes: s.shapes, cache: b64(s.cache), names: [s.datName, s.shpName, s.doorName], door: b64(s.g.fs.slice(0x58a, 0x592)), monsters: b64(s.g.fs.slice(MONSTERS, KINDS)), looks: LOOKS.map(([a, n]) => b64(s.g.fs.slice(a, a + n))), kept: Object.fromEntries(Object.entries(s.kept).map(([n, k]) => [n, [b64(k.blocks), b64(k.globals), ...(k.monsters ? [b64(k.monsters), ...(k.flying ? [b64(k.flying)] : [])] : [])]])), tick: s.tick, doorsAt: s.doorsAt, clock: s.clock, fly: b64(s.g.ds.subarray(FLYING, FLY_END)), flyDue: s.flyDue, due: s.due, effectsDue: s.effectsDue, camp: s.camp, turn: TURN_STATE.map(([a, b]) => b64(s.g.ds.subarray(a, b))), timers: b64(s.g.ds.subarray(...SCRIPT_TIMERS)), missing: s.missing,
        ds: SAVED.map(([at, n]) => b64(s.g.ds.subarray(at, at + n))),
      }));
    },
    restore(world, bytes) {
      const j = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; tick: number; doorsAt: number; missing: Record<number, number>; ds: string[]; kept: Record<string, [string, string, string?, string?]>; monsters?: string; shapes: ShapeRef[]; cache: string; names: [string, string, string]; door: string; talk?: Talk; held?: Held | null; tim?: TimRun; shade?: [number, number]; champion?: number; party?: [string, string]; row?: string; scene?: number; page?: number; fly?: string; flyDue?: number; clock?: number; due?: [number, number]; effectsDue?: number; turn?: string[]; timers?: string };
      if (j.v !== 5) throw new Error('not a save of this version');
      const s = makeState(world);
      loadLevel(s, j.level);
      SAVED.forEach(([at], i) => { if (j.ds[i] !== undefined) s.g.ds.set(unb64(j.ds[i]!), at); });
      // a save from before magic: a champion knows the first spell
      if (j.ds.length < SAVED.length) { newList(s.g); s.g.w16(0x23ba, 0xffff); }
      s.kept = Object.fromEntries(Object.entries(j.kept).map(([n, [b, g, m, f]]) => [n, { blocks: unb64(b), globals: unb64(g), monsters: m ? unb64(m) : undefined, flying: f ? unb64(f) : undefined }]));
      s.tick = j.tick; s.doorsAt = j.doorsAt; s.missing = j.missing;
      s.shapes = j.shapes; s.cache = unb64(j.cache); [s.datName, s.shpName, s.doorName] = j.names;
      s.g.fs.set(unb64(j.door), 0x58a);
      // the set-up scripts above may have placed monsters again: the saved ones replace them (a save from before there
      // were monsters has none, and its squares name none)
      s.g.fs.fill(0, MONSTERS, KINDS);
      if (j.monsters) s.g.fs.set(unb64(j.monsters), MONSTERS);
      else clearMonsters(s.g);
      const looks = (j as { looks?: string[] }).looks;
      LOOKS.forEach(([a], i) => { if (looks?.[i]) s.g.fs.set(unb64(looks[i]!), a); });
      s.camp = (j as { camp?: CampState | null }).camp ?? null;
      s.clock = j.clock ?? 0; s.due = j.due ?? [...MONSTER_TIMERS.first]; s.effectsDue = j.effectsDue ?? s.clock + EFFECTS_PERIOD;
      setClock(s);                                        // the program's copy of the clock, both words
      TURN_STATE.forEach(([a], i) => { if (j.turn) s.g.ds.set(unb64(j.turn[i]!), a); });
      if (j.timers) s.g.ds.set(unb64(j.timers), SCRIPT_TIMERS[0]);
      s.g.ds.fill(0, FLYING, FLY_END);
      if (j.fly) s.g.ds.set(unb64(j.fly), FLYING);
      s.flyDue = j.flyDue ?? s.clock;
      // a save from before the monsters moved has its empty records in state 0
      if (!j.turn) for (const m of [s.g.fs.subarray(MONSTERS, KINDS), ...Object.values(s.kept).map(k => k.monsters)]) if (m) {
        for (let at = 0; at < m.length; at += 0x2e) if (!m[at + 0x14] && !m[at + 0x1d] && !m[at + 0x1e]) m[at + 0x14] = 0x10;
      }
      // loading the level above ran its set-up scripts again: their text is dropped, the saved box put back
      s.talk = j.talk ?? emptyTalk(); s.held = j.held ?? null; s.tim = j.tim ?? emptyTimRun(); s.shade = j.shade ?? s.shade;
      s.champion = j.champion ?? 0;
      s.finished = !!(j as { finished?: boolean }).finished;
      s.pick = !!(j as { pick?: boolean }).pick; s.caster = (j as { caster?: number }).caster ?? 0;
      s.g.fs[SCENE] = j.scene ?? 0;
      // the scene's panel layout, the fade word and the cursors of functions 136 and 157
      const extra = j as { layout?: number[]; words?: number[] };
      extra.layout?.forEach((v, i) => { s.g.fs[0x45 + i] = v; });
      extra.words?.forEach((v, i) => s.g.w16([0x20d5, 0x2794, 0x2796, 0x20d1][i]!, v));
      const set = (j as { set?: string }).set;
      if (set && world.vmps[set]) s.wallSet = set;
      s.page = j.page ?? -1;
      if (j.row) s.g.ds.set(unb64(j.row), ROW);
      if (j.party) { const [r, i] = j.party.map(unb64); s.g.fs.set(r!, RECORDS); s.g.fs.set(i!, ITEMS); } else if (s.champion >= 0) join(s, s.champion);
      setMark(s);
      s.events = [];
      return s;
    },
    over(s) { return s.finished || (s.champion >= 0 && partyLost(s.g)); },
    coverage(): CoverageRow[] {
      return [
        { area: 'steps, turns, passability', grade: 'harness' },
        { area: 'doors and wall switches', grade: 'harness', note: 'the click rectangle of a decoration included; the rectangle test itself read from the code; door timing read from the code' },
        { area: 'level scripts', grade: 'harness', note: `the interpreter and ${Object.keys(NATIVES).length} of the game's functions; those the later levels add (script-natives, harness); the rest only show something and are stepped over` },
        { area: 'level loading and level changes', grade: 'code', note: 'wall table and the level-change function harness; the order of a level\'s start read from the code' },
        { area: 'what a level keeps when left', grade: 'hyp', note: 'squares and global words; the program\'s own store is not traced' },
        { area: 'text and answers', grade: 'harness', note: 'unpacking, the font, line breaking and button places; which window and colour a line takes is read from the code; no speech, speaker names or portraits; answers asked from a timed script (.TIM) are not reached yet' },
        { area: '3D view', grade: 'harness', note: 'walls, decorations and doors as the program\'s draw calls; painted by ports of the drawer, tile blitter and shade tables (harness); things on the floor (the item pass, harness); monsters (their pass, harness)' },
        { area: 'monsters', grade: 'harness', note: 'kinds, placing, the view and their turn (noticing, walking, chasing, waiting before a blow) on the program\'s clock; when they are paused and what a level left keeps of them is ours' },
        { area: 'monsters\' blows, hit points, falling, the lost party', grade: 'harness', note: 'to hit, damage, special effects, the members\' timed effects; what the program shows when the party is lost is not ported' },
        { area: 'things on the floor, in the hand and in the inventory row', grade: 'harness', note: 'lists, drawing, picking up and putting down; which click area is tried first is read from the code' },
        { area: 'things in flight (thrown, shot, moved by scripts)', grade: 'harness', note: 'flight, what stops it, landing and who is struck; the click areas that throw are read from the code' },
        { area: 'the party\'s attack, death of monsters, experience', grade: 'harness', note: 'with made-up weapon scripts; the user\'s ITEM.INF is run in play but not compared; the click areas and the mark of a blow are read from the code' },
        { area: 'magic', grade: 'harness', note: 'the panel\'s buttons, costs, spells 0 to 9 and the healing\'s choice; spell pictures play but are not compared by pixels' },
        { area: 'shops, sound', grade: 'open' },
      ];
    },
  };
}
