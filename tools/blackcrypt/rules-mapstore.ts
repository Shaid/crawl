/**
 * The per-map store behind `TempDungeons` (game-rules 23): the pack `+0x1900E(flag)` that turns the current map into its file image, the unpack `+0x18852` that turns an image back
 * into the map (with its two sub-loaders `+0x18570` / `+0x18764`), the grid clear `+0x1E4(flag)` and the object allocator / free `+0x6` / `+0x46`. Ported from the code and checked
 * against the real routines (`rules_oracle/make_vectors_mapstore.py` -> `vectors_mapstore.json.gz`, `rules-mapstore.test.ts`). Pure: A4 image + bytes; no I/O.
 *
 * The image is the `bcdfs` per-map layout itself (the new game copies `bcdfs` minus its 52-byte offset table into `TempDungeons`): the clock long A4+0x1750 at pack time, the last
 * row byte A4+0x1F12, then per row 0..last the first / last column (signed bytes, 0x40 / 0xFF for an empty row) and the cell longs between, each followed by its object chain: the
 * 20-byte records verbatim, a monster's second record (and, when that record's byte +0x13 is set, the due long of the monster's type-1 event), loot (+0xA) / container contents (+0xC)
 * depth first, the 8-byte action records of the types 0x0F 0x16 0x1D 0x1E 0x1F 0x21; then a count word and the 12-byte nodes of the queued events 0x22 / 0x28 / 0x29.
 */
import type { A4Mem } from './rules-spell';
import { scheduleEvent, cancelEvent, QN } from './rules-spell9';

const CELL0 = -0x37ca, FREE_HEAD = -0x6e68, ACT = 0x836, ACT_FREE = 0x83d;
const OBJ = (id: number) => -0x6e7a + 0x14 * id;
const getL = (a: A4Mem, o: number) => ((a.w(o) << 16) | a.w(o + 2)) >>> 0;
const setL = (a: A4Mem, o: number, v: number) => { a.setW(o, v >>> 16); a.setW(o + 2, v & 0xffff); };
const s8 = (v: number) => ((v & 0xff) << 24) >> 24;
/** the cell offset as the pack / unpack compute it: (signed row byte << 8) + (signed column byte << 2) */
const cellAt = (row: number, col: number) => CELL0 + (s8(row) << 8) + (s8(col) << 2);
const isMon = (a: A4Mem, id: number) => (a.b(OBJ(id)) & 0x80) !== 0;
const isBox = (a: A4Mem, id: number) => { const t = a.b(OBJ(id) + 5); return t === 0x13 || t === 0x23; };
const ACTION_TYPES = new Set([0x1d, 0x1e, 0x21, 0x16, 0x0f, 0x1f]);
/** the empty square: what the grid clear writes and what the pack skips at a row's ends */
export const EMPTY_CELL = 0x0ff00000;
/** map 13 has no next offset: the loader reads this many bytes (an immediate in +0x18852) */
export const MAP13_READ = 40000;

/** `+0x6`: pop the object free list (head = object 0's word +0x12, A4-0x6E68); the taken record's +0x12 is cleared. Returns 0 when the list is empty (the head then stays 0). */
export function allocObject(a: A4Mem): number {
  const d2 = a.w(FREE_HEAD);
  a.setW(FREE_HEAD, a.w(OBJ(d2) + 0x12));
  a.setW(OBJ(d2) + 0x12, 0);
  return d2;
}
/** `+0x46(id)`: push `id` on the object free list */
export function freeObject(a: A4Mem, id: number): void {
  a.setW(OBJ(id) + 0x12, a.w(FREE_HEAD));
  a.setW(FREE_HEAD, id);
}
/** `+0x1E4(flag)`: every square 0x0FF00000; object 0's word 0 = 0 and type byte 0xFF; flag != 0 (the new game) also rebuilds the object free list 1..699 in order; always resets the
 *  action-record free list (record i's byte 7 = i + 1, the last 0). The loader calls it with 0, so the object free list (and every record not on the map: carried items) is kept. */
export function gridClear(a: A4Mem, rebuild: boolean): void {
  for (let i = 0; i < 4096; i++) setL(a, CELL0 + 4 * i, EMPTY_CELL);
  a.setW(OBJ(0), 0); a.setB(OBJ(0) + 5, 0xff);
  if (rebuild) { for (let d2 = 0; d2 < 0x2bc; d2++) a.setW(OBJ(d2) + 0x12, d2 + 1); a.setW(-0x37cc, 0); }
  for (let d2 = 0; d2 < 0x100; d2++) a.setB(ACT + 8 * d2 + 7, d2 + 1);
  a.setB(0x1035, 0);
}

/** `+0x18F9E(id)`: the due long of the first queued type-1 event whose word is `id` (0 when none) */
export function monsterDue(a: A4Mem, id: number): number {
  let d3 = 0;
  for (let d2 = a.b(0x173f); d2 !== 0x96 && d3 === 0; d2 = a.b(QN(d2) + 9)) if (a.b(QN(d2) + 4) === 1 && a.w(QN(d2) + 0xa) === (id & 0xffff)) d3 = getL(a, QN(d2));
  return d3;
}

