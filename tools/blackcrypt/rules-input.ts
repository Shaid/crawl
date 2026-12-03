/**
 * Black Crypt (Amiga) input: the game's own region tables, hit test and event dispatcher, as pure functions.
 *
 * Evidence (docs/blackcrypt/amiga/game-rules.md section 17):
 *  - The dispatcher is S_1 +0xD6D8. Its event source is the input library's GetEvent at S_1 +0x1FD06 (the older notes
 *    say +0x1FD5E, which is the ABSOLUTE address minus 0x80000: S_1 file offset = absolute - 0x80058).
 *  - Clicks become events in the library's vblank handler (S_1 +0x1F008): the mouse position is tested against the
 *    "region list" (10-byte records x1, y1, x2, y2+1, id, button mask), first match wins; left press = event 2 with the
 *    region id, right press = event 4; a press outside every region of the right button = event 0x80.
 *  - HARNESS: oracle_input (musashi) runs +0xD6D8 and the handlers it descends into with every other routine logged
 *    and skipped; vectors_input.json.gz; rules-input.test.ts compares the leaf-call sequence and the written bytes.
 *
 * The region RECTANGLES live in the game's data (S_2 image); `readRegionLists` reads them from the user's own copy,
 * nothing is embedded here.
 */

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const sb = (v: number) => (v << 24) >> 24;
const sw = (v: number) => (v << 16) >> 16;

/** A4 = S_2 + 0x7FFE. */
export const A4_IN_S2 = 0x7ffe;
/** The next pointers inside the S_2 region records are 0x80 below the S_2 load address (same quirk as the AI script table). */
export const S2_PTR_BASE = 0xa8b70;

export interface RegionRect { x: number; y: number; w: number; h: number; id: number; mask: number; /** A4 offset of the record */ a4: number; /** per-frame hotspot slot 0..2 (the draw handlers rewrite it every frame) */ slot?: 0 | 1 | 2 }
/** Slot records: A4-0x77B0 (id byte at -0x77A8), A4-0x77A2, A4-0x7794. Reset to id 0xFF, x = y = 0 every frame (S_1 +0x2CF4). */
export const HOTSPOT_SLOTS = [-0x77b0, -0x77a2, -0x7794] as const;

/** Heads of the per-screen-mode lists (A4 offsets), chosen by S_1 +0x3632 / +0x366C and the handlers that switch screens. */
export const LIST_HEAD = { mode1: -0x7652, mode2: -0x74bc, mode3: -0x72c4, mode4: -0x7200, pickA: -0x720e, pickB: -0x71ac } as const;
/** Mode 1 ends in a record (A4-0x74CA, id 0x4E) whose next pointer (A4-0x74C0) is retargeted by region 8 / 9: the arrow panel or the options panel. */
export const MODE1_TAIL_NEXT = -0x74c0;
export const MODE1_ARROWS = -0x76b4;
export const MODE1_OPTIONS = -0x76de;

function walk(s2: Uint8Array, head: number, patch?: { at: number; next: number }): RegionRect[] {
  const out: RegionRect[] = []; const seen = new Set<number>();
  let a4 = head;
  while (!seen.has(a4)) {
    seen.add(a4);
    const o = A4_IN_S2 + a4;
    const idm = u16(s2, o + 8);
    const r: RegionRect = { x: u16(s2, o), y: u16(s2, o + 2), w: u16(s2, o + 4), h: u16(s2, o + 6), id: idm >> 8, mask: idm & 0xff, a4 };
    const si = HOTSPOT_SLOTS.indexOf(a4 as never); if (si >= 0) r.slot = si as 0 | 1 | 2;
    out.push(r);
    const nx = u32(s2, o + 10);
    if (patch && a4 + 10 === patch.at) { a4 = patch.next; continue; }
    if (nx === 0) break;
    a4 = nx - S2_PTR_BASE - A4_IN_S2;
  }
  return out;
}

