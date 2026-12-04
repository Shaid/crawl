/**
 * Might & Magic II (Amiga): the explore-mode main loop and the world round, ported from the retail `mm2` (game-rules section 20, harness units in
 * `rules_oracle/rules12.py`). Every routine below is the game's own, written from the disassembly and checked byte for byte (read and write footprint,
 * the keys consumed, the order of the logged host calls) against the routine run whole in Unicorn:
 *
 * - CODE+0xF1C the main loop from its key read (`command` = LAB_010F..LAB_012C: the key, the end-of-script cleanup, the command dispatch;
 *   `loopHead` = LAB_00FB..LAB_010F: the party-dead test, the redraw bookkeeping, the wandering-encounter roll, the overland water hazard, the event
 *   re-run and the found-item check), unit `mainloop`.
 * - The step handler LAB_036D (forward CODE+0x56FC, back 0x5762), the turn LAB_0370 (0x5838), the passability test CODE+0x9424 (`mlpass`),
 *   the screen-border test CODE+0x1D0A, the view-cell refresh CODE+0x19D6 (`mlcells`), the page cache CODE+0x2546 (`mlpages`), the step counters
 *   CODE+0x4672, the found-buffer clear CODE+0x63EE.
 * - The rest command CODE+0x19E20 (`mlrest`): the no-rest square, Y / N, the hirelings' pay CODE+0x19AD6, the ambush roll CODE+0x19D64, the rest
 *   CODE+0x19B28 (rules.ts `rest`, harness 5.5) with the AC recalculation CODE+0x67E6, advance_time(0x55) and the return to the present era.
 * - Search CODE+0x4800 and the chest screen CODE+0x1B19C (`mlchest`): the trap level, open / disarm / detect / leave, the trap CODE+0x1AA70 (the kind
 *   picked by CODE+0x1A9A6, then rules5 `trapEffect`), the hand-over CODE+0x1AC94 of the found gold, gems and items (CODE+0x1AB0C per item).
 *
 * Text, windows and the view drawing are UI (quiet in the harness). The status line CODE+0x560A and the two right panels CODE+0x5D54 / 0x5E28 are
 * drawing that pass 9 harnessed as pictures; only their state bytes (A4-31205, the panel mode A4-31154) are modelled here, as the harness stubbed them.
 * The battle routine CODE+0x51C2, the event interpreter CODE+0x175E2 (rules7), the map loader CODE+0x1B2A and the other commands' routines are host
 * calls (`MlIo.calls`, with `onCall` for a host that acts on them). Retail tables are read from the user's executable at run time; none is in this file.
 */
import { type Mem, g } from './rules-mem.ts';
import { charPtr, randRange, statBonus, rest as restCore } from './rules.ts';
import { advanceTime } from './rules4.ts';
import { trapIndex, trapEffect } from './rules5.ts';
import { payPool } from './rules6.ts';
import { partyAble, titleCount } from './rules7.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const PX = -31217, PY = -31216, FACE = -31153, CELL = -21974, OUTDOOR = -31202, MODE = -31154, SIZE = -31066, SLOTS = -31082;
/** the window pointer the harness's window allocator returns (CODE+0x21624); the chest screen stores it in A4-24984 when it closes */
export const WINPTR = 0x3e8000;
const DATA_LO = 0x160000, DATA_HI = 0x168000;

export type MlCalls = [string, number[]][];
/** thrown by a host's `key()` when it has no key: the routine stops at that key read (the harness stops the emulation there) */
export class MlStop extends Error { constructor() { super('no key'); } }
export interface MlIo {
  /** logged host calls, in order: battle (the 11 monster slot bytes, A4-30654, A4-31083), events, gameover, rest, search, bash, unlock, controls,
   * dismiss, exchange, mkey, view [key], goto [screen, x, y] (the map loader), sound [id], pic [picture] */
  calls: MlCalls;
  /** a key (every key reader of these routines: CODE+0x1E9CE, 0x22586, 0x97A2, 0x42AA, 0x3E02) */
  key(): number;
  /** a host that acts inside the routine (the engine): called after each logged call, may throw to suspend */
  onCall?(name: string, args: number[]): void;
  /** optional display hook (not part of the game's footprint): what a screen shows before its key read */
  ui?(what: string, d: Record<string, unknown>): void;
}
/** the main loop's own locals: the last key (-2(A5)) and the quit flag (-6(A5)) */
export interface MlFrame { key: number; quit: boolean }
export interface MlOpts {
  /** null controls */
  rollWhileMoving?: boolean; noHazard?: boolean; noSkillGate?: boolean; plainChest?: boolean; restNoClock?: boolean;
  /** the engine: `loopHead` returns 'tail' instead of running `loopTail` (the host runs the events, which may wait for input) */
  hostTail?: boolean;
}

const call = (io: MlIo, name: string, args: number[] = []) => { io.calls.push([name, args]); io.onCall?.(name, args); };
const key = (io: MlIo) => io.key() & 0xffff;
const toupper = (k: number) => { const c = k & 0xff; return c >= 0x61 && c <= 0x7a ? c - 32 : c; };
const party = (m: Mem) => s16(m.r16(A(SIZE)));
const slotOf = (m: Mem, i: number) => s16(m.r16(A(SLOTS) + 2 * i));
const inc8 = (m: Mem, d: number) => m.w8(A(d), m.r8(A(d)) + 1);

