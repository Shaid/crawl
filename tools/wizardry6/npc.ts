/**
 * Wizardry 6 (Amiga): the NPC meeting module (game-rules section 22, pass 17), round 1. Original TypeScript derived from the disassembly only,
 * diffed against the game under Unicorn (oracle/npc.py -> oracle/npc-*-vectors.json, __tests__/npc.test.ts).
 *
 * Top-level state 0x12 (map entity kind 5, its operand in A4-15102 = the NPC's index) runs LAB_1811 (CODE+0x41ac2) -> LAB_1A1F (CODE+0x47a4a):
 *  - `npcSetup`: LAB_1811's and LAB_1A1F's first writes, LAB_1A13 (scene list, formation grid, the NPC record of scenario section 5 into
 *    A4-8958, the NPC's saved word A4-30142 + 2n into A4-8798, state 5) and LAB_1A0D (the stock roll from section 7, then LAB_1982 / LAB_1985:
 *    the stock list and each stocked item's name, kind, damage word and price from section 1);
 *  - `npcOpen` / `npcClose`: LAB_1A1F's windows (the name window, the command window deferred) and its end (LAB_1A1A frees the scene);
 *  - `npcMeeting`: the meeting loop LAB_19EB (CODE+0x471cc): the NPC's always-run scripts, the option menu, the eight actions, the leave and
 *    fight exits and the closing event (LAB_18A5 with event 6 after a fight, else 7);
 *  - `npcMenu`: the option menu LAB_17BB (CODE+0x40b0c) with its input wait LAB_178E (CODE+0x40612).
 *
 * Not ported in round 1 (they stay effects, named as the harness logs them): the NPC picture LAB_194A, the talk unit (JT -32166 and its init
 * JT -32178), trade LAB_19C9, spell LAB_1975, use LAB_1972, steal LAB_19D5, the script processor LAB_1848, the event triggers LAB_18A5, the
 * member pick LAB_17D9, the greeting box LAB_17B4, the timed row-18 message LAB_19A0 and the scene end LAB_1776. The caller answers the
 * script processor and the member pick (`MeetingIO`).
 *
 * NPC record (section 5, 142 bytes, A4-8958; record offset = displacement + 8958): +0 name; +16 eight 6-byte event triggers; +64 13-word
 * script table; +106 greeting message; +114 price percentage; +126..+133 always-run script indices; +134 the monster fought; +135 picture;
 * +139 stock record (section 7); +140 sound; +141 flags. Party record P(i) = A4-17922 + 432 i: +360 + n = the party's attitude byte for NPC n.
 */
import type { PickNote } from './combat-menu';
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { printMessage } from './screen';
import { regionsOf, hitRegion } from './combat-menu';

type Msg = (id: number) => string | undefined;
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
const hex32 = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');

/** A4 displacements of the module */
export const ND = {
  npc: -8816, record: -8958, keys: -7886, state: -18610, after: -18608, party: -15306, rec: -17922, leave: -8806, steal: -8804, d8802: -8802,
  sound: -8814, bonus: -8808, greeting: -8852, scripts: -8832, monster: -8824, stockRec: -8819, price: -8844, stock: -8796, stockIdx: -8736,
  stockN: -8676, operand: -15102, regions: -18592, mouse: -18598, clicked: -18596, click: -18594, blink: -10596, scene: -15132,
} as const;
/** LAB_19EB's options (message 0x5fa + index) in its jump table's order */
export const NPC_OPT = { talk: 0, trade: 1, spell: 2, use: 3, pool: 4, steal: 5, fight: 6, leave: 7 } as const;
/** the member-pick prompts (LAB_17D9's message) per option */
const PICK_MSG = [0x5e8, 0x5dd, 0x5ea, 0x5eb, 0x5ef, 0x5e7] as const;

export interface NpcCtx {
  m: W6Bytes; a4: number; random(n: number): number; scene?: NpcSceneHooks;
  /** LAB_17F8(member, hand): the hand's weapon block back to bare hands when its item is gone; the harness stubs the call, so its replays leave this out and only log it */
  hand?(who: number, k: number): void;
}
/**
 * The meeting's picture calls (pass 21, npc-scene.ts): the engine runs none of them (the scene is display state, drawn by the shell on its own
 * layer and generator), the shell's view records them in order to play them. `m` is the meeting's memory at the call (the formation grid A4-15160).
 */