export interface RegionLists { mode1: RegionRect[]; mode1Options: RegionRect[]; mode2: RegionRect[]; mode3: RegionRect[]; mode4: RegionRect[]; pickA: RegionRect[]; pickB: RegionRect[] }
/** Read every region list from the S_2 image (build/cache/blackcrypt/bcdft_s2_data.bin). */
export function readRegionLists(s2: Uint8Array): RegionLists {
  return {
    mode1: walk(s2, LIST_HEAD.mode1),
    mode1Options: walk(s2, LIST_HEAD.mode1, { at: MODE1_TAIL_NEXT, next: MODE1_OPTIONS }),
    mode2: walk(s2, LIST_HEAD.mode2), mode3: walk(s2, LIST_HEAD.mode3), mode4: walk(s2, LIST_HEAD.mode4),
    pickA: walk(s2, LIST_HEAD.pickA), pickB: walk(s2, LIST_HEAD.pickB),
  };
}

/** One per-frame hotspot written by a draw handler (S_1 +0x2xxx): the slot it overwrites and its new rectangle + id. */
export interface Hotspot { slot: 0 | 1 | 2; x: number; y: number; w: number; h: number; id: number }
/** The three slots are reset to `{x:0,y:0,id:0xFF}` (width and height keep the last values) at the start of every frame, then the draw handlers fill some. */
export function applyHotspots(list: RegionRect[], hot: Hotspot[]): RegionRect[] {
  const out = list.map(r => ({ ...r }));
  for (const r of out) if (r.slot !== undefined) { r.x = 0; r.y = 0; r.id = 0xff; }
  for (const h of hot) { const r = out.find(q => q.slot === h.slot); if (r) { r.x = h.x; r.y = h.y; r.w = h.w; r.h = h.h; r.id = h.id; } }
  return out;
}

/**
 * The library's hit test (S_1 +0x1F028 / +0x1F094): first record, in list order, whose button mask has the button's bit and whose
 * rectangle holds the point: x1 <= x <= x1+w-1 and y1 <= y < y1+h. Returns the region id, or null (no region).
 */
export function pickRegion(list: RegionRect[], x: number, y: number, button: 'left' | 'right'): number | null {
  const bit = button === 'left' ? 0x20 : 0x80;
  for (const r of list) {
    if (!(r.mask & bit)) continue;
    if (x < r.x || y < r.y || x > r.x + r.w - 1 || y >= r.y + r.h) continue;
    return sb(r.id);                       // the library sign-extends the id byte (0xFF -> -1 = 0xFFFF as a word)
  }
  return null;
}
/** The library event a press becomes: [code, id]. 2 / 4 = left / right press on region `id`; 0x20 / 0x80 = left / right press on nothing. */
export function pressEvent(list: RegionRect[], x: number, y: number, button: 'left' | 'right'): InputEvent {
  const id = pickRegion(list, x, y, button);
  const code = button === 'left' ? (id === null ? 0x20 : 2) : (id === null ? 0x80 : 4);
  return { code, id: id ?? 0, x, y };
}

/** Which list the screen mode uses (mode 1 depends on the options panel, A4+0x1E72). Modes 0 and 5+ have none; mode 10 uses the pick lists of its own loops. */
export function listFor(l: RegionLists, mode: number, options: boolean): RegionRect[] | null {
  switch (mode) { case 1: return options ? l.mode1Options : l.mode1; case 2: return l.mode2; case 3: return l.mode3; case 4: return l.mode4; default: return null; }
}

// ---------------------------------------------------------------------------------------------------------------------
// The dispatcher
// ---------------------------------------------------------------------------------------------------------------------

export interface InputEvent { code: number; id: number; x: number; y: number }
/** A call the dispatcher makes to a routine outside the input code. off = S_1 file offset; w = stack words (first = last pushed); d0/d1 = register arguments. */
export interface Leaf { off: number; w?: number[]; d0?: number; d1?: number }

