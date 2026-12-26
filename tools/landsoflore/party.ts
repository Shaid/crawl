/**
 * The party of Lands of Lore: a champion added to it, the items made for what they carry, and a member's panel.
 * Ports of `2d74` +0x28, `07bc:012d`, `0a21:022b` (with its face `0a21:00ec`, hand icon `0a21:000b` and bars
 * `0845:00ac`) and `0a21:0a0c`, compared with the program in `rules_oracle/party.py`.
 *
 * All of it lives in the program's far data segment (rel 2803, `LolRules.fs`): four records of 0x82 bytes at 0x362d,
 * 400 item records of 16 bytes at 0x1cfd (+0x0b level, +0x0c type, +0x0e flags; bit 15: free).
 */
export const RECORDS = 0x362d, RECORD = 0x82, ITEMS = 0x1cfd, ITEM = 16, ITEM_COUNT = 400;
const HEADER = 0x3800, TEMPLATES = 0x2656, CLASSES = 0x27b1;

/** the far data segment (`LolRules.fs`; `LolRules.u16` / `w16` reach the other one) */
export interface PartyMemory { readonly fs: Uint8Array }
/** a kind of item, set up by the item script (functions 13 and 14): 13 bytes as the program lays them out */
export type ItemKind = Uint8Array;

export interface PartyTables {
  /** nine templates of 0x82 bytes */
  templates: Uint8Array;
  /** the table at 27b1:004d: the hand icon (a `GAMESHP` shape number, 0x5a: the bare hand) of a kind's picture class */
  icons: Uint8Array;
}

/** where the program's new game (`2d2c:135f`) holds its numbers, as file offsets of the instructions: the push of the
 *  starting money, the three pushes of the kinds of the things carried, and the load of the word of variable 6 */
const NEW_MONEY = 0x47246, NEW_KINDS = [0x47254, 0x47265, 0x47276], NEW_WORD = 0x472f5;

/** the numbers of a new game, read from the program's instructions; an instruction not found where expected throws */
export function startGoods(exe: Uint8Array): { money: number; kinds: number[]; word: number } {
  const need = (at: number, opcode: number[]) => {
    if (!opcode.every((b, i) => exe[at + i] === b)) throw new Error('the new game of this MAIN.EXE is not laid out as known');
    return at + opcode.length;
  };
  const u16 = (at: number) => exe[at]! | (exe[at + 1]! << 8);
  const money = exe[need(NEW_MONEY, [0x66, 0x6a])]!;
  return { money, kinds: NEW_KINDS.map(at => u16(need(at, [0x68]))), word: u16(need(NEW_WORD, [0xb8])) };
}

export function partyTables(exe: Uint8Array): PartyTables {
  const at = (s: number) => HEADER + s * 16;
  return { templates: exe.slice(at(TEMPLATES), at(TEMPLATES) + 9 * RECORD), icons: exe.slice(at(CLASSES) + 0x4d, at(CLASSES) + 0x4d + 0x100) };
}

const word = (b: Uint8Array, a: number) => b[a]! | (b[a + 1]! << 8);
const put = (b: Uint8Array, a: number, v: number) => { b[a] = v; b[a + 1] = v >> 8; };
const short = (b: Uint8Array, a: number) => (word(b, a) << 16) >> 16;
const byte = (b: Uint8Array, a: number) => (b[a]! << 24) >> 24;

export const record = (g: PartyMemory, m: number) => g.fs.subarray(RECORDS + m * RECORD, RECORDS + (m + 1) * RECORD);
export const partySize = (g: PartyMemory) => [0, 1, 2, 3].filter(m => record(g, m)[0]! & 1).length;

/** every item record free, as before the first item is made (the program's own clearing is not read: hyp) */
export function clearItems(g: PartyMemory): void {
  g.fs.fill(0, ITEMS, ITEMS + ITEM_COUNT * ITEM);
  for (let i = 0; i < ITEM_COUNT; i++) put(g.fs, ITEMS + i * ITEM + 0x0e, 0x8000);
}