export interface NpcSceneHooks {
  /** LAB_194A: the NPC's picture (record +135) and sound (+140), then the slide-in LAB_1776(0) */
  open?(m: W6Bytes): void;
  /** LAB_1764(pic, slot) */
  load?(pic: number, slot: number): void;
  /** LAB_1709(slot, col) */
  init?(slot: number, col: number): void;
  /** LAB_1774: a whole frame of the scene as the grid stands in `m` */
  frame?(m: W6Bytes): void;
  /** LAB_1776(flag): the slide (1 = out, at the end of a meeting the party left) */
  slide?(flag: number): void;
  /** LAB_1796(n): the timed pause, n x 10 scene steps */
  pause?(n: number): void;
  /** LAB_1769 in an input wait (LAB_178E): one scene step for each click the wait does not take (a key that is there is read before the step) */
  step?(): void;
}
const G = (c: NpcCtx, d: number) => c.a4 + d;
const w = (c: NpcCtx, d: number) => s16(c.m.u16(G(c, d)));
const P = (c: NpcCtx, i: number) => G(c, ND.rec) + s16(i) * 0x1b0;

// ---- set-up --------------------------------------------------------------------------------------------------------------------------------
export interface NpcSetupIO {
  /** ReadSection (CODE+0x9fc): record `idx` of scenario section `sec` (5: 142 bytes, 7: 40 bytes, 1: 74 bytes) */
  read(sec: number, idx: number): Uint8Array;
  /** JT -32040: a fresh block of `n` bytes (the 12 scene entries) */
  alloc(n: number): number;
  /** LoadMessage (CODE+0x872) of message `id` into `addr` (the harness logs the call and leaves the buffer; the engine writes the text) */
  message?(id: number, addr: number): void;
  /** LAB_194A, which LAB_1A1F calls between LAB_1A13 and the stock roll LAB_1A0D (the picture, its sound, the slide-in: npc-scene.ts) */
  picture?(): void;
}

function readSec(io: NpcSetupIO, fx: Effect[], sec: number, idx: number): Uint8Array {
  fx.push(['read', hex16(sec) + hex16(idx)]);
  return io.read(sec, idx & 0xffff);
}

/** LAB_1811 + the start of LAB_1A1F + LAB_1A13 + LAB_1A0D: everything the meeting reads before its first picture */
export function npcSetup(c: NpcCtx, io: NpcSetupIO, fx: Effect[]): void {
  const { m } = c;
  m.w16(G(c, ND.blink), 0xffff);
  m.w16(G(c, ND.npc), m.u16(G(c, ND.operand)));
  m.w16(G(c, -7876), 0); m.w16(G(c, -7874), 0);
  m.w16(G(c, -8800), 4);
  // LAB_1A13
  fx.push(['jt-32676', hex16(0x5dc)]);
  io.message?.(0x5dc, G(c, ND.keys));
  m.w16(G(c, ND.state), 5);
  for (let k = 0; k < 12; k++) {
    const a = io.alloc(0x18);
    m.w16(G(c, -15238) + 4 * k, a >>> 16); m.w16(G(c, -15238) + 4 * k + 2, a);
    m.w8(a + 20, 0xff);
  }
  m.w16(G(c, -15190), 0);
  m.w16(G(c, ND.scene), 0xfffe);
  for (let k = 0; k < 10; k++) m.w16(G(c, -15160) + 2 * k, 0);
  for (let k = 0; k < 3; k++) m.w8(G(c, -15096) + k + 4, 0xff);
  for (let k = 0; k < 50; k++) m.w16(G(c, -9060) + 2 * k, 0);
  m.w16(G(c, -8960), 0);
  const npc = w(c, ND.npc);
  const rec = readSec(io, fx, 5, npc);
  for (let k = 0; k < 142; k++) m.w8(G(c, ND.record) + k, rec[k] ?? 0);
  const src = G(c, -30142) + 2 * npc;
  const b0 = m.u8(src), b1 = m.u8(src + 1);
  m.w8(G(c, -8798), b0); m.w8(G(c, -8797), b1);
  m.w16(G(c, -8812), 0); m.w16(G(c, -8810), 0);
  io.picture?.();
  stockRoll(c, io, fx);
}

/** LAB_1A0D (CODE+0x4778e): roll the NPC's stock from section 7, then the list (LAB_1982) and the item cache (LAB_1985) */
function stockRoll(c: NpcCtx, io: NpcSetupIO, fx: Effect[]): void {
  const { m } = c;
  let n = 0;
  const sr = m.u8(G(c, ND.stockRec));
  if (sr !== 0) {
    const r = readSec(io, fx, 7, sr);
    for (let e = 0; e < 6; e++) {
      const o = 6 * e;
      let id = s16((r[o]! << 8) | r[o + 1]!), left = s16((r[o + 2]! << 8) | r[o + 3]!);
      if (r[o + 4] !== 2 || id <= 0) continue;
      while (n < 29 && left > 0) {
        if (c.random(100) < r[o + 5]!) { m.w16(G(c, ND.stock) + 2 * n, id); n++; }
        id = s16(id + 1); left = s16(left - 1);
      }
    }
  }
  m.w16(G(c, ND.stock) + 2 * n, 0);
  stockList(c);
  stockCache(c, io, fx);
}