export interface InputState {
  mode: number;          // A4+0x174A screen mode
  held: number;          // A4+0x1756 hold counter
  options: number;       // A4+0x1E72 options panel shown (mode 1)
  modal: number;         // A4+0x1A26 (byte) modal dialog code
  cur: number;           // A4+0x1A16 current character
  sel: number;           // A4+0x1A14 spell-book character
  cursor: number;        // A4+0x1A22 object on the mouse cursor
  ready: number;         // A4+0x1A18
  busy: number;          // A4+0x1A1A
  prev: number;          // A4+0x1EBA previous screen mode
  active: number;        // A4+0x1A24 active character
  pos: number[];         // A4+0x19F8 words: per-character screen slot used by the highlight routine
  a1e2a: number;         // A4+0x1E2A
  order: number[];       // A4+0x1E74.. party order (screen slot -> character)
  hp: number[];          // character +0x4E, slot 0..3
  keys: number[];        // the six configured raw keycodes (config block +0x58..+0x5D: back, forward, left, right, turn left, turn right)
  head: number; tail: number; ring: number[]; ringArg: number[];   // key ring A4+0x1E80/0x1E82, 0x1EBC, 0x1EC6
  poll: number;          // result of the key-gate timer poll (leaf 0x1F472): non-zero while timer 1 runs
  exit: number;          // A4+0x1E88 (non-zero ends the loop)
  id: number;            // A4+0x1EB4 working copy
}
export function newInputState(): InputState {
  return { mode: 1, held: 0, options: 0, modal: 0, cur: 0, sel: 0, cursor: 0, ready: 1, busy: 0, prev: 1, active: 0, pos: [0, 1, 2, 3], a1e2a: 0, order: [0, 1, 2, 3], hp: [40, 40, 40, 40],
    keys: [0x4d, 0x4c, 0x4f, 0x4e, 0x46, 0x5f], head: 0, tail: 0, ring: new Array(10).fill(0), ringArg: new Array(10).fill(0), poll: 0, exit: 0, id: 0 };
}
/** The key bindings of the shipped configuration.dat (bytes 0..5: Amiga raw codes for cursor down, up, left, right, Del, Help). */
export const DEFAULT_KEYS = [0x4d, 0x4c, 0x4f, 0x4e, 0x46, 0x5f];

export interface DispatchResult { calls: Leaf[]; /** a handler whose body is not ported (mode 2-4 region handlers with deep conditional code) was entered: its S_1 label and the region id */ entered?: { label: number; id: number } }

const L = (off: number, w?: number[], regs?: { d0?: number; d1?: number }): Leaf => ({ off, ...(w ? { w } : {}), ...(regs ?? {}) });

/** The six movement keys' effects: [highlight index, leaf, relative direction / turn arg] (S_1 +0xDAB4). */
const KEY_ACTIONS: [number, number, number][] = [[2, 0x16cc4, 2], [0, 0x16cc4, 0], [3, 0x16cc4, 3], [1, 0x16cc4, 1], [4, 0x1702a, 3], [5, 0x1702a, 1]];