// ---- the UI routines' state bytes ---------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x560A the status line: clears A4-31205 (harness pass 9) */
export function statusLine(m: Mem) { m.w8(A(-31205), 0); }
/** CODE+0x5D54 (mode 0, options) / 0x5E28 (mode 1, protection): from another mode, the status line and the new mode */
export function panel(m: Mem, mode: 0 | 1) { if (m.r8(A(MODE)) !== mode) { statusLine(m); m.w8(A(MODE), mode); } }
/** LAB_0341 CODE+0x5382: the status line when A4-31205 is set, then A4-31205 = 0 */
function statusIfFlag(m: Mem) { if (m.r8(A(-31205))) statusLine(m); m.w8(A(-31205), 0); }

/** CODE+0x9524 the terrain class of a visual byte: the 32-byte table A4-29194 by its low five bits */
export const terrainClass = (m: Mem, v: number) => m.r8(A(-29194) + (v & 0x1f));
const visualAt = (m: Mem) => m.r8(A(-21946) + m.r8(A(PY)) * 16 + m.r8(A(PX)));

/** LAB_01C6 CODE+0x28CE: mark the party's square on the auto-map (the word A4-20300[screen * 16 + y] |= the bit word A4-30190[x]) */
function automapMark(m: Mem) {
  const a = A(-20300) + m.r8(A(-31218)) * 32 + m.r8(A(PY)) * 2;
  m.w16(a, m.r16(a) | m.r16(A(-30190) + m.r8(A(PX)) * 2));
}
/** LAB_0343 CODE+0x53A0 the view redraw's state: the auto-map mark (a member with skill 3), the dark flag A4-31201 (no light A4-31147 and either the
 * map's flag A4-22016 bit 7 or the cell's bit 5), A4-31200 = 0xFFFF when dark; the view drawing itself is UI */
export function darkView(m: Mem) {
  if (titleCount(m, 3) !== 0) automapMark(m);
  m.w8(A(-31201), 0);
  if (m.r8(A(-31147)) === 0) {
    if (m.r8(A(-22016)) >= 0x80) inc8(m, -31201);
    else if (m.r8(A(CELL)) & 0x20) inc8(m, -31201);
  }
  if (m.r8(A(-31201))) m.w16(A(-31200), 0xffff);
}
/** LAB_034B CODE+0x5436 the full redraw's state */
function redraw(m: Mem) {
  m.r16(A(-29752));
  if ((m.r8(A(-31056)) & 1) || m.r16(A(-29752)) !== 0) statusLine(m);
  darkView(m);
  if (m.r8(A(MODE)) === 1) panel(m, 1); else panel(m, 0);
}
/** CODE+0x171AC the end-of-script cleanup (sign off, redraws by A4-31056: bit 0 status, bit 2 the view and A4-30046, then A4-31056 = 0) */
export function cleanup(m: Mem) {
  m.w8(A(-21960), 0xff);
  if ((m.r8(A(-31056)) & 3) === 3) { m.r8(A(-31313)); m.r8(A(-31314)); }
  if (m.r8(A(-31056)) & 1) statusLine(m);
  if (m.r8(A(-31056)) & 4) { darkView(m); m.w8(A(-30046), 0); }
  m.w8(A(-31056), 0);
}

// ---- view cells, pages, borders --------------------------------------------------------------------------------------------------------------------------------------------------
/** LAB_0159 CODE+0x190C: four visual bytes from (x, y) in steps of (dx, dy) (byte arithmetic); x or y 0x10..0x12 / above 0xFC read the neighbour's page */
function viewRow(m: Mem, dst: number, x: number, y: number, dx: number, dy: number) {
  for (let i = 0; i < 4; i++) {
    const px = x & 0xff, py = y & 0xff;
    let page = -21946;
    if (px > 0x0f && px < 0x13) page = -20922; else if (px > 0xfc) page = -20666;
    if (py > 0x0f && py < 0x13) page = -21434; else if (py > 0xfc) page = -21178;
    m.w8(A(dst) + i, m.r8(A(page) + (py & 15) * 16 + (px & 15)));
    x = (x + dx) & 0xff; y = (y + dy) & 0xff;
  }
}
const FACE_TABLE: Record<number, number> = { 0x4e: -30278, 0x53: -30272, 0x45: -30266, 0x57: -30260 };
/** LAB_015F CODE+0x19D6 the view-cell refresh: three rows of four visual bytes (A4-21972 / -21968 / -21964) by the facing's six-byte table, then the
 * collision byte of the party's square (A4-21974) */
export function viewCells(m: Mem) {
  const t = FACE_TABLE[m.r8(A(FACE))];
  if (t === undefined) throw new Error('facing letter not N/E/S/W: the game reads an uninitialised pointer');
  const b = Array.from({ length: 6 }, (_, i) => m.r8(A(t) + i));
  const x = () => m.r8(A(PX)), y = () => m.r8(A(PY));
  viewRow(m, -21972, x(), y(), b[0], b[1]);
  viewRow(m, -21968, x() + b[2], y() + b[3], b[0], b[1]);
  viewRow(m, -21964, x() + b[4], y() + b[5], b[0], b[1]);
  m.w8(A(CELL), m.r8(A(-21690) + m.r8(A(PY)) * 16 + m.r8(A(PX))));
}
/** CODE+0x2546 the page cache: when the screen A4-31218 is not the cached one (A4-31206), the collision page (A4-21690) and the visual page (A4-21946)
 * from the resident map (pointer A4-4364, 512 bytes a screen: visual then collision) and the neighbours' visual pages by the attrib bytes
 * A4-22037 / -22035 / -22036 / -22034 (into A4-21434 / -21178 / -20922 / -20666). A missing resident map reads the file (not ported). */