/** LAB_1982 (CODE+0x45e78): the indices of the stock entries > 0, and their count A4-8676 */
export function stockList(c: NpcCtx): void {
  const { m } = c;
  let n = 0;
  for (let i = 0; i < 30; i++) if (s16(m.u16(G(c, ND.stock) + 2 * i)) > 0) { m.w16(G(c, ND.stockIdx) + 2 * n, i); n++; }
  m.w16(G(c, ND.stockN), n);
}

/** LAB_1985 (CODE+0x45ebc): per listed stock entry, the item's name (16-byte slots A4-9758), kind, damage word, price and four more bytes */
export function stockCache(c: NpcCtx, io: NpcSetupIO, fx: Effect[]): void {
  const { m } = c;
  for (let k = 0; k < w(c, ND.stockN); k++) {
    const i = s16(m.u16(G(c, ND.stockIdx) + 2 * k));
    const r = readSec(io, fx, 1, m.u16(G(c, ND.stock) + 2 * i));
    for (let j = 0; ; j++) { const b = r[j] ?? 0; m.w8(G(c, -9758) + 16 * i + j, b); if (!b) break; }   // strcpy
    const kind = r[60]!;
    m.w8(G(c, -8494) + i, kind);
    const dmg = ((r[22]! * r[23]!) + ((r[20]! << 8) | r[21]!)) & 0xffff;
    m.w16(G(c, -8674) + 2 * i, dmg);
    let price = ((r[16]! << 24) | (r[17]! << 16) | (r[18]! << 8) | r[19]!) | 0;
    if (m.u8(G(c, -31716) + kind) === 1) price = Math.imul(s16(dmg), price);
    const v = Math.trunc(Math.imul(price, w(c, ND.price)) / 100) | 0;
    m.w16(G(c, -8614) + 4 * i, v >>> 16); m.w16(G(c, -8614) + 4 * i + 2, v);
    m.w8(G(c, -8464) + i, r[61]!);
    for (let j = 0; j < 2; j++) { m.w8(G(c, -8434) + 2 * i + j, r[54 + j]!); m.w8(G(c, -8374) + 2 * i + j, r[56 + j]!); }
    m.w8(G(c, -8314) + i, r[58]!);
  }
}

// ---- the screen ----------------------------------------------------------------------------------------------------------------------------
export interface NpcUi { s: W6Screen; ws: W6PlayWindows; msg: Msg }
const bytesOf = (t: string | undefined): Uint8Array => { const s = t ?? ''; const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
function cstr(m: W6Bytes, a: number, max = 64): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}

/** LAB_1761 (CODE+0x3ff76): message 0xdaf on row 18 at column 22 */
function row18Head(u: NpcUi): void {
  const { s, ws } = u;
  s.begin(ws.row18); s.gotoxy(ws.row18, 0x16, 0); printMessage(s, 0xdaf, ws.row18, 0x12, u.msg); s.end(ws.row18);
}
/** LAB_1762 (CODE+0x3ffb4): the row-18 line, `text` centred on column 10 (less `arg / 2`) */
export function row18Line(u: NpcUi, text: Uint8Array, arg: number): void {
  const { s, ws } = u;
  s.fillDivider(ws.row18, ws.row18, 0); s.dividerMark(ws.row18, ws.row18, 0);
  row18Head(u);
  s.begin(ws.row18); s.gotoxy(ws.row18, 10 - Math.trunc((text.length + arg + 1) / 2), 0); s.putsTile(ws.row18, text, 3); s.end(ws.row18);
}

/** LAB_1A1F's windows (CODE+0x47a68..0x47aae): row 18 refilled, the command window deferred, the name window (LAB_1763) */
export function npcOpen(u: NpcUi, m: W6Bytes, a4: number): W6Win {
  const { s, ws } = u;
  s.fillDivider(ws.row18, ws.row18, 0);
  if (ws.cmd) s.begin(ws.cmd);
  const win = s.create(0x14, 0x13, 0x14, 5, 0x0a, -1, 0, 0);
  row18Head(u);
  s.begin(win);
  s.clear(win, 1);
  s.gotoxy(win, 0, 0);
  s.putText(win, 0x31, 6);
  win.cx = (win.cx + 1) & 0xff;
  s.putsText(win, cstr(m, a4 + ND.record, 16), 14);
  s.gotoxy(win, 0x13, 0);
  s.putText(win, 0x31, 9);
  s.end(win);
  return win;
}
/** LAB_1A1F's end (CODE+0x47ab4..0x47ad6): the name window closed, row 18 refilled, the command window back */
export function npcClose(u: NpcUi, name: W6Win): void {
  const { s, ws } = u;
  s.destroy(name, 0);
  s.fillDivider(ws.row18, ws.row18, 0);
  if (ws.cmd) s.end(ws.cmd);
}