/** +0xDA6C: the arrow-button press animation (only on the plain adventure screen). */
function arrowFlash(st: InputState, n: number, c: Leaf[]): void {
  if (st.mode === 1 && st.options === 0 && st.modal === 0) {
    c.push(L(0x23230, undefined, { d0: n }), L(0x203a0), L(0x23230, undefined, { d0: n }), L(0x1f462, undefined, { d0: 2, d1: 12 }));
  }
}
/** +0xDAB4: a key (A4+0x1EB4) against the six bindings, then the fixed keys. `arg` is the ring argument (1 for a real key press). */
function keyAction(st: InputState, arg: number, c: Leaf[]): void {
  for (let i = 0; i < 6; i++) {
    if (sb(st.keys[i]) === sw(st.id)) {
      const [hl, off, a] = KEY_ACTIONS[i];
      arrowFlash(st, hl, c); c.push(L(off, [a])); return;
    }
  }
  const k = st.id - 0x45;
  if (k < 0 || k >= 0x15) return;
  if (k === 0) { st.exit = arg; return; }                       // Esc: leave the loop (1 = game menu)
  if (k < 11) return;                                            // 0x46..0x4F: nothing
  if (st.modal !== 0 || st.mode === 10) return;                  // F1..F10 block
  if (st.id <= 0x53) {                                          // F1..F4: open that character's inventory
    const ch = st.id - 0x50;
    if (st.hp[ch] > 0) { if (st.mode === 2 && ch === st.cur) return; st.cur = ch; c.push(L(0x14dac, [0, 1])); }
  } else if (st.id === 0x54 && st.a1e2a !== 0) c.push(L(0x3b94));
}
/** +0xD93E: a key press (arg 1) or a mapped click (arg 0). Rate gate: key timer 1 (10 library ticks); presses meanwhile queue in a 10-slot ring. */
function keyIn(st: InputState, arg: number, c: Leaf[]): void {
  c.push(L(0x1f472, undefined, { d0: 1 }));
  if (st.poll === 0 && st.tail === st.head) {
    c.push(L(0x1f462, undefined, { d0: 1, d1: 10 }));
    keyAction(st, arg, c);
    if (st.busy !== 0) c.push(L(0x4ae, [0, 0, 0, 0]), L(0x1f462, undefined, { d0: 1, d1: 0x1e }));
  } else if (st.busy === 0) {
    const nx = (st.head + 1) % 10;
    if (nx !== st.tail) { st.ring[st.head] = st.id & 0xff; st.ringArg[st.head] = arg; st.head = nx; }
  }
}
/** +0xD9E0: timer 1 fired: pop one queued key. */
function ringPop(st: InputState, c: Leaf[]): void {
  if (st.tail === st.head) return;
  const o = st.tail; st.tail = (st.tail + 1) % 10;
  st.id = sb(st.ring[o]) & 0xffff;
  c.push(L(0x1f462, undefined, { d0: 1, d1: 10 }));
  keyAction(st, st.ringArg[st.head], c);                       // (the original indexes the argument table with the HEAD, not the old tail: ported as is)
  if (st.busy !== 0) { st.head = 0; st.tail = 0; c.push(L(0x4ae, [0, 0, 0, 0]), L(0x1f462, undefined, { d0: 1, d1: 0x1e })); }
}

/** +0xDC70: the viewport hotspots (ids 0x64..0x6F) and the four floor quadrants; every screen mode falls through to it. */
function viewportClick(st: InputState, c: Leaf[], id: number, x = 0): void {
  switch (id) {
    case 0x64: c.push(L(0x1110a)); break;                                     // door click (harness-verified rule: rules-action.ts doorClick)
    case 0x65: c.push(L(0x11ada, [0])); break;                                // floor quadrant pick-up / drop, 0..3 = NW NE SE SW
    case 0x66: c.push(L(0x11ada, [1])); break;
    case 0x67: c.push(L(0x11ada, [3])); break;
    case 0x68: c.push(L(0x11ada, [2])); break;
    case 0x69: c.push(L(0x11be6)); break;                                     // alcove search
    case 0x6a: c.push(L(0x15d82, [0])); break;                                // plaque
    case 0x6b: c.push(L(0x16aa8)); break;                                     // key on a lock (harness-verified: rules-action.ts keyOnLock)
    case 0x6c: if (st.cursor !== 0) c.push(L(0x13f10, [st.cursor, st.active, x >= 0x68 ? 1 : 0, 0])); break;   // cursor-item drop (no region in the shipped lists produces id 0x6C); the success branch (leaf returns non-zero) is not ported
    case 0x6d: c.push(L(0x17eea, [st.active, 0xfffe, 0xffff, 0xffff]), L(0xcf34)); break;   // switch / button: costs -2,-1,-1 on the active char, then TriggerActionsAt(.., type 0x1D)
    case 0x6e: c.push(L(0x2b4), L(0x27d28)); break;                           // fountain / wall panel: step-in-front then a view test (rest not ported)
    case 0x6f: c.push(L(0x15f4c)); break;                                     // plaque, second kind
    default: break;
  }
}