class Out {
  b: number[] = [];
  byte(v: number) { this.b.push(v & 0xff); }
  long(v: number) { this.b.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff); }
  mem(a: A4Mem, o: number, n: number) { for (let i = 0; i < n; i++) this.b.push(a.b(o + i)); }
}

/**
 * `+0x1900E(flag)` without its I/O: the current map's image. `free` (flag 1, the stairs follow-up `+0x1A578`) also frees every record it writes (+0x46, in the order the code does:
 * a monster's second record right after it is written, a chain record after its contents) and cancels the written events and every queued type 1 (monster) / 5 event (+0x55E);
 * every other queued event (buffs, timers) stays. flag 0 (the save game) leaves the map in memory. The game then writes the image at `TempDungeons` offset A4+0x1EDE[map - 1]
 * (Open MODE_OLDFILE, Seek, Write, Close); the cursor A4+0x1EDA it advances is not modelled.
 */
export function packMap(a: A4Mem, free: boolean): Uint8Array {
  const o = new Out();
  o.long(getL(a, 0x1750));
  o.byte(a.b(0x1f12));
  const sub = (id: number) => {   // +0x18DAE(id, flag)
    let d2 = isMon(a, id) ? a.w(OBJ(id) + 0xa) : a.w(OBJ(id) + 0xc);
    while (d2 !== 0) {
      o.mem(a, OBJ(d2), 20);
      if (isMon(a, d2)) { const s = a.w(OBJ(d2) + 0x10); o.mem(a, OBJ(s), 20); if (free) freeObject(a, s); }
      if (isBox(a, d2) || isMon(a, d2)) sub(d2);
      const d4 = d2; d2 = a.w(OBJ(d2) + 0x12);
      if (free) freeObject(a, d4);
    }
  };
  const acts = (id: number) => {   // +0x18F32(id)
    let d2 = a.b(OBJ(id) + 0xd); const d4 = d2; let d3 = true;
    while (d2 !== 0 && d3) { o.mem(a, ACT + 8 * d2, 8); d2 = a.b(ACT + 8 * d2 + 7); if (d2 === d4) d3 = false; }
  };
  const last = s8(a.b(0x1f12));
  if (last === 127) throw new Error('packMap: last row 127 never ends in the original (signed byte counter)');
  for (let row = 0; row <= last; row++) {
    let hi = -1, lo = 0x40;
    for (let c = 63; c >= 0; c--) if (getL(a, cellAt(row, c)) !== EMPTY_CELL) { if (c > hi) hi = c; if (c < lo) lo = c; }
    o.byte(lo); o.byte(hi);
    for (let c = lo; c <= hi; c++) {
      o.mem(a, cellAt(row, c), 4);
      let d2 = getL(a, cellAt(row, c)) & 0xfff;
      while (d2 !== 0) {
        o.mem(a, OBJ(d2), 20);
        if (isMon(a, d2)) {
          const s = a.w(OBJ(d2) + 0x10);
          o.mem(a, OBJ(s), 20);
          if (a.b(OBJ(s) + 0x13) !== 0) o.long(monsterDue(a, d2));
          if (free) freeObject(a, s);
        }
        if (isBox(a, d2) || isMon(a, d2)) sub(d2);
        else if (ACTION_TYPES.has(a.b(OBJ(d2) + 5))) acts(d2);
        const a3 = d2; d2 = a.w(OBJ(d2) + 0x12);
        if (free) freeObject(a, a3);
      }
    }
  }
  const at = o.b.length; o.b.push(0, 0);
  let count = 0;
  for (let d3 = a.b(0x173f); d3 !== 0x96;) {
    const d4 = a.b(QN(d3) + 4), next = a.b(QN(d3) + 9);
    if (d4 === 0x28 || d4 === 0x29 || d4 === 0x22) { o.mem(a, QN(d3), 12); count++; if (free) cancelEvent(a, d3); }
    if ((d4 === 1 || d4 === 5) && free) cancelEvent(a, d3);
    d3 = next;
  }
  o.b[at] = (count >> 8) & 0xff; o.b[at + 1] = count & 0xff;
  return Uint8Array.from(o.b);
}

/**
 * `+0x18852` after its Read: the grid clear `+0x1E4(0)`, then the image back into the map. Cells land verbatim (a non-empty chain gets the first id the free list gives, `+0x6`);
 * records are copied into ids popped from the free list in stream order (a monster's second record right after it; its byte +0xA is cleared, and when its byte +0x13 is set the
 * saved long is read and a type-1 event scheduled for it at long + elapsed, a1 = column, a2 = row, word = the monster); action chains are re-allocated from the action free list
 * (+0x18764: the structure's word +0xC becomes the first new record, a circular chain stays circular). Loot / contents (+0x18570) get the same treatment, their second records with
 * bytes +0xA and +0x13 cleared and no long. `elapsed` = A4+0x1750 - the saved clock when the saved clock is not later; the saved events are then re-scheduled at due + elapsed (a
 * frozen timer). When the saved clock is later, the events are skipped and `d6` (the caller's register D6, left uninitialised by the code) is used for the monsters.
 * `readOk` false = the Read returned 0: only the grid clear happens.
 */