// ---- the option menu -----------------------------------------------------------------------------------------------------------------------
/** `leave` is the remake's own input (not the game's): Esc at a typed line, see npc-talk.ts `lineInput`; every other wait ignores it. The game's: a key (getkey's byte), a click (screen pixels), an idle frame (LAB_1769's scene step; display only) or a stubbed routine's answer */
export type NpcInput = { key: number } | { click: [number, number] } | { tick: true } | { pick: number } | { leave: true };
export interface NpcWait {
  /** 'menu': LAB_17BB's input wait; 'pick': the member pick LAB_17D9's input wait (the same reader LAB_178E; `askPick`, the round-1
   *  stand-in, answers `{ pick }` instead); 'line': the talk unit's line reader LAB_1781 (keys only, npc-talk.ts); 'more': its key wait
   *  LAB_179C (Return or a click); 'delay': the timed pause LAB_1796 (npc-trade.ts; the harness stubs it: a test answers it with
   *  `{ tick }`, the engine with the player's next key or click, which the game's pause also ends on) */
  kind: 'menu' | 'pick' | 'line' | 'more' | 'delay';
  /** the pick's prompt message */
  msg?: number;
  /** the region table A4-18592 up to its terminator: [x0, y0, x1, y1] in cells, inclusive */
  regions: [number, number, number, number][];
  /** for a screen that offers the answers itself (view only, nothing of the game reads it): what the regions stand for, the stage of the spell pick, and the member who trades, casts or uses */
  pick?: PickNote; prompt?: string; member?: number;
}
/** what an input wait tells beside its regions */
export type NpcNote = Pick<NpcWait, 'pick' | 'member'>;
/** the lines typed in a meeting, as their wait's `pick.ask` names them: TALK's, a question of the NPC's own, a gift of gold */
export const NPC_LINE = { talk: 0x5e9, question: -2, gold: 0x62d } as const;

/** LAB_178E (CODE+0x40612): a key from the string at `keys` (its index) or, in mouse mode, a click in a region (its number) */
export function* npcInput(c: NpcCtx, keys: number, kind: NpcWait['kind'] = 'menu', msg?: number, note?: NpcNote): Generator<NpcWait, { v: number; click: boolean }, NpcInput> {
  const { m } = c;
  m.w16(G(c, ND.clicked), 0);
  for (;;) {
    const inp = yield { kind, regions: regionsOf(m, c.a4), ...(msg !== undefined ? { msg } : {}), ...note };
    if ('key' in inp) {
      let k = inp.key & 0xff;
      if (k >= 0x61 && k < 0x80) k &= 0xdf;          // getkey upper-cases a..z
      for (let j = 0; j < 256; j++) {                  // LAB_028F
        const b = m.u8(keys + j);
        if (!b) break;
        if (b === k) return { v: j, click: false };
      }
      continue;
    }
    if ('click' in inp) {
      m.w16(G(c, ND.click), 0);
      // a click the wait does not take: LAB_1769, the scene's step (CODE+0x40666), then the poll again
      if (s16(m.u16(G(c, ND.mouse))) !== 1) { c.scene?.step?.(); continue; }
      const k = hitRegion(m, c.a4, inp.click[0], inp.click[1]);
      if (k < 0) { c.scene?.step?.(); continue; }
      m.w16(G(c, ND.click), 1); m.w16(G(c, ND.clicked), 1);
      return { v: k, click: true };
    }
    // { tick }: LAB_1769, the scene's frame
    c.scene?.step?.();
  }
}

/** LAB_0089: region k */
function region(c: NpcCtx, k: number, x0: number, y0: number, x1: number, y1: number): void {
  const a = G(c, ND.regions) + 4 * k;
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
}

/**
 * LAB_17BB (CODE+0x40b0c): the offered entries of `opts` (1 = offered, -1 ends) as messages msgBase + index in columns of `rows`; with
 * `flag` 1 a cancel entry on row 18 (messages 0x7eb / 0x7ec). Returns the option index, or -1.
 */
