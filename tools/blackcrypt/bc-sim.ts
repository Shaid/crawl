/**
 * Black Crypt (Amiga): the UNIFIED headless world (pass 7). ONE A4 image (`A4Mem`, the game's own layout) holds everything the rules touch: the cell map, the object table (monsters as
 * primary + secondary records, structures, items, corpses), the four character records, the real event queue, the party state and the globals. Every rule that has a 68k-diffed
 * port runs on that image:
 *   melee            weaponInfo / meleeAttack / swingCooldown / swingTail                     (rules.ts, rules-spell9.ts)
 *   monsters         activation scan + generators, behaviour VM, pursue / approach / wander / monsterAct, possession / flesh-to-stone   (rules-spell9.ts, rules-monster.ts, rules-move.ts, rules-spell.ts)
 *   death and loot   monsterDeath (carried chain dropped, records freed, events cancelled, XP, level-up), damageCharacter (pack and equipment dropped, corpse, leader fix-ups)   (rules-death.ts)
 *   events           the real queue; the due-event pop loop with the consumers 0x14 / 0x15 / 0x16 / 0x1E-0x25 / 0x28 / 0x29 (rules-pop.ts); monster act events (type 1) are dispatched here
 *   spells           the nine party-state spells + RAISE DEAD + TELEPORT through castSpell9; ray and simple spells through the JS-struct ports (state copied in and out of the image)
 *   world            doors (openDoor), the party square-enter test (enterParty), step cost, vitals, weight (pickup / drop), equip (slot words)
 * It supersedes the monster / spell half of `combat-sim.ts` (which stays as the verified legacy driver with its own 26 tests); the boss-item stage machine, DISMISS / BINDING / REFRESH are
 * not wired here (see game-rules.md section 14.7).
 * Evidence: every rule is the harnessed port named above (section 14 status table); the glue (command order, hand slots, flag choices) is code / hyp as marked.
 */
import { levelUp, meleeAttack, weaponInfo, type RuleTables, type WeaponBase } from './rules';
import {
  castRay, castSpell, castFacing, castRefresh, healTarget, memoriseClick, rechargeTick, pickSquareTargets, A4Mem, RAY_SPELLS,
  monsterPossessStone, type RayDeath, type RayWorld, type RayObj, type SpellBook, type SpChar, type SpFull,
  PICKER_SPELLS,
} from './rules-spell';
import { awardXp, hpAtLeastMorale, monsterSpecial, runBehaviour, vitalsTick, VM_CALLS, type AiScripts, type VmMonster, type VmCall } from './rules-monster';
import { MoveWorld, activationScan as _unusedMoveScan, pursue, approach, wander, monsterAct as moveAct, pathfind, adjacent, addToSquare, type ActEnv, type MoveCall } from './rules-move';
import { vmBeside, vmTeleport, bossFrameTick, bossRoar, bossStageReset, type MonsterFxTables, type RelocHooks } from './rules-monsterfx';
import {
  OBJ, CELL, QN, freeObj, unlinkObj, insertObj, adjustWeight, scheduleEvent, activationScan, hitReadyDelay, pickTargetsMem, castSpell9,
  openDoor, stepCost, adjustVitals, lookupType, cancelEvent, forceHammer, dispel, raiseDead, removeTrap, teleport,
} from './rules-spell9';
import { popDue, type DueEvent } from './rules-pop';
import { monsterDeath, damageCharacter, enterParty, cancelEventsFor, triggerActions } from './rules-death';
import { plateUnasked, plateOpen, plateKey, plateClick, plateClose, type Plate, type PlateHooks } from './rules-plate';
import { partyDamageRaw, executeAction, glyphEffect, pitEffect, doorClick, keyUse, type ExecHooks } from './rules-action';
import { useItem, lightEffect, type ItemCallee } from './rules-item';
import { revealAround } from './rules-automap';
import { stepWipe } from './rules-wipe';
import { attackEvent, inRedrawBox, ATTACK_EVENT } from './rules-monsterview';
import { pickerSetup, pickerOpen, pickerClose, mapClose } from './rules-picker';
import { weaponBoxClick, clickPreview, scrollReturn, scrollLines, scrollRead, detectRoutine, stoneToFlesh, possessionWard, SCROLL_RAY } from './rules-missile';
import { equipEffect } from './rules-equip';
import { reorder } from './rules-reorder';
import { fountainClick, plaqueClick } from './rules-panel';
import { learnPage as learnPageRule, isReadablePage } from './rules-learn';
/** S_2 +0x1F2 page-record key bytes of the shipped game (initial state); the retail tables replace them through cfg.spells.pageKey */
const DEFAULT_PAGE_KEYS = [1, 2, 3, 4, 5, 1, 3, 4, 2, 5, 1, 4, 3, 2, 5];
import { estorothItem } from './rules-boss';
import { ObjectWorld } from './object-world';
import { floorQuadrant, alcoveClick } from './rules-floor';
import { inventoryClick, equipClick, type InvHooks } from './rules-inventory';
import { bookClick } from './rules-book';
import { SoundRules, spellSfx, type SoundTables, type SoundState, type ChannelRequest } from './rules-sound';

void _unusedMoveScan;
const CH = (k: number) => 0x1758 + 0xa8 * k;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
export const DIRS: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
/** hand slots (pack row 0, words +0x16 + 2 k): hand 0 = k 3 (+0x1C, busy mask 2), hand 1 = k 2 (+0x1A, mask 1) (code, event 0x14 handler `+0x13DE` / `+0x1616`) */
export const HAND_WORD = [0x1c, 0x1a];

/** `MoveWorld` over the shared A4 image: the harnessed movement routines read and write the object table / cell map in place. */
export class MemMoveWorld extends MoveWorld {
  private m: A4Mem;
  constructor(m: A4Mem) {
    super();
    this.m = m;
    Object.defineProperty(this, 'party', { get: () => ({ x: m.w(0x1742), y: m.w(0x1740) }), set: (v: { x: number; y: number }) => { m.setW(0x1742, v.x); m.setW(0x1740, v.y); }, configurable: true });
    Object.defineProperty(this, 'lastDist', { get: () => m.b(0x1e91), set: (v: number) => m.setB(0x1e91, v), configurable: true });
  }
  override cell(x: number, y: number): number { return getL(this.m, CELL(x, y)); }
  override setCell(x: number, y: number, v: number) { this.m.setW(CELL(x, y), v >>> 16); this.m.setW(CELL(x, y) + 2, v & 0xffff); }
  override w(id: number, off: number): number { return this.m.w(OBJ(id) + off); }
  override b(id: number, off: number): number { return this.m.b(OBJ(id) + off); }
  override setW(id: number, off: number, v: number) { this.m.setW(OBJ(id) + off, v); }
  override setB(id: number, off: number, v: number) { this.m.setB(OBJ(id) + off, v); }
}

export interface MonsterSpec {
  x: number; y: number; gfx: number; monType: number; b2: number; b3: number; b5: number; b6: number; b7: number;
  hp: number; maxHp: number; xpBase: number; w0c: number; moveType: number; pos: number;
  /** carried item object ids (chain order) */
  loot?: number[];
  awake?: boolean;
}
export interface CharSpec {
  cls: number; level: number; xp: number; hp: number; maxHp: number; str: number; dex: number; con: number; int: number; wis: number;
  ac: number; resist: number; food: number; water: number; energy: number; b6c: number; slots?: number[]; regen?: number; prot86?: number; sustain?: number;
}
export type Cmd =
  /** the weapon-box click: `hand` = the mouse button (0 left, 1 right); `line` = the scroll menu's choice (0..2, 4 = leave), `pick` = a character picker's answer (position), `map` = TELEPORT's map pick */
  | { kind: 'attack'; char: number; hand?: number; line?: number; pick?: number; map?: number; ask?: boolean; /** the remake's screen: a click that reaches the scroll reader opens it (`reader`) instead of reading at once; `scrollPick` answers it */ menu?: boolean }
  /** the open scroll menu's answer (the reader's own loop +0x10E7A: 0..2 = a line, 4 = leave): runs the reader and the rest of the click; read even while the party is held (the loop does not test the hold) */
  | { kind: 'scrollPick'; line: number; pick?: number; map?: number; ask?: boolean }
  /** the character picker's / map pick's answer (rules-picker.ts): runs the held command with `pick` (0..3 a position, 4 cancel) or `map` ((x << 8) | y, 0 cancel) */
  | { kind: 'pickAnswer'; pick?: number; map?: number }
  /** the overview map `+0x3B94` as a screen (no TELEPORT): the F5 key when Wizard Sight (A4+0x1E2A) is on (+0xDC14), or the Wizard Sight status icon of `char` when its counter +0x85 is non-zero
   *  (+0xE01E icon 4, +0xE120); the click's answer is thrown away. The world stands still while it is up (no event loop). */
  | { kind: 'automap'; char?: number }
  /** a step relative to the facing: MoveParty +0x16CC4(rel) steps in direction (facing + rel) & 3 (0 forward, 1 right, 2 back, 3 left): the move keys strafe, they do not turn (game-rules 17.6) */
  | { kind: 'move'; dir: 'forward' | 'right' | 'back' | 'left' }
  | { kind: 'turn'; by: 1 | -1 }
  | { kind: 'openDoor'; char?: number }
  | { kind: 'trigger'; x: number; y: number; type: number }
  /** the wall switch / button / lever hotspot 0x6D (+0xDC70): AdjustVitals(char, -2, -1, -1), then TriggerActionsAt(party x, party y, 0x1D) */
  | { kind: 'pull'; char?: number }
  | { kind: 'useKey'; char?: number }
  | { kind: 'cursor'; char: number; item: number }
  | { kind: 'use'; char: number; item: number; pick?: number; ask?: boolean }
  /** `ask`: a command whose routine asks for a target (the character picker +0x10852, the map pick +0x3B94) and carries no answer opens the picker (`picker`) instead and runs on `pickAnswer` */
  | { kind: 'cast'; char: number; slot: number; pick?: number; map?: number; ask?: boolean }
  | { kind: 'memorise'; char: number; row: number }
  /** the four floor boxes of the viewport (+0x11ADA, q 0..3): pick up into / drop from the cursor (rules-floor.ts, harness); `char` becomes the active character first */
  | { kind: 'floor'; q: number; char?: number }
  /** the spell-book screen's page turning / character clicks (+0xF548 ids 0x0A 0x14 0x1F-0x23 0x28 0x29 0x47-0x49; rules-book.ts, harness): `sel` = the book's character (A4+0x1A14) before the click, `x` = the pointer x */
  | { kind: 'book'; id: number; sel: number; ready: boolean; x?: number }
  /** the inventory screen's region handler (+0xF0D6, screen mode 2): `id` = region id, `cur` = the character whose inventory is open (A4+0x1A16); rules-inventory.ts, harness */
  | { kind: 'inv'; id: number; cur: number; char?: number; pick?: number; ask?: boolean }
  /** a hand box of the adventure screen (+0xE56A with page 0, slot 2 / 3 = region ids 0x14.. in mode 1): swap with the cursor item */
  | { kind: 'hand'; char: number; hand: 2 | 3; active?: number }
  /** the alcove box (+0x11BE6): take from / put into the alcove in front */
  | { kind: 'alcove'; char?: number }
  | { kind: 'pickup'; char: number; item: number }
  | { kind: 'drop'; char: number; item: number }
  | { kind: 'equip'; char: number; item: number; hand: number }
  /** the fountain / receptacle hotspot 0x6E (+0xDD8E, rules-panel.ts, harness) and the plaque hotspot 0x6A (+0x15D82(0)); `dismiss` = the plaque dialog's close (+0x15F26: A4+0x1A26 = 0, code) */
  | { kind: 'fountain'; char?: number }
  | { kind: 'plaque'; char?: number }
  | { kind: 'dismiss' }
  /** the typed-answer plate, hotspot 0x6F (+0x15F4C, rules-plate.ts, harness): the click, a key of its line (a character, '\b', '\r', '\x1b'), a click while the line is up. The world goes on meanwhile */
  | { kind: 'plate' }
  | { kind: 'plateKey'; key: string }
  | { kind: 'plateClick' }
  /** the party reorder `+0x1017E` (rules-reorder.ts, harness): swap the name-bar positions `a` and `b` (4 = cancel) */
  | { kind: 'reorder'; a: number; b: number }
  | { kind: 'rest'; on: boolean }
  /** leave to the game menu (game-rules 28): Esc (raw 0x45) or the options panel's region 0x5B write A4+0x1E88 = 1 (+0xDAB4, +0xE190); the main loop +0xD6D8 then returns and
   *  the game function +0xD40C runs its menu loop: the world stands still until `resume` (the menu's resume item, or the page after a load / after a save-and-play: A4+0x1E88 = 0, +0xD4BC / +0xD594 / +0xD616) */
  | { kind: 'gameMenu' }
  | { kind: 'resume' }
  | { kind: 'wait' };

const MOVE_REL = { forward: 0, right: 1, back: 2, left: 3 } as const;

