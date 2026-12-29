/**
 * Crystal Dragon (Amiga): plates, buttons, lock slots, the delayed-action queue and the door tick,
 * our own TypeScript reading of hunk 0 +0x103A6.. (plate), +0x10456.. (action interpreter),
 * +0x1DBC4.. (queue), +0x1D8CE.. (doors) and +0x0DD08.. (button). All state is in the level file's
 * record area (the game loads it to one buffer), so the functions change that buffer in place and
 * are checked byte for byte against the game's own routines (amiga/emu/trigger_oracle.py).
 *
 * Not modelled: sounds, noise reaching monsters (+0x10B40, stubbed in the oracle too), the wall
 * launchers of the 16-entry list (+0x1DA3A) and everything about the inventory.
 */
import { GRID_BASE, LISTS, lookup, regions } from './scene.ts';

const be16 = (d: Uint8Array, o: number) => ((d[o]! << 8) | d[o + 1]!) & 0xffff;
const s16 = (v: number) => (v << 16) >> 16;
const put16 = (d: Uint8Array, o: number, v: number) => { d[o] = (v >> 8) & 0xff; d[o + 1] = v & 0xff; };
const get32 = (d: Uint8Array, o: number) => ((be16(d, o) << 16) | be16(d, o + 2)) | 0;
const put32 = (d: Uint8Array, o: number, v: number) => { put16(d, o, v >>> 16); put16(d, o + 2, v); };

/** further work areas of the loaded level (+0x2EF0..+0x2FF8), as level-file offsets */
export const WORK = {
  queue: 0x1c80, // 2292(A5): 20 slots of 20 bytes
  activeDoors: 0x1e10, // 2296(A5): 24 words, door record offset + 2
  stacks2308: 0x1f80,
  stacks2316: 0x22e4,
  cellChain: LISTS.objects - 0x7e0, // 2324(A5)
  attr2332: 0x2ff8,
  launchers: 0x1c60, // 2472(A5): 16 words
} as const;

export interface TriggerState {
  /** the level buffer; changed in place */
  level: Uint8Array;
  party: { area: number; x: number; y: number };
  /** 5316(A5): cells to re-check after a change (grid offsets) */
  touched: number[];
  /** 4524 / 4528(A5): records to fire on the next tick (level offsets, 0 = none) */
  chain: [number, number];
  /** the action pointer as the last run left it (the game advances it past a first half) */
  end: number;
}

export function newTriggerState(level: Uint8Array, party = { area: 0, x: 0, y: 0 }): TriggerState {
  return { level, party: { ...party }, touched: [], chain: [0, 0], end: 0 };
}

/** 4316(A5): the party cell's record offset from the grid base */
function partyCell(st: TriggerState): number {
  const c = lookup(st.level, st.party.area, st.party.x, st.party.y);
  return c ? ((c.orig || c.eff) - GRID_BASE) & 0xffff : 0;
}

/** the list a chain reference selects, from the action kind minus 12 (+0x10488 / +0x104EC) */
function chainList(k: number): number {
  k = s16((k - 2) & 0xffff);
  if (k < 0) return LISTS.wallDecor;
  if (k === 0) return LISTS.floorDecor;
  return k === 1 ? LISTS.cellDoorDecor : LISTS.cellLocks;
}

/** 4(A2) etc. of the action entry at `a2` */
const word = (lv: Uint8Array, at: number) => be16(lv, at);

/**
 * +0x10456: runs the action entry at level offset `a2` of the record byte `a3`.
 * Returns the sign of the flags byte left in the entry (the game's N flag).
 */