/** The mode-1 region handler (+0xE190). */
function mode1Click(st: InputState, ev: InputEvent, c: Leaf[], res: DispatchResult, rects?: RegionRect[]): void {
  const id = ev.id; st.id = id;
  const alive = (k: number) => st.hp[k] > 0;
  if (id >= 1 && id <= 6) { st.id = sb(st.keys[id - 1]) & 0xffff; keyIn(st, 0, c); return; }
  if (id === 8) { c.push(L(0x23d4e, undefined, { d0: 1 }), L(0x1ff9c), L(0x1fe12)); st.options = 1; return; }
  if (id === 9) { c.push(L(0x23d4e, undefined, { d0: 0 }), L(0x1ff9c), L(0x1fe12)); st.options = 0; return; }
  if (id >= 0xa && id <= 0xd) { const k = st.order[id - 0xa]; if (alive(k)) c.push(L(0x1017e, undefined, { d1: k })); return; }
  if (id === 0xe) { if (st.sel !== 0) { st.cur = st.sel; c.push(L(0x1546c, [0, 1])); } return; }
  if (id >= 0xf && id <= 0x12) {
    const k = st.order[id - 0xf];
    if (alive(k)) { c.push(L(0x234c8, undefined, { d0: st.pos[st.active] ?? 0, d1: 0 }), L(0x234c8, undefined, { d0: id - 0xf, d1: 1 }), L(0x203a0), L(0x24a34)); st.active = k; }
    return;
  }
  if ([0x14, 0x15, 0x1e, 0x1f, 0x28, 0x29, 0x32, 0x33].includes(id)) { const k = st.order[Math.floor(id / 10) - 2]; c.push(L(0xe56a, [k, 0, 3 - (id & 1)])); return; }
  if (id >= 0x3c && id <= 0x3f) { c.push(L(0x13768, [id - 0x3c, ev.code === 4 ? 1 : 0])); return; }
  if (id >= 0x41 && id <= 0x44) {                                  // status-icon bar of a character: the icon index is (x - rect.x) / 9 + 1
    const k = st.order[id - 0x41]; const r = rects?.find(q => q.id === id);
    if (alive(k)) c.push(L(0xe01e, [k, Math.floor((((ev.x - (r?.x ?? 0)) & 0xffff)) / 9) + 1]));
    return;
  }
  if (id >= 0x47 && id <= 0x49) { const k = id - 0x46; if (st.hp[k] >= 1) c.push(L(0xfdd8, [k])); return; }
  if (id >= 0x4b && id <= 0x4e) { const k = st.order[id - 0x4b]; if (alive(k)) { st.cur = k; c.push(L(0x14dac, [0, 1])); } return; }
  if (id >= 0x50 && id <= 0x54) { c.push(L(0x7044, [id - 0x50])); return; }
  if (id === 0x5a) { c.push(L(0x1038e)); return; }
  if (id === 0x5b) { st.exit = 1; return; }
  void res;
  viewportClick(st, c, id, ev.x);
}

/** Mode 2 / 3 / 4 region handlers: the first-level routing only (state-free cases ported; the rest returns `entered`). */
function otherModeClick(st: InputState, ev: InputEvent, c: Leaf[], res: DispatchResult): void {
  const id = ev.id; st.id = id;
  const alive = (k: number) => st.hp[k] > 0;
  if (st.mode === 2) {
    if (id <= 3) { if (alive(id) && st.cur !== id) { st.cur = id; c.push(L(0x14dac, [0, 1])); } return; }
    if (id >= 0x14 && id <= 0x18) { c.push(L(0x12128, [id - 0x14])); return; }
    if (id === 5 || id === 6 || (id >= 0xa && id <= 0xf)) { res.entered = { label: 0xf0d6, id }; return; }
    if (id === 7 || id === 0x10 || id === 0x11 || (id >= 0x1e && id <= 0x2d)) { res.entered = { label: 0xf0d6, id }; return; }
  } else if (st.mode === 3) {
    if (id >= 0x50 && id <= 0x54) { c.push(L(0x7044, [id - 0x50])); return; }
    if (id <= 3 || id === 0xa || id === 0x14 || (id >= 0x1f && id <= 0x23) || id === 0x28 || id === 0x29 || (id >= 0x47 && id <= 0x49)) { res.entered = { label: 0xf548, id }; return; }
  } else if (st.mode === 4) {
    if (id <= 3) { if (alive(id) && st.cur !== id) { st.cur = id; c.push(L(0x154c2, [0])); } return; }
    if (id === 0xa || id === 0x11 || (id >= 0x14 && id <= 0x18) || (id >= 0x1e && id <= 0x2d)) { res.entered = { label: 0xfc18, id }; return; }
  }
  viewportClick(st, c, id, ev.x);
}