export interface BcConfig {
  tables: RuleTables; weaponBase: WeaponBase; scripts: AiScripts; seed: string;
  levelRamps?: number[];   // S_2 +0x39E: the per-map accent ramp, applied by the stairs follow-up +0x16C62
  spells?: { pageHead: number[]; next: number[]; level: number[]; pageNext: number[]; pageKey?: number[]; timers?: number[]; owned?: number[] };
  /** the plaque text table (S_2 A4-0x7B90, 6 bytes: line count, pointer; `off` = the S_1 offset of the first line; numbers only, the text itself stays in the user's files) */
  plaqueText?: { count: number; off: number }[];
  /** is the typed line an answer of plate `n`? (rules-plate.ts `plateMatcher`: the user's own strings stay inside it.) Absent = the plates do not answer a click */
  plateMatch?: PlateHooks['match'];
  /** the sound tables (rules-sound.ts extractSoundTables, rules-tables.json `sound`): with them every `sfx` / `msfx` note carries the channel requests the game would make */
  sound?: SoundTables;
  /** the monster-effect constants (rules-monsterfx.ts extractMonsterFxTables, rules-tables.json `monsterFx`): Estoroth's roar key; without them the roar is not noted */
  monsterFx?: MonsterFxTables | null;
}
/** a line the game printed in its message area (`+0x1F3A8`): S_1 offset of the text, colour 1 / 2, optional character whose name comes first */
export interface BcMessage { tick: number; off: number; colour: number; ch?: number }
/** the open plaque dialog (modal A4+0x1A26 = 1): text index, line count and the S_1 offset of its first line */
export interface BcPlaque { index: number; count: number; off: number }
/** the scroll menu that is up (the reader +0x10BCE inside its own event loop, screen mode A4+0x174A = 10): the click's state when it reached the reader */
/** the picker that is up: the held command and what the routine asked (rules-picker.ts) */
export interface BcPicker { kind: 'char' | 'map'; routine: number; spell?: number; line?: number; effect?: number; cmd: Cmd; opened: number; /** the overview opened for itself (F5 / the status icon): the answer only closes it */ viewOnly?: boolean }
/** thrown inside a command run with `ask` when a routine reaches the picker without an answer */
class AskPick { readonly info: Omit<BcPicker, 'cmd' | 'opened'> & { setup: 'party' | 'raise' | 'none' }; constructor(info: AskPick['info']) { this.info = info; } }
export interface BcReader { ch: number; pos: number; first: number; item: number; cd: number; lines: number[]; level: number; opened: number }

export class BcSim extends ObjectWorld {
  cfg: BcConfig;
  mw: MemMoveWorld;
  book: SpellBook | null = null;
  gameOver = false;
  /** FORCEHAMMER finished Estoroth: A4+0x1E88 = 3. The game's main loop (+0xD6D8) returns at its next pass, the game function sends no further message and ends (+0xD686 / +0xD6A8), and
   * the BCMain task plays the epilogue overlay bcdfu (game-rules 24.1). The sim stops like a game over. */
  won = false;
  /** the message area: the newest 8 lines (ephemeral, not saved) */
  messages: BcMessage[] = [];
  /** the plaque dialog that is up, null = none */
  plaque: BcPlaque | null = null;
  /** the typed-answer plate whose line is up, null = none; `typed` is the player's own line and is not saved */
  plate: Plate | null = null;
  /** the scroll menu that is up, null = none (the remake's two-step click: `attack` with `menu` opens it, `scrollPick` or a forced cancel closes it) */
  reader: BcReader | null = null;
  /** the character picker / map pick that is up, null = none */
  picker: BcPicker | null = null;
  /** the answers of the command being run (`pick` / `map`) and whether it may open the picker (`ask`) */
  private curUi: { pick?: number; map?: number; ask?: boolean } | null = null;
  /** P ids of every monster ever added, in order */
  monsterIds: number[] = [];
  /** the map load of the stairs / teleporter follow-up `+0x16C62` (the pack / unpack of rules-mapstore.ts, game-rules 23), run inside the move like the game does: the remake engine
   *  sets it; without one (the parity tests) the change is only logged */
  mapLoader: ((map: number) => void) | null = null;
  light = 0;
  private soundRules: SoundRules | null = null;
  constructor(cfg: BcConfig, freeIds = 60) {
    super(cfg.tables, cfg.seed, freeIds);
    this.cfg = cfg;
    if (cfg.sound) this.soundRules = new SoundRules(cfg.sound);
    this.mw = new MemMoveWorld(this.a);
    this.a.setW(0x1a18, 1);   // the UI's "input ready" word the door click waits on
    this.a.setW(0x1e5e, 1);   // the view-on word: 1 from the new-game set-up (+0x1950A), 0 only while the whole party sleeps (+0x104F6); gates the flight animation and its sfx 11
    for (let k = 0; k < 4; k++) this.a.setW(0x19f8 + 2 * k, k);   // the per-character screen slot (the inverse of the order array A4+0x1E74, swapped with it by the reorder): the missile's side
    this.textTable();
    if (cfg.spells) {
      const sp = cfg.spells;
      this.book = { pageHead: [...sp.pageHead], pageKey: [...(sp.pageKey ?? DEFAULT_PAGE_KEYS)], next: sp.next, level: sp.level, timers: [...(sp.timers ?? sp.next.map(() => 0))], owned: [...(sp.owned ?? sp.pageHead.map(() => 1))] };
    }
  }

  /** the text table A4-0x7B90 (line counts and pointers), also written after a restore: saves made before 2026-12-24 hold only its first 45 entries */
  textTable() { (this.cfg.plaqueText ?? []).forEach((e, t) => { const o = -0x7b90 + 6 * t; this.a.setW(o, e.count); this.a.setW(o + 2, (e.off + 0x80058) >>> 16); this.a.setW(o + 4, (e.off + 0x80058) & 0xffff); }); }