export function* npcMenu(c: NpcCtx, u: NpcUi, win: W6Win, msgBase: number, opts: number[], x0: number, y0: number, xstep: number, rows: number,
  hi: number, flag: number, sel0: number, note?: { member?: number; amount?: number; slot?: number }): Generator<NpcWait, number, NpcInput> {
  const { s, ws } = u, { m } = c;
  const mouse = () => s16(m.u16(G(c, ND.mouse)));
  const r18 = ws.row18;
  let cx = 0, cy = 0;
  const cancelTile = bytesOf(u.msg(0x7eb)), cancelText = bytesOf(u.msg(0x7ec));
  if (flag === 1) {
    cx = r18.cx; cy = r18.cy;
    if (mouse() === 1) s.putsTile(r18, cancelTile, 3); else s.putsText(r18, cancelText, -hi);
  }
  const pos = (k: number) => ({ x: Math.trunc(k / rows) * xstep + x0, y: (k % rows) + y0 });
  const buf: Uint8Array[] = [], map: number[] = [];
  let count = 0;
  for (let j = 0; opts[j] !== -1; j++) {
    if (opts[j] !== 1) continue;
    const { x, y } = pos(count);
    s.gotoxy(win, x, y);
    buf[count] = bytesOf(u.msg(msgBase + j)).subarray(0, 14);
    if (mouse() === 0 && flag === 0 && count === sel0) s.putsText(win, buf[count]!, -hi); else s.putsTile(win, buf[count]!, 3);
    map[count] = j;
    region(c, count, win.x + x, win.y + y, buf[count]!.length + win.x + x - 1, win.y + y);
    count++;
  }
  region(c, count, 0xff, 0, 0, 0);
  if (flag === 1) {
    region(c, count, r18.x + cx, r18.y + cy, cancelText.length + r18.x + cx - 1, r18.y + cy);
    region(c, count + 1, 0xff, 0, 0, 0);
  }
  let sel = flag === 1 ? -1 : sel0;
  const normal = (k: number) => { const { x, y } = pos(k); s.gotoxy(win, x, y); s.putsTile(win, buf[k] ?? new Uint8Array(0), 3); };
  for (;;) {
    if (mouse() === 0) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, cancelText, -hi); }
      else { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, buf[sel] ?? new Uint8Array(0), -hi); }
    }
    const { member, ...more } = note ?? {};
    const r = yield* npcInput(c, G(c, ND.keys), 'menu', undefined, { pick: { items: [...map.slice(0, count), ...(flag === 1 ? [-1] : [])], ask: msgBase, ...(mouse() === 0 ? { at: sel === -1 ? -1 : map[sel]! } : {}), ...more }, ...(member !== undefined ? { member } : {}) });
    if (r.click) { sel = r.v < count ? r.v : -1; break; }
    if (r.v === 1) { if (sel !== -1 && sel - rows >= 0) { normal(sel); sel -= rows; } }
    else if (r.v === 2) {
      if (sel !== -1) {
        if (sel % rows > 0) { normal(sel); sel--; }
        else if (flag === 1) { normal(sel); sel = -1; }
      }
    } else if (r.v === 3) { if (sel !== -1 && sel + rows < count) { normal(sel); sel += rows; } }
    else if (r.v === 4) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, cancelTile, 3); sel = 0; }
      else if (sel % rows < rows - 1 && sel + 1 < count) { normal(sel); sel++; }
    } else if (r.v === 5) break;
  }
  return sel === -1 ? -1 : map[sel] ?? 0;
}

// ---- the meeting loop ----------------------------------------------------------------------------------------------------------------------
export interface MeetingIO {
  /** LAB_17BB on the meeting window (`win` = null without a screen; the harness's footprint family answers it from a script) */
  menu(win: W6Win | null, opts: number[]): Generator<NpcWait, number, NpcInput>;
  /** LAB_17D9(msg, 1): a party member, or -1 */
  pick(msg: number): Generator<NpcWait, number, NpcInput>;
  /** LAB_1848(member, script): 1 ends the meeting at once (npc-script.ts `runScript` / `runScriptGen`) */
  script(member: number, idx: number): number | Generator<NpcWait, number, NpcInput>;
  /** LAB_18A5(member, event, w, b1, b2): the NPC's triggers for an event (npc-script.ts `eventTrigger`); absent: only logged */
  event?(member: number, event: number, w: number, b1: number, b2: number): number | Generator<NpcWait, number, NpcInput>;
  /** JT -32166 = LAB_1B35(member): the talk unit (npc-talk.ts `talk`); absent: only logged */
  talk?(member: number): Generator<NpcWait, void, NpcInput>;
  /** the window handle JT -32748 returns (the footprint harness's stub returns 0) */
  window?(): number;
  /** the screen, when the meeting draws */
  ui?: NpcUi;
  /** LAB_17B4(msg, mode): the greeting box (npc-scene.ts `greetingBox`); absent: only logged */
  greeting?(msg: number, mode: number): Generator<NpcWait, void, NpcInput>;
  /** LAB_19C9(member): TRADE (npc-trade.ts `trade`); absent: only logged */
  trade?(member: number): Generator<NpcWait, void, NpcInput>;
  /** LAB_1975(win, member): SPELL (npc-magic.ts `castSpell`); absent: only logged */
  spell?(win: W6Win | null, member: number): Generator<NpcWait, void, NpcInput>;
  /** LAB_1972(win, member): USE (npc-magic.ts `useItem`); absent: only logged */
  use?(win: W6Win | null, member: number): Generator<NpcWait, void, NpcInput>;
  /** LAB_19D5(member): STEAL (npc-trade.ts `steal`); absent: only logged */
  steal?(member: number): Generator<NpcWait, void, NpcInput>;
  /** LAB_19A0(msg): the timed row-18 line (npc-trade.ts `refuse`); absent: only logged */
  refuse?(msg: number): Generator<NpcWait, void, NpcInput>;
}
export type MeetingEnd = 'script' | 'leave' | 'fight';