export function loadPages(m: Mem) {
  const sc = m.r8(A(-31218));
  if (sc === m.r8(A(-31206))) return;
  const map = m.r32(A(-4364));
  if (map === 0) throw new Error('map not resident (the game reads it from disk: not ported)');
  m.w8(A(-31206), sc);
  const copy = (src: number, dst: number) => { for (let i = 0; i < 256; i++) m.w8(A(dst) + i, m.r8(src + i)); };
  copy(map + ((sc << 9) + 0x100 & 0xffff), -21690);
  copy(map + ((sc << 9) & 0xffff), -21946);
  copy(map + ((m.r8(A(-22037)) << 9) & 0xffff), -21434);
  copy(map + ((m.r8(A(-22035)) << 9) & 0xffff), -21178);
  copy(map + ((m.r8(A(-22036)) << 9) & 0xffff), -20922);
  copy(map + ((m.r8(A(-22034)) << 9) & 0xffff), -20666);
}
/** CODE+0x1D0A: a position byte at 0x10 / 0xFF crosses into the attrib neighbour (x: A4-22036 / -22034, y: A4-22037 / -22035); a real neighbour
 * masks the position and runs the map loader (host call `goto`), otherwise the view cells are refreshed */
export function mapCross(m: Mem, io: MlIo) {
  let n = 0xff;
  if (m.r8(A(PX)) === 0x10) n = m.r8(A(-22036));
  else if (m.r8(A(PX)) === 0xff) n = m.r8(A(-22034));
  else if (m.r8(A(PY)) === 0x10) n = m.r8(A(-22037));
  else if (m.r8(A(PY)) === 0xff) n = m.r8(A(-22035));
  if (n !== 0xff) {
    m.w8(A(PX), m.r8(A(PX)) & 15); m.w8(A(PY), m.r8(A(PY)) & 15);
    call(io, 'goto', [n, m.r8(A(PX)), m.r8(A(PY))]);
  } else viewCells(m);
}

// ---- passability and the step ------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * CODE+0x9424 can the party step ahead: 0xFFFF = yes. The collision byte's wall bit for the facing (A4-21974 & mask A4-21976 & 0x55) clear: yes.
 * Indoors a set bit blocks with the wall code of the party's visual byte for the facing (A4-21972 >> shift, 3 counts as 1) as the message number.
 * Overland the bit only means special terrain: the bytes A4-21972[1] (ahead) then [0] (here) are classed (CODE+0x9524); class 1 needs two
 * members with skill 11 and class 3 two with skill 13 (else 5), class 4 on a screen whose A4-30304 is 10 needs walk on water A4-31143 (else 6);
 * any other class passes.
 */
export function passability(m: Mem, o: MlOpts = {}): number {
  let r = 0xffff;
  if (!(m.r8(A(CELL)) & m.r8(A(-21976)) & 0x55)) return r;
  if (m.r8(A(OUTDOOR)) === 0) {
    r = (m.r8(A(-21972)) >> m.r8(A(-21975))) & 3;
    return r === 3 ? 1 : r;
  }
  let k = 2, c = 0;
  do {
    k--;
    const t = terrainClass(m, m.r8(A(-21972) + k));
    if (t === 1) c = titleCount(m, 11);
    if (t === 3) c = titleCount(m, 13);
    if (t === 1 || t === 3) { k = 0; if (s16(c) < (o.noSkillGate ? 0 : 2)) r = 5; }
    if (t === 4 && m.r8(A(-30304)) === 10) { k = 0; if (m.r8(A(-31143)) === 0) r = 6; }
  } while (k !== 0);
  return r;
}
/** LAB_02C1 CODE+0x4672 per-step counters: the indoor (A4-31135) or overland (A4-31136) counter -1 while not 0; with walk on water, levitate, the
 * guard (A4-31143 / -31144 / -31142) or that counter running, the options panel gives way to the protection panel */
