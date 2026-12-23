/**
 * Wizardry 6 (Amiga): the game's save LAB_0870 (CODE+0x13212) and the reader LAB_039E (CODE+0x6e22) of a saved or a new game (game-rules section 38,
 * pass 33). Harness-checked against Bane's own code under Unicorn (`oracle/savegame.py`, `__tests__/savegame.test.ts`): the file written, every byte of
 * memory either routine changes, the return value and the display after it.
 *
 * The file (SAVEGAME.DBS; NEWGAME.DBS has the same layout with no members): the 414-byte header block (A4-30310: the persistent trigger tables, the four
 * path strings, the configuration), then 16 level records (maze block 1346 + entities 1740; only the first 14 are levels, the last two are written
 * as zeros), a 66-byte party block, then one 432-byte record per member in the order of the party memory.
 *
 * What the reader does NOT restore (all in the game, not the remake's choice):
 *  - the configuration bytes and the path strings: the ones in memory are kept over the file's;
 *  - the order set by ORDER (A4-15330 / -15318): positions are given out again in record order;
 *  - the roster slots of the members (A4-15330): not in the file;
 *  - everything outside the file: the random generator, the NPC record and the meeting globals, the maze walk's scratch state. The level load that
 *    follows (LAB_073F) also clears the water-crossing word A4-18136 except on level 8.
 *
 * Disk handling (drive paths, the change-disk prompt LAB_0093) is not ported: the caller supplies the file.
 */
import type { W6Bytes } from './combat-screen';
import { stripMessage } from './msgwin';
import { memberBox, type W6Screen, type W6PlayWindows, type W6StatusTables } from './screen';
import { freePosition } from './chargen';

export const SAVE = { header: 414, sec2: 1346, sec3: 1740, levels: 14, records: 16, party: 66, member: 432 } as const;
export const SAVE_MSG = { saving: 0x8d1, error: 0x8d2, loading: 0x8d3 } as const;
/** bytes of a file with `count` members */
export const saveSize = (count: number): number => SAVE.header + SAVE.records * (SAVE.sec2 + SAVE.sec3) + SAVE.party + count * SAVE.member;

const HDR = -30310, PATHS = -29982, CONFIG = -29902, DELAY = -18602, REC = -17922, PARTY = -15306, POS = -15318, TRANS = -18290, LEVEL = -18340;
const CUR2 = -18462, CUR3 = -18458;
/** the party block's words in file order (offset 2k): the level first */
export const PARTY_WORDS = [-18340, -18338, -18336, -18334, -18332, -18330, -18328, -18326, -18324, -18322, -18320, -18318, -18316, -18314] as const;
const PARTY_LONGS = [-18302, -18298, -18294] as const, EFFECTS = -18138, NEFFECTS = 12;

const s16 = (v: number) => (v << 16) >> 16;
const long = (m: W6Bytes, a: number) => ((m.u16(a) << 16) | m.u16(a + 2)) >>> 0;
const bytes = (m: W6Bytes, a: number, n: number): Uint8Array => { const out = new Uint8Array(n); for (let k = 0; k < n; k++) out[k] = m.u8(a + k); return out; };
const put = (m: W6Bytes, a: number, b: Uint8Array): void => { for (let k = 0; k < b.length; k++) m.w8(a + k, b[k]!); };

/** where the game's level cache is (the pointers A4-18454 / -18398) */
export interface LevelCache { sec2(level: number): number; sec3(level: number): number }

export interface SaveCtx {
  m: W6Bytes; a4: number; cache: LevelCache;
  s: W6Screen; ws: W6PlayWindows; msg(id: number): string | undefined;
}

/**
 * LAB_0870: the file. In memory first: the level being walked goes back into the cache and its transient trigger bits into the persistent table of the
 * header block. The screen: the row-18 line 0x8d1.
 */
export function saveGame(c: SaveCtx): Uint8Array {
  const { m, a4, s, ws } = c;
  s.fillDivider(ws.row18, ws.row18, 0);
  s.dividerMark(ws.row24, ws.row18, 0);
  if (ws.cmd) s.redraw(ws.cmd);
  s.flush();
  stripMessage(s, ws, SAVE_MSG.saving, c.msg);
  const level = s16(m.u16(a4 + LEVEL)), count = s16(m.u16(a4 + PARTY));
  put(m, c.cache.sec2(level), bytes(m, long(m, a4 + CUR2), SAVE.sec2));
  put(m, c.cache.sec3(level), bytes(m, long(m, a4 + CUR3), SAVE.sec3));
  put(m, a4 + HDR + level * 10, bytes(m, a4 + TRANS + level * 10, 10));
  const out = new Uint8Array(saveSize(count));
  let p = 0;
  const write = (b: Uint8Array) => { out.set(b, p); p += b.length; };
  write(bytes(m, a4 + HDR, SAVE.header));
  for (let l = 0; l < SAVE.records; l++) {
    write(l < SAVE.levels ? bytes(m, c.cache.sec2(l), SAVE.sec2) : new Uint8Array(SAVE.sec2));
    write(l < SAVE.levels ? bytes(m, c.cache.sec3(l), SAVE.sec3) : new Uint8Array(SAVE.sec3));
  }
  const block = new Uint8Array(SAVE.party), v = new DataView(block.buffer);
  PARTY_WORDS.forEach((d, k) => v.setUint16(2 * k, m.u16(a4 + d)));
  PARTY_LONGS.forEach((d, k) => v.setUint32(28 + 4 * k, long(m, a4 + d)));
  for (let k = 0; k < NEFFECTS; k++) v.setUint16(40 + 2 * k, m.u16(a4 + EFFECTS + 2 * k));
  v.setUint16(64, count);
  write(block);
  for (let i = 0; i < count; i++) write(bytes(m, a4 + REC + i * SAVE.member, SAVE.member));
  return out;
}