/** LAB_19E6 (CODE+0x4716e): the member can act (condition 0, not exhausted); else sound 0 */
export function canAct(c: NpcCtx, who: number, fx: Effect[]): boolean {
  const { m } = c, p = P(c, who);
  let ok = m.u8(p + 417) === 0;
  if (m.u8(p + 292) > 0 || m.u8(p + 293) > 0) ok = false;
  if (!ok) fx.push(['jt-32634', hex16(0)]);
  return ok;
}
/** LAB_175E (CODE+0x3ff20): every member's gold to `who` */
export function poolGold(c: NpcCtx, who: number): void {
  const { m } = c;
  let sum = 0;
  for (let j = 0; j < w(c, ND.party); j++) { const a = P(c, j) + 20; sum = (sum + m.u32(a)) >>> 0; m.w16(a, 0); m.w16(a + 2, 0); }
  const a = P(c, who) + 20;
  m.w16(a, sum >>> 16); m.w16(a + 2, sum);
}
/** the attitude sum the talk and trade gates test (16-bit): the party's byte for this NPC + record +306 + A4-8808 */
export function attitude(c: NpcCtx, who: number): number {
  const p = P(c, who);
  return (s8(c.m.u8(p + 360 + w(c, ND.npc))) + c.m.u8(p + 306) + w(c, ND.bonus)) & 0xffff;
}