function stepCounters(m: Mem) {
  let f = m.r8(A(-31143)) | m.r8(A(-31144)) | m.r8(A(-31142));
  const p = m.r8(A(OUTDOOR)) ? -31136 : -31135;
  if (!f) f |= m.r8(A(p));
  if (m.r8(A(p))) m.w8(A(p), m.r8(A(p)) - 1);
  if (m.r8(A(MODE)) === 0 && f) panel(m, 1);
}
/** LAB_0357 CODE+0x5636 the facing mask / shift bytes from the letter */
export function faceMasks(m: Mem) {
  const f = m.r8(A(FACE));
  const t = f === 0x4e ? [0xc0, 6] : f === 0x45 ? [0x30, 4] : f === 0x53 ? [0x0c, 2] : f === 0x57 ? [0x03, 0] : null;
  if (t) { m.w8(A(-21976), t[0]); m.w8(A(-21975), t[1]); }
}
/** LAB_035C: the step for the facing letter (E +x, N +y, S -y, W -x) */
function delta(m: Mem): [number, number] {
  const f = m.r8(A(FACE));
  if (f === 0x45) return [1, 0];
  if (f === 0x4e) return [0, 1];
  if (f === 0x53) return [0, 0xff];
  if (f === 0x57) return [0xff, 0];
  throw new Error('facing letter not N/E/S/W');
}
/** LAB_03DC CODE+0x63EE: a step empties the found-item buffer (gold A4-16144, gems -16146, the three items) */
export function clearFound(m: Mem) {
  m.w32(A(-16144), 0); m.w16(A(-16146), 0);
  for (let i = 0; i < 3; i++) { m.w8(A(-16150) + i, 0); m.w8(A(-16153) + i, 0); m.w8(A(-16156) + i, 0); }
}
/** LAB_0380 CODE+0x5918: the blocked message (pointer A4-29750[r]), A4-31205 = 1, sound 1 */
function blocked(m: Mem, io: MlIo, r: number) {
  m.r32(A(-29750) + 4 * s16(r));
  m.w8(A(-31205), 1);
  call(io, 'sound', [1]);
}
function moved(m: Mem, io: MlIo) {
  m.w16(A(-20302), 1); m.w8(A(-30653), 0); clearFound(m); call(io, 'sound', [0]);
}
/** LAB_0363 CODE+0x56FC step forward; returns the blocking message number or 0xFFFF */
export function stepForward(m: Mem, io: MlIo, o: MlOpts = {}): number {
  const r = passability(m, o);
  if (r !== 0xffff) { blocked(m, io, r); return r; }
  stepCounters(m);
  const [dx, dy] = delta(m);
  m.w8(A(PX), m.r8(A(PX)) + dx); m.w8(A(PY), m.r8(A(PY)) + dy);
  mapCross(m, io);
  m.w8(A(-31204), 1);
  moved(m, io);
  return r;
}
const OPPOSITE: Record<number, number> = { 0x4e: 0x53, 0x53: 0x4e, 0x45: 0x57, 0x57: 0x45 };
/** LAB_0367 CODE+0x5762 step back: the test runs on the reversed facing (whose view cells stay in A4-21972.. when the way back is blocked); no message */
export function stepBack(m: Mem, io: MlIo, o: MlOpts = {}): number {
  stepCounters(m);
  const save = m.r8(A(FACE));
  for (const f of [0x4e, 0x53, 0x45, 0x57]) if (m.r8(A(FACE)) === f) { m.w8(A(FACE), OPPOSITE[f]); break; }
  faceMasks(m);
  const [dx, dy] = delta(m);
  mapCross(m, io);
  const r = passability(m, o);
  m.w8(A(FACE), save);
  faceMasks(m);
  if (r === 0xffff) {
    m.w8(A(PX), m.r8(A(PX)) + dx); m.w8(A(PY), m.r8(A(PY)) + dy);
    m.w8(A(-31204), 2);
    mapCross(m, io);
    m.w8(A(-31204), m.r8(A(-31204)) - 1);
    moved(m, io);
  }
  return r;
}
/** LAB_0370 CODE+0x5838 turn: 0xF1 right (N E S W N), 0xF0 left; the masks, sound 0, the view cells (or a border), A4-31204 = 1 */
export function turn(m: Mem, io: MlIo, k: number) {
  if (k === 0xf1) {
    const f = m.r8(A(FACE));
    m.w8(A(FACE), f === 0x4e ? 0x45 : m.r8(A(FACE)) === 0x45 ? 0x53 : m.r8(A(FACE)) === 0x53 ? 0x57 : 0x4e);
  }
  if (k === 0xf0) {
    const f = m.r8(A(FACE));
    m.w8(A(FACE), f === 0x4e ? 0x57 : m.r8(A(FACE)) === 0x45 ? 0x4e : m.r8(A(FACE)) === 0x53 ? 0x45 : 0x53);
  }
  faceMasks(m);
  call(io, 'sound', [0]);
  mapCross(m, io);
  m.w8(A(-31204), 1);
}

// ---- rest ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x67E6 every member's AC (+0x24) = stat_bonus(speed +0x13) (0 when >= 0xF0) + base AC (+0x1F), capped at 255 */
export function acRecalc(m: Mem) {
  for (let i = 0; i < party(m); i++) {
    const ch = charPtr(m, i);
    let b = statBonus(m, m.r8(ch + 19)) & 0xff;
    if (b >= 0xf0) b = 0;
    const sum = b + m.r8(ch + 31);
    m.w8(ch + 36, sum > 0xff ? 0xff : sum <= 0 ? 0 : sum);
  }
}
/** CODE+0x19AD6: the party pays its hirelings (the sum of their +0x66 longs) from the pool (CODE+0x6ACE, rules6 `payPool`) */
export function payHirelings(m: Mem): number {
  let sum = 0;
  for (let i = 0; i < party(m); i++) if (slotOf(m, i) >= 24) sum = (sum + m.r32(charPtr(m, i) + 102)) >>> 0;
  return payPool(m, 'gold', sum);
}
const battleArgs = (m: Mem) => [...Array.from({ length: 11 }, (_, k) => m.r8(A(-4574) + k)), m.r8(A(-30654)), m.r8(A(-31083))];
function clearSlots(m: Mem) { for (let s = 0; s < 11; s++) m.w8(A(-4574) + s, 0); }
/** CODE+0x19D64 the ambush: off an event square, without the guard (A4-31142) and unless A4-31084 was set (it is cleared), rand(1,50) == 2 puts every
 * living member to sleep (condition bit 4) and starts a battle the monsters surprise (A4-31083 = 3) */