export function runAction(st: TriggerState, a2: number, a3: number): boolean {
  const lv = st.level;
  st.end = a2;
  let d3 = lv[a2]!;
  let k = lv[a2 + 1]! - 1;
  if (k < 0) return true;
  if (k < 12) return applyEntry(st, a2, a3, d3, k);
  if (d3 & 2) { d3 ^= 0x10; lv[a2] = d3; }
  if (!(d3 & 0x10)) return otherHalf(st, a2, a3, d3);

  // a list of conditions (+0x10480): every referenced record must be in the stated state
  k = (k - 11) & 0xffff;
  let a0 = a2 + 2;
  let d4 = k;
  for (;;) {
    const list = chainList(d4);
    let ref = lv[a0++]!;
    let rec = list + 32 * (ref & 0x3f);
    if (ref & 0x40) rec += 14;
    if (lv[rec + 5]! & 0x10) ref ^= 0xff;
    if (ref & 0x80) return otherHalf(st, a2, a3, d3);
    d4 = lv[a0++]!;
    if (!d4) break;
  }
  if (d3 & 8) lv[a2] = lv[a2]! & ~0x10;
  if (d3 & 0x20) {
    a0 = a2 + 1;
    d4 = (lv[a0++]! - 12) & 0xffff;
    for (;;) {
      const list = chainList(d4);
      const ref = lv[a0++]!;
      let rec = list + 32 * (ref & 0x3f);
      if (ref & 0x40) rec += 14;
      if (d3 & 0x20) lv[rec + 3] = lv[rec + 3]! | 0x80;
      d4 = lv[a0++]!;
      if (!d4) break;
    }
  }
  st.end = a2 + 14;
  return reEntry(st, a2 + 14, a3, lv[a2 + 14]!);
}

/** +0x1053C: the condition failed: run the second half once, with its direction bit swapped */
function otherHalf(st: TriggerState, a2: number, a3: number, d3: number): boolean {
  const lv = st.level;
  if (d3 & 0x80) {
    // 4520(A5) (a message pointer) is not modelled
    if (!(d3 & 4)) lv[a2] = lv[a2]! & 0x7f;
  }
  if (d3 & 0x40) return false;
  a2 += 14;
  st.end = a2;
  const keep = lv[a2]!;
  reEntry(st, a2, a3, keep ^ 0x10);
  lv[a2] = keep;
  return (lv[a2]! & 0x80) !== 0;
}

/** +0x1056E: the entry again, with the flags given (the kind is re-read) */
function reEntry(st: TriggerState, a2: number, a3: number, d3: number): boolean {
  const k = st.level[a2 + 1]! - 1;
  if (k < 0) return true;
  return applyEntry(st, a2, a3, d3, k);
}

/** target of kinds 0..6 (a grid cell) or 7.. (a record), with the mask / value byte */
function target(st: TriggerState, a2: number, k: number): { a1: number; mask: number } | null {
  const lv = st.level;
  if (k < 7) {
    if (s16(word(lv, GRID_BASE) - 1) < 0) return null;
    const c = lookup(lv, lv[a2 + 2]!, s16(word(lv, a2 + 3)), s16(word(lv, a2 + 5)));
    if (!c) return null;
    const add = k === 1 ? 0 : k < 3 ? 1 : 2;
    const mask = [0xf8, 0xfd, 0x67, 0xf3, 0x7f, 0x8f, 0x7f][k]!;
    return { a1: c.eff + add, mask };
  }
  const off = s16(word(lv, a2 + 3));
  if (k === 7) return { a1: LISTS.doors + off, mask: 0 };
  const base = k === 8 ? LISTS.wallDecor : k === 9 ? LISTS.floorDecor : k === 10 ? LISTS.cellDoorDecor : LISTS.cellLocks;
  return { a1: base + off, mask: lv[a2 + 2]! };
}