function mouse(st: InputState, ev: InputEvent, c: Leaf[], res: DispatchResult, rects?: RegionRect[]): void {
  if (st.held !== 0) {
    if (st.mode !== 1) return;
    if (ev.id !== 8 && ev.id !== 9 && ev.id !== 0x5b) return;
  }
  st.id = ev.id;
  if (st.mode === 1) mode1Click(st, ev, c, res, rects);
  else if (st.mode >= 2 && st.mode <= 4) otherModeClick(st, ev, c, res);
}

/**
 * The scroll reader's own event loop (+0x10E7A..+0x10F1C, **code**), which replaces the dispatcher while the menu is up (screen mode 10, region list A4-0x71AC): event 1 = the
 * tick (+0x8B2); 2 = a left press in a region: ids 0..2 pick that line when id <= lines - 1 (unsigned: a scroll with no line takes any of them, and the reader then leaves),
 * 4 leaves, 0x6A does nothing, every other id goes to the viewport handler +0xDC70; 8 = a key: +0xD93E(0) (argument 0, so Esc is a no-op here); 0x80 = a right press outside
 * every region: leave; 0x800 timer 1: the key ring (+0xD9E0). No hold or modal test. `pick` = the answer (0..2, 4) or null while the menu stays up. Mutates `st`.
 */
export function readerEvent(st: InputState, ev: InputEvent, lines: number): { pick: number | null; calls: Leaf[] } {
  const c: Leaf[] = []; let pick: number | null = null;
  switch (ev.code) {
    case 1: c.push(L(0x8b2)); break;
    case 2: {
      const id = ev.id; st.id = id;
      if (id <= 2) { if (((lines - 1) & 0xffff) >= id) pick = id; }
      else if (id === 4) pick = 4;
      else if (id !== 0x6a) viewportClick(st, c, id, ev.x);
      break;
    }
    case 8: st.id = ev.id; keyIn(st, 0, c); break;
    case 0x80: pick = 4; break;
    case 0x800: if (ev.id === 1) ringPop(st, c); break;
    default: break;
  }
  return { pick, calls: c };
}

/** Process one library event the way +0xD6D8 does. Mutates `st`. */
export function dispatch(st: InputState, ev: InputEvent, rects?: RegionRect[]): DispatchResult {
  const c: Leaf[] = []; const res: DispatchResult = { calls: c };
  st.id = ev.id;
  if (st.modal !== 0 && ev.code !== 1 && ev.code !== 0x800) { c.push(L(st.modal === 1 ? 0x15f26 : st.modal === 2 ? 0x163d4 : 0x164e4)); return res; }
  switch (ev.code) {
    case 1: c.push(L(0x8b2)); break;                                  // the tick (periodic rules block): runs even while the party is held
    case 2: case 4: mouse(st, ev, c, res, rects); break;
    case 8:                                                           // key press: while held only Esc (0x45) gets through
      if (st.held === 0 || ev.id === 0x45) keyIn(st, 1, c);
      break;
    case 0x80:                                                        // right press outside every region
      if (st.held !== 0 && st.mode !== 1) { c.push(L(0x148c8, [0, 1])); break; }
      if (st.mode === 2) { c.push(L(0x148c8, [0, 1])); break; }
      if ((st.hp[st.cur] ?? 0) < 1) { st.cur = 4; for (let i = 0; i < 4; i++) if (st.hp[i] > 0) { st.cur = i; break; } }   // current character dead: first living one
      if (st.mode === 1) c.push(L(0x14dac, [0, 1]));               // adventure screen: open the inventory of the current character
      else if (st.prev === 1) c.push(L(0x148c8, [0, 1]));           // anywhere else: back to the screen it came from (A4+0x1EBA)
      else if (st.prev === 2) c.push(L(0x14dac, [0, 1]));
      break;
    case 0x400:                                                       // library event 0x400 (the spell-book refresh)
      if (st.mode === 3) c.push(L(0x152d8), L(0x1ff9c), L(0x203a0), L(0x24a34), L(0x247e2, undefined, { d0: st.sel }));
      break;
    case 0x800:                                                       // software timer expiry: id = timer number
      if (ev.id === 1) ringPop(st, c);
      else if (ev.id === 2 && st.mode === 1 && st.options === 0 && st.modal === 0) c.push(L(0x23230, undefined, { d0: 0xffff }), L(0x203a0), L(0x23230, undefined, { d0: 0xffff }));
      break;
    default: break;                                                   // 0x20 (left press on nothing), 0x40, 0x100, 0x10 ...: ignored
  }
  return res;
}