export function unpackMap(a: A4Mem, img: Uint8Array, d6 = 0, readOk = true): void {
  gridClear(a, false);
  if (!readOk) return;
  let p = 0;
  const byte = () => (p < img.length ? img[p++] : (p++, 0));
  const long = () => ((byte() << 24) | (byte() << 16) | (byte() << 8) | byte()) >>> 0;
  const copy = (dst: number, n: number) => { for (let i = 0; i < n; i++) a.setB(dst + i, byte()); };
  const saved = long(), now = getL(a, 0x1750);
  let el = d6 >>> 0;
  if (!(saved > now)) el = (now - saved) >>> 0;
  a.setB(0x1f12, byte());
  const second = (d2: number, top: boolean, x: number, y: number) => {
    const d3 = allocObject(a);
    a.setW(OBJ(d2) + 0x10, d3);
    copy(OBJ(d3), 20);
    a.setB(OBJ(d3) + 0xa, 0);
    if (!top) a.setB(OBJ(d3) + 0x13, 0);
    else if (a.b(OBJ(d3) + 0x13) !== 0) { const due = long(); scheduleEvent(a, 1, (due + el) >>> 0, x & 0xff, y & 0xff, 0, 0, d2); }
  };
  const sub = (id: number) => {   // +0x18570
    const fld = isMon(a, id) ? 0xa : 0xc;
    if (a.w(OBJ(id) + fld) === 0) return;
    let d2 = allocObject(a);
    a.setW(OBJ(id) + (isMon(a, id) ? 0xa : 0xc), d2);
    while (d2 !== 0) {
      copy(OBJ(d2), 20);
      if (isMon(a, d2)) second(d2, false, 0, 0);
      if (isBox(a, d2) || isMon(a, d2)) sub(d2);
      if (a.w(OBJ(d2) + 0x12) !== 0) { const d3 = d2; d2 = allocObject(a); a.setW(OBJ(d3) + 0x12, d2); } else d2 = 0;
    }
  };
  const acts = (id: number) => {   // +0x18764
    let d3 = a.b(OBJ(id) + 0xd); const d6_ = d3; let d5 = true, d4 = 0, d2 = 0; const d7 = a.b(ACT_FREE);
    while (d3 !== 0 && d5) {
      d2 = a.b(ACT_FREE);
      a.setB(ACT_FREE, a.b(ACT + 8 * d2 + 7));
      copy(ACT + 8 * d2, 8);
      d3 = a.b(ACT + 8 * d2 + 7);
      a.setB(ACT + 8 * d2 + 7, 0);
      if (d4 !== 0) a.setB(ACT + 8 * d4 + 7, d2);
      d4 = d2;
      if (d3 === d6_) d5 = false;
    }
    if (!d5) a.setB(ACT + 8 * d2 + 7, d7);
    if (a.w(OBJ(id) + 0xc) !== 0) a.setW(OBJ(id) + 0xc, d7);
  };
  for (let row = 0; row <= s8(a.b(0x1f12)); row++) {
    const first = byte(), lastc = byte();
    for (let col = s8(first); col <= s8(lastc); col++) {
      const c = cellAt(row, col);
      copy(c, 4);
      if ((getL(a, c) & 0xfff) === 0) continue;
      let d2 = allocObject(a);
      setL(a, c, ((getL(a, c) & 0xfffff000) + d2) >>> 0);
      while (d2 !== 0) {
        copy(OBJ(d2), 20);
        if (isMon(a, d2)) second(d2, true, col, row);
        if (isBox(a, d2) || isMon(a, d2)) sub(d2);
        else if (ACTION_TYPES.has(a.b(OBJ(d2) + 5))) acts(d2);
        if (a.w(OBJ(d2) + 0x12) !== 0) { const d3 = d2; d2 = allocObject(a); a.setW(OBJ(d3) + 0x12, d2); } else d2 = 0;
      }
    }
  }
  if (saved > now) return;
  const count = (byte() << 8) | byte();
  for (let i = 1; i <= count; i++) {
    const r = Array.from({ length: 12 }, byte);
    const due = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
    scheduleEvent(a, r[4], (due + el) >>> 0, r[5], r[6], r[7], r[8], (r[10] << 8) | r[11]);
  }
}

/** the 13 per-map images of a `bcdfs` file as the loader reads them back from a fresh `TempDungeons` (offset table at the front, offsets relative to its end; map 13 reads 40000 B) */
export function bcdfsSlots(raw: Uint8Array): Uint8Array[] {
  const off = (i: number) => ((raw[4 * i] << 24) | (raw[4 * i + 1] << 16) | (raw[4 * i + 2] << 8) | raw[4 * i + 3]) >>> 0;
  return Array.from({ length: 13 }, (_, m) => raw.slice(52 + off(m), Math.min(raw.length, 52 + (m < 12 ? off(m + 1) : off(m) + MAP13_READ))));
}