export function restAmbush(m: Mem, io: MlIo): boolean {
  const save = m.r8(A(-31084));
  m.w8(A(-31084), 0);
  if (m.r8(A(CELL)) >= 0x80 || m.r8(A(-31142)) || save) return false;
  if (s16(randRange(m, 1, 50)) !== 2) return false;
  for (let i = 0; i < party(m); i++) { const ch = charPtr(m, i); if (m.r8(ch + 38) < 0x80) m.w8(ch + 38, m.r8(ch + 38) | 0x10); }
  m.w8(A(-31083), 3); m.w8(A(-30654), 0); clearSlots(m);
  call(io, 'battle', battleArgs(m));
  return true;
}
/** CODE+0x19B28 the rest itself: rules.ts `rest` (harness 5.5) with what that unit stubbed: the AC recalculation and advance_time(0x55) after the
 * party, and the map loader (screen 0, its entry square) when the roll returns the party to the present era */
export function restParty(m: Mem, io: MlIo, o: MlOpts = {}) {
  restCore(m, { afterParty: () => { acRecalc(m); if (!o.restNoClock) advanceTime(m, 0x55); }, onReturn: () => call(io, 'goto', [0, 0xff, 0xff]) });
}
/** CODE+0x19E20 the rest command (R): returns what happened */
export function restCommand(m: Mem, io: MlIo, o: MlOpts = {}): 'refused' | 'no' | 'unpaid' | 'ambush' | 'rested' {
  m.w8(A(-31056), 1);
  if (m.r8(A(CELL)) & 8) return 'refused';
  let k: number;
  do { m.r8(A(OUTDOOR)); k = toupper(key(io)); } while (k !== 0x59 && k !== 0x4e);
  if (k === 0x4e) { statusLine(m); m.w8(A(-31056), 0); return 'no'; }
  if (!payHirelings(m)) return 'unpaid';
  if (restAmbush(m, io)) return 'ambush';
  restParty(m, io, o);
  return 'rested';
}

// ---- search, the chest screen, the hand-over -----------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1AB0C item i of the found buffer to the first member with a free pack slot (id +0x3A, charges +0x40 from A4-16150, flags +0x46 from
 * A4-16153); nobody with room: A4-23250 + 1 and A4-31052 = 0xFF (the item waits) */
function giveItem(m: Mem, i: number) {
  const id = m.r8(A(-16156) + i), fl = m.r8(A(-16153) + i), chg = m.r8(A(-16150) + i);
  if (id === 0) return;
  for (let j = 0; j < party(m); j++) {
    const ch = charPtr(m, j);
    for (let k = 0; k < 6; k++) {
      if (m.r8(ch + 58 + k) !== 0) continue;
      m.w8(ch + 58 + k, id); m.w8(ch + 64 + k, chg); m.w8(ch + 70 + k, fl);
      m.w8(A(-16156) + i, 0); m.w8(A(-16150) + i, 0); m.w8(A(-16153) + i, 0);
      return;
    }
  }
  m.r8(A(-23250)); inc8(m, -23250);
  m.w8(A(-31052), 0xff);
}
/** CODE+0x1AC94 the hand-over: the found gold divided among the real members (roster < 24; unsigned), the gems among everybody (16-bit), then the
 * three items (sound 9 after each, stopping when one did not fit) */
export function handOver(m: Mem, io: MlIo) {
  let n = 0;
  for (let i = 0; i < party(m); i++) if (slotOf(m, i) < 24) n++;
  if (n === 0 || party(m) === 0) throw new Error('division by zero in the game (no real member)');
  const gold = Math.floor(m.r32(A(-16144)) / n) >>> 0;
  const gems = Math.floor(m.r16(A(-16146)) / party(m)) & 0xffff;
  m.w32(A(-16144), 0); m.w16(A(-16146), 0);
  m.w8(A(-23250), 0);
  for (let i = 0; i < party(m); i++) {
    const ch = charPtr(m, i);
    m.w16(ch + 92, m.r16(ch + 92) + gems);
    if (slotOf(m, i) < 24) m.w32(ch + 102, (m.r32(ch + 102) + gold) >>> 0);
  }
  call(io, 'sound', [9]);
  for (let i = 0; i < 3; i++) {
    giveItem(m, i);
    call(io, 'sound', [9]);
    if (m.r8(A(-23250))) break;
  }
}
/** CODE+0x1AE2E the member picker: a digit for a member able to act (condition & 0xF0 clear), or Esc (0x1B); returns the slot or 0x1B. It patches the
 * prompt's digit (the string the pointer A4-26882 names, in the code hunk: UI) */