/** +0x1057A: state flags, the delayed-action queue, then the change itself (or a queued copy) */
function applyEntry(st: TriggerState, a2: number, a3: number, d3: number, k: number): boolean {
  const lv = st.level;
  const d5 = lv[a2 + (d3 & 0x10 ? 11 : 12)]!, d6 = lv[a2 + (d3 & 0x10 ? 12 : 11)]!;
  const t = target(st, a2, k);
  if (!t) return true;
  const { a1, mask } = t;

  if (!(d3 & 2)) {
    if (!(d3 & 8)) {
      if (d3 & 0x80) lv[a2 + 1] = 0;
      if (d3 & 0x20) lv[a3] = lv[a3]! ^ 8;
    }
    if (!(d3 & 0x40)) { d3 ^= 0x10; lv[a2] = d3; }
  }
  if (d3 & 4) lv[a2] = lv[a2]! ^ 2;
  if (d3 & 8 || d3 & 2) return false;

  // search the queue: cancel an earlier entry for the same target, remember the first free slot
  let slot = -1;
  for (let i = 0, a = WORK.queue; i < 20; i++, a += 20) {
    const free = !word(lv, a) && !word(lv, a + 10);
    if (!free && lv[a + 2] === (k & 0xff)) {
      const same = k < 7
        ? lv[a + 3] === lv[a2 + 2] && word(lv, a + 4) === word(lv, a2 + 3) && word(lv, a + 6) === word(lv, a2 + 5)
        : get32(lv, a + 4) === a1 - GRID_BASE && lv[a + 8] === mask;
      if (!same) continue;
      put16(lv, a, 0);
      put16(lv, a + 10, 0);
    } else if (!free) continue;
    if (slot < 0) slot = a;
  }

  const delay = word(lv, a2 + 7);
  if (delay) {
    if (slot < 0) throw new Error('trigger queue full');
    pushSlot(st, slot, delay, a2, k, a1, mask, d5);
    return secondPush(st, slot + 10, a2, k, a1, mask, d6);
  }
  const next = change(st, a2, k, a1, mask, d5, slot);
  return secondPush(st, next, a2, k, a1, mask, d6);
}

/** one 10-byte queue entry: count, kind, target, mask, value */
function pushSlot(st: TriggerState, at: number, count: number, a2: number, k: number, a1: number, mask: number, value: number): void {
  const lv = st.level;
  put16(lv, at, count);
  lv[at + 2] = k;
  if (k < 7) { lv[at + 3] = lv[a2 + 2]!; put16(lv, at + 4, word(lv, a2 + 3)); put16(lv, at + 6, word(lv, a2 + 5)); }
  else put32(lv, at + 4, a1 - GRID_BASE);
  lv[at + 8] = mask;
  lv[at + 9] = value;
}

/** +0x10A36: the second delayed half (9(A2) ticks), if any */
function secondPush(st: TriggerState, at: number, a2: number, k: number, a1: number, mask: number, value: number): boolean {
  const n = word(st.level, a2 + 9);
  if (!n) return false;
  if (at < 0) throw new Error('trigger queue full');
  pushSlot(st, at, n, a2, k, a1, mask, value);
  return false;
}

/** the party-cell re-queue of +0x106F8 with a delay of two ticks */
function requeue(st: TriggerState, slot: number, a2: number, k: number, a1: number, mask: number, value: number): number {
  if (slot < 0) throw new Error('trigger queue full');
  pushSlot(st, slot, 2, a2, k, a1, mask, value);
  return slot + 10;
}

/** 0x07E0 field chain of a cell: true if a linked object blocks a change of the cell */
function cellBlocked(lv: Uint8Array, cell: number): boolean {
  const start = word(lv, cell + 2);
  let d3 = word(lv, cell) & 0x07e0;
  if (!d3) return false;
  for (let guard = 0; guard < 256; guard++) {
    const a1 = WORK.cellChain - 30 + s16(d3);
    if (lv[a1 + 23]) return true;
    d3 = (a1 - GRID_BASE) & 0xffff;
    if (d3 === start) return false;
    const next = word(lv, a1);
    if (!next) return false;
    d3 = (next << 5) & 0xffff;
  }
  return false;
}

/** shared door-direction update (kind 7, +0x10734 / +0x1DE3C) */
function doorOrder(lv: Uint8Array, a1: number, value: number): void {
  let v = value;
  if (!v) {
    v = (-lv[a1 + 7]!) & 0xff;
    if (v) { lv[a1 + 7] = v; return; }
    v = (lv[a1 + 4]! - 8) & 0xff;
  } else {
    if (lv[a1 + 7]) { lv[a1 + 7] = v; return; }
    if (!(v & 0x80)) { if (!lv[a1 + 4]) return; }
    else if (lv[a1 + 4]) return;
  }
  const id = (a1 - LISTS.doors + 2) & 0xffff;
  let at = -1;
  for (let i = 0; i < 24 && at < 0; i++) if (word(lv, WORK.activeDoors + 2 * i) === id) at = i;
  if (at < 0) {
    for (let i = 0; i < 24 && at < 0; i++) if (!word(lv, WORK.activeDoors + 2 * i)) at = i;
    if (at < 0) throw new Error('door list full');
    put16(lv, WORK.activeDoors + 2 * at, id);
  }
  lv[a1 + 7] = v;
}