export interface LoadCtx extends SaveCtx {
  tables: W6StatusTables;
  /** LAB_0371: portrait `id` into the font tiles of party position `pos` */
  portrait(id: number, pos: number): void;
  /** the pause and the sound of a failed read (LAB_0384), and the door opening of a new game (LAB_036F) */
  refused?(): void;
  doors?(): void;
}

/** 1 = a new game (NEWGAME.DBS): the party stays as it was formed; 'resume' (SAVEGAME.DBS): the file's members become the party */
export type LoadKind = 'new' | 'resume';

/** LAB_0384: the error line (the sound and the pause are the caller's) */
function failed(c: LoadCtx): false {
  stripMessage(c.s, c.ws, SAVE_MSG.error, c.msg);
  c.refused?.();
  return false;
}

/**
 * LAB_039E(1 = resume, 0 = new) with `file` (null = the open failed). False = the game's -1: what had been read by then stays in memory, as in the
 * game. A read that returns at least one byte counts as good (the game tests only for that).
 */
export function loadGame(c: LoadCtx, file: Uint8Array | null, kind: LoadKind): boolean {
  const { m, a4, s, ws } = c;
  if (!file) return failed(c);
  s.fillDivider(ws.row18, ws.row18, 0);
  s.flush();
  if (kind === 'new') c.doors?.();
  else stripMessage(s, ws, SAVE_MSG.loading, c.msg);
  let p = 0;
  // the read buffers are not cleared by the game: a short read leaves the previous level's tail in them
  const read = (into: Uint8Array): boolean => {
    const chunk = file.subarray(p, p + into.length);
    into.set(chunk); p += chunk.length;
    return chunk.length > 0;
  };
  const old = bytes(m, a4 + HDR, SAVE.header);
  const hdr = bytes(m, a4 + HDR, SAVE.header);
  const okHdr = read(hdr);
  put(m, a4 + HDR, hdr);
  if (!okHdr) return failed(c);
  // the path strings (strcpy of four 20-byte fields) and the six configuration bytes of the block that was in memory
  for (let k = 0; k < 4; k++) {
    const from = PATHS - HDR + 20 * k;
    let n = 0;
    while (old[from + n]) n++;
    put(m, a4 + PATHS + 20 * k, old.subarray(from, from + n + 1));
  }
  put(m, a4 + CONFIG, old.subarray(CONFIG - HDR, CONFIG - HDR + 6));
  m.w16(a4 + DELAY, m.u8(a4 + CONFIG + 1));
  const two = new Uint8Array(SAVE.sec2), three = new Uint8Array(SAVE.sec3);
  for (let l = 0; l < SAVE.records; l++) {
    if (!read(two) || !read(three)) return failed(c);
    if (l < SAVE.levels) { put(m, c.cache.sec2(l), two); put(m, c.cache.sec3(l), three); }
  }
  const block = new Uint8Array(SAVE.party), v = new DataView(block.buffer);
  if (!read(block)) return failed(c);
  PARTY_WORDS.forEach((d, k) => m.w16(a4 + d, v.getUint16(2 * k)));
  PARTY_LONGS.forEach((d, k) => { const x = v.getUint32(28 + 4 * k); m.w16(a4 + d, x >>> 16); m.w16(a4 + d + 2, x & 0xffff); });
  for (let k = 0; k < NEFFECTS; k++) m.w16(a4 + EFFECTS + 2 * k, v.getUint16(40 + 2 * k));
  if (kind === 'resume') {
    m.w16(a4 + PARTY, 0);
    const rec = new Uint8Array(SAVE.member), saved = s16(v.getUint16(64));
    for (let i = 0; i < saved; i++) {
      if (!read(rec)) return failed(c);
      const n = s16(m.u16(a4 + PARTY));
      m.w16(a4 + POS + 2 * n, freePosition(m, a4, n));
      put(m, a4 + REC + n * SAVE.member, rec);
      m.w16(a4 + PARTY, n + 1);
    }
  }
  for (let i = 0; i < s16(m.u16(a4 + PARTY)); i++) {
    const rec = bytes(m, a4 + REC + i * SAVE.member, SAVE.member), pos = s16(m.u16(a4 + POS + 2 * i));
    c.portrait(rec[412]!, pos);
    memberBox(s, ws, i, rec, pos, c.tables);
  }
  return true;
}