function picker(m: Mem, io: MlIo): number {
  const p = m.r32(A(-26882));
  if (p >= DATA_LO && p < DATA_HI) m.w8(p + 18, party(m) + 0x30);
  io.ui?.('chest-pick', { prompt: p });
  for (;;) {
    let k = key(io) & 0xff;
    if (k === 0x1b) return k;
    k = (k - 0x31) & 0xffff;
    if (s16(k) >= party(m)) continue;
    if ((m.r8(charPtr(m, s16(k)) + 38) & 0xf0) === 0) return k;
  }
}
/** CODE+0x1A9A6 the trap's kind: rand(1,100) mod 4 (its text by the area's danger index, A4-27060), sound 0, 1, 0 */
const trapSound = (io: MlIo) => { call(io, 'sound', [0]); call(io, 'sound', [1]); call(io, 'sound', [0]); };   // LAB_115F CODE+0x1A984
function trapKind(m: Mem, io: MlIo): number {
  const kind = (randRange(m, 1, 100) & 0xff) % 4;
  const t = A(-27060) + trapIndex(m) * 32 + kind * 8;
  m.r32(t); m.r32(t + 4);
  trapSound(io);
  return kind;
}
/** CODE+0x1AA70 a sprung trap: the kind (the chest's own level only decides that there is one), the animation (UI), rules5 `trapEffect` */
export function springTrap(m: Mem, io: MlIo, slot: number) {
  const kind = trapKind(m, io);
  trapSound(io);   // CODE+0x1A90E opens with the same three sounds and a timed wait (UI) before rules5 `trapEffect`'s hits
  trapEffect(m, kind, slot);
}
function roll(m: Mem, io: MlIo, eff: number, pick: number) {
  const skill = m.r8(charPtr(m, s16(pick)) + 30);
  const d = randRange(m, 1, 100) & 0xff;
  if ((d > 0x60 || d > skill) && (eff & 0xff) !== 0) springTrap(m, io, s16(pick));
}
/** CODE+0x1AEC2 open (key 1): with a trap level other than 0xFF a member is picked and rolls (rand(1,100) <= 0x60 and <= thief byte +0x1E), a failed
 * roll on a trapped chest springs it; then, when someone can act, the hand-over and one key */
export function openChest(m: Mem, io: MlIo, eff: number): number {
  if ((eff & 0xff) !== 0xff) {
    const pick = picker(m, io);
    if (pick === 0x1b) { statusLine(m); return 0; }
    roll(m, io, eff, pick);
  }
  if (partyAble(m)) { handOver(m, io); m.w8(A(-29148), 0xfd); io.ui?.('chest-open', {}); key(io); }
  return 1;
}
/** CODE+0x1AF6E disarm (key 2): always picks and rolls, then opens as `openChest(0xFF)` */
export function disarmChest(m: Mem, io: MlIo, eff: number): number {
  const pick = picker(m, io);
  if (pick === 0x1b) { statusLine(m); return 0; }
  roll(m, io, eff, pick);
  openChest(m, io, 0xff);
  return 1;
}
/** CODE+0x1AFE8 detect (key 3): text only (magic items in the chest; trapped or not) */
function detectChest(m: Mem, io: MlIo, eff: number): number {
  let c = 0;
  for (let i = 0; i < 3; i++) if (m.r8(A(-16153) + i) !== 0 || m.r8(A(-16150) + i) !== 0) c++;
  m.r32(A(c ? -26900 : -26896));
  m.r32(A(eff & 0xff ? -26900 : -26896));
  io.ui?.('chest-detect', { magic: c > 0, trapped: (eff & 0xff) !== 0 });
  return 0;
}
/** CODE+0x1B0B6 the chest picture by the area type A4-31203 (0..6; above, the game returns an uninitialised local) */
export function chestPicture(m: Mem): number {
  const t = m.r8(A(-31203));
  if (t >= 7) throw new Error('chest picture of area type >= 7 is undefined in the game');
  return [0x46, 0x48, 0x47, 0x49, 0x4a, 0x47, 0x4a][t];
}
/** the chest's trap level (CODE+0x1B1C2..0x1B296): richness n = the non-zero high three bytes of the gold, the two bytes of the gems (at least 1), +1 when an
 * item's plus count is above 1, + the highest plus count / 4, at most 8; a level below 4 becomes rand(1,100) when that is 30 or more, else 0 */