/** a new item of a kind, in no place yet; 0 when no record is free (the program then drops a far one: not ported) */
export function makeItem(g: PartyMemory, kind: number, flags = 0, more = 0): number {
  for (let i = 1; i < ITEM_COUNT; i++) {
    const at = ITEMS + i * ITEM;
    if (!(word(g.fs, at + 0x0e) & 0x8000)) continue;
    g.fs.fill(0, at, at + ITEM);
    put(g.fs, at + 0x0c, kind); put(g.fs, at + 0x0e, (flags & 0x1fff) | more); g.fs[at + 0x0b] = 0xff;
    return i;
  }
  return 0;
}

export interface JoinHost {
  /** dice as the program rolls them (`0845:0636`) */
  dice(times: number, sides: number): number;
  /** `2d46:0034`: the member's face pictures */
  faces(member: number, id: number): void;
  /** `07bc:047f`: an item kind's own script, told of the new owner (not ported) */
  itemScript(member: number, item: number): void;
}

/** adds the champion of template `id` to the party; false when the party is full or there is none such */
export function addMember(g: PartyMemory, tables: PartyTables, id: number, host: JoinHost): boolean {
  const m = partySize(g);
  if (m === 4) return false;
  const t = [0, 1, 2, 3, 4, 5, 6, 7, 8].find(i => short(tables.templates, i * RECORD + 0x0e) === id);
  if (t === undefined) return false;
  const r = record(g, m), at = RECORDS + m * RECORD;
  r.set(tables.templates.subarray(t * RECORD, (t + 1) * RECORD));
  host.faces(m, word(r, 0x0e));
  put(g.fs, at + 0x4e, host.dice(1, 12) + 6);
  for (let i = 0; i < 11; i++) {
    const kind = word(r, 0x50 + 2 * i);
    if (!kind) continue;
    const item = makeItem(g, kind);
    put(g.fs, at + 0x50 + 2 * i, item);
    host.itemScript(m, item);
  }
  return true;
}

/** script function 75 with a negative number (`2d86`, native 75): the first member present with that number leaves;
 *  if it was the current member, the first one is */
export function removeMember(g: PartyMemory & { ds: Uint8Array }, id: number): void {
  for (let m = 0; m < 4; m++) {
    const r = record(g, m);
    if (!(r[0]! & 1) || word(r, 0x0e) !== (id & 0xffff)) continue;
    r[0] = r[0]! & 0xfe;
    if (g.ds[0x7fe3] === m) g.ds[0x7fe3] = 0;
    return;
  }
}

/** where each member's panel stands on the screen (`0a21:0a0c`, the play screen's form) */
export function panelPlaces(count: number): number[] {
  const gap = Math.trunc((0xeb - count * 0x42) / (count + 1));
  return Array.from({ length: count }, (_, i) => gap * (i + 1) + 0x42 * i + 0x53);
}

/** shape sets a panel draws from: the member's face pictures, or `GAMESHP.SHP` */
export type PanelOp =
  | { op: 'face'; frame: number; x: number; y: number; grey: boolean }
  | { op: 'shape'; shape: number; x: number; y: number }
  | { op: 'box'; x: number; y: number; w: number; h: number }
  | { op: 'line'; x1: number; y1: number; x2: number; y2: number; colour: number }
  | { op: 'fill'; x1: number; y1: number; x2: number; y2: number; colour: number }
  | { op: 'label'; string: number; x: number; y: number; colour: number }
  /** a part that cannot be used now, darkened */
  | { op: 'dim'; x: number; y: number; w: number; h: number }
  | { op: 'number'; x: number; y: number; value: number }
  | { op: 'frame'; colour: number };

export interface PanelState {
  /** DS:7fd6, 7fe3 (current member), 4d66 (a spell being cast) */
  window: number; current: number; casting: number;
  /** what `0845:122b` answers for the member's chosen magic: how much of it is within reach (not ported: 4) */
  reach: number;
  kinds: (i: number) => ItemKind | undefined;
}

/** the face picture a member shows; the program writes +0x10 first */
export function faceFrame(r: Uint8Array): number {
  if (byte(r, 0x10) < 7 && r[0x11]) r[0x10] = r[0x11]!;
  if (!r[0x11] && byte(r, 0x10) > 1 && byte(r, 0x10) < 7) r[0x10] = 0;
  let frame = byte(r, 0x10);
  if (word(r, 0) & 0x1108 && frame < 7) frame = 1;
  if (short(r, 0x39) <= short(r, 0x3b) >> 1) frame += 14;
  return frame;
}