/** LAB_19EB (CODE+0x471cc): the meeting loop. Returns how it ended; A4-18610 holds the next top-level state (10 = the fight) */
export function* npcMeeting(c: NpcCtx, io: MeetingIO, fx: Effect[]): Generator<NpcWait, MeetingEnd, NpcInput> {
  const { m } = c, u = io.ui;
  m.w16(G(c, ND.leave), 0); m.w16(G(c, ND.steal), 0);
  const opts = [1, 1, 1, 1, 1, 1, 1, 1, -1];
  fx.push(['jt-32676', hex16(0x5e6)]);
  const title = u ? bytesOf(u.msg(0x5e6)) : new Uint8Array(0);
  fx.push(['jt-32748', [0, 0x13, 0x13, 5, 0x12, -4, 0, 0].map(hex16).join('')]);
  const handle = io.window?.() ?? 0;
  const win = u ? u.s.create(0, 0x13, 0x13, 5, 0x12, -4, 0, 0) : null;
  const close = () => { fx.push(['jt-32742', hex32(handle) + hex16(0)]); if (u && win) u.s.destroy(win, 0); };
  if (w(c, ND.greeting) > 0) {
    fx.push(['LAB_17B4', hex16(w(c, ND.greeting)) + hex16(0)]);
    if (io.greeting) yield* io.greeting(w(c, ND.greeting), 0);
  }
  let who = 0, choice = 0;
  do {
    m.w16(G(c, ND.d8802), 0);
    if (w(c, ND.sound) > 0) fx.push(['jt-32634', hex16(w(c, ND.sound))]);
    for (let i = 0; i < 8; i++) {
      const b = m.u8(G(c, ND.scripts) + i);
      if (b === 0) continue;
      fx.push(['LAB_1848', hex16(who) + hex16(b)]);
      const sv = io.script(who, b);
      if (s16(typeof sv === 'number' ? sv : yield* sv) === 1) {
        if (w(c, ND.leave) === 1) { fx.push(['LAB_1776', hex16(1)]); c.scene?.slide?.(1); }
        close();
        return 'script';
      }
    }
    fx.push(['jt-32442', hex32(handle) + hex16(0x20) + hex16(3) + hex16(0)]);
    if (u && win) u.s.fill(win, 0x20, 3, 0);
    fx.push(['LAB_1762', '']);
    if (u) row18Line(u, title, 0);
    who = -1;
    fx.push(['jt-32466', '']);
    if (u) u.s.flush();
    fx.push(['LAB_17BB', hex32(handle) + hex16(0x5fa)]);
    choice = s16(yield* io.menu(win, opts));
    if (choice >= 0 && choice <= 5) {
      fx.push(['LAB_17D9', hex16(PICK_MSG[choice]!) + hex16(1)]);
      who = s16(yield* io.pick(PICK_MSG[choice]!));
      if (who >= 0 && canAct(c, who, fx)) {
        switch (choice) {
          case NPC_OPT.talk:
            if (attitude(c, who) !== 0) { fx.push(['jt-32166', hex16(who)]); if (io.talk) yield* io.talk(who); }
            else if (io.refuse) yield* io.refuse(0x604); else fx.push(['LAB_19A0', hex16(0x604)]);
            break;
          case NPC_OPT.trade:
            if (attitude(c, who) !== 0) { fx.push(['LAB_19C9', hex16(who)]); if (io.trade) yield* io.trade(who); }
            else if (io.refuse) yield* io.refuse(0x604); else fx.push(['LAB_19A0', hex16(0x604)]);
            break;
          case NPC_OPT.spell: fx.push(['LAB_1975', hex32(handle) + hex16(who)]); if (io.spell) yield* io.spell(win, who); break;
          case NPC_OPT.use: fx.push(['LAB_1972', hex32(handle) + hex16(who)]); if (io.use) yield* io.use(win, who); break;
          case NPC_OPT.pool: poolGold(c, who); break;
          case NPC_OPT.steal: fx.push(['LAB_19D5', hex16(who)]); if (io.steal) yield* io.steal(who); break;
        }
      }
    } else if (choice === NPC_OPT.fight) {
      const npc = w(c, ND.npc);
      for (let j = 0; j < w(c, ND.party); j++) {
        const a = P(c, j) + 360 + npc;
        let b = s8(m.u8(a));
        if (b > 10) { b = Math.trunc(b / 5); m.w8(a, b); }
        let v = s16(s8(m.u8(a)) - (c.random(5) + 5));
        if (v < -100) v = -100;
        m.w8(a, v);
      }
      m.w16(G(c, ND.operand), m.u8(G(c, ND.monster)));
      m.w16(G(c, -15100), 1); m.w16(G(c, -15128), 0); m.w16(G(c, ND.leave), 0);
      m.w16(G(c, ND.state), 10); m.w16(G(c, ND.after), 0x12);
      choice = 7;
    } else if (choice === NPC_OPT.leave) {
      m.w16(G(c, ND.leave), 1);
    }
    // LAB_1A03: the NPC's reaction. The member is kept (3 in 4) or drawn; the hostile roll after it never runs (`TST.W` clears carry, `BCC` is always taken)
    const np = w(c, ND.party);
    if (who < 0 || who > np - 1 || c.random(4) === 0) who = s16(c.random(np));
  } while (choice !== 7);
  fx.push(['LAB_18A5', hex16(0) + hex16(w(c, ND.state) === 10 ? 6 : 7) + hex16(0) + hex16(0) + hex16(0)]);
  const ev = io.event?.(0, w(c, ND.state) === 10 ? 6 : 7, 0, 0, 0);
  if (ev !== undefined && typeof ev !== 'number') yield* ev;
  if (w(c, ND.leave) === 1) { fx.push(['LAB_1776', hex16(1)]); c.scene?.slide?.(1); }
  close();
  return w(c, ND.state) === 10 ? 'fight' : 'leave';
}

/** the game's call of the option menu (CODE+0x472ee): LAB_17BB(win, 0x5fa, opts, 1, 1, 6, 3, 5, 0, 0) */
export const gameMenu = (c: NpcCtx, u: NpcUi) => (win: W6Win | null, opts: number[]): Generator<NpcWait, number, NpcInput> =>
  npcMenu(c, u, win!, 0x5fa, opts, 1, 1, 6, 3, 5, 0, 0);
/**
 * LAB_17D9(msg, flag) (CODE+0x410cc): the member pick. With fewer than two members it answers 0 at once. Else a window (0, 19, 19, 5,
 * priority 0x19, border -4) lists the members' names in two columns (x = 2 + 9 (i % 2), y = 1 + i / 2) as regions 0..n-1, the prompt
 * `msg` on row 18 (LAB_1762, centred less 5 with flag 1), and with flag 1 a cancel entry after it (message 0x7eb in tiles in mouse
 * mode, 0x7ec in inverse text in keyboard mode; region n). The input is LAB_178E's: keys 1-4 move (left / right within a row, up / down
 * by a row; up from the first row and flag 1 goes to the cancel entry, down from it to member 0), 5 (Return) chooses, a click chooses its
 * region (beyond the members: -1). Keyboard mode shows the selection in inverse text (pen -5), the old entry redrawn in tiles (LAB_17D8).
 * Returns the member or -1.
 */