function trapLevel(m: Mem, o: MlOpts): { level: number; rich: number } {
  let n = 0;
  const gold = m.r32(A(-16144));
  for (const b of [gold >>> 24, (gold >>> 16) & 0xff, (gold >>> 8) & 0xff]) if (b) n++;
  const gems = m.r16(A(-16146));
  if (gems >> 8) n++;
  if (gems & 0xff) n++;
  if (n === 0) n = 1;
  let hi = 0;
  for (let i = 0; i < 3; i++) { const v = m.r8(A(-16153) + i) & 0x3f; if (v > hi) hi = v; }
  if (hi > 1) n++;
  n = (n + (hi >> 2)) & 0xff;
  if (n > 8) n = 8;
  let level = n;
  if (level < 4 && !o.plainChest) { const r = randRange(m, 1, 100) & 0xff; level = r >= 30 ? r : 0; }
  return { level, rich: (n - 1) & 0xff };
}
/** CODE+0x1B19C the chest screen (A4-31052 = 0) or the found-item hand-over (A4-31052 != 0: an item id other than 0xFF goes into slot 0 first) */
export function chestScreen(m: Mem, io: MlIo, o: MlOpts = {}): void {
  m.w8(A(-31204), 0);
  if (m.r8(A(-31052)) !== 0) {
    if (m.r8(A(-31052)) !== 0xff) { m.w8(A(-16156), m.r8(A(-31052))); m.w8(A(-16150), 0); m.w8(A(-16153), 0); }
    m.w8(A(-31052), 0);
    handOver(m, io);
    m.w8(A(-31056), 3);
    cleanup(m);
    return;
  }
  const { level, rich } = trapLevel(m, o);
  m.r8(A(-31308));
  const pic = chestPicture(m);
  call(io, 'pic', [pic]);
  statusLine(m);
  m.r8(A(-31312));
  m.w8(A(-31204), 1);
  const text = m.r32(A(-27220) + trapIndex(m) * 32 + rich * 4);
  const options = Array.from({ length: 4 }, (_, i) => m.r32(A(-26878) + 4 * i));
  call(io, 'sound', [5]);
  m.w32(A(-24984), m.r32(A(-31302)));
  let r = 0;
  do {
    io.ui?.('chest', { pic, text, options, level });
    const k = key(io);
    if (k === 0x31) r = openChest(m, io, level);
    else if (k === 0x32) r = disarmChest(m, io, level);
    else if (k === 0x33) r = detectChest(m, io, level);
    else if (k === 0x34) r = 1;
  } while (r === 0);
  m.w32(A(-24984), WINPTR);
  m.w8(A(-31056), 7);
  cleanup(m);
}
/** LAB_02D3 CODE+0x4800 search (S): nothing (A4-31205 = 1) unless the found buffer holds an item, gold or gems; else the chest screen */
export function searchCommand(m: Mem, io: MlIo, o: MlOpts = {}): boolean {
  let i = 0;
  while (i < 3 && m.r8(A(-16156) + i) === 0) i++;
  if (i === 3 && m.r32(A(-16144)) !== 0) i--;
  if (i === 3 && m.r16(A(-16146)) !== 0) i--;
  if (i === 3) { m.w8(A(-31205), 1); return false; }
  chestScreen(m, io, o);
  return true;
}

// ---- the main loop -------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x69DC advance_time (rules4, harness 13.7) with what that unit left out: a one-tick step on a dark square that burns a unit of light shows the
 * protection panel */
export function tick(m: Mem, ticks: number) {
  const lit = ticks === 1 && (m.r8(A(CELL)) & 0x20) !== 0 && m.r8(A(-31147)) !== 0;
  advanceTime(m, ticks);
  if (lit) panel(m, 1);
}
/** LAB_0352 CODE+0x54B6 after a rest: the full redraw with A4-29752 = 0, then A4-29752 + 1 */
function afterRest(m: Mem) { m.w16(A(-29752), 0); redraw(m); m.w16(A(-29752), m.r16(A(-29752)) + 1); }

/** what the dispatch does after the rest command returns (CODE+0x1420..0x142A): the redraw, the events re-armed, A4-31205 = 1 */
export function restTail(m: Mem) { afterRest(m); m.w8(A(-31058), 1); m.w8(A(-31205), 1); }
/** the dispatch CODE+0x1482 (the key after toupper) */
export function dispatch(m: Mem, io: MlIo, f: MlFrame, k: number, o: MlOpts = {}) {
  switch (k) {
    case 0x11: {   // quit prompt (the remake never sends it)
      let c: number;
      do { c = toupper(key(io) & 0xff); if (c === 0x1b) c = 0x4e; } while (c !== 0x59 && c !== 0x4e);
      if (c === 0x59) f.quit = true;
      statusLine(m); m.w8(A(-31205), 0);
      return;
    }
    case 0x42: call(io, 'bash'); return;
    case 0x43: statusIfFlag(m); call(io, 'controls'); return;
    case 0x44: call(io, 'dismiss'); return;
    case 0x45: statusIfFlag(m); call(io, 'exchange'); return;
    case 0x4d: statusIfFlag(m); call(io, 'mkey'); return;
    case 0x4f: if (m.r8(A(MODE)) === 1) panel(m, 0); return;
    case 0x50: if (m.r8(A(MODE)) === 0) panel(m, 1); return;
    case 0x51: statusIfFlag(m); call(io, 'view', [k]); return;
    case 0x52: call(io, 'rest'); restTail(m); return;
    case 0x53: call(io, 'search'); return;
    case 0x55: call(io, 'unlock'); return;
    case 0xf0: case 0xf1: statusIfFlag(m); turn(m, io, k); m.w8(A(-31058), 1); return;
    case 0xf2: case 0xf3:
      if (k === 0xf2) stepForward(m, io, o); else stepBack(m, io, o);
      tick(m, 1);
      return;
    default:
      statusIfFlag(m);
      if (s16(k) >= 0x31 && s16(k) <= party(m) + 0x30) call(io, 'view', [k]);
  }
}
/** LAB_010F..LAB_012C: one turn of the loop: the key (none when nobody can act), the cleanup of a script's redraw flags, the command, then a move
 * re-arms the events (A4-31058) */