/** the `GAMESHP` shape for what a member fights with: the thing in the first hand if it has a might, or the bare hand */
export function handIcon(g: PartyMemory, r: Uint8Array, icons: Uint8Array, kinds: (i: number) => ItemKind | undefined): number {
  let best = -1, kind = 0;
  // the program's loop steps its counter by two up to two: only the first hand is looked at
  const item = word(r, 0x50);
  if (item) {
    const k = word(g.fs, ITEMS + item * ITEM + 0x0c), v = kinds(k)?.[8] ?? 0;
    if (v > best) { best = v; kind = k; }
  }
  const icon = (icons[(kinds(kind)?.[2] ?? 0) * 2]! << 24) >> 24;
  return icon === 0x5a ? Math.max(0, byte(r, 0x0d) - 1) + 0x44 : icon;
}

function bar(ops: PanelOp[], x: number, cur: number, max: number, colour: number, warns: boolean): void {
  const y = 0x20, w = 4, h = 0x1f;
  if (max < 1) return;
  const v = Math.min(Math.max(cur, 0), max);
  let d = Math.trunc(h * v / max);
  if (d <= 0 && v > 0) d = 1;
  ops.push({ op: 'line', x1: x - 1, y1: y - h, x2: x - 1, y2: y, colour: 1 });
  if (d > 0) ops.push({ op: 'fill', x1: x, y1: y - d, x2: x + w, y2: y, colour: warns && max >> 2 > v ? 0x84 : warns && max >> 1 > v ? 0x90 : colour });
  if (d < h) ops.push({ op: 'fill', x1: x, y1: y - h, x2: x + w, y2: y - d, colour: 1 });
}

/** the panel of member `m`, 66 x 34, in its own coordinates; empty when there is no panel to draw */
export function drawPanel(g: PartyMemory, m: number, icons: Uint8Array, s: PanelState): PanelOp[] {
  const r = record(g, m), flags = word(r, 0);
  if (!(flags & 1) || s.window & 2) return [];
  const ops: PanelOp[] = [{ op: 'box', x: 0, y: 0, w: 0x42, h: 0x22 }];
  const shape = (n: number, x: number, y: number) => ops.push({ op: 'shape', shape: n, x, y });
  ops.push({ op: 'face', frame: faceFrame(r), x: 0, y: 1, grey: !!(flags & 0x80) });
  if (flags & 0x40) shape(21, 0, 1);
  bar(ops, 0x21, short(r, 0x3d), short(r, 0x3f), 0xa2, false);
  bar(ops, 0x27, short(r, 0x39), short(r, 0x3b), 0x9a, true);
  ops.push({ op: 'label', string: 0x4253, x: 0x21, y: 1, colour: 0xa0 }, { op: 'label', string: 0x4254, x: 0x27, y: 1, colour: 0x98 });
  if (flags & 0x10) {
    shape(73, 0x2c, 0);
    if (s.reach < 4) ops.push({ op: 'dim', x: 0x2c, y: s.reach * 8 + 1, w: 0x16, h: 0x20 - s.reach * 8 });
  } else {
    shape(handIcon(g, r, icons, s.kinds), 0x2c, 0);
    shape(72 + byte(r, 0x41), 0x2c, 0x11);
    if (s.reach === 0) ops.push({ op: 'dim', x: 0x2c, y: 0x11, w: 0x16, h: 0x0f });
  }
  const busy = flags & 0x314c;
  if ((busy && !(busy === 4 && short(r, 0x44))) || s.casting) ops.push({ op: 'dim', x: 0x2c, y: 0, w: 0x16, h: 0x22 });
  if (short(r, 0x44)) { shape(34, 0x2c, 0); ops.push({ op: 'number', x: 0x39, y: 7, value: short(r, 0x44) }); }
  if (short(r, 0x42) > 0) ops.push({ op: 'number', x: 0x11, y: 0x1c, value: short(r, 0x42) });
  ops.push({ op: 'frame', colour: s.current === m && partySize(g) !== 1 ? 0xd4 : 1 });
  return ops;
}