// ---------------------------------------------------------------------------------------------------------------------
// Keyboard and a semantic layer for the remake
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Amiga raw keycodes (keyboard.device scan codes, by key position: the Hardware Reference Manual's keyboard map) for browser `KeyboardEvent.code`s; the library reports a
 * press as event 8 with the raw code in the id word. The game reads Esc, F1-F5 and the six configured movement keys (Configuration.Dat bytes 0..5, any key the
 * configuration menu accepted); the whole map is here so that a reconfigured key works. The Amiga Help key is the browser's Insert.
 */
export const AMIGA_RAW: Record<string, number> = {
  Backquote: 0x00, Digit1: 0x01, Digit2: 0x02, Digit3: 0x03, Digit4: 0x04, Digit5: 0x05, Digit6: 0x06, Digit7: 0x07, Digit8: 0x08, Digit9: 0x09, Digit0: 0x0a,
  Minus: 0x0b, Equal: 0x0c, Backslash: 0x0d, Numpad0: 0x0f,
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19, BracketLeft: 0x1a, BracketRight: 0x1b,
  Numpad1: 0x1d, Numpad2: 0x1e, Numpad3: 0x1f,
  KeyA: 0x20, KeyS: 0x21, KeyD: 0x22, KeyF: 0x23, KeyG: 0x24, KeyH: 0x25, KeyJ: 0x26, KeyK: 0x27, KeyL: 0x28, Semicolon: 0x29, Quote: 0x2a,
  Numpad4: 0x2d, Numpad5: 0x2e, Numpad6: 0x2f, IntlBackslash: 0x30,
  KeyZ: 0x31, KeyX: 0x32, KeyC: 0x33, KeyV: 0x34, KeyB: 0x35, KeyN: 0x36, KeyM: 0x37, Comma: 0x38, Period: 0x39, Slash: 0x3a,
  NumpadDecimal: 0x3c, Numpad7: 0x3d, Numpad8: 0x3e, Numpad9: 0x3f,
  Space: 0x40, Backspace: 0x41, Tab: 0x42, NumpadEnter: 0x43, Enter: 0x44, Escape: 0x45, Delete: 0x46, NumpadSubtract: 0x4a,
  ArrowUp: 0x4c, ArrowDown: 0x4d, ArrowRight: 0x4e, ArrowLeft: 0x4f,
  F1: 0x50, F2: 0x51, F3: 0x52, F4: 0x53, F5: 0x54, F6: 0x55, F7: 0x56, F8: 0x57, F9: 0x58, F10: 0x59,
  NumpadDivide: 0x5c, NumpadMultiply: 0x5d, NumpadAdd: 0x5e, Insert: 0x5f /* the Amiga Help key */,
  ShiftLeft: 0x60, ShiftRight: 0x61, CapsLock: 0x62, ControlLeft: 0x63, AltLeft: 0x64, AltRight: 0x65, MetaLeft: 0x66, MetaRight: 0x67,
};
/** A browser `KeyboardEvent.code` as the library event the dispatcher sees, or null for a key the game has no code for. */
export function keyEvent(code: string): InputEvent | null {
  const raw = AMIGA_RAW[code]; return raw === undefined ? null : { code: 8, id: raw, x: 0, y: 0 };
}

export type UiAction =
  | { kind: 'step'; rel: 0 | 1 | 2 | 3 }           // 0 forward, 1 right, 2 back, 3 left: a relative STEP (the arrow pad and the move keys strafe)
  | { kind: 'turn'; by: 1 | -1 }
  | { kind: 'openDoor' } | { kind: 'useKey' } | { kind: 'searchAlcove' } | { kind: 'readPlaque'; variant: 0 | 1 } | { kind: 'trigger' } | { kind: 'fountainOrPanel' }
  | { kind: 'floorItem'; quadrant: number }          // pick up / drop the cursor item in quadrant 0..3 (NW NE SE SW)
  | { kind: 'attack'; char: number; hand: 0 | 1 }    // portrait weapon box: left button = hand 0, right button = hand 1 (arg of +0x13768)
  | { kind: 'cast'; char: number; slot: number }     // the five memorised-spell lines (+0x7044 for the current character)
  | { kind: 'handSlot'; char: number; hand: 2 | 3 }  // the two item boxes beside a portrait: use / swap with the cursor item
  | { kind: 'selectActive'; char: number }           // the small button beside a portrait: the character that does world actions
  | { kind: 'selectChar'; char: number }             // make this the current character (+ open the inventory screen where the leaf says so)
  | { kind: 'screen'; screen: 'adventure' | 'inventory' | 'spellbook' }
  | { kind: 'statusIcon'; char: number; icon: number } | { kind: 'charTab'; char: number }
  /** the overview map `+0x3B94` (F5 with Wizard Sight on, +0xDC22) */ | { kind: 'automap' }
  | { kind: 'reorder'; char: number } | { kind: 'camp' } | { kind: 'menu' } | { kind: 'options'; on: boolean } | { kind: 'dismissModal' };
/**
 * Map the dispatcher's calls to what the remake should do (only the calls that change the game). `cur` = current character after the dispatch.
 * A cast line is the spell-book character's (`sel`, A4+0x1A14): +0x7044 reads A4+0x1A14 at +0x7056 / +0x7088 (code; corrected 2026-11-29, was `cur`).
 */
export function actionsOf(calls: Leaf[], st: Pick<InputState, 'cur' | 'active'> & Partial<Pick<InputState, 'sel'>>): UiAction[] {
  const out: UiAction[] = [];
  for (const l of calls) {
    const a = l.w ?? [];
    switch (l.off) {
      case 0x16cc4: out.push({ kind: 'step', rel: a[0] as 0 | 1 | 2 | 3 }); break;
      case 0x1702a: out.push({ kind: 'turn', by: a[0] === 1 ? 1 : -1 }); break;
      case 0x1110a: out.push({ kind: 'openDoor' }); break;
      case 0x16aa8: out.push({ kind: 'useKey' }); break;
      case 0x11be6: out.push({ kind: 'searchAlcove' }); break;
      case 0x15d82: out.push({ kind: 'readPlaque', variant: 0 }); break;
      case 0x15f4c: out.push({ kind: 'readPlaque', variant: 1 }); break;
      case 0x11ada: out.push({ kind: 'floorItem', quadrant: a[0] }); break;
      case 0xcf34: out.push({ kind: 'trigger' }); break;
      case 0x27d28: out.push({ kind: 'fountainOrPanel' }); break;
      case 0x13768: out.push({ kind: 'attack', char: a[0], hand: a[1] as 0 | 1 }); break;
      case 0x7044: out.push({ kind: 'cast', char: st.sel ?? st.cur, slot: a[0] }); break;
      case 0xe56a: out.push({ kind: 'handSlot', char: a[0], hand: a[2] as 2 | 3 }); break;
      case 0x234c8: if (l.d1 === 1) out.push({ kind: 'selectActive', char: st.active }); break;
      case 0xe01e: out.push({ kind: 'statusIcon', char: a[0], icon: a[1] }); break;
      case 0x3b94: out.push({ kind: 'automap' }); break;
      case 0xfdd8: out.push({ kind: 'charTab', char: a[0] }); break;
      case 0x14dac: out.push({ kind: 'screen', screen: 'inventory' }); break;
      case 0x148c8: out.push({ kind: 'screen', screen: 'adventure' }); break;
      case 0x1546c: out.push({ kind: 'screen', screen: 'spellbook' }); break;
      case 0x1038e: out.push({ kind: 'camp' }); break;
      case 0x1017e: out.push({ kind: 'reorder', char: l.d1 ?? 0 }); break;
      case 0x15f26: out.push({ kind: 'dismissModal' }); break;   // the plaque dialog's close (+0x15F26: A4+0x1A26 = 0, redraw)
      case 0x23d4e: out.push({ kind: 'options', on: l.d0 === 1 }); break;
      default: break;
    }
  }
  return out;
}