/** +0x107C8 / +0x1DEBE: set / toggle bits of a record */
function recordBits(lv: Uint8Array, a1: number, mask: number, v: number): void {
  if (!(lv[a1 + 2]! & 1) && v & 0x80) lv[a1] = lv[a1]! & ~0x40;
  if (v & 0x10) lv[a1] = lv[a1]! | (mask & 0xfe);
  if (v & 0x02) { lv[a1] = lv[a1]! ^ (mask & 0xfe); return; }
  const m = mask & 0xfe;
  if (v & 0x20) lv[a1 + 2] = lv[a1 + 2]! | m;
  if (v & 0x04) lv[a1 + 2] = lv[a1 + 2]! ^ m;
  if (v & 0x40) lv[a1 + 16] = lv[a1 + 16]! | m;
  if (v & 0x08) lv[a1 + 16] = lv[a1 + 16]! ^ m;
}

/** 2472(A5): records of type 13 that are switched on or off enter or leave the launcher list */
function launcher(lv: Uint8Array, a1: number): void {
  const id = (a1 - GRID_BASE) & 0xffff;
  let at = -1;
  for (let i = 0; i < 16 && at < 0; i++) if (word(lv, WORK.launchers + 2 * i) === id) at = i;
  if (lv[a1]! & 0x80) {
    if (at >= 0) return;
    for (let i = 0; i < 16; i++) if (!word(lv, WORK.launchers + 2 * i)) { put16(lv, WORK.launchers + 2 * i, id); return; }
  } else if (at >= 0) put16(lv, WORK.launchers + 2 * at, 0);
}

/** cell + 2 whose barrier byte is 3 and positive joins the list at 5316(A5) */
function touch(st: TriggerState, a1: number): void {
  const d = a1 - GRID_BASE;
  st.touched.push((d >= 0 ? d : word(st.level, a1 - 4) + 2) & 0xffff);
}

/** +0x10734: the change of an immediate action; returns where a second delayed half is queued */
function change(st: TriggerState, a2: number, k: number, a1: number, mask: number, v: number, slot: number): number {
  const lv = st.level;
  if (k === 7) { doorOrder(lv, a1, v); return slot; }
  if (k > 7) {
    recordBits(lv, a1, mask, v);
    if (mask & 1 || v & 1) {
      if (lv[a1 - 3] === 0x0d) launcher(lv, a1);
      else { st.chain[1] = st.chain[0]; st.chain[0] = a1; }
    }
    return slot;
  }
  if (k === 0 && v === 3) {
    // closing a cell into wall: not under the party or an object
    const d = a1 - 1 - GRID_BASE;
    const cell = d >= 0 ? d & 0xffff : word(lv, a1 - 3);
    if (cell === partyCell(st) || (d < 0 && cellBlocked(lv, GRID_BASE + s16(cell)))) return requeue(st, slot, a2, k, a1, mask, v);
  }
  cellChange(st, k, a1, mask, v);
  if (k === 2) stackedPit(st, v, lv[a2 + 2]!, s16(word(lv, a2 + 3)), s16(word(lv, a2 + 5)), a1);
  return slot;
}

/** +0x10934 / +0x1DE02: mask and set a byte of a cell */
function cellChange(st: TriggerState, k: number, a1: number, mask: number, v: number): void {
  const lv = st.level;
  lv[a1] = lv[a1]! & mask;
  if (k === 6 && !(v & 0x80) && (lv[a1]! & 3) === 3) touch(st, a1);
  lv[a1] = lv[a1]! | v;
}