export function command(m: Mem, io: MlIo, f: MlFrame, o: MlOpts = {}) {
  m.w8(A(-31210), 0); m.w16(A(-20302), 0);
  if (partyAble(m)) {
    m.w8(A(-31204), 0);
    let k: number;
    do { m.r8(A(OUTDOOR)); k = key(io); } while (k === 0);
    k = toupper(k);
    f.key = k;
    if (m.r8(A(-31056))) cleanup(m);
    dispatch(m, io, f, k, o);
  }
  commandEnd(m);
}
/** LAB_012B CODE+0x14F2: after a command, a moved party (A4-20302) that can act re-arms its square's events */
export function commandEnd(m: Mem) {
  if (partyAble(m) && m.r16(A(-20302)) !== 0) { m.w8(A(-31058), 1); statusIfFlag(m); }
}
/**
 * LAB_00FB..LAB_010D the loop's head before the next key: the party-dead test (`gameover`), the redraw's state, then (unless the last key was C, M, O,
 * P or Q) off an event square the wandering roll `rand(1, A4-22033)` (the attrib record's byte +0x09) == 1, void after a move (A4-20302) or a won /
 * avoided fight (A4-30653); on the overland of a screen whose A4-30304 is 10 it only counts on water (terrain class 4) and brings 6 - r monsters of
 * id 0xE1 + r, r = rand(1,5); otherwise a random encounter (the slots cleared): host call `battle`, then `loopTail`. Without an encounter, on the
 * overland of another screen, water with nobody of skill 12 sweeps the party away 9 times in 60 (rand(1,60) < 10): a key, then the attrib entry square.
 * Returns 'battle' when the host must fight before `loopTail` (the engine), else runs `loopTail` itself.
 */
export function loopHead(m: Mem, io: MlIo, f: MlFrame, o: MlOpts = {}): 'battle' | 'done' | 'tail' {
  if (!partyAble(m)) call(io, 'gameover');
  if (m.r8(A(-31204)) && !m.r8(A(-31056))) {
    darkView(m);
    m.w8(A(-30046), 0);
    if (m.r8(A(MODE)) === 1) m.w8(A(-30155), 0);
    m.r8(A(FACE));
  }
  const k = f.key & 0xffff;
  if (k === 0x43 || k === 0x4d || k === 0x4f || k === 0x50 || k === 0x51) return 'done';
  if (m.r8(A(CELL)) < 0x80) {
    let r = randRange(m, 1, m.r8(A(-22033))) & 0xff;
    if (!o.rollWhileMoving && (m.r16(A(-20302)) !== 0 || m.r8(A(-30653)) !== 0)) r = 0;
    let water = 0;
    if (r === 1) {
      if (m.r8(A(OUTDOOR)) === 1 && m.r8(A(-30304)) === 10) {
        if (terrainClass(m, visualAt(m)) === 4) { water = randRange(m, 1, 5) & 0xff; r = 2; } else r = 0;
      }
    } else r = 0;
    if (r) {
      clearSlots(m); m.w8(A(-30654), 0); m.w8(A(-31083), 0);
      if (r === 2) { const n = (6 - water) & 0xff, id = (water + 0xe1) & 0xff; for (let s = 0; s < n; s++) m.w8(A(-4574) + s, id); }
      call(io, 'battle', battleArgs(m));
      return 'battle';
    }
    if (!o.noHazard && m.r8(A(OUTDOOR)) === 1 && m.r8(A(-30304)) !== 10 && terrainClass(m, visualAt(m)) === 4) {
      f.key = titleCount(m, 12);
      if (f.key === 0 && s16(randRange(m, 1, 60)) < 10) {
        io.ui?.('hazard', {});
        while (key(io) === 0);
        m.w8(A(PX), m.r8(A(-22028)) & 15); m.w8(A(PY), m.r8(A(-22028)) >> 4);
        mapCross(m, io);
        redraw(m);
      }
    }
  }
  if (o.hostTail) return 'tail';
  loopTail(m, io);
  return 'done';
}
/** LAB_010D..LAB_010F: while the party's square has its event bit and A4-31058 is set, clear it and run the events (host call `events`); then a found
 * item marked 0xFE (the temple's gift) becomes 0xFF and the search runs (host call `search`) */
export function loopTail(m: Mem, io: MlIo) {
  while (m.r8(A(CELL)) >= 0x80 && m.r8(A(-31058)) !== 0) { m.w8(A(-31058), 0); call(io, 'events'); }
  if (m.r8(A(-31052)) === 0xfe) { m.w8(A(-31052), 0xff); call(io, 'search'); }
}
/** the main loop from its key read (as the harness ran it): turns until the host's `key()` throws */
export function mainLoop(m: Mem, io: MlIo, o: MlOpts = {}) {
  const f: MlFrame = { key: 0, quit: false };
  for (;;) {
    command(m, io, f, o);
    if (f.quit) return;
    if (loopHead(m, io, f, o) === 'battle') loopTail(m, io);
  }
}

// ---- the map loader's area bytes (code: the engine's screen load stands in for CODE+0x1B2A) -----------------------------------------------------------------------------------------
/** LAB_0155 CODE+0x18AE (code): a screen's area type from the executable's seven ranges (low bounds A4-30292, high bounds A4-30285, types A4-30299), 7 when none
 * matches; the map loader stores it in A4-31203 and makes the screen overland (A4-31202 = 1) for types 3, 4 and 6 */
export function areaType(m: Mem, screen: number): number {
  let t = 7;
  for (let i = 0; i < 7 && t === 7; i++) if (screen >= m.r8(A(-30292) + i) && screen <= m.r8(A(-30285) + i)) t = m.r8(A(-30299) + i);
  return t;
}
/** CODE+0x163C (code): the overland graphics set A4-30304 = the attrib record's byte +4 low nibble (A4-22038), for screens 41..44 the byte A4-30303[screen - 41] */
export function terrainSet(m: Mem, screen: number): number {
  return screen >= 0x29 && screen <= 0x2c ? m.r8(A(-30303) + screen - 0x29) : m.r8(A(-22038)) & 15;
}