export function* memberPick(c: NpcCtx, u: NpcUi, msgId: number, flag: number): Generator<NpcWait, number, NpcInput> {
  const { m } = c, { s, ws } = u, r18 = ws.row18;
  const np = w(c, ND.party);
  if (np < 2) return 0;
  const mouse = () => s16(m.u16(G(c, ND.mouse)));
  const win = s.create(0, 0x13, 0x13, 5, 0x19, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
  row18Line(u, bytesOf(u.msg(msgId)), flag === 1 ? 5 : 0);
  s.flush();
  let cx = 0, cy = 0;
  const tile = bytesOf(u.msg(0x7eb)), text = bytesOf(u.msg(0x7ec));
  if (flag === 1) {
    r18.cx = (r18.cx + 1) & 0xff;
    cx = r18.cx; cy = r18.cy;
    if (mouse() === 1) s.putsTile(r18, tile, 3); else s.putsText(r18, text, -5);
  }
  const name = (i: number) => cstr(m, P(c, i), 32);
  const pos = (i: number) => ({ x: (i % 2) * 9 + 2, y: Math.trunc(i / 2) + 1 });
  const normal = (i: number) => { const { x, y } = pos(i); s.gotoxy(win, x, y); s.putsTile(win, name(i), 3); };
  for (let i = 0; i < np; i++) {
    const { x, y } = pos(i);
    s.gotoxy(win, x, y);
    s.putsTile(win, name(i), 3);
    region(c, i, win.x + x, win.y + y, name(i).length + win.x + x - 1, win.y + y);
  }
  region(c, np, 0xff, 0, 0, 0);
  if (flag === 1) {
    region(c, np, r18.x + cx, r18.y + cy, text.length + r18.x + cx - 1, r18.y + cy);
    region(c, np + 1, 0xff, 0, 0, 0);
  }
  let sel = flag === 1 ? -1 : 0;
  for (;;) {
    if (mouse() === 0) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, text, -5); }
      else { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, name(sel), -5); }
    }
    const r = yield* npcInput(c, G(c, ND.keys), 'pick', msgId, { pick: { items: [...Array.from({ length: np }, (_, i) => i), ...(flag === 1 ? [-1] : [])], ask: msgId, ...(mouse() === 0 ? { at: sel } : {}) } });
    if (r.click) { sel = r.v < np ? r.v : -1; break; }
    if (r.v === 1) { if (sel !== -1 && sel % 2 > 0) { normal(sel); sel--; } }
    else if (r.v === 2) {
      if (sel !== -1) {
        if (sel - 2 >= 0) { normal(sel); sel -= 2; }
        else if (flag === 1) { normal(sel); sel = -1; }
      }
    } else if (r.v === 3) { if (sel !== -1 && sel % 2 < 1 && sel + 1 < np) { normal(sel); sel++; } }
    else if (r.v === 4) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, tile, 3); sel = 0; }
      else if (sel + 2 < np) { normal(sel); sel += 2; }
    } else if (r.v === 5) break;
  }
  s.fillDivider(r18, r18, 0);
  s.destroy(win, 0);
  return sel;
}
/** the game's call of the member pick in the meeting (LAB_19EB): LAB_17D9(prompt, 1) */
export const gamePick = (c: NpcCtx, u: NpcUi) => (msgId: number): Generator<NpcWait, number, NpcInput> => memberPick(c, u, msgId, 1);
/** the round-1 stand-in for the member pick: yields a 'pick' wait and takes `{ pick }` (the footprint harness answers it from a script) */
export function* askPick(msg: number): Generator<NpcWait, number, NpcInput> {
  const inp = yield { kind: 'pick', msg, regions: [] };
  return 'pick' in inp ? s16(inp.pick) : -1;
}

/** LAB_1A1A (CODE+0x479c4): the scene entries freed, A4-15086 +4..+6 cleared, the formation grid cleared */
export function npcFree(c: NpcCtx, free?: (a: number) => void): void {
  const { m } = c;
  for (let k = 0; k < 12; k++) free?.(m.u32(G(c, -15238) + 4 * k));
  for (let k = 0; k < 3; k++) m.w8(G(c, -15086) + k + 4, 0);
  for (let k = 0; k < 10; k++) m.w16(G(c, -15160) + 2 * k, 0);
}