  // ------------------------------------------------------------------ building
  /** walls around a rectangle (bit 12 + d = wall on side d: 0 +y, 1 +x, 2 -y, 3 -x) */
  room(x0: number, y0: number, x1: number, y1: number) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      let walls = 0;
      if (y === y1) walls |= 1; if (x === x1) walls |= 2; if (y === y0) walls |= 4; if (x === x0) walls |= 8;
      this.mw.setCell(x, y, (this.mw.cell(x, y) | (walls << 12)) >>> 0);
    }
  }
  /** remove the wall on side `d` of (x, y) and the opposite side of its neighbour (a doorway) */
  breakWall(x: number, y: number, d: number) {
    const [dx, dy] = DIRS[d];
    this.mw.setCell(x, y, (this.mw.cell(x, y) & ~(0x1000 << d)) >>> 0);
    this.mw.setCell(x + dx, y + dy, (this.mw.cell(x + dx, y + dy) & ~(0x1000 << ((d + 2) & 3))) >>> 0);
  }
  setChar(k: number, c: CharSpec) {
    const a = this.a, o = CH(k);
    a.setW(o, c.cls); a.setB(o + 0x5e, c.level); a.setW(o + 0xa0, c.xp >>> 16); a.setW(o + 0xa2, c.xp & 0xffff);
    a.setW(o + 0x4e, c.hp); a.setW(o + 0x50, c.maxHp); a.setB(o + 0x64, c.str); a.setB(o + 0x68, c.dex); a.setB(o + 0x67, c.con); a.setB(o + 0x66, c.int); a.setB(o + 0x65, c.wis);
    a.setB(o + 0x62, c.ac); a.setB(o + 0x69, c.resist); a.setW(o + 0x52, c.food); a.setW(o + 0x54, c.water); a.setW(o + 0x56, c.energy); a.setB(o + 0x6c, c.b6c);
    a.setB(o + 0x6d, c.regen ?? 0); a.setB(o + 0x86, c.prot86 ?? 0); a.setB(o + 0x90, c.sustain ?? 0);
    for (let s = 0; s < 5; s++) a.setB(o + 0x49 + s, c.slots?.[s] ?? 0xff);
    a.setB(o + 0x6e, c.str); a.setB(o + 0x6f, c.wis); a.setB(o + 0x70, c.int); a.setB(o + 0x71, c.con); a.setB(o + 0x72, c.dex);   // maximum stats, in the order of the current ones: +0x5C06 (RAISE DEAD) copies them back byte for byte (+0x6E is the carrying limit / 1000)
    a.setB(o + 0x44, 0xff);
  }
  /** a live view of character k for the level-up routine and the ports that take plain structs */
  charView(k: number) {
    const a = this.a, o = CH(k);
    return {
      get level() { return a.b(o + 0x5e); }, set level(v: number) { a.setB(o + 0x5e, v); },
      get xp() { return getL(a, o + 0xa0); }, set xp(v: number) { a.setW(o + 0xa0, v >>> 16); a.setW(o + 0xa2, v & 0xffff); },
      get con() { return a.b(o + 0x67); }, get hp() { return a.sw(o + 0x4e); }, set hp(v: number) { a.setW(o + 0x4e, v); },
      get maxHp() { return a.sw(o + 0x50); }, set maxHp(v: number) { a.setW(o + 0x50, v); },
    };
  }
  hpOf(k: number) { return this.a.sw(CH(k) + 0x4e); }
  /** an item object (weapon: gfx word 0 = gfxNumber, word +0xC = extra, weight word +8) */
  item(id: number, f: { gfx: number; extra?: number; weight?: number; b5?: number }) {
    return this.object(id, { w0: f.gfx, b5: f.b5 ?? 0x15, w8: f.weight ?? 0, wC: f.extra ?? 0, next: 0 });
  }
  /** put an item object in a character's pack slot (row r, column k) and charge its weight */
  give(ch: number, item: number, slotWord: number) {
    this.a.setW(CH(ch) + slotWord, item); adjustWeight(this.a, ch, item, 0);
  }
  addMonster(m: MonsterSpec): number {
    const a = this.a, P = this.fixedId(), S = this.fixedId();
    const o = OBJ(P), s = OBJ(S);
    a.setW(o, m.gfx); a.setB(o + 2, m.b2);   // the monster-type byte (+1) is the low byte of the gfx word
     a.setB(o + 3, m.b3); a.setB(o + 5, m.b5); a.setB(o + 6, m.b6); a.setB(o + 7, m.b7);
    a.setW(o + 8, m.hp); a.setW(o + 0xc, m.w0c); a.setW(o + 0xe, m.moveType); a.setW(o + 0x10, S); a.setW(o + 0x12, 0);
    const loot = m.loot ?? [];
    a.setW(o + 0xa, loot[0] ?? 0);
    loot.forEach((it, i) => a.setW(OBJ(it) + 0x12, loot[i + 1] ?? 0));
    a.setW(s + 6, m.xpBase); a.setW(s + 8, m.maxHp); a.setB(s + 0xb, m.pos); a.setB(s + 0xc, 0); a.setB(s + 0xd, 4); a.setW(s + 4, 1);
    addToSquare(this.mw, P, m.x, m.y);
    this.monsterIds.push(P);
    if (m.awake) { a.setB(s + 0x13, 1); this.scheduleMonster(P, 1); }
    return P;
  }
  /** a structure on a square: type byte +5, state word +0xA, words +0xC / +0xE / +0x10 */
  structure(x: number, y: number, f: { b5: number; wA?: number; wC?: number; wE?: number; w10?: number; b7?: number; w8?: number }): number {
    const id = this.fixedId();
    this.object(id, { w0: 1, b5: f.b5, b7: f.b7, w8: f.w8, wA: f.wA ?? 0, wC: f.wC, wE: f.wE, w10: f.w10, next: 0 });
    addToSquare(this.mw, id, x, y);
    return id;
  }
  monsterXY(P: number): [number, number] | null {
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { let id = getL(this.a, CELL(x, y)) & 0xfff; while (id) { if (id === P) return [x, y]; id = this.a.w(OBJ(id) + 0x12); } }
    return null;
  }
  monsterAlive(P: number) { return this.monsterXY(P) !== null; }
  monsterHp(P: number) { return this.a.sw(OBJ(P) + 8); }

  // ------------------------------------------------------------------ sound (rules-sound.ts, game-rules 20): the UI calls the rules ports do not make, noted where the game makes them
  private soundState(): SoundState { const a = this.a; return { px: a.w(0x1742), py: a.w(0x1740), facing: a.w(0x1744), rest: a.w(0x1746), cell: (x, y) => getL(a, CELL(x & 0x3f, y & 0x3f)) }; }
  /** PlaySfx `+0x4AE(id, positional, x, y)`; `site` = the S_1 offset of the call; `after` = 'slide' for the door click's second sound (played when the slide ends) */
  sfx(id: number, site: number, flag = 0, x = 0, y = 0, extra: Record<string, unknown> = {}) {
    const req: ChannelRequest[] | null = this.soundRules ? this.soundRules.playSfx(this.soundState(), id, flag, x, y) : null;
    this.note('sfx', { id, site, flag, x, y, req, ...extra });
  }
  /** the bare request `+0x26C64(id, volume, ch)` on the given channels (the pit landing; not muted by the rest state); `delayMs` = when it plays after the event */
  sample(id: number, vol: number, chs: number[], site: number, delayMs = 0) {
    this.note('sfx', { id, site, direct: true, delayMs, req: this.soundRules ? chs.map(ch => this.soundRules!.request(id, vol, ch)) : null });
  }
  /** MonsterSfx `+0x825C(P, x, y, kind)`: kind 1 = movement, 0 = attack */
  msfx(P: number, x: number, y: number, kind: number, site: number) {
    const req = this.soundRules ? this.soundRules.monsterSfx(this.soundState(), this.a.w(OBJ(P)), x, y, kind) : null;
    this.note('msfx', { P, x, y, kind, site, req });
  }

  // ------------------------------------------------------------------ events
  scheduleMonster(P: number, delay: number) { const xy = this.monsterXY(P) ?? [0, 0]; scheduleEvent(this.a, 1, (this.tick + delay) >>> 0, xy[0] & 0xff, xy[1] & 0xff, 0, 0, P); }

  private dispatchUnknown(ev: DueEvent) {
    if (ev.type === 1) { const P = ev.wd; if (this.monsterXY(P)) this.runMonster(P); }
    // +0xB486: the attack pose's steps (rules-monsterview.ts attackEvent, harness); Estoroth's step 0 then roars (+0xB578: rules-monsterfx.ts bossRoar, harness; game-rules 35.3)
    if (ev.type === ATTACK_EVENT && this.monsterXY(ev.wd)) {
      const S = this.a.w(OBJ(ev.wd) + 0x10), set = this.a.b(OBJ(S) + 0xa) !== 0;
      const r = attackEvent(this.a, ev.wd, ev.a3);
      if (r.next !== null) scheduleEvent(this.a, ATTACK_EVENT, (this.tick + 2) >>> 0, ev.a1, ev.a2, r.next, 0, ev.wd);
      if (set && ev.a3 === 0 && this.a.w(OBJ(ev.wd)) === 0x80c5 && this.cfg.monsterFx) {
        const calls = bossRoar(this.cfg.monsterFx, this.soundState(), ev.a1, ev.a2, i => this.cfg.sound?.distance[i] ?? 0);
        if (calls.length) this.note('msfx', { P: ev.wd, x: ev.a1, y: ev.a2, kind: 0, site: 0xb5b6, roar: true,
          req: this.soundRules ? calls.map(([key, vol, ch]) => this.soundRules!.monsterRequest(key, vol, ch, 0)).filter(q => q !== null) : null });
      }
    }
  }

  // ------------------------------------------------------------------ damage, death, loot
  damage(ch: number, dmg: number, kind: number, flag: number) {
    if (this.hpOf(ch) <= 0) return;
    const r = damageCharacter(this.a, this.rng, this.t.statBonusT1, ch, dmg & 0xffff, kind, flag, this.tick);
    this.note('damage', { ch, dmg, kind, hp: this.hpOf(ch) });
    if (r.died) { this.sfx(4, 0x176f6); this.note('death', { ch }); }
    if (r.gameOver) { this.gameOver = true; this.note('game-over'); }
  }
  /** the death routine +0x7ED0 on the image (rules-death.ts monsterDeath, harness) in the game's order: its sound (+0x7FB8) first, the loot, the activation scan +0xB614, then the XP and the
   * level-up check per character; `at` = the square the caller names (a missile names its landing square), else the monster's own */
  killMonster(P: number, skipXp = false, xpBefore?: number[], at?: [number, number], dismiss = false) {
    const xy = at ?? this.monsterXY(P); if (!xy) return;
    // +0x804E: with the caller's flag 0 (every caller but DISMISS +0x6AD6) a dying monster is redrawn (hp < 1: the grey copy +0x22B8A) and shown by the fast wipe, then
    // unlinked with its loot and shown by a second fast wipe (code, game-rules 34.4); the grey picture needs the records, which the death routine frees
    const own = this.monsterXY(P), S = this.a.w(OBJ(P) + 0x10);
    const ghost = own ? { x: own[0], y: own[1], gfx: this.a.w(OBJ(P)), b0a: this.a.b(OBJ(S) + 0xa), b0b: this.a.b(OBJ(S) + 0xb), b0c: this.a.b(OBJ(S) + 0xc) } : null;
    const before = xpBefore ?? [0, 1, 2, 3].map(k => getL(this.a, CH(k) + 0xa0));
    const mark = this.log.length;
    const r = monsterDeath(this.a, this.rng, P, xy[0], xy[1], k => {
      const v = this.charView(k), lv = v.level; levelUp(v, this.t, this.rng);
      if (v.level !== lv) this.note('levelup', { ch: k, level: v.level });
    }, skipXp, () => activationScan(this.a, this.rng, this.tick));
    if (r.held) { this.note('monster-held', { P, why: r.held }); return; }
    if (r.dead) {
      this.sfx(0, 0x7fb8); this.log.splice(mark, 0, this.log.pop()!);
      if (!dismiss) this.log.splice(mark + 1, 0, { tick: this.tick, what: 'wipe', d0: 1, flagged: false, cause: 'dying', ghost }, { tick: this.tick, what: 'wipe', d0: 1, flagged: false, cause: 'death' });
      // DISMISS (the fourth argument 1): the monster is unlinked, the view redrawn and the shrinking draw +0x227DA(gfx, distance, corner, 2) plays (rules-monsterfx.ts shrinkPlan,
      // harness; game-rules 35.1); the caller's d0 is the object offset (the gfx 0xB9 fallback's fast wipe)
      else if (ghost) {
        const f = this.a.w(0x1744), dist = (Math.abs(ghost.x - this.a.w(0x1742)) + Math.abs(ghost.y - this.a.w(0x1740))) & 0xffff;
        this.log.splice(mark + 1, 0, { tick: this.tick, what: 'shrink', P, x: ghost.x, y: ghost.y, gfx: ghost.gfx, depth: dist, corner: ghost.b0b === 4 ? 4 : (ghost.b0b + 4 - f) & 3, facing: 2, d0: (P * 20) >>> 0 });
      }
      this.note('monster-dead', { P, x: xy[0], y: xy[1], xp: [0, 1, 2, 3].map(k => getL(this.a, CH(k) + 0xa0) - before[k]) });
    }
  }
  // ------------------------------------------------------------------ world effects (pass 8: action executor, glyph, pit, doors, keys; all harness-diffed ports)
  /** hooks for the pieces the rules do not own: the activation scan runs for real, map loads / UI are logged */
  private execHooks(): ExecHooks {
    return {
      scan: () => activationScan(this.a, this.rng, this.tick),
      reveal: () => revealAround(this.a),
      stairs: map => { this.note('map-change', { map }); if (this.cfg.levelRamps?.[map - 1] !== undefined) this.a.setW(0x1e62, this.cfg.levelRamps[map - 1]); this.mapLoader?.(map); },
      equipRemove: (ch, row, slot) => this.note('unequip-effects', { ch, row, slot }),
      palette: ramp => this.note('ramp', { ramp }),
      wipe: (d0, black) => this.note('wipe', { d0, flagged: false, ...(black ? { black: true } : {}), cause: 'action' }),
    };
  }
  /** run a world effect that may hurt the party through the raw DamageCharacter port, then log the visible consequences (damage, deaths, game over) */
  private effect(label: string | (() => string), fn: () => void, extra: Record<string, unknown> | (() => Record<string, unknown>) = {}) {
    const a = this.a, hp0 = [0, 1, 2, 3].map(k => this.hpOf(k));
    fn();
    const lost = [0, 1, 2, 3].map(k => hp0[k] - this.hpOf(k));
    this.note(typeof label === 'function' ? label() : label, { ...(typeof extra === 'function' ? extra() : extra), ...(lost.some(v => v > 0) ? { lost } : {}) });
    for (let k = 0; k < 4; k++) if (hp0[k] > 0 && this.hpOf(k) <= 0) { this.sfx(4, 0x176f6); this.note('death', { ch: k }); }
    if (a.w(0x1e88) === 2 && !this.gameOver) { this.gameOver = true; this.note('game-over'); }
  }
  runAction(id: number) {
    const a = this.a, r = 0x836 + 8 * id, op = a.b(r), x = a.b(r + 2), y = a.b(r + 3), px = a.w(0x1742), py = a.w(0x1740);
    this.effect('action', () => executeAction(a, this.rng, this.t.statBonusT1, id, this.execHooks()), { id, op, x, y, v: a.b(r + 6) });
    // the fire / ice trap handlers +0xC236 / +0xC288 (ops 0x1C / 0x1D) play sfx 0xA; a pit op that drops the party plays the fall's landing thud (+0xC3FA -> +0x23B28)
    if (op === 0x1c || op === 0x1d) this.sfx(0xa, op === 0x1c ? 0xc24a : 0xc29c);
    if (op >= 6 && op <= 8 && (a.w(0x1742) !== px || a.w(0x1740) !== py)) this.sample(8, 0x40, [0, 1], 0x23b54, 9 * 20);
    // the executor's second pass (+0xCEAC): ops 3-8, 0xF-0x11, 0x18-0x1A, 0x20-0x23 sound sfx 0xA at the action's square
    if (SECOND_PASS_SOUND.has(op)) this.sfx(0xa, 0xcece, 1, x, y);
  }
  /** TriggerActionsAt (+0xCF34) with its immediate records run in-line by the executor: plates, levers, buttons, trap squares */
  trigger(x: number, y: number, type: number) {
    // +0xCFEC: the click of a switch / plate whose record is found and not busy, before its actions run (none for a type-0x1E record with byte +7 == 1)
    const sid = lookupType(this.a, x, y, type);
    if (sid && this.a.w(OBJ(sid) + 0xa) === 0 && !(this.a.b(OBJ(sid) + 5) === 0x1e && this.a.b(OBJ(sid) + 7) === 1)) this.sfx(5, 0xcff6);
    const res = triggerActions(this.a, x, y, type, this.tick, id => this.runAction(id));
    if (res.ran) this.note('trigger', { x, y, type, executed: res.executed });
  }

  // ------------------------------------------------------------------ the weapon-box click (rules-missile.ts weaponBoxClick, harness: the whole +0x13768 with its missile / scroll paths)
  /**
   * One click on character k's weapon box: the game's hand (busy byte +0x5F == 1 -> the item word +0x1C, else +0x1A); `button` 0 = left press, 1 = right press (use the item).
   * The click's own paths and its tail (event 0x14, busy byte, AdjustVitals: also after a blow into a wall) are the harnessed port; the melee body is the sim's
   * (weaponInfo / meleeAttack, harness), the zap is useItem, the scroll is readScroll; `ui` carries the scroll menu's line (0..2, 4 = leave), the character pick and the map pick.
   */
  private swing(k: number, button = 0, ui: { line?: number; pick?: number; map?: number } = {}) {
    const a = this.a;   // no hp guard of its own: the click tests hp == 0 (+0x137B0; a negative hp word passes, as in the game)
    const pos = [0, 1, 2, 3].find(i => a.w(0x1e74 + 2 * i) === k) ?? 0;
    const g = weaponBoxClick(a, this.rng, this.t, this.cfg.weaponBase, pos, button === 1 ? 4 : 2, {
      sfx: (id, site) => this.sfx(id, site),
      sched: (type, due, a1, a2, a3, a4, wd) => scheduleEvent(a, type, due, a1, a2, a3, a4, wd),
      death: (P, x, y) => this.killMonster(P, false, undefined, [x, y]),
      melee: (item, ch, first, _pos, cd) => this.melee(ch, item, first, cd),
      useItem: (ch, item) => this.useItem(ch, item, ui),
      scroll: item => this.readScroll(k, item, ui),
      ui: (what, args) => {
        if (what === 'refused') this.note('attack-refused', { ch: k, why: args.why === 1 ? 'no charges' : args.why === 2 ? 'class' : 'weight' });
        else if (what === 'flight') this.note('flight', { ch: k, ...args });
      },
    });
    if (g.act === 'bow' || g.act === 'throw') {
      const m = g.missile;
      if (m) this.note(g.act === 'bow' ? 'shot' : 'throw', { ch: k, item: g.act === 'bow' ? undefined : g.item, range: m.range, steps: m.steps, blocked: m.blocked, x: m.x, y: m.y, stuck: m.stuck ? m.hit : undefined, hit: (m.ret & 0x100) !== 0, dmg: m.dmg, P: m.hit || undefined });
      else this.note('attack-none', { ch: k, act: g.act, why: 'no arrows' });
    } else if (g.act === 'wall') this.note('attack-wall', { ch: k, kind: g.kind });
  }
  /** the melee +0x1451E(item, ch, first, position, cooldown) (harness: rules.ts weaponInfo / meleeAttack): sfx 9 first (also into the air), the target pick, the roll, event 0x15 on a hit (the click's tail follows) */
  private melee(k: number, item: number, hand: number, cd: number) {
    const a = this.a, c = CH(k);
    // +0x1453C: the melee routine's first act is the swing sound; before the target search, so a miss into the air sounds too
    this.sfx(9, 0x1453c);
    const [dx, dy] = DIRS[a.w(0x1744)];
    const fx = a.w(0x1742) + dx, fy = a.w(0x1740) + dy;
    const P = pickTargetsMem(a, fx, fy)[0];
    if (!P) return;
    const gfx = item ? a.w(OBJ(item)) : 0, extra = item ? a.w(OBJ(item) + 0xc) : 0;
    const it36 = a.w(CH(a.w(0x1a24)) + 0x36);   // the 0x80B1 rule of +0xBDE8 reads the active character's (A4+0x1A24) item word +0x36 (+0xBFD4, harness through the missile vectors)
    const info = weaponInfo({ cls: a.w(c), level: a.b(c + 0x5e), gfx, extra, monType: a.b(OBJ(P) + 1), activeItem36Gfx: it36 ? a.w(OBJ(it36)) : 0 }, this.cfg.weaponBase);
    if (!info) return;
    const r = meleeAttack({ level: a.b(c + 0x5e), str: a.b(c + 0x64), b6c: a.b(c + 0x6c), monHit: a.b(OBJ(P) + 2), monHp: a.sw(OBJ(P) + 8), info, item: item ? 1 : 0 }, this.t, this.rng);
    a.setW(OBJ(P) + 8, r.monHp);
    // +0x1482A: the hit word is the damage dealt (d5, at least 1), the number the hand box shows until the hit-ready event clears it (game-rules 25)
    if (r.hit) { a.setW(c + 0x58 + 2 * hand, r.damage & 0xffff); scheduleEvent(a, 0x15, (this.tick + hitReadyDelay(a.w(0x1e2e) !== 0, cd)) >>> 0, k, 0, hand, 0, 0); }
    if (a.w(OBJ(P)) === 0x80c5 && a.sw(OBJ(P) + 8) < 50) { if (a.w(0x1a1e) === 0) a.setW(0x1a1e, 1); a.setW(OBJ(P) + 8, 49); }
    this.note('swing', { ch: k, hit: r.hit, dmg: r.damage, P, monHp: a.sw(OBJ(P) + 8) });
    if (a.sw(OBJ(P) + 8) < 1) this.killMonster(P);
  }

  /**
   * The weapon-box click with the scroll menu as a screen (the remake's two steps; the game runs the reader's event loop inside the click). The click's gates are
   * `clickPreview` (no side effect); a click that reaches kind 5 stops at the reader: its writes before the loop (A4+0x1EBA = 1, the mode word 1 then 10, A4+0x1E9E = 0,
   * +0x10BDE..+0x10C10 and +0x10E76) are made and the menu stays up while the world ticks. Any other click runs whole (`swing`).
   */
  private openReader(k: number, button: number) {
    const a = this.a, pos = [0, 1, 2, 3].find(i => a.w(0x1e74 + 2 * i) === k) ?? 0;
    const p = clickPreview(a, this.t, pos, button === 1 ? 4 : 2);
    if (p.kind !== 5) { this.swing(k, button); return; }
    a.setW(0x1eba, 1);
    if (a.w(0x174a) !== 1) a.setW(0x174a, 1);
    a.setW(0x174a, 10);
    a.setB(0x1e9e, 0);
    this.reader = { ch: p.ch, pos, first: p.first, item: p.item, cd: p.cd, lines: scrollLines(a, p.item), level: a.w(OBJ(p.item) + 0x10), opened: this.tick };
    this.note('scroll-open', { ch: p.ch, item: p.item, lines: this.reader.lines, level: this.reader.level });
  }
  /** the menu's answer (or 4 when A4+0x1E9E forced it shut): the reader from its loop on (`readScroll`, harness) and the click after it (`scrollReturn`, harness) */
  private closeReader(line: number, ui: { pick?: number; map?: number } = {}, forced = false) {
    const r = this.reader; if (!r) return;
    this.reader = null;
    const ret = this.readScroll(r.ch, r.item, { line, pick: ui.pick, map: ui.map });
    const s = scrollReturn(this.a, this.t, r.ch, r.first, r.item, ret, r.cd, {
      sched: (type, due, a1, a2, a3, a4, wd) => scheduleEvent(this.a, type, due, a1, a2, a3, a4, wd),
      ui: (what, args) => { if (what === 'refused') this.note('attack-refused', { ch: r.ch, why: args.why === 3 ? 'weight' : args.why }); },
    });
    this.note('scroll-close', { ch: r.ch, line, forced: forced || undefined, tail: s.tail, cooldown: s.cooldown });
  }

  /**
   * The scroll reader +0x10BCE (rules-missile.ts scrollRead, harness) with the routine of the picked line run on the image: DISPEL MAGIC / REMOVE GLYPH (dispel), RAISE DEAD, HEALING II,
   * DETECT, CURE POISON, the line-19 ray, REMOVE TRAP, STONE TO FLESH, the possession ward, TELEPORT (each the harnessed port, with the routine's own sound at its site). Returns the reader's result.
   */
  readScroll(k: number, item: number, ui: { line?: number; pick?: number; map?: number } = {}): number {
    const a = this.a, pick0 = ui.pick ?? 0xffff, sh = { sfx: (id: number, site: number) => this.sfx(id, site), sched: (type: number, due: number, a1: number, a2: number, a3: number, a4: number, wd: number) => scheduleEvent(a, type, due, a1, a2, a3, a4, wd) };
    a.setW(0x1a14, k);
    const tgt = (pick: number) => a.w(0x1e74 + 2 * pick);
    const ask = (off: number, line: number, setup: 'party' | 'raise') => this.askChar(off, { line }, setup, pick0, ui.pick);
    const r = scrollRead(a, item, ui.line ?? 4, (line, off, arg) => {
      switch (off) {
        case 0x4c46: this.sfx(0, 0x4cfc); return dispel(a, arg, 2);
        case 0x4e0a: { const v = dispel(a, arg, 3); this.sfx(0, 0x4ed8); return v; }
        case 0x5cfa: { const pick = this.raiseCandidates() ? ask(off, line, 'raise') : pick0; const v = raiseDead(a, this.t.statBonusT1, pick); if (v === 2) this.sfx(7, 0x604e); return v; }
        case 0x5070: { const pick = ask(off, line, 'party'); if ((pick & 0xffff) >= 4) return -2; const ch = tgt(pick), c = this.spChars()[ch]; healTarget(c as unknown as SpChar, 2, this.rng); a.setW(CH(ch) + 0x4e, c.hp); this.sfx(7, 0x50c2); return 2; }
        case 0x52d6: { const pick = ask(off, line, 'party'); if ((pick & 0xffff) >= 4) return -2; a.setB(CH(tgt(pick)) + 0x9a, 0); this.sfx(7, 0x5326); return 2; }
        case 0x641e: return detectRoutine(a, arg, sh);
        case 0x6d9a: return this.doRay(SCROLL_RAY, 'scroll-ray');
        case 0x60be: { const v = removeTrap(a); this.sfx(0, 0x6170); return v; }
        case 0x62d0: { const v = stoneToFlesh(a, this.t.statBonusT1, sh); if (v.revived !== null) this.note('stone-to-flesh', { ch: v.revived }); return v.ret; }
        case 0x61b0: return possessionWard(a, ask(off, line, 'party'), sh);
        case 0x6af0: { const v = teleport(a, a.w(0x1e2a) !== 0 ? this.askMap(off, { line }, ui.map) : ui.map ?? 0); if (v === 2) this.note('wipe', { d0: 0, flagged: false, cause: 'teleport' }); return v; }
        default: return 0;
      }
    }, off => this.say(off));
    this.note('scroll', { ch: k, item, lines: r.lines, line: r.line, result: r.result, ret: r.ret, cleared: r.cleared, antimagic: r.antimagic || undefined });
    return r.ret;
  }

  // ------------------------------------------------------------------ monsters
  private actEnv(): ActEnv {
    const a = this.a;
    return {
      party: { x: a.w(0x1742), y: a.w(0x1740), facing: a.w(0x1744) }, form: [0, 1, 2, 3].map(i => a.w(0x1e74 + 2 * i)),
      chars: [0, 1, 2, 3].map(k => ({ hp: a.sw(CH(k) + 0x4e), ac: s8(a.b(CH(k) + 0x62)), res: s8(a.b(CH(k) + 0x69)), shield: a.b(CH(k) + 0x83), ice: a.b(CH(k) + 0x8d), fire: a.b(CH(k) + 0x8e) })),
      lastDist: this.mw.lastDist, stackJunk: 0,
    };
  }
  private applyCalls(P: number, calls: MoveCall[], pos: { x: number; y: number }) {
    const a = this.a;
    for (const c of calls) {
      if (c.fn === 'damage') { this.note('monster-hit', { P, ch: c.ch, dmg: c.dmg, kind: c.kind }); this.damage(c.ch, c.dmg, c.kind, c.flag); }
      else if (c.fn === 'hold') { a.setW(0x1756, a.w(0x1756) + c.n); this.note('hold', { P, ticks: c.n }); }
      else if (c.fn === 'openDoor') {
        openDoor(a, c.x, c.y); this.note('monster-opens-door', { P, x: c.x, y: c.y }); this.sfx(0, 0x90ce, 1, c.x, c.y);
        // +0x9056: the door square inside the redraw box of +0x8388 (depth 1..3, lateral -1..1) -> the redraw and the slow wipe +0x237E0(0) (code, game-rules 34.6)
        if (inRedrawBox(a, c.x, c.y)) this.note('wipe', { d0: 0, flagged: false, cause: 'monster-door' });
      }
      else if (c.fn === 'sched') {
        // +0xA5BA: event 5 at tick + 2 ends the attack pose S.b0A = 1 set at +0xA586 (game-rules 34.3)
        scheduleEvent(a, ATTACK_EVENT, (this.tick + 2) >>> 0, pos.x & 0xff, pos.y & 0xff, 0, 0, P);
      }
      else if (c.fn === 'special') this.special(P, c.bit, pos);
      else if (c.fn === 'msound') this.msfx(c.mon, c.x, c.y, c.kind, 0x825c);
    }
  }
  /** bits 12 / 13 of the monster's spell set: possession and flesh-to-stone (rules-spell.ts monsterPossessStone, harness 1,600 / 1,600), applied to the image */
  private special(P: number, bit: number, pos: { x: number; y: number }) {
    if (bit < 12 || bit > 15) { this.note('special', { P, bit }); return; }
    const a = this.a, S = a.w(OBJ(P) + 0x10);
    const dx = a.w(0x1742) - pos.x, dy = a.w(0x1740) - pos.y;
    let dir = 4;
    if (dx > 0 && Math.abs(dx) > Math.abs(dy)) dir = 1; else if (dx < 0 && Math.abs(dx) > Math.abs(dy)) dir = 3; else if (dy > 0 && Math.abs(dy) > Math.abs(dx)) dir = 0; else if (dy < 0 && Math.abs(dy) > Math.abs(dx)) dir = 2;
    const chs = [0, 1, 2, 3];
    if (bit === 14 || bit === 15) {
      // disease / poison (rules-monster.ts monsterSpecial, harness 1,500 / 1,500): the same one-target pick, then the attack sample (+0x994C) when a target was found,
      // the resistance and shield rolls, the protection byte (+0x88 disease, +0x8B poison) and DamageCharacter(target, rand16(10) + 1, kind 6 / 5, flag 1) after the counter (+0x97 / +0x9A) += 1
      const out = monsterSpecial({ bit, dir, pos: a.b(OBJ(S) + 0xb), facing: a.w(0x1744), maxHp: s16(a.w(OBJ(S) + 8)), form: chs.map(i => a.w(0x1e74 + 2 * i)), hp: chs.map(k => a.sw(CH(k) + 0x4e)),
        resist: chs.map(k => a.b(CH(k) + 0x69)), shield: chs.map(k => a.b(CH(k) + 0x83)), prot: chs.map(k => a.b(CH(k) + (bit === 14 ? 0x88 : 0x8b))), con: chs.map(k => a.b(CH(k) + 0x67)) }, this.t.statBonusT1, this.rng);
      if (out.sched) this.msfx(P, pos.x, pos.y, 0, 0x994c);
      for (let k = 0; k < 4; k++) { if (out.disease[k]) a.setB(CH(k) + 0x97, a.b(CH(k) + 0x97) + out.disease[k]); if (out.poison[k]) a.setB(CH(k) + 0x9a, a.b(CH(k) + 0x9a) + out.poison[k]); }
      for (const [ch, dmg, kind] of out.dmg) { this.note(bit === 14 ? 'diseased' : 'poisoned', { P, ch }); this.damage(ch, dmg, kind, 1); }
      return;
    }
    const out = monsterPossessStone({
      bit, gfx: a.w(OBJ(P)), dir, pos: a.b(OBJ(S) + 0xb), facing: a.w(0x1744), maxHp: s16(a.w(OBJ(S) + 8)), form: chs.map(i => a.w(0x1e74 + 2 * i)), hp: chs.map(k => a.sw(CH(k) + 0x4e)),
      resist: chs.map(k => a.b(CH(k) + 0x69)), shield: chs.map(k => a.b(CH(k) + 0x83)), prot12: chs.map(k => a.b(CH(k) + 0x8f)), prot13: chs.map(k => a.b(CH(k) + 0x87)), carried: a.w(OBJ(P) + 0xa),
    } as never, STONE_POS, this.rng);
    if (out.target !== undefined && out.target !== 4) this.msfx(P, pos.x, pos.y, 0, 0x994c);   // +0x994C: after the one-target pick
    for (const [ch, dmg, kind, flag] of out.dmg) this.damage(ch, dmg, kind, flag);
    if (out.corpseFor !== null) this.note('possessed', { P, ch: out.corpseFor });
    if (out.statue) {
      // +0x9B94..+0x9BE0 (code): the routine does not create a statue, it looks up the type-0x2F statue already standing on the character's square (S_2 +0x24C table) and writes the
      // character into its word +0xE and 0 into its state word +0xA (no statue there: the writes land on object 0, as in the game); STONE TO FLESH (+0x62D0) reads the same two words
      const id = lookupType(a, out.statue.x, out.statue.y, 0x2f);
      a.setW(OBJ(id) + 0xe, out.statue.char); a.setW(OBJ(id) + 0xa, 0);
      this.note('stoned', { P, ch: out.statue.char, statue: id || undefined });
    }
    a.setW(OBJ(P), out.gfx); a.setW(OBJ(P) + 8, out.hp); a.setW(OBJ(S) + 8, out.maxHp);
  }
  /** one behaviour-VM activation (type-1 event) of monster P: the harnessed chain on the shared image */
  runMonster(P: number) {
    const a = this.a, w = this.mw, S = a.w(OBJ(P) + 0x10), o = OBJ(P), s = OBJ(S);
    const xy = this.monsterXY(P); if (!xy) return;
    const pos = { x: xy[0], y: xy[1] };
    bossStageReset(a, a.w(o));   // +0xAB54: Estoroth's activation drops a stage >= 3 to 2 (rules-monsterfx.ts, harness; game-rules 35.7): the game's behaviour
    const vm: VmMonster = { gfx: a.w(o), b3: a.b(o + 3), b5: a.b(o + 5), b7: a.b(o + 7), hp: a.sw(o + 8), w0c: a.w(o + 0xc), type: a.w(o + 0xe), pc: a.w(s + 4), maxHp: s16(a.w(s + 8)), s0e: a.b(s + 0xe), vars: [0, 1, 2, 3, 4].map(i => a.b(s + 0xf + i)) };
    const pathRes = vm.type === 10 ? pathfind(w, P, pos.x, pos.y, w.party.x, w.party.y).result : 0;
    const world = { px: a.w(0x1742), py: a.w(0x1740), x: pos.x, y: pos.y, hookRet: 0, tick: this.tick, a1e8e: pathRes };
    const mirror = (m: VmMonster) => { a.setB(s + 0xe, m.s0e); m.vars.slice(0, 5).forEach((v, i) => a.setB(s + 0xf + i, v)); a.setW(o + 8, m.hp); a.setB(o + 7, m.b7); a.setW(s + 4, m.pc); a.setW(s + 8, m.maxHp); a.setW(o, m.gfx); a.setW(o + 0xe, m.type); };
    const onCall = (c: VmCall, vmm: VmMonster) => {
      mirror(vmm);
      let res = 0; const env = this.actEnv();
      if (c.off === VM_CALLS.attack) res = moveAct(w, P, pos, c.w5 ?? 4, 1, env, this.rng).ret;
      else if (c.off === VM_CALLS.move) res = pursue(w, P, pos, c.w5 ?? 4, env, this.rng);
      else if (c.off === VM_CALLS.spell) res = approach(w, P, pos, c.w5 ?? 0xb, env, this.rng);
      else if (c.off === VM_CALLS.special) res = wander(w, P, pos, this.rng, ((c.w5 ?? 0) >> 8) & 0xff);
      else if (c.off === VM_CALLS.step || c.off === VM_CALLS.teleport) {
        // the VM's relocations (rules-monsterfx.ts, harness; game-rules 35.4-35.5): op 9 appears beside the party (the scan +0x8D7E around the party's square with S.b0B = 4 for
        // the call, rules-move.ts adjacent), op 0x0A moves to its square; each runs the tick-end flush and a fast wipe when a square it touches is in sight
        // `at`: op 0x0A wipes once with the records unlinked from both squares (`old`) and once after the link (`new`); op 9 only after the link (game-rules 35.6, code)
        const hooks: RelocHooks = { redraw: () => {}, reveal: () => revealAround(a), wipe: d0 => this.note('wipe', { d0, flagged: false, cause: 'vm', P, at: this.monsterXY(P) ? 'new' : 'old' }) };
        if (c.off === VM_CALLS.step) {
          const px = a.w(0x1742), py = a.w(0x1740), b0b = a.b(s + 0xb);
          a.setB(s + 0xb, 4); const list = adjacent(w, P, px, py, px, py).list; a.setB(s + 0xb, b0b);
          const to = vmBeside(a, P, [pos.x, pos.y], list, this.rng, hooks);
          if (to) { pos.x = to[0]; pos.y = to[1]; res = 1; }
        } else { vmTeleport(a, P, [pos.x, pos.y], [c.x ?? pos.x, c.y ?? pos.y], hooks); pos.x = c.x ?? pos.x; pos.y = c.y ?? pos.y; }
      }
      this.applyCalls(P, w.log.splice(0), pos);
      return { res, x: pos.x, y: pos.y, s0e: a.b(s + 0xe), vars: [0, 1, 2, 3, 4].map(i => a.b(s + 0xf + i)), hp: a.sw(o + 8), b7: a.b(o + 7) };
    };
    const r = runBehaviour(vm, world, this.cfg.scripts, this.rng, hpAtLeastMorale, P, onCall);
    mirror(r.m);
    if (r.event) scheduleEvent(a, 1, r.event.due >>> 0, pos.x & 0xff, pos.y & 0xff, 0, 0, P);
    if (this.monsterXY(P)?.join() !== `${xy[0]},${xy[1]}`) { const n = this.monsterXY(P); if (n) this.note('step', { P, x: n[0], y: n[1] }); }
  }

  // ------------------------------------------------------------------ party movement
  /** MoveParty +0x16CC4 (code: its argument only enters as `dir = (facing + rel) & 3` at +0x16CCC..+0x16CD8; the wall bit, the step +0x2B4 and the enter test all use `dir`, the enter test is still handed the party's own facing word) */
  private move(rel: number) {
    const a = this.a;
    const f = (a.w(0x1744) + rel) & 3;
    const x = a.w(0x1742), y = a.w(0x1740);
    if ((getL(a, CELL(x, y)) & (0x1000 << f)) !== 0) { this.sfx(8, 0x1701e); this.note('blocked', { why: 'wall' }); return; }
    const [dx, dy] = DIRS[f]; const nx = x + dx, ny = y + dy;
    // remake guard, not the game's: the original has no edge test (the cell's own wall bits are the only check, and every reachable square is enclosed by walls); a party placed inside
    // solid rock (cell bit 28, no wall bits) could otherwise walk off the 64 x 64 cell array into the memory around it
    if (nx < 0 || ny < 0 || nx > 63 || ny > 63) { this.note('blocked', { why: 'edge', x: nx, y: ny }); return; }
    const r = enterParty(a, nx, ny, a.w(0x1744), true, () => revealAround(a));
    // +0x16D48..+0x16D76: verdicts 1 / 7 / 8 bounce back, the bump sound for 1 and 7 (not for a monster, 8)
    if (r.code === 1 || r.code === 7) this.sfx(8, 0x16d76);
    if (r.code === 1 || r.code === 8) { this.note('blocked', { why: r.code === 8 ? 'monster' : 'structure', x: nx, y: ny }); return; }
    a.setW(0x1742, r.x); a.setW(0x1740, r.y);
    if (r.code >= 2 && r.code <= 4 || r.code === 9) a.setW(0x1744, r.facing);
    this.note('step-party', { x: r.x, y: r.y, verdict: r.code });
    // MoveParty's tail (+0x16ED0..+0x16F78, code): verdicts 4 / 9 run the flagged view wipe +0x237CE, the others reaching +0x16F0A the plain one +0x237E0(d0 = 0) when cell bit 29
    // differs between the old and the new square and the light counter is 0 (the darkness transition, rules-wipe.ts, harness for the wipe). Presentation only: a note for the view
    const wipe = stepWipe(r.code, getL(a, CELL(x, y)), getL(a, CELL(r.x, r.y)), a.w(0x1754));
    if (wipe) this.note('wipe', { ...wipe, verdict: r.code });
    // the move routine +0x16CC4 after the enter test: 2 = pit / stairs down (+0x1734A damage), 3 = teleporter / stairs (+0x16C62 when the teleporter's byte +7 names a map), 5 = glyph +0x4662,
    // 6 = trap square: TriggerActionsAt(x, y, 0x1E); 7 (a kind-2 field) does nothing here
    if (r.code === 2) { this.effect('pit', () => pitEffect(a, this.rng, this.t.statBonusT1), { x: r.x, y: r.y }); this.sample(8, 0x40, [0, 1], 0x23b54, 9 * 20); }   // the fall +0x23B28: the thud when the scroll reaches 0 (step 9)
    if (r.code === 9) this.sfx(0xd, 0x16ee0);   // the teleporter with a message
    if (r.code === 3) { const s = lookupType(a, nx, ny, 0x12); const map = s ? a.b(OBJ(s) + 7) : 0; if (map) this.execHooks().stairs!(map); else this.note('teleport', { x: r.x, y: r.y }); }
    if (r.code === 5) this.sfx(0xa, 0x46a2);   // the glyph routine +0x4662 starts with it
    if (r.code === 5) this.effect('glyph', () => glyphEffect(a, this.rng, this.t.statBonusT1), { x: r.x, y: r.y, kind: r.code });
    if (r.code === 6) { this.note('trap', { x: r.x, y: r.y }); this.trigger(r.x, r.y, 0x1e); }
    const flipped = stepCost(a, this.t.statBonusT1); void flipped;
    activationScan(a, this.rng, this.tick);
    revealAround(a);   // +0x1700C: the auto-map reveal (rules-automap.ts; nothing without Wizard Sight)
  }

  // ------------------------------------------------------------------ spells
  private ray(): RayWorld {
    const a = this.a, cells = new Map<number, number>(), objs: Record<number, RayObj> = {};
    for (const o of [...a.m.keys()]) {
      const rel = o + 0x37ca;
      if (rel < 0 || rel >= 0x4000 || (rel & 3) !== 0) continue;   // the 64 x 64 cell array only (anything above is the action records and the globals)
      const x = (rel & 0xff) >> 2, y = rel >> 8;
      const v = getL(a, CELL(x, y)); if (v) cells.set(y * 256 + x, v);
    }
    for (const [, v] of cells) {
      let id = v & 0xfff;
      while (id) {
        const o = OBJ(id);
        if (a.w(o) & 0x8000) {
          const S = a.w(o + 0x10), so = OBJ(S);
          objs[id] = { kind: 'mon', gfx: a.w(o), b2: a.b(o + 2), hp: a.sw(o + 8), S, next: a.w(o + 0x12) };
          objs[S] = { kind: 'sec', maxHp: a.w(so + 8), w6: a.w(so + 6), pos: a.b(so + 0xb), alert: a.b(so + 0x12), b0A: a.b(so + 0xa) };
        } else objs[id] = { kind: 'str', b5: a.b(o + 5), wA: a.w(o + 0xa), wC: a.w(o + 0xc), w10: a.w(o + 0x10), b0F: a.b(o + 0xf), next: a.w(o + 0x12) };
        id = a.w(o + 0x12);
      }
    }
    return { cells, objs, px: a.w(0x1742), py: a.w(0x1740), facing: a.w(0x1744), item36: false, b1E5C: 0, chars: [0, 1, 2, 3].map(k => ({ hp: a.sw(CH(k) + 0x4e), xp: getL(a, CH(k) + 0xa0) })) };
  }
  private spChars(): SpChar[] {
    const a = this.a;
    return [0, 1, 2, 3].map(k => { const o = CH(k); return { cls: a.w(o), level: a.b(o + 0x5e), b6a: s8(a.b(o + 0x6a)), w65: a.b(o + 0x65), w66: a.b(o + 0x66), hp: a.sw(o + 0x4e), maxHp: a.sw(o + 0x50), ac: s8(a.b(o + 0x62)), str: a.b(o + 0x64), poison: a.b(o + 0x9a), disease: a.b(o + 0x97), food: a.sw(o + 0x52), water: a.sw(o + 0x54), acCnt: a.b(o + 0x82), strCnt: a.b(o + 0x78), wizCnt: a.b(o + 0x85), detCnt: a.b(o + 0x84), res: s8(a.b(o + 0x69)), slots: [0, 1, 2, 3, 4].map(i => a.b(o + 0x49 + i)), xp: getL(a, o + 0xa0) }; });
  }
  private spendSlot(k: number, slot: number) {
    const a = this.a, o = CH(k) + 0x49, s = [0, 1, 2, 3, 4].map(i => a.b(o + i));
    s.splice(slot, 1); s.push(0xff); s.forEach((v, i) => a.setB(o + i, v));
  }
  castAny(k: number, slot: number, ui: { pick?: number; map?: number } = {}) {
    const a = this.a, spell = a.b(CH(k) + 0x49 + slot);
    if (spell === 0xff || this.hpOf(k) <= 0) return;
    const anti = (getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0x40000000) !== 0;   // the precondition +0x70CA: SPELL FAILED before any handler (no handler sound)
    // the handler's own sound (rules-sound.ts spellSfx, harness: CastSpell with PlaySfx hooked, game-rules 20.6)
    const castSfx = (ret: number, o: { ray?: boolean; built?: boolean } = {}) => { const id = spellSfx(spell, { anti, ret, ...o }); if (id !== null) this.sfx(id, o.ray ? (id === 0xc ? 0x6de8 : 0x6e4e) : 0x4ae, 0, 0, 0, { spell }); };
    if (spell === 34 || spell === 43) { castSfx(1); this.castFacingSpell(k, spell as 34 | 43); this.spendSlot(k, slot); this.note('cast', { ch: k, spell, spent: true }); return; }
    if (spell === 46 && this.book) { castSfx(1); castRefresh(this.book, a.b(CH(k) + 0x46), this.cfg.spells!.pageNext); this.spendSlot(k, slot); this.note('cast', { ch: k, spell, spent: true }); return; }
    const NINE = new Set([10, 2, 51, 41, 26, 22, 24, 21, 4, 18, 44]);
    if (NINE.has(spell)) {
      a.setW(0x1a14, k);
      // RAISE DEAD opens the picker only when a candidate exists; TELEPORT's map pick only with Wizard Sight (neither on an anti-magic square: castSpell9 stops first)
      let u = ui;
      if (!anti && spell === 4 && this.raiseCandidates()) u = { ...ui, pick: this.askChar(0x5cfa, { spell }, 'raise', ui.pick ?? 0xffff, ui.pick) };
      if (!anti && spell === 18 && a.w(0x1e2a) !== 0) u = { ...ui, map: this.askMap(0x6af0, { spell }, ui.map) };
      const r = castSpell9(a, this.rng, this.t, slot, this.tick, u);
      if (spell === 18 && r.ret === 2) this.note('wipe', { d0: 0, flagged: false, cause: 'teleport' });   // +0x6C2E..+0x6C46: the party moved, the redraw and the slow wipe (code)
      for (const e of r.events) scheduleEvent(a, e.type, e.due, e.a1, e.a2, e.a3, 0, 0);
      const spent = r.ret > 0;
      if (spent) this.spendSlot(k, slot);
      castSfx(r.ret, { built: r.events.some(e => e.type === 0x22) });
      this.note('cast', { ch: k, spell, spent, failed: r.ret < 0 });
      return;
    }
    // ray and simple spells: the JS-struct ports, with the image copied in and out
    const sp = this.spChars(), rw = this.ray();
    const w: SpFull = {
      chars: sp, active: k, formation: [0, 1, 2, 3].map(i => a.w(0x1e74 + 2 * i)), tick: this.tick, light: a.w(0x1754), hold: a.w(0x1756),
      compass: a.w(0x1e28), wizSight: a.w(0x1e2a), detect: a.w(0x1e2c), haste: a.w(0x1e2e), events: [], ray: rw,
      antimagic: (getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0x40000000) !== 0,
    };
    if (RAY_SPELLS[spell] === undefined && !SIMPLE.has(spell)) { this.note('cast-unsupported', { ch: k, spell }); return; }
    // the picker spells (HEALING, RESTORE, CURE POISON / DISEASE, the AC buffs, STRENGTH): their routine opens the character picker (not on an anti-magic square: castSpell stops first)
    let pick = ui.pick ?? 0;
    if (PICKER_SPELLS.has(spell) && !w.antimagic) pick = this.askChar(SPELL_ROUTINE[spell], { spell }, 'party', ui.pick ?? 0, ui.pick);
    // the real ray runs the death routine at each hit (+0x702E), so the kill goes through the image at that point: loot first, then XP, then the level-up (pass 8: this fixes the draw order of ray kills)
    const death = this.rayDeath(sp, rw);
    // a ray sounds at its start (+0x6DE8 / +0x6E4E), before the death routine's sound of a kill
    if (RAY_SPELLS[spell] !== undefined && !w.antimagic && !rayFizzles(rw, RAY_SPELLS[spell]({ d3: 0, d4: 0, d5: 0 }).pre)) castSfx(1, { ray: true });
    const r = castSpell(w, spell, pick, this.t, this.rng, awardXp, death);
    sp.forEach((c, i) => {
      const o = CH(i);
      a.setW(o + 0x4e, c.hp); a.setB(o + 0x62, c.ac); a.setB(o + 0x64, c.str); a.setB(o + 0x9a, c.poison); a.setB(o + 0x97, c.disease); a.setW(o + 0x52, c.food); a.setW(o + 0x54, c.water);
      a.setB(o + 0x82, c.acCnt); a.setB(o + 0x78, c.strCnt); a.setB(o + 0x85, c.wizCnt); a.setB(o + 0x84, c.detCnt);
      const xp = c.xp ?? 0; a.setW(o + 0xa0, xp >>> 16); a.setW(o + 0xa2, xp & 0xffff);
    });
    a.setW(0x1754, w.light); a.setW(0x1e28, w.compass); a.setW(0x1e2a, w.wizSight); a.setW(0x1e2c, w.detect); a.setW(0x1e2e, w.haste);
    for (const e of w.events) scheduleEvent(a, e.type, e.due >>> 0, e.a1, e.a2, e.a3, 0, 0);
    if (r.ray) {
      for (const h of r.ray.hits) { const P = h.id; if (!h.killed) a.setW(OBJ(P) + 8, rw.objs[P].hp!); a.setB(OBJ(rw.objs[P].S!) + 0x12, rw.objs[rw.objs[P].S!].alert!); }
      this.note('ray', { ch: k, spell, total: r.ray.total, hits: r.ray.hits.map(h => ({ P: h.id, dmg: h.dmg, killed: h.killed })) });
    }
    if (r.spent) this.spendSlot(k, slot);
    if (RAY_SPELLS[spell] === undefined) castSfx(r.spent ? 1 : 0);
    this.note('cast', { ch: k, spell, spent: r.spent });
  }

  // ------------------------------------------------------------------ pass 8: facing spells, item use, boss items
  /** the ray's per-hit death callback: the verified monsterDeath on the image (loot first, then XP and level-up), then the JS copies of the characters are refreshed */
  private rayDeath(sp: SpChar[], rw: RayWorld): RayDeath {
    const a = this.a;
    return (id, hp) => {
      a.setW(OBJ(id) + 8, hp);
      this.killMonster(id);
      sp.forEach((c, i) => { c.hp = a.sw(CH(i) + 0x4e); c.xp = getL(a, CH(i) + 0xa0); });
      void rw;
      return { hp: a.sw(OBJ(id) + 8), killed: !this.monsterAlive(id) };
    };
  }
  /** a ray with fixed parameters (the item effects 0x82 / 0x83 / 0x85 / 0x87 / 0x88 / 0x89 / 0x8C call `+0x6D9A` with constants) */
  private doRay(args: { mag: number; dmg: number; base: number; pre: number; range: number }, label: string): number {
    const a = this.a, sp = this.spChars(), rw = this.ray();
    rw.chars = sp as unknown as RayWorld['chars']; for (const c of sp) c.xp ??= 0;
    // +0x6DE8 / +0x6E4E: the ray's sound at its start, before any kill (0xC for pre-effect 0x66; none when a 0x67 fire ray fizzles on a bit-31 square)
    if (!rayFizzles(rw, args.pre)) this.sfx(args.pre === 0x66 ? 0xc : 0, args.pre === 0x66 ? 0x6de8 : 0x6e4e);
    const r = castRay(rw, args, this.rng, awardXp, this.rayDeath(sp, rw));
    for (const h of r.hits) { if (!h.killed) a.setW(OBJ(h.id) + 8, rw.objs[h.id].hp!); a.setB(OBJ(rw.objs[h.id].S!) + 0x12, rw.objs[rw.objs[h.id].S!].alert!); }
    this.note(label, { total: r.total, hits: r.hits.map(h => ({ P: h.id, dmg: h.dmg, killed: h.killed })) });
    return 1;
  }
  /** DISMISS (34) and BINDING (43), the facing-square spells: the verified castFacing; a DISMISS kill runs the real death routine (`+0x6AD6` calls `+0x7ED0`), a BINDING success cancels the monster's events and schedules its act at tick + 200 */
  private castFacingSpell(k: number, spell: 34 | 43) {
    const a = this.a, tick = this.tick;
    if ((getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0x40000000) !== 0) return;
    const rw = Object.assign(this.ray(), { level: a.b(CH(k) + 0x5e), tick });
    const sp = this.spChars(); rw.chars = sp as unknown as RayWorld['chars'];
    const [fx, fy] = [0, 0];
    void fx; void fy;
    const r = castFacing(rw, spell, this.rng, awardXp, id => { a.setW(OBJ(id) + 8, 0); this.killMonster(id, false, undefined, undefined, spell === 34); });
    for (const [id, o] of Object.entries(rw.objs)) if (o.kind === 'sec') a.setB(OBJ(+id) + 0x12, o.alert!);
    for (const id of r.cancelled) if (!r.killed.includes(id)) cancelEventsFor(a, id);
    for (const sc of r.sched) { const xy = this.monsterXY(sc.id) ?? [0, 0]; scheduleEvent(a, 1, (tick + 200) >>> 0, xy[0] & 0xff, xy[1] & 0xff, 0, 0, sc.id); }
    this.note(spell === 34 ? 'dismiss' : 'binding', { ch: k, killed: r.killed, bound: r.sched.map(s => s.id) });
  }
  /** PROTECTOR / SOULFREEZER / VORTEX (harness 900 / 900 in rules-boss.test.ts) applied to the image; FORCEHAMMER is the A4 port in rules-spell9.ts */
  private bossItem(fx: 'prot' | 'sf' | 'vx' | 'hammer'): number {
    const a = this.a;
    if (fx === 'hammer') {
      const cancelled: number[] = []; const stage0 = a.w(0x1a1e);
      if (stage0 === 4) this.sfx(0, 0x7c5a);   // +0x7C52: PlaySfx(0) first thing at stage 4 (harness: the spells9 hammer family logs it iff the stage is 4)
      forceHammer(a, cancelled); for (const id of cancelled) cancelEventsFor(a, id);
      this.note('forcehammer', { stage: a.w(0x1a1e), done: stage0 === 4 && a.w(0x1a1e) === 5 });
      if (a.w(0x1e88) === 3 && !this.won) { this.won = true; this.note('ending', {}); }
      return 1;
    }
    const px = a.w(0x1742), py = a.w(0x1740), f = a.w(0x1744), rw = this.ray();
    const wall = ((getL(a, CELL(px, py)) >>> (12 + f)) & 1) === 1;
    const r = estorothItem(fx, { stage: a.w(0x1a1e), tick: this.tick, px, py, facing: f, wall, world: rw, chars: [0, 1, 2, 3].map(k => ({ hp: this.hpOf(k), res: a.b(CH(k) + 0x69) })) });
    a.setW(0x1a1e, r.stage);
    for (let k = 0; k < 4; k++) a.setB(CH(k) + 0x69, r.res[k]);
    for (const [S, al] of Object.entries(r.alert)) a.setB(OBJ(+S) + 0x12, al);
    const site = { prot: 0x797c, sf: 0x79dc, vx: 0x7b48 }[fx];
    for (const call of r.calls) {
      if (call.fn === 'sfx') this.sfx(0, site);   // harness (rules-boss.test.ts: the hook sequence)
      else if (call.fn === 'cancelType') { for (let n = a.b(0x173f), guard = 0; n !== 0x96 && guard < 200; guard++) { const nx = a.b(QN(n) + 9); if (a.b(QN(n) + 4) === call.type) cancelEvent(a, n); n = nx; } }
      else if (call.fn === 'cancelEvents') cancelEventsFor(a, call.id!);
      else if (call.fn === 'sched') scheduleEvent(a, call.type!, call.due! >>> 0, call.type === 1 ? (call.x ?? 0) : 0, call.type === 1 ? (call.y ?? 0) : 0, 0, 0, call.type === 1 ? call.id! : 0);
    }
    for (const S of r.clearB0a) a.setB(OBJ(S) + 0xa, 0);
    this.note('boss-item', { fx, stage: r.stage });
    return 1;
  }
  /**
   * USE AN ITEM (`+0x12FEA`, harness for the shell, the effect map and the inline potions: rules-item.ts). The routines the effects 0x80..0x90 call are supplied here from the ports that are harnessed
   * elsewhere (rays: castRay with the constant parameters, DISPEL: dispel, HEALING: healTarget, RAISE DEAD: raiseDead, the boss items: estorothItem / forceHammer); LIGHT (`+0x58C6`, `lightEffect`, harness 40 / 40) adds
   * 120 to the light counter.
   */
  useItem(k: number, item: number, ui: { pick?: number } = {}): number {
    const a = this.a;
    a.setW(0x1a24, k);
    const callee: ItemCallee = (off, args, effect) => {
      switch (off) {
        // the routines' own sounds (rules-sound.ts itemSfx, harness: +0x12FEA with them running for real)
        case 0x6d9a: return this.doRay({ mag: args[0], dmg: args[1], base: args[2], pre: args[3], range: args[4] }, 'item-ray');
        case 0x4c46: this.sfx(0, 0x4cfc); return dispel(a, args[0], 2);
        case 0x5070: { const pick = this.askChar(off, { effect }, 'party', k, ui.pick); if ((pick & 0xffff) >= 4) return -2; const tgt = a.w(0x1e74 + 2 * pick); const c = this.spChars()[tgt]; healTarget(c as unknown as SpChar, args[0], this.rng); a.setW(CH(tgt) + 0x4e, c.hp); this.sfx(7, 0x50c2); return 1; }
        case 0x5cfa: { const r = raiseDead(a, this.t.statBonusT1, this.raiseCandidates() ? this.askChar(off, { effect }, 'raise', 0xffff, ui.pick) : ui.pick ?? 0xffff); if (r === 2) this.sfx(7, 0x604e); return r; }
        case 0x58c6: this.sfx(0, 0x58ec); return lightEffect(a);
        case 0x78da: return this.bossItem('prot');
        case 0x79c2: return this.bossItem('sf');
        case 0x7b2e: return this.bossItem('vx');
        case 0x7c40: return this.bossItem('hammer');
        default: return 0;
      }
    };
    // the shell's own sound (+0x13082: effects 0x96..0xA9 except water 0x9E; +0x131DC: FEAST 0x8A), after the anti-magic gate; harness (rules-sound.ts itemSfx)
    const e = a.w(OBJ(item) + 0xe), anti = (getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0x40000000) !== 0;
    if (!anti && ((e >= 0x96 && e <= 0xa9 && e !== 0x9e) || e === 0x8a)) this.sfx(7, e === 0x8a ? 0x131dc : 0x13082);
    const r = useItem(a, this.rng, this.t.statBonusT1, k, item, callee);
    this.note('use-item', { ch: k, item, result: r });
    return r;
  }

  // ------------------------------------------------------------------ commands and the tick
  command(c: Cmd) {
    if (c.kind === 'pickAnswer') { this.answerPicker(c.pick, c.map); return; }
    const u = c as { pick?: number; map?: number; ask?: boolean };
    if (u.ask && this.picker) return;   // the picker's loop owns the input: no second targeted command while it is up
    if (u.ask && u.pick === undefined && u.map === undefined) {
      const snap = this.snapshot();
      this.curUi = { ask: true };
      try { this.runCmd(c); }
      catch (e) { if (!(e instanceof AskPick)) throw e; this.restore(snap); this.openPicker(c, e.info); }
      finally { this.curUi = null; }
      return;
    }
    this.curUi = { pick: u.pick, map: u.map };
    try { this.runCmd(c); } finally { this.curUi = null; }
  }
  private runCmd(c: Cmd) {
    const a = this.a;
    switch (c.kind) {
      case 'attack': if (c.menu && c.line === undefined && !this.reader) this.openReader(c.char, c.hand ?? 0); else this.swing(c.char, c.hand ?? 0, { line: c.line, pick: c.pick, map: c.map }); break;
      case 'automap': {
        const ok = c.char === undefined ? a.w(0x1e2a) !== 0 : a.b(CH(c.char) + 0x85) !== 0;
        if (ok && !this.picker) { this.picker = { kind: 'map', routine: 0x3b94, cmd: { kind: 'wait' }, opened: this.tick, viewOnly: true }; this.note('picker-open', { kind: 'map', routine: 0x3b94 }); }
        break;
      }
      case 'scrollPick': if (this.reader) this.closeReader(c.line, { pick: c.pick, map: c.map }); break;
      case 'move': this.move(MOVE_REL[c.dir]); break;
      case 'turn': a.setW(0x1744, (a.w(0x1744) + 4 + c.by) & 3); for (let k = 0; k < 4; k++) adjustVitals(a, this.t.statBonusT1, k, 0xffff, 0xffff, 0xffff); break;
      case 'openDoor': { a.setW(0x1a24, c.char ?? a.w(0x1a24)); const [dx, dy] = DIRS[a.w(0x1744)]; const e0 = this.doorState(a.w(0x1742) + dx, a.w(0x1740) + dy); const dx2 = a.w(0x1742) + dx, dy2 = a.w(0x1740) + dy; const at0 = this.log.length; this.effect(() => { const e1 = this.doorState(dx2, dy2); return e0 === 0 && e1 === 1 ? 'door open' : e0 === 1 && e1 === 0 ? 'door close' : e0 === 2 ? 'door locked' : 'door-click'; }, () => doorClick(a, this.rng, this.t.statBonusT1, this.execHooks()), { was: e0 }); if (e0 === 2 && this.doorState(dx2, dy2) === 2) this.say(0x1d716); this.doorSounds(e0, this.doorState(dx2, dy2), at0); break; }
      case 'fountain': { if (c.char !== undefined) a.setW(0x1a24, c.char); const before = a.w(0x1a22); fountainClick(a, this.t.statBonusT1, this.panelHooks()); this.note('fountain-click', { cursor: a.w(0x1a22), was: before }); break; }
      case 'plaque': { if (c.char !== undefined) a.setW(0x1a24, c.char); this.plaque = null; plaqueClick(a, 0, this.panelHooks()); const pl = this.plaque as BcPlaque | null; this.note(pl ? 'plaque-read' : 'plaque-click', pl ? { ...pl } : {}); break; }
      case 'reorder': { const o0 = [0, 1, 2, 3].map(k => a.w(0x1e74 + 2 * k)); reorder(a, c.a, () => c.b); this.note('reorder', { a: c.a, b: c.b, order: [0, 1, 2, 3].map(k => a.w(0x1e74 + 2 * k)), was: o0 }); break; }
      case 'dismiss': a.setB(0x1a26, 0); this.plaque = null; break;
      case 'plate': {
        let open = false; this.effect(() => (open ? 'plate-right' : 'plate-click'), () => { open = plateUnasked(a, this.itemHooks()); });   // the question out of the manual is not asked
        if (open) break;
        if (!this.cfg.plateMatch) { this.note('plate-no-text'); break; }   // the generated strings are missing: no question rather than one that is always wrong
        this.plate = plateOpen(a, this.rng);
        this.note(this.plate ? 'plate-open' : 'plate-solved'); break;
      }
      case 'plateKey': { const p = this.plate; if (p) { const end = plateKey(p, c.key); if (end) this.closePlate(end === 'answer'); } break; }
      case 'plateClick': if (this.plate && plateClick(a, this.plate)) this.closePlate(false); break;
      case 'trigger': this.trigger(c.x, c.y, c.type); break;
      case 'pull': { const k = c.char ?? a.w(0x1a24); adjustVitals(a, this.t.statBonusT1, k, 0xfffe, 0xffff, 0xffff); this.note('pull', { ch: k }); this.trigger(a.w(0x1742), a.w(0x1740), 0x1d); break; }
      case 'use': this.useItem(c.char, c.item, { pick: c.pick }); break;
      case 'cursor': this.unstow(c.char, c.item); a.setW(0x1a22, c.item); this.note('cursor', { ch: c.char, item: c.item }); break;
      case 'useKey': { a.setW(0x1a24, c.char ?? a.w(0x1a24)); const held = a.w(0x1a22); if (held && a.b(OBJ(held) + 5) === 6) this.sfx(6, 0x16ae4); this.effect('use-key', () => keyUse(a, this.rng, this.t.statBonusT1, this.execHooks()), () => ({ item: held, used: held !== 0 && a.w(0x1a22) === 0 })); break; }
      case 'cast': this.castAny(c.char, c.slot, { pick: c.pick, map: c.map }); break;
      case 'memorise': this.memorise(c.char, c.row); break;
      case 'floor': { if (c.char !== undefined) a.setW(0x1a24, c.char); this.itemClick('floor', () => floorQuadrant(a, this.t.statBonusT1, c.q, this.itemHooks()), { q: c.q }); break; }
      case 'book': {
        const bk = this.cfg.spells; if (!bk) break;
        a.setW(0x1a14, c.sel); a.setW(0x1a18, c.ready ? 1 : 0); a.setW(0x1eb8, c.x ?? 0);
        bookClick(a, bk.pageNext, c.id, { ui: () => {} });
        this.note('book-click', { id: c.id, sel: a.w(0x1a14), page: a.b(CH(a.w(0x1a14)) + 0x47) });
        break;
      }
      case 'inv': { if (c.char !== undefined) a.setW(0x1a24, c.char); a.setW(0x1a16, c.cur); this.invClick(() => inventoryClick(a, this.t.statBonusT1, c.id, this.invHooks()), 2, { id: c.id }); break; }
      case 'hand': { if (c.active !== undefined) a.setW(0x1a24, c.active); this.invClick(() => { equipClick(a, this.t.statBonusT1, c.char, 0, c.hand, this.invHooks()); return true; }, 1, { char: c.char, hand: c.hand }); break; }
      case 'alcove': { if (c.char !== undefined) a.setW(0x1a24, c.char); this.itemClick('alcove', () => alcoveClick(a, this.t.statBonusT1, this.itemHooks()), {}); break; }
      case 'pickup': { const xy = this.itemSquare(c.item); if (xy && this.pickup(c.char, c.item, xy[0], xy[1])) this.stow(c.char, c.item); break; }
      case 'drop': { this.unstow(c.char, c.item); this.drop(c.char, c.item); break; }
      case 'equip': { this.unstow(c.char, c.item); a.setW(CH(c.char) + 0x16 + HAND_WORD[c.hand] - 0x16, c.item); this.note('equip', { ch: c.char, item: c.item, hand: c.hand }); break; }
      case 'rest': a.setW(0x1746, c.on ? 1 : 0); for (let k = 0; k < 4; k++) a.setB(0x1a07 + k, c.on ? 1 : 0); break;
      case 'wait': break;
      case 'gameMenu': a.setW(0x1e88, 1); break;
      case 'resume': break;   // handled at the top of step1 (the world does not run while A4+0x1E88 != 0)
    }
  }
  // ------------------------------------------------------------------ the character picker +0x10852 and the map pick +0x3B94 (rules-picker.ts, harness)
  /**
   * A routine's call of the character picker. With an answer (the command's `pick`, or `explicit`) the picker's own writes are made (the set-up +0x100EA for the routines that
   * call it, A4+0x1A05 = 0, the open / close words) and the answer returned; in a command run with `ask` and no answer the command stops here (AskPick); else `legacy`
   * (the sim's old default, no writes: commands that never name a pick behave as before).
   */
  private askChar(routine: number, ctx: { spell?: number; line?: number; effect?: number }, setup: 'party' | 'raise' | 'none', legacy: number, explicit?: number): number {
    const a = this.a, pick = explicit ?? this.curUi?.pick;
    if (pick !== undefined) {
      if (setup === 'party') pickerSetup(a);
      a.setB(0x1a05, 0);
      pickerOpen(a); pickerClose(a, 0);
      return pick;
    }
    if (this.curUi?.ask) throw new AskPick({ kind: 'char', routine, ...ctx, setup });
    return legacy;
  }
  /** TELEPORT's map pick +0x3B94: as askChar (its only write is the mode word 1 at the end) */
  private askMap(routine: number, ctx: { spell?: number; line?: number }, explicit?: number): number {
    const map = explicit ?? this.curUi?.map;
    if (map !== undefined) { mapClose(this.a); return map; }
    if (this.curUi?.ask) throw new AskPick({ kind: 'map', routine, ...ctx, setup: 'none' });
    return 0;
  }
  /** the command stopped at the picker: the image as it was before the command, plus the routine's set-up and the picker's writes before its loop (+0x100EA / RAISE DEAD's
   *  candidate tables, A4+0x1A05 = 0, +0x1085C..: A4+0x1EBA, the mode word 10, A4+0x1E9E). The map pick writes nothing before its click and stops the world (no event loop). */
  private openPicker(cmd: Cmd, info: AskPick['info']) {
    const a = this.a;
    if (info.kind === 'char') {
      if (info.setup === 'party') pickerSetup(a);
      else if (info.setup === 'raise') raiseDead(a, this.t.statBonusT1, 4);   // its writes before the picker: the candidate tables, A4-0x5556, A4+0x1A05
      a.setB(0x1a05, 0);
      pickerOpen(a);
    }
    const { setup: _s, ...rest } = info;
    this.picker = { ...rest, cmd, opened: this.tick };
    this.note('picker-open', { kind: info.kind, routine: info.routine, spell: info.spell, line: info.line, effect: info.effect });
  }
  /** the answer: the held command runs whole with it (the part before the picker runs now, not when it opened: game-rules 21.8) */
  private answerPicker(pick?: number, map?: number) {
    const p = this.picker; if (!p) return;
    this.picker = null;
    if (p.viewOnly) { mapClose(this.a); this.note('picker-answer', { kind: 'map', map: map ?? 0 }); return; }
    const c = { ...p.cmd, ask: false, ...(p.kind === 'char' ? { pick: pick ?? 4 } : { map: map ?? 0 }) } as Cmd;
    this.note('picker-answer', { kind: p.kind, pick: p.kind === 'char' ? pick ?? 4 : undefined, map: p.kind === 'map' ? map ?? 0 : undefined });
    this.command(c);
  }
  /** RAISE DEAD's candidate test (+0x5CFA, on a copy of the image): a living character in the formation holds a corpse */
  private raiseCandidates(): boolean {
    const b = new A4Mem(); b.m = new Map(this.a.m);
    raiseDead(b, this.t.statBonusT1, 4);
    return [0, 1, 2, 3].some(k => b.b(0x1a07 + k) === 3);
  }
  /** the plate's line ends (`plateClose`, harness): the notes say right, wrong or left, never the line */
  private closePlate(answered: boolean) {
    const p = this.plate!; this.plate = null;
    const h: PlateHooks = { ...this.itemHooks(), match: this.cfg.plateMatch, damage: (b, n, k) => partyDamageRaw(this.a, this.rng, this.t.statBonusT1, b, n, k) };
    const ui = h.ui!; h.ui = (off, args) => { if (off === 0x4ae) this.sfx(args[0], 0x1636a); else ui(off, args); };
    let r: boolean | null = null;
    this.effect(() => (r === null ? 'plate-left' : r ? 'plate-right' : 'plate-wrong'), () => { r = plateClose(this.a, p, answered, h); });
  }
  private snapshot() {
    return { m: new Map(this.a.m), rng: [...(this.rng as unknown as { s: number[] }).s], log: this.log.length, messages: this.messages.map(m => ({ ...m })), book: this.book ? JSON.stringify(this.book) : null,
      monsterIds: [...this.monsterIds], plaque: this.plaque, plate: this.plate && { ...this.plate }, reader: this.reader, gameOver: this.gameOver, won: this.won, light: this.light, nextFixed: (this as unknown as { nextFixed: number }).nextFixed };
  }
  private restore(s: ReturnType<BcSim['snapshot']>) {
    this.a.m = s.m; (this.rng as unknown as { s: number[] }).s = s.rng; this.log.length = s.log; this.messages = s.messages; this.book = s.book ? JSON.parse(s.book) : null;
    this.monsterIds = s.monsterIds; this.plaque = s.plaque; this.plate = s.plate; this.reader = s.reader; this.gameOver = s.gameOver; this.won = s.won; this.light = s.light; (this as unknown as { nextFixed: number }).nextFixed = s.nextFixed;
  }

  /** record a line in the message area and the event log */
  say(off: number, colour = 1, ch?: number) {
    this.messages.push({ tick: this.tick, off, colour, ch }); if (this.messages.length > 8) this.messages.shift();
    this.note('message', { off, colour, ch });
  }
  /** hooks of the viewport hotspot handlers (rules-panel.ts): messages go to the message area, the plaque text request opens the dialog */
  private panelHooks() {
    return {
      ...this.itemHooks(),
      ui: (off: number, args: number[]) => {
        if (off === 0x1f3a8) this.say(args[0], args[1] ?? 1, args[2]);
        else if (off === 0x15c36) { const ptr = ((args[1] << 16) | args[2]) >>> 0; this.plaque = { index: args[4], count: args[3], off: ptr - 0x80058 }; }
      },
    };
  }
  /** hooks of the item clicks (rules-floor.ts): TriggerActionsAt runs the action chains in-line, UI calls are not simulated */
  private itemHooks() { return { trigger: (x: number, y: number, t: number) => this.trigger(x, y, t), ui: (off: number, args: number[]) => { if (off === 0x1f3a8) this.say(args[0], args[1] ?? 1); } }; }
  /** hooks of the inventory clicks (rules-inventory.ts): item use goes through the sim's own use path; equipment effects (+0x18088, rules-equip.ts) are applied; the spell-page learner (+0xF3A0) is open */
  private invHooks(): InvHooks {
    return {
      ...this.itemHooks(),
      ui: (off: number, args: number[]) => {
        // region 0x10 (+0x16502, the tablet box; its body is UI and not ported): every path past the reader test ends in sfx 7 (+0x16A42, code): a class-0x30 cursor item whose byte +7 is the current character
        if (off === 0x16502) { const cur = this.a.w(0x1a22); if (cur !== 0 && this.a.b(OBJ(cur) + 5) === 0x30 && this.a.b(OBJ(cur) + 7) === this.a.w(0x1a16)) this.sfx(7, 0x16a4c); }
        else this.itemHooks().ui(off, args);
      },
      useItem: (ch, item) => { this.useItem(ch, item, {}); },
      equipEffect: (ch, page, slot, flag) => {
        const ac = this.a.b(CH(ch) + 0x62);
        equipEffect(this.a, this.t.statBonusT1, ch, page, slot, flag, { automap: () => { revealAround(this.a); this.note('automap-refresh', { ch }); } });
        if (flag === 0 && this.a.b(CH(ch) + 0x62) !== ac) this.note('equip-effect', { ch, page, slot, ac: this.a.b(CH(ch) + 0x62) });
      },
      msg: off => this.say(off),
      learn: () => {
        const bk = this.book, nx = this.cfg.spells?.pageNext;
        if (!bk || !nx || !isReadablePage(this.a)) return;
        const head0 = bk.pageHead.slice();
        const ok = learnPageRule(this.a, { pageKey: bk.pageKey!, pageHead: bk.pageHead, owned: bk.owned }, nx);
        if (ok) this.sfx(7, 0xf512);
        this.note(ok ? 'page-learned' : 'page-refused', { ch: this.a.w(0x1a16), moved: bk.pageHead.findIndex((h, i) => h !== head0[i]) });
      },
    };
  }
  /** run one inventory click with the screen-mode word (A4+0x174A) set for the call and restored after */
  private invClick(run: () => boolean, mode: number, extra: Record<string, unknown>) {
    const a = this.a, was = a.w(0x174a), item0 = a.w(0x1a22);
    a.setW(0x174a, mode);
    run();
    a.setW(0x174a, was);
    const after = a.w(0x1a22);
    this.note('inventory-click', { ...extra, cursor: after, was: item0 });
  }
  /** run one item click and note what the cursor did (picked up / put down / refused) */
  private itemClick(what: string, run: () => void, extra: Record<string, unknown>) {
    const a = this.a, before = a.w(0x1a22), item = before;
    run();
    const after = a.w(0x1a22);
    const kind = before === 0 && after !== 0 ? 'picked-up' : before !== 0 && after === 0 ? 'put-down' : 'none';
    this.note(`${what}-${kind}`, { ...extra, item: kind === 'picked-up' ? after : item });
  }
  /** first free pack word (rows 0..2, columns 0..5) that is not a hand slot */
  private stow(ch: number, item: number) {
    const a = this.a;
    for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) {
      const o = CH(ch) + 0x16 + 12 * r + 2 * k;
      if (a.w(o) === 0 && !(r === 0 && (k === 2 || k === 3))) { a.setW(o, item); return; }
    }
  }
  private unstow(ch: number, item: number) {
    const a = this.a;
    for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) { const o = CH(ch) + 0x16 + 12 * r + 2 * k; if (a.w(o) === item) a.setW(o, 0); }
    for (let k = 0; k < 5; k++) { const o = CH(ch) + 0x3a + 2 * k; if (a.w(o) === item) a.setW(o, 0); }
  }
  /** the state word +0xE of the door in front of the party at (x, y), -1 when there is none */
  /** the door click's sounds (+0x1110A, code): no slide sound on a dark party square (bit 29); sfx 0 instead of 3 when A4+0x1E5C == 5 or A4+0x1E60 != 0; sfx 1 after an opening slide unless the same */
  private doorSounds(e0: number, e1: number, at: number) {
    const a = this.a, open = e0 === 0 && e1 === 1, close = e0 === 1 && e1 === 0;
    if (!open && !close) return;
    const dark = ((getL(a, CELL(a.w(0x1742), a.w(0x1740))) >>> 29) & 1) === 1, alt = a.w(0x1e5c) === 5 || a.w(0x1e60) !== 0;
    // +0x11294 / +0x1144E: with the alternative (no slide) the door's new state is shown by the slow wipe +0x237E0(0) (code, game-rules 34.6)
    if (!dark && alt) this.note('wipe', { d0: 0, flagged: false, cause: 'door' });
    // the first sound precedes the state change in the game: noted at the click's start
    if (!dark) { this.sfx(alt ? 0 : 3, open ? (alt ? 0x1129c : 0x11270) : (alt ? 0x11456 : 0x1142a), 0, 0, 0, { door: open ? 'open' : 'close' }); this.log.splice(at, 0, this.log.pop()!); }
    if (open && !alt) this.sfx(1, 0x112ce, 0, 0, 0, { door: 'open', after: 'slide' });
  }
  private doorState(x: number, y: number): number { const d = lookupType(this.a, x, y, 0x11); return d ? this.a.w(OBJ(d) + 0xe) : -1; }
  itemSquare(item: number): [number, number] | null { return this.monsterXY(item); }
  private memorise(k: number, row: number) {
    const a = this.a;
    if (!this.book || this.hpOf(k) <= 0) return;
    const o = CH(k), slots = [0, 1, 2, 3, 4].map(i => a.b(o + 0x49 + i));
    const r = memoriseClick(this.book, { cls: a.w(o), level: a.b(o + 0x5e), b6b: s8(a.b(o + 0x6b)), w65: a.b(o + 0x65), w66: a.b(o + 0x66), cur: a.b(o + 0x47), slots }, row, this.t.defenseT2);
    slots.forEach((v, i) => a.setB(o + 0x49 + i, v));
    if (r.memorised !== null) this.note('memorise', { ch: k, spell: r.memorised });
  }

  /** one tick (S_1 +0x08B2, code order): commands, the counter, vitals / hazards, spell recharge, the due-event pop loop */
  step1(cmds: Cmd[] = []) {
    if (this.gameOver || this.won) return;
    const a = this.a;
    // the map pick has no event loop (+0x3DEC waits on the mouse button): the world stands still until it is answered
    if (this.picker?.kind === 'map') { for (const c of cmds) if (c.kind === 'pickAnswer') this.command(c); if (this.picker) return; }
    // the game menu (game-rules 28): A4+0x1E88 = 1 means the main loop has returned to the game function's menu loop; nothing of the world runs until the menu resumes
    if (a.w(0x1e88) === 1) { if (cmds.some(c => c.kind === 'resume')) a.setW(0x1e88, 0); else return; }
    // the plate's own event loop (+0x16064) reads every key and click while its line is up; the world goes on around it
    if (this.plate) cmds = cmds.filter(c => c.kind === 'plateKey' || c.kind === 'plateClick');
    for (const c of cmds) if (!this.won && (a.w(0x1756) === 0 || c.kind === 'scrollPick' || c.kind === 'pickAnswer' || c.kind === 'gameMenu' || c.kind === 'plateKey')) this.command(c);
    // the main loop tests A4+0x1E88 at its top (+0xD6E0): after FORCEHAMMER, or once Esc / region 0x5B asked for the game menu, nothing else of the world runs (hyp: the rest of this tick is skipped)
    if (this.won || a.w(0x1e88) === 1) return;
    const t = (this.tick + 1) >>> 0; a.setW(0x1750, t >>> 16); a.setW(0x1752, t & 0xffff);
    for (const o of [0x174d, 0x174c, 0x1749, 0x1748]) a.setB(o, 0);   // +0x8D4..+0x8E0: the tick clears the four redraw flags after the counter (code; the VM's relocations test A4+0x1748)
    const resting = a.w(0x1746) !== 0;
    const hazard = (getL(a, CELL(a.w(0x1742), a.w(0x1740))) & 0x80000000) !== 0;
    const v = vitalsTick({
      t, resting, hazard, light: a.w(0x1754), hold: a.w(0x1756),
      chars: [0, 1, 2, 3].map(k => { const o = CH(k); return { hp: a.sw(o + 0x4e), maxHp: a.sw(o + 0x50), level: a.b(o + 0x5e), food: a.sw(o + 0x52), water: a.sw(o + 0x54), poison: a.b(o + 0x9a), disease: a.b(o + 0x97), regen: a.b(o + 0x6d), prot86: a.b(o + 0x86), state: a.b(0x1a07 + k) }; }),
    }, this.rng);
    a.setW(0x1754, v.light); a.setW(0x1756, v.hold);
    for (let k = 0; k < 4; k++) if (a.sw(CH(k) + 0x4e) > 0) a.setW(CH(k) + 0x4e, v.hp[k]);
    for (const call of v.calls) {
      if (call.kind === 'adjust') adjustVitals(a, this.t.statBonusT1, call.char, call.energy & 0xffff, call.food & 0xffff, call.water & 0xffff);
      else if (call.kind === 'damage') this.damage(call.char, call.dmg, call.type, 1);
      else if (call.kind === 'scan') activationScan(a, this.rng, t);
    }
    if (this.book) rechargeTick(this.book, { resting, showActive: false, openPage: 0xff, mem: this.rechargeMem() });
    bossFrameTick(a);   // +0x129E: Estoroth's vortex group A4+0x1A20 turns every tick at stage 4 (rules-monsterfx.ts, harness)
    popDue(a, { slot: (_ev, idx) => { if (!this.gameOver) this.runAction(idx); }, unknown: ev => { if (!this.gameOver) this.dispatchUnknown(ev); }, applied: ev => { if (ev.type >= 0x1e && ev.type <= 0x25 && ev.type !== 0x22) this.note('expire', { type: ev.type, ch: ev.a1 }); if (ev.type === 0x0a) this.sfx(4, 0x1342); if (ev.type === 0x22) this.sfx(0xa, 0x1d90, 1, ev.a1, ev.a2); } });
    // the reader's loop tests A4+0x1E9E after every event (+0x10F10): a character death in screen mode 1 / 10 (rules-death.ts) or the hand-items drop (rules-action.ts) sets it, and the menu shuts as if left (pick 4)
    // the character picker's loop is the inner one (a scroll line's routine runs after the reader's loop has ended): +0x10B7E takes A4+0x1E9E first, as pick 4
    if (this.picker?.kind === 'char' && a.b(0x1e9e) !== 0) { a.setB(0x1e9e, 0); this.note('picker-forced', {}); this.answerPicker(4); }
    if (this.reader && a.b(0x1e9e) !== 0) this.closeReader(4, {}, true);
    if (this.plate && a.b(0x1e9e) !== 0) { a.setB(0x1e9e, 0); this.closePlate(false); }   // +0x16254
  }
  private rechargeMem(): number[] {
    const mem = new Array(0x1a0b - 0x19f8).fill(0);
    for (let p = 0; p < 15; p++) { mem[2 * p] = 0; mem[2 * p + 1] = p % 4; }
    for (let k = 0; k < 4; k++) mem[0x1a07 - 0x19f8 + k] = this.a.b(0x1a07 + k);
    return mem;
  }
  play(ticks: number, plan: (s: BcSim) => Cmd[] = () => []) { for (let i = 0; i < ticks && !this.gameOver && !this.won; i++) this.step1(plan(this)); return this; }
}
/** CastSpellRay's fizzle (+0x6DFA): a 0x67 fire ray on a party square with cell bit 31, unless A4+0x1E5C == 3 (rules-spell.ts castRay) */
const rayFizzles = (rw: RayWorld, pre: number) => pre === 0x67 && ((rw.cells.get(rw.py * 256 + rw.px) ?? 0) >>> 31) === 1 && rw.b1E5C !== 3;
/** the statue square of each character (S_2 +0x24C, read through the flesh-to-stone harness vectors) */
export const STONE_POS: [number, number][] = [[2, 10], [2, 13], [3, 14], [9, 14]];
/** the executor's second pass (+0xCEAC, jump table +0xCED8): the opcodes that sound sfx 0xA at the action's square (code) */
const SECOND_PASS_SOUND = new Set([3, 4, 5, 6, 7, 8, 0xf, 0x10, 0x11, 0x18, 0x19, 0x1a, 0x20, 0x21, 0x22, 0x23]);
/** the routine each picker spell calls (the CastSpell handlers +0x7822 table, game-rules 7) */
const SPELL_ROUTINE: Record<number, number> = { 3: 0x5070, 9: 0x5070, 53: 0x5070, 7: 0x51de, 5: 0x52d6, 54: 0x52d6, 6: 0x540e, 15: 0x54e2, 27: 0x54e2, 20: 0x5710 };
const SIMPLE = new Set([1, 32, 3, 53, 9, 7, 5, 54, 6, 42, 40, 15, 27, 20, 45, 56, 12, 13, 19, 48]);
void QN; void insertObj; void lookupType; void unlinkObj; void freeObj; void cancelEventsFor; void pickSquareTargets; void castRay;