/** the cell the game's look-up leaves in A1: unlike `lookup`, also the plain-rock record itself */
function cellPointer(lv: Uint8Array, area: number, x: number, y: number): number | null {
  for (const r of regions(lv)) {
    if (r.id !== area) continue;
    const cx = s16((x - r.x0) & 0xffff), cy = s16((y - r.y0) & 0xffff);
    if (cx < 0 || cy < 0 || cx >= r.w || cy >= r.h) continue;
    const at = GRID_BASE + r.off + 8 * (cy * r.w + cx);
    const w0 = be16(lv, at);
    return w0 !== 5 && (w0 & 7) === 5 ? GRID_BASE + s16(be16(lv, at + 2)) : at;
  }
  return null;
}

/** +0x109D8 / +0x1DD8A: kind 2 marks the cells of the following areas while they are open below */
function stackedPit(st: TriggerState, v: number, area: number, x: number, y: number, first: number): void {
  const lv = st.level;
  let a1 = first + 1;
  for (let n = 1; n < 64; n++) {
    const c = cellPointer(lv, (area + n) & 0xffff, x, y);
    // without a cell the game writes to the bottom of memory: nothing of the level changes
    if (c === null) return;
    a1 = c;
    const w = be16(lv, a1) & 0xff9f;
    put16(lv, a1, w);
    if (!(v & 0xff)) return;
    put16(lv, a1, w | 0x20);
    if (!(lv[a1 + 1]! & 0x80)) break;
  }
  // +0x10A0C: only a redirected cell moves its linked stack
  if (a1 < GRID_BASE && be16(lv, GRID_BASE + s16(be16(lv, a1 - 4))) & 0x07e0) throw new Error('floor stack move not modelled');
  // +0x117E0
  const t = be16(lv, a1) & 7;
  if (t >= 3 || lv[a1]! & 0x10) return;
  const b = lv[a1 + 2]!;
  if ((b & 3) !== 3 || (((b - 3) << 24) >> 24) <= 0) return;
  touch(st, a1 + 2);
}

// ---- the entry points ------------------------------------------------------

/**
 * +0x0DD46 / +0x103E0: fires a record; `rec` = record offset + 3, its flags are there.
 * A record has two 14-byte action entries from rec + 2; bit 4 runs both, bit 3 the second.
 * False = the game leaves the record's pressed bit alone.
 */
export function fireRecord(st: TriggerState, rec: number): boolean {
  const d3 = st.level[rec]!;
  if (d3 & 0x80) return false;
  const a2 = rec + 2;
  if (d3 & 0x10) {
    const neg = runAction(st, a2, rec);
    const second = runAction(st, st.end + 14, rec);
    return !(neg && second);
  }
  return !runAction(st, d3 & 8 ? a2 + 14 : a2, rec);
}

/** a record's flags byte after the party used it */
function mark(lv: Uint8Array, rec: number, how: 'press' | 'plate' | 'key'): void {
  let d = lv[rec]!;
  if (how === 'press') { if (d & 4) d ^= 0x80; d ^= 0x40; }
  else { d ^= 0x40; if (d & 4) d |= 0x80; }
  lv[rec] = d;
}

/**
 * The party uses a record: `press` a button (+0x0DD08), step on a `plate` (+0x103AE) or use the
 * right `key` in a lock or key slot (+0x0DBF8). `rec` = the record's level offset (32-byte records,
 * plates on an 8-byte grid). False = nothing was marked.
 */
export function useRecord(st: TriggerState, how: 'press' | 'plate' | 'key', rec: number): boolean {
  const lv = st.level;
  const at = rec + 3;
  if (how === 'plate' && (lv[rec]! || lv[at]! & 0x82)) return false;
  if (!fireRecord(st, at)) return false;
  mark(lv, at, how);
  return true;
}

/** the pressed bit after a record fired from the queue (+0x1DF7C) */
function settle(lv: Uint8Array, rec: number): void {
  let d = lv[rec]!;
  if (!(lv[rec + 2]! & 1)) d &= ~0x40;
  if (d & 4) d |= 0x80;
  lv[rec] = d;
}

/** +0x1DBC4: one tick of the delayed actions (and of the records chained by the last actions) */
export function queueTick(st: TriggerState): void {
  const lv = st.level;
  const stack: number[] = [];
  const takeChain = () => { for (const i of [0, 1] as const) if (st.chain[i]) { stack.push(st.chain[i]); st.chain[i] = 0; } };
  const drain = () => {
    takeChain();
    for (let guard = 0; stack.length; guard++) {
      if (guard > 200) throw new Error('trigger chain does not end');
      const rec = stack.pop()!;
      if (lv[rec]! & 0x80) continue;
      if (fireRecord(st, rec)) settle(lv, rec);
      takeChain();
    }
  };
  drain();
  for (let i = 0; i < 20; i++) {
    const a = WORK.queue + 10 * i;
    let n = word(lv, a);
    if (!n) continue;
    put16(lv, a, --n);
    if (n) continue;
    const e = a + 2, k = lv[e]!;
    if (k < 7) queuedCell(st, a, e, k);
    else {
      const a1 = GRID_BASE + get32(lv, e + 2), mask = lv[e + 6]!;
      let v = lv[e + 7]!;
      if (k === 7) doorOrder(lv, a1, v);
      else {
        recordBits(lv, a1, mask, v);
        v &= 0xff;
        if (mask & 1 || v & 1) {
          if (lv[a1 - 3] === 0x0d) launcher(lv, a1);
          else stack.push(a1);
        }
      }
    }
  }
  drain();
}

/** +0x1DC02: a queued grid change */
function queuedCell(st: TriggerState, entry: number, e: number, k: number): void {
  const lv = st.level;
  if (s16(word(lv, GRID_BASE) - 1) < 0) return;
  const area = lv[e + 1]!, x = s16(word(lv, e + 2)), y = s16(word(lv, e + 4));
  const c = lookup(lv, area, x, y);
  if (!c) return;
  let a1 = c.eff;
  const mask = lv[e + 6]!, v = lv[e + 7]!;
  if (k === 2) {
    put16(lv, a1, (word(lv, a1) & (0xff00 | mask)) | v);
    stackedPit(st, v, area, x, y, a1);
    return;
  }
  if (k === 0 && v === 3) {
    const d = a1 - GRID_BASE;
    const cell = d >= 0 ? d & 0xffff : word(lv, a1 - 2);
    if (cell === partyCell(st) || (d < 0 && cellBlocked(lv, GRID_BASE + s16(cell)))) { put16(lv, entry, 2); return; }
  }
  a1 += k < 3 ? 1 : 2;
  cellChange(st, k, a1, mask, v);
}

/** +0x1D8CE: one step of every moving door (its phase byte goes up by two) */
export function doorTick(st: TriggerState): void {
  const lv = st.level;
  for (let i = 0; i < 24; i++) {
    const id = word(lv, WORK.activeDoors + 2 * i);
    if (!id) continue;
    const a1 = LISTS.doors - 2 + s16(id);
    if (lv[a1 + 6]) continue;
    let d6 = lv[a1 + 4]!;
    let stop = false;
    if (lv[a1 + 7]! & 0x80) {
      if (d6 === 0x24) stop = true;
      else {
        d6 = (d6 + 2) & 0xff;
        if (d6 === 0x24) stop = true;
        else if (d6 >= 0x44) d6 = 0;
      }
    } else if (!d6) stop = true;
    else {
      d6 = (d6 + 2) & 0xff;
      if (d6 === 0x44) { d6 = 0; stop = true; }
    }
    if (stop) { lv[a1 + 7] = 0; put16(lv, WORK.activeDoors + 2 * i, 0); }
    lv[a1 + 4] = d6;
  }
}

/** one game tick of the parts modelled here, in the game's order */
export function tick(st: TriggerState): void { doorTick(st); queueTick(st); }

/** true while a queued action or a moving door is left */
export function busy(st: TriggerState): boolean {
  if (st.chain[0] || st.chain[1]) return true;
  for (let i = 0; i < 20; i++) if (word(st.level, WORK.queue + 10 * i)) return true;
  for (let i = 0; i < 24; i++) if (word(st.level, WORK.activeDoors + 2 * i)) return true;
  return false;
}
