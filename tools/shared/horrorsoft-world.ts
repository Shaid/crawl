/**
 * Game database, scripts, rooms, exits and grid mazes of Elvira, Elvira II and Waxworks (Amiga).
 *
 * Written from the games' own programs (`runit`) and data files only. Commands are named by
 * what their handler in the program does. Addresses and evidence: docs/horrorsoft-scripts.md.
 */

export type HorrorsoftGame = 'elvira' | 'elvira2' | 'waxworks';

export interface WorldFiles {
  /** `runit` */
  program: Uint8Array;
  /** `gameamiga`, unpacked */
  database: Uint8Array;
  /** `tables01` ..., `xtable01` ..., `tbllist`, `xtbllist`, by name */
  scriptFiles?: Map<string, Uint8Array>;
}

// ------------------------------------------------------------------- items

export type ItemProperty =
  /** 1: a room. `exits` in the order N E S W up down; 0 = none. */
  | { type: 1; room: true; word: number; states: (0 | 1 | 2 | 3)[]; exits: number[]; texts: number[] }
  /** 2: a thing. `flags` say which of `values` are there. */
  | { type: 2; flags: number; text: number; values: Map<number, number>; name?: number; words: number[] }
  /** 3: a person. */
  | { type: 3; words: number[] }
  /** Elvira's 4: exits of a room. */
  | { type: 4; exits: number[] }
  /** Elvira II's 4: a grid maze. `cells` has 2 bits a direction, N lowest. */
  | { type: 5; script: number; width: number; height: number; levels: number; cells: number[] }
  /** 7: flag words. */
  | { type: 7; words: number[] }
  /** 8: a partner item (Elvira: the other side of a door). */
  | { type: 8; item: number }
  /** 9: words the scripts use as they like. */
  | { type: 9; words: number[]; item: number }
  /** 255: look for missing properties in this item. */
  | { type: 255; item: number };

export interface Item {
  number: number;
  /** Item this one is in; 0 = none. */
  parent: number;
  /** First item in this one. */
  child: number;
  /** Next item in the same parent. */
  next: number;
  noun: number;
  adjective: number;
  state: number;
  /** 16 class bits. */
  classes: number;
  /** Text number of the name; -1 when the game keeps none here (Waxworks). */
  name: number;
  /** In the order the program searches them: the last one loaded first. */
  properties: ItemProperty[];
}

// ----------------------------------------------------------------- scripts

/** An operand of VAR + n means "the value of variable n"; the games use the same trick. */
export const VAR = 30000;

export interface Command {
  op: number;
  /** One number an operand. Items: number, or -1 -3 -5 -7 -9 for the stand-ins. */
  args: number[];
}

export interface ScriptLine {
  /** Verb and two nouns a line of script 0 is for; -1 = any, -2 = none. */
  match: [number, number, number] | null;
  commands: Command[];
}

export interface Script {
  number: number;
  /** '' = the database, else the script file's name. */
  source: string;
  lines: ScriptLine[];
}

/** A script file covers these numbers. */
export interface ScriptRange {
  file: string;
  from: number;
  to: number;
}

// ------------------------------------------------------- reading the program

const u16 = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | u16(b, at + 2)) >>> 0;
const s16 = (v: number): number => (v << 16) >> 16;

interface Hunk {
  data: Uint8Array;
  /** offset in this hunk -> [target hunk, offset there] */
  pointers: Map<number, [number, number]>;
}

/** Take an AmigaDOS program file apart. */
export function readHunks(file: Uint8Array): Hunk[] {
  if (u32(file, 0) !== 0x3f3 || u32(file, 4) !== 0) throw new Error('program: not an AmigaDOS program file');
  let at = 20 + 4 * u32(file, 8);
  const hunks: Hunk[] = [];
  while (at < file.length) {
    const kind = u32(file, at) & 0x3fffffff;
    at += 4;
    if (kind === 0x3e9 || kind === 0x3ea) {
      const size = u32(file, at) * 4;
      hunks.push({ data: file.subarray(at + 4, at + 4 + size), pointers: new Map() });
      at += 4 + size;
    } else if (kind === 0x3eb) {
      hunks.push({ data: new Uint8Array(0), pointers: new Map() });
      at += 4;
    } else if (kind === 0x3ec) {
      const { data, pointers } = hunks[hunks.length - 1];
      for (let count = u32(file, at); count !== 0; count = u32(file, at)) {
        const target = u32(file, at + 4);
        for (let i = 0; i < count; i++) {
          const where = u32(file, at + 8 + 4 * i);
          pointers.set(where, [target, u32(data, where)]);
        }
        at += 8 + 4 * count;
      }
      at += 4;
    } else if (kind === 0x3f0) {
      while (u32(file, at) !== 0) at += 8 + 4 * u32(file, at);
      at += 4;
    } else if (kind !== 0x3f2) throw new Error(`program: unknown block ${kind.toString(16)}`);
  }
  return hunks;
}

/**
 * Operands of every command. The program holds a table of pointers to short strings, a letter
 * an operand, closed by a space; it is the longest such table in the file.
 */
export function readCommandShapes(program: Uint8Array): string[] {
  const hunks = readHunks(program);
  const shapeAt = (hunk: number, at: number): string | null => {
    const data = hunks[hunk].data;
    let text = '';
    for (let i = at; i < data.length && text.length < 12; i++) {
      if (data[i] === 0x20) return text;
      const letter = String.fromCharCode(data[i]);
      if (!/[A-Za-z0-9]/.test(letter)) return null;
      text += letter;
    }
    return null;
  };
  let best: string[] = [];
  for (const { pointers } of hunks) {
    for (const start of pointers.keys()) {
      if (pointers.has(start - 4)) continue;
      const shapes: string[] = [];
      for (let at = start; ; at += 4) {
        const target = pointers.get(at);
        const shape = target && shapeAt(target[0], target[1]);
        if (shape === undefined || shape === null) break;
        shapes.push(shape);
      }
      if (shapes.length > best.length) best = shapes;
    }
  }
  if (best.length < 100) throw new Error('program: no table of command operands');
  return best;
}

// ------------------------------------------------------ reading the database

class Reader {
  at = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  byte(): number {
    if (this.at >= this.bytes.length) throw new Error('database: out of data');
    return this.bytes[this.at++];
  }
  word(): number {
    return (this.byte() << 8) | this.byte();
  }
  long(): number {
    return this.word() * 0x10000 + this.word();
  }
  /** Items are stored as a long, two less than their number; all ones = none. */
  item(): number {
    const value = this.long();
    return value === 0xffffffff ? 0 : (value + 2) & 0xffff;
  }
  /** A text number is a long of which the program keeps the low word. */
  text(): number {
    return this.long() & 0xffff;
  }
}

function readProperty(r: Reader, game: HorrorsoftGame, type: number): ItemProperty {
  const words = (count: number): number[] => Array.from({ length: count }, () => r.word());
  if (game === 'elvira') {
    switch (type) {
      case 1: {
        const texts = [r.text(), r.text()];
        return { type: 1, room: true, word: r.word(), states: [], exits: [], texts };
      }
      case 2: {
        r.long();
        r.long();
        r.long();
        const text = r.text();
        return { type: 2, flags: 0, text, values: new Map(), words: words(3) };
      }
      case 3: {
        const list = words(6);
        r.long();
        return { type: 3, words: list };
      }
      case 4: {
        const exits = Array.from({ length: 6 }, () => r.item());
        for (let i = 0; i < 6; i++) r.item();
        return { type: 4, exits };
      }
      case 7:
        return { type: 7, words: words(2) };
      case 9: {
        const list = words(8);
        const item = r.item();
        for (let i = 0; i < 3; i++) r.item();
        return { type: 9, words: list, item };
      }
    }
  } else {
    switch (type) {
      case 1: {
        const word = r.word();
        const mask = r.word();
        const states = Array.from({ length: 6 }, (_, i) => ((mask >> (2 * i)) & 3) as 0 | 1 | 2 | 3);
        return { type: 1, room: true, word, states, exits: states.map((s) => (s ? r.item() : 0)), texts: [] };
      }
      case 2: {
        const flags = r.long();
        const text = flags & 1 ? r.text() : 0;
        const values = new Map<number, number>();
        if (flags & 1) values.set(0, text);
        for (let bit = 1; bit < 16; bit++) if (flags & (1 << bit)) values.set(bit, r.word());
        const thing: ItemProperty = { type: 2, flags, text, values, words: [] };
        if (game === 'waxworks') thing.name = r.text();
        return thing;
      }
      case 3:
        return { type: 3, words: [] };
      case 4: {
        if (game === 'waxworks') break;
        const [script, width, height, levels] = words(4);
        return { type: 5, script, width, height, levels, cells: words(width * height * levels) };
      }
      case 9:
        return { type: 9, words: words(4), item: 0 };
    }
  }
  if (type === 8) return { type: 8, item: r.item() };
  if (type === 255) return { type: 255, item: r.item() };
  throw new Error(`database: unknown property ${type}`);
}

function readItem(r: Reader, game: HorrorsoftGame, number: number): Item {
  const name = game === 'waxworks' ? -1 : r.text();
  const adjective = r.word();
  const noun = r.word();
  const state = s16(r.word());
  if (game === 'elvira') r.word();
  const next = r.item();
  const child = r.item();
  const parent = r.item();
  for (let i = game === 'elvira' ? 3 : 1; i > 0; i--) r.word();
  const classes = r.word();
  const properties: ItemProperty[] = [];
  if (r.long() !== 0) {
    for (let type = r.word(); type !== 0; type = r.word()) properties.unshift(readProperty(r, game, type));
  }
  return { number, parent, child, next, noun, adjective, state, classes, name, properties };
}

/** Read scripts up to the end mark. `shapes` = operands a command. */
function readScripts(r: Reader, game: HorrorsoftGame, shapes: readonly string[], source: string): Script[] {
  const wide = game === 'elvira';
  const remark = wide ? 198 : 87;
  const operand = (letter: string): number => {
    switch (letter) {
      case 'T': {
        const kind = r.word();
        return kind === 0 ? -1 : kind === 3 ? -3 : r.text();
      }
      case 'I': {
        const kind = r.word();
        return kind <= 9 && kind & 1 ? -kind : r.item();
      }
      case 'B': {
        if (wide) return r.word();
        const value = r.byte();
        return value === 0xff ? VAR + r.byte() : value;
      }
      default:
        return r.word();
    }
  };
  const scripts: Script[] = [];
  while (r.word() === 0) {
    const script: Script = { number: r.word(), source, lines: [] };
    while (r.word() === 0) {
      const line: ScriptLine = { match: null, commands: [] };
      // Elvira stores the three words for every script and drops them for all but script 0.
      if (wide || script.number === 0) {
        const match: [number, number, number] = [s16(r.word()), s16(r.word()), s16(r.word())];
        if (script.number === 0) line.match = match;
      }
      for (;;) {
        const op = wide ? r.word() : r.byte();
        if (op === (wide ? 10000 : 255)) break;
        if (op === remark) {
          r.word();
          continue;
        }
        if (op >= shapes.length) throw new Error(`${source || 'database'}: unknown command ${op}`);
        line.commands.push({ op, args: [...shapes[op]].map(operand) });
      }
      script.lines.push(line);
    }
    scripts.push(script);
  }
  return scripts;
}

/** Which script file covers which numbers, in the order the program looks. */
export function readScriptRanges(game: HorrorsoftGame, files: Map<string, Uint8Array>): ScriptRange[] {
  const byName = new Map([...files].map(([name, bytes]) => [name.toLowerCase(), bytes]));
  const ranges: ScriptRange[] = [];
  if (game === 'elvira2') {
    // The list is a program file of which only the numbers behind the 32-byte header count.
    const list = byName.get('tbllist');
    for (let at = 32; list && at + 6 <= list.length && u16(list, at) !== 0; at += 6) {
      const file = `tables${String(Math.trunc(s16(u16(list, at + 4)) / 256)).padStart(2, '0')}`;
      ranges.push({ file, from: u16(list, at), to: u16(list, at + 2) });
    }
  } else if (game === 'waxworks') {
    for (const listName of ['tbllist', 'xtbllist']) {
      const list = byName.get(listName);
      let at = 0;
      while (list && at < list.length && list[at] !== 0) {
        let file = '';
        while (list[at] !== 0) file += String.fromCharCode(list[at++]);
        at++;
        for (; u16(list, at) !== 0; at += 4) {
          ranges.push({ file: file.toLowerCase(), from: u16(list, at), to: u16(list, at + 2) });
        }
        at += 2;
      }
    }
  }
  return ranges.filter((range) => range.to >= range.from);
}

export interface Database {
  items: Map<number, Item>;
  /** In file order, a double number kept twice. */
  scripts: Script[];
  texts: number;
  /** For every text the first one that reads the same, small and capital letters alike. */
  alike: number[];
}

function compareTexts(bytes: Uint8Array): number[] {
  const first = new Map<string, number>();
  const alike: number[] = [];
  let text = '';
  for (const byte of bytes) {
    if (byte !== 0) {
      text += String.fromCharCode(byte >= 0x61 && byte <= 0x7a ? byte - 0x20 : byte);
      continue;
    }
    if (!first.has(text)) first.set(text, alike.length);
    alike.push(first.get(text) ?? 0);
    text = '';
  }
  return alike;
}

export function readDatabase(game: HorrorsoftGame, bytes: Uint8Array, shapes: readonly string[]): Database {
  const r = new Reader(bytes);
  const count = r.long();
  if (r.long() !== 128) throw new Error('database: not a game database (is it still packed?)');
  r.long();
  const texts = r.long();
  const textBytes = r.long();
  const alike = compareTexts(bytes.subarray(r.at, r.at + textBytes));
  r.at += textBytes;
  const items = new Map<number, Item>();
  for (let i = 0; i < count; i++) items.set(i + 2, readItem(r, game, i + 2));
  return { items, scripts: readScripts(r, game, shapes, ''), texts, alike };
}

export function readScriptFile(
  game: HorrorsoftGame, name: string, bytes: Uint8Array, shapes: readonly string[],
): Script[] {
  return readScripts(new Reader(bytes), game, shapes, name);
}

// --------------------------------------------------------- running a script

/** A script asked for a picture in the scene window. */
interface Drawn {
  picture: number;
  vars: Map<number, number>;
  bits: Set<number>;
  slots: Map<number, SlotItem>;
  figures: Figure[];
}

/** An item the picture scripts may ask about, as it was when the picture was drawn. */
export interface SlotItem {
  item: number;
  parent: number;
  state: number;
}

/** An animated figure started by a script. */
export interface Figure {
  number: number;
  window: number;
  x: number;
  y: number;
  /** Added to the figure's colour bank. */
  palette: number;
}

/** What stays the same for one game. */
interface Rules {
  game: HorrorsoftGame;
  items: Map<number, Item>;
  scripts: Map<number, Script>;
  count: number;
  /** See Database. */
  alike: number[];
}

const ME = 1;
const SCENE_WINDOW = 4;
/** Second set of flag bits (commands 180 to 183) in `View.bits`. */
export const SECOND_BITS = 256;
const NEXT_LINE = 0;
const STOP = 1;
const FAIL = -1;
const AGAIN = -10;
const STEP_LIMIT = 200000;
const DEPTH_LIMIT = 40;

/** The part of the game's memory that scripts change. */
class State {
  readonly rules: Rules;
  readonly vars: Int16Array;
  bits = new Set<number>();
  parent: Uint16Array;
  child: Uint16Array;
  next: Uint16Array;
  itemState: Int16Array;
  classes: Uint16Array;
  /** Property values that differ from the database: 'item:kind:index'. */
  changed = new Map<string, number>();
  /** Items that got property 9 from a script. */
  given9 = new Set<number>();
  /** Items the picture scripts ask about, by slot. */
  slots = new Map<number, number>();
  /** Items kept by command 151. */
  kept = new Map<number, number>();
  subject = 0;
  object = 0;
  /** Two words each for commands 37, 38, 94, 95: [adjective, noun]. */
  subjectWords: [number, number] = [0, 0];
  objectWords: [number, number] = [0, 0];
  /** Square in a grid maze, from 1. */
  cell = 0;
  /** Variables that hold something only a running game knows (random numbers). */
  unknown = new Set<number>();

  constructor(rules: Rules, from?: State) {
    this.rules = rules;
    if (from) {
      this.vars = from.vars.slice();
      this.bits = new Set(from.bits);
      this.parent = from.parent.slice();
      this.child = from.child.slice();
      this.next = from.next.slice();
      this.itemState = from.itemState.slice();
      this.classes = from.classes.slice();
      this.changed = new Map(from.changed);
      this.given9 = new Set(from.given9);
      this.slots = new Map(from.slots);
      this.kept = new Map(from.kept);
      this.subject = from.subject;
      this.object = from.object;
      this.subjectWords = [...from.subjectWords];
      this.objectWords = [...from.objectWords];
      this.cell = from.cell;
      this.unknown = new Set(from.unknown);
      return;
    }
    // One record more: stand-in -7 is a second person whom no code ever sets, so the program
    // answers with an empty record of its own.
    const size = rules.count + 1;
    this.vars = new Int16Array(512);
    this.parent = new Uint16Array(size);
    this.child = new Uint16Array(size);
    this.next = new Uint16Array(size);
    this.itemState = new Int16Array(size);
    this.classes = new Uint16Array(size);
    for (const item of rules.items.values()) {
      this.parent[item.number] = item.parent;
      this.child[item.number] = item.child;
      this.next[item.number] = item.next;
      this.itemState[item.number] = item.state;
      this.classes[item.number] = item.classes;
    }
  }

  property<T extends ItemProperty['type']>(item: number, type: T): (ItemProperty & { type: T }) | undefined {
    const found = findProperty(this.rules.items, item, type);
    if (!found && type === 9 && this.given9.has(item)) return EMPTY9 as ItemProperty & { type: T };
    return found;
  }

  /** The item that really holds that property. */
  owner(item: number, type: ItemProperty['type']): number {
    const own = this.rules.items.get(item)?.properties ?? [];
    if (this.given9.has(item) || own.some((p) => p.type === type)) return item;
    for (let i = own.length - 1; i >= 0; i--) {
      const p = own[i];
      if (p.type === 255) return p.item;
    }
    return item;
  }

  /** Give an item its nine empty words when it has none. */
  need9(item: number): void {
    if (!this.property(item, 9)) this.given9.add(item);
  }

  value(item: number, kind: string, index: number, stored: number): number {
    return this.changed.get(`${item}:${kind}:${index}`) ?? stored;
  }

  setValue(item: number, kind: string, index: number, value: number): void {
    this.changed.set(`${item}:${kind}:${index}`, value & 0xffff);
  }

  /**
   * Take an item out of where it is and put it first in `to`. "Nowhere" (command 31) and "in
   * item 0" are not the same: item 0 is a record like others and gets a list too.
   */
  move(item: number, to: number, nowhere = false): void {
    if (item === to) return;
    const old = this.parent[item];
    if (old !== 0) {
      if (this.child[old] === item) this.child[old] = this.next[item];
      else {
        let before = this.child[old];
        while (before !== 0 && this.next[before] !== item) before = this.next[before];
        if (before !== 0) this.next[before] = this.next[item];
      }
    }
    this.parent[item] = to;
    this.next[item] = nowhere ? 0 : this.child[to];
    if (!nowhere) this.child[to] = item;
  }

  /** Is `item` in `where`, directly or in something that is? */
  inside(item: number, where: number): boolean {
    for (let at = this.parent[item]; at !== 0; at = this.parent[at]) if (at === where) return true;
    return false;
  }

  /** Set an item's state, and that of the items it is paired with. */
  setItemState(item: number, value: number): void {
    this.itemState[item] = value;
    for (const p of this.rules.items.get(item)?.properties ?? []) {
      if (p.type === 8) this.itemState[p.item] = value;
    }
  }

  exitItem(room: number, dir: number): number {
    return exitItem(this.rules.items, room, dir, (item) => this.itemState[item]);
  }

  /** Two bits of a room of Elvira II or Waxworks: 0 no way, 1 open, 2 closed, 3 locked. */
  roomSide(room: number, dir: number): number {
    const p = this.property(room, 1);
    return p ? this.value(this.owner(room, 1), 'side', dir, p.states[dir] ?? 0) : 0;
  }

  /** Sets the side, and the other side of the same doorway when that leads back here. */
  setRoomSide(room: number, dir: number, value: number): void {
    if (!this.property(room, 1)) return;
    // The way is looked up first: opening a side changes the counting in behind().
    const other = this.behind(room, dir);
    this.setValue(this.owner(room, 1), 'side', dir, value);
    if (other !== 0 && this.behind(other, OPPOSITE[dir]) === room) {
      this.setValue(this.owner(other, 1), 'side', OPPOSITE[dir], value);
    }
  }

  /**
   * The room that way. The program keeps only the exits there are and counts to the right one,
   * so a side without an exit gives the next room in the list; that is copied here.
   */
  behind(room: number, dir: number): number {
    const p = this.property(room, 1);
    if (!p) return 0;
    let index = 0;
    for (let d = 0; d < dir; d++) if (this.roomSide(room, d) !== 0) index++;
    return p.exits.filter((_, d) => p.states[d] !== 0)[index] ?? 0;
  }

  mazeSide(maze: number, cell: number, dir: number): number {
    const p = this.property(maze, 5);
    if (!p || cell < 1 || cell > p.cells.length) return 0;
    return (this.value(maze, 'cell', cell, p.cells[cell - 1]) >> (2 * dir)) & 3;
  }

  setMazeSide(maze: number, cell: number, dir: number, value: number): void {
    const p = this.property(maze, 5);
    if (!p || cell < 1 || cell > p.cells.length) return;
    const old = this.value(maze, 'cell', cell, p.cells[cell - 1]);
    this.setValue(maze, 'cell', cell, (old & ~(3 << (2 * dir))) | (value << (2 * dir)));
  }

  /** Both sides of a wall between two squares; nothing at the edge. */
  setMazeWall(maze: number, cell: number, dir: number, value: number): void {
    const p = this.property(maze, 5);
    const other = p ? stepInMaze(p, cell, dir) : 0;
    if (other === 0) return;
    this.setMazeSide(maze, cell, dir, value);
    this.setMazeSide(maze, other, OPPOSITE[dir], value);
  }
}

const EMPTY9: ItemProperty = { type: 9, words: Array<number>(8).fill(0), item: 0 };
const OPPOSITE = [2, 3, 0, 1, 5, 4];

/** An item's own property, else that of the item its property 255 names. */
function findProperty<T extends ItemProperty['type']>(
  items: Map<number, Item>, item: number, type: T,
): (ItemProperty & { type: T }) | undefined {
  const own = items.get(item)?.properties;
  if (!own) return undefined;
  let from = 0;
  for (const p of own) {
    if (p.type === type) return p as ItemProperty & { type: T };
    if (p.type === 255) from = p.item;
  }
  return items.get(from)?.properties.find((p) => p.type === type) as (ItemProperty & { type: T }) | undefined;
}

/** Elvira: what lies that way: a room, or the room behind an open door. */
function exitItem(items: Map<number, Item>, room: number, dir: number, stateOf: (item: number) => number): number {
  const way = findProperty(items, room, 4)?.exits[dir] ?? 0;
  if (way === 0) return 0;
  if (findProperty(items, way, 1)) return way;
  return stateOf(way) === 0 ? (items.get(way)?.parent ?? 0) : 0;
}

type Act = (run: Runner, args: number[]) => boolean | number | void;

/** Runs scripts on a copy of the game's memory; pictures are noted, not drawn. */
class Runner {
  readonly state: State;
  readonly rules: Rules;
  readonly acts: Map<number, Act>;
  drawn: Drawn | null = null;
  figures: Figure[] = [];
  readonly unsure = new Set<number>();
  gated = false;
  private steps = 0;
  private depth = 0;
  private each: Loop = noLoop();
  /** Item a loop goes to next; a script run inside a loop clears it, which ends the loop. */
  private following = 0;
  private lines: ScriptLine[] = [];
  private lineAt = 0;
  private doubt = false;
  /** Scripts called each other, or repeated, without end. */
  runaway = false;

  constructor(state: State) {
    this.state = state;
    this.rules = state.rules;
    this.acts = state.rules.game === 'elvira' ? ACTS_ELVIRA : state.rules.game === 'elvira2' ? ACTS_ELVIRA2 : ACTS_WAXWORKS;
  }

  /** Run a script by number; false when there is none. */
  script(number: number): boolean {
    const script = this.rules.scripts.get(number);
    // `doubt`: nobody knows which script this is.
    if (!script || this.doubt) return false;
    if (this.depth >= DEPTH_LIMIT) {
      this.runaway = true;
      return false;
    }
    const kept = { each: this.each, lines: this.lines, lineAt: this.lineAt };
    this.each = noLoop();
    this.lines = script.lines;
    this.depth++;
    let at = 0;
    for (;;) {
      let result = FAIL;
      for (; at < script.lines.length; at++) {
        this.lineAt = at;
        result = this.line(script.lines[at]);
        if (result !== NEXT_LINE) break;
      }
      const loop = this.each;
      if (loop.subject) {
        this.state.subject = this.nextWith(loop.mask);
        loop.subject = this.state.subject !== 0;
        if (loop.subject) {
          at = loop.line;
          continue;
        }
      }
      if (loop.object) {
        this.state.object = this.nextWith(loop.mask);
        loop.object = this.state.object !== 0;
        if (loop.object) {
          at = loop.line;
          continue;
        }
      }
      if (result !== AGAIN || this.steps > STEP_LIMIT) break;
      at = 0;
    }
    this.depth--;
    this.each = kept.each;
    this.lines = kept.lines;
    this.lineAt = kept.lineAt;
    this.following = 0;
    // What a test in there could not answer is no matter of the command that called it.
    this.doubt = false;
    return true;
  }

  private line(line: ScriptLine): number {
    // Lines for one typed or clicked command are never run here.
    if (line.match) return NEXT_LINE;
    const negate = this.rules.game === 'elvira' ? 203 : 0;
    for (let i = 0; i < line.commands.length; i++) {
      if (++this.steps > STEP_LIMIT) {
        this.runaway = true;
        return STOP;
      }
      let command = line.commands[i];
      let wanted = true;
      if (command.op === negate) {
        wanted = false;
        command = line.commands[++i];
        if (!command) break;
      }
      const act = this.acts.get(command.op);
      this.doubt = act === undefined;
      const result = act ? act(this, command.args) : undefined;
      if (this.doubt) {
        // Only a running game knows: note it and take the test as failed.
        this.unsure.add(command.op);
        if (line.commands.slice(i + 1).some((c) => this.mayDraw(c))) this.gated = true;
        return NEXT_LINE;
      }
      if (typeof result === 'number') return result;
      if ((result ?? true) !== wanted) return NEXT_LINE;
    }
    return NEXT_LINE;
  }

  private mayDraw(command: Command): boolean {
    if (this.rules.game === 'elvira') {
      return command.op === 105 || (command.op === 224 && command.args[1] === SCENE_WINDOW);
    }
    return command.op === 71 || command.op === 143 || (command.op === 96 && command.args[1] === SCENE_WINDOW);
  }

  /** The answer of this command needs something we do not have. */
  dontKnow(): void {
    this.doubt = true;
  }

  // Operands.

  variable(n: number): number {
    if (this.state.unknown.has(n)) this.doubt = true;
    return this.state.vars[n] ?? 0;
  }

  /** A number, or what a variable holds. */
  number(arg: number): number {
    return arg >= VAR && arg < VAR + 512 ? this.variable(arg - VAR) : arg;
  }

  set(n: number, value: number): void {
    this.state.vars[n] = value;
    this.state.unknown.delete(n);
  }

  item(arg: number): number {
    switch (arg) {
      case -1:
        return this.state.subject;
      case -3:
        return this.state.object;
      case -5:
        return ME;
      case -7:
        return this.rules.count; // see State
      case -9:
        return this.state.parent[ME];
      default:
        return arg;
    }
  }

  /** Commands that find an item put it in the subject (1) or the object. */
  found(which: number, item: number): void {
    if (which === 1) this.state.subject = item;
    else this.state.object = item;
  }

  words(which: number): [number, number] {
    return which === 1 ? this.state.subjectWords : this.state.objectWords;
  }

  named(item: number, [adjective, noun]: [number, number]): boolean {
    // Item 1, the player, is made by the program and has no words.
    const it = this.rules.items.get(item) ?? { adjective: 0, noun: 0 };
    // Two missing words fit everything in the later games.
    if (adjective === 0xffff && it.noun === noun) return true;
    if (adjective === 0xffff && noun === 0xffff) return this.rules.game !== 'elvira';
    return it.adjective === adjective && it.noun === noun;
  }

  firstNamed(words: [number, number], from: number): number {
    // Elvira counts the items without the player and so never reaches the last one.
    const end = this.rules.game === 'elvira' ? this.rules.count - 1 : this.rules.count;
    for (let item = Math.max(1, from); item < end; item++) if (this.named(item, words)) return item;
    return 0;
  }

  firstNamedIn(words: [number, number], where: number): number {
    for (let item = this.state.child[where]; item !== 0; item = this.state.next[item]) {
      if (this.named(item, words)) return item;
    }
    return 0;
  }

  // Loops over what is in an item: the lines below run once for each.

  startLoop(item: number, bit: number, which: number): void {
    this.each.mask = bit === 0xffff ? 0 : (1 << bit) & 0xffff;
    this.each.line = this.lineAt + 1;
    this.following = this.state.child[item];
    const first = this.nextWith(bit === 0xffff ? 0 : this.each.mask);
    this.found(which, first);
    if (which === 1) this.each.subject = first !== 0;
    else this.each.object = first !== 0;
  }

  private nextWith(mask: number): number {
    for (let item = this.following; item !== 0; item = this.state.next[item]) {
      if (mask === 0 || (this.state.classes[item] & mask) !== 0) {
        this.following = this.state.next[item];
        return item;
      }
    }
    return 0;
  }

  draw(picture: number, window: number): void {
    if (window !== SCENE_WINDOW) return;
    const { state } = this;
    const vars = new Map<number, number>();
    state.vars.forEach((value, n) => {
      if (value !== 0) vars.set(n, value);
    });
    const slots = new Map<number, SlotItem>();
    for (const [slot, item] of state.slots) {
      if (item === 0) continue;
      slots.set(slot, { item, parent: state.parent[item], state: state.itemState[item] });
    }
    this.figures = [];
    this.drawn = { picture, vars, bits: new Set(state.bits), slots, figures: this.figures };
  }
}

interface Loop {
  subject: boolean;
  object: boolean;
  mask: number;
  line: number;
}
const noLoop = (): Loop => ({ subject: false, object: false, mask: 0, line: 0 });

// ----------------------------------------------------- what the commands do
// Each entry was read from the handler; docs/horrorsoft-scripts.md has the addresses.

const nothing: Act = () => {};
const unknown: Act = (run) => run.dontKnow();

const tests = {
  playerIn: (r: Runner, [a]: number[]) => r.state.parent[ME] === r.item(a),
  here: (r: Runner, [a]: number[]) => {
    const parent = r.state.parent[r.item(a)];
    return parent === ME || parent === r.state.parent[ME];
  },
  carried: (r: Runner, [a]: number[]) => r.state.parent[r.item(a)] === ME,
  isIn: (r: Runner, [a, b]: number[]) => r.state.parent[r.item(a)] === r.item(b),
  sameParent: (r: Runner, [a, b]: number[]) => r.state.parent[r.item(a)] === r.state.parent[r.item(b)],
  inside: (r: Runner, [a, b]: number[]) => r.state.inside(r.item(b), r.item(a)),
  zero: (r: Runner, [v]: number[]) => r.variable(r.number(v)) === 0,
  equal: (r: Runner, [v, n]: number[]) => (r.variable(r.number(v)) & 0xffff) === r.number(n),
  more: (r: Runner, [v, n]: number[]) => r.variable(r.number(v)) > r.number(n),
  less: (r: Runner, [v, n]: number[]) => r.variable(r.number(v)) < r.number(n),
  equalVar: (r: Runner, [a, b]: number[]) => r.variable(r.number(a)) === r.variable(r.number(b)),
  lessVar: (r: Runner, [a, b]: number[]) => r.variable(r.number(a)) < r.variable(r.number(b)),
  moreVar: (r: Runner, [a, b]: number[]) => r.variable(r.number(a)) > r.variable(r.number(b)),
  state: (r: Runner, [a, n]: number[]) => r.state.itemState[r.item(a)] === r.number(n),
  same: (r: Runner, [a, b]: number[]) => r.item(a) === r.item(b),
  classBit: (r: Runner, [a, bit]: number[]) => ((r.state.classes[r.item(a)] >> r.number(bit)) & 1) === 1,
  hasProperty: (type: ItemProperty['type']) => (r: Runner, [a]: number[]) => r.state.property(r.item(a), type) !== undefined,
};
const not = (test: (r: Runner, args: number[]) => boolean): Act => (r, args) => !test(r, args);

const runScript: Act = (r, [n]) => {
  r.script(r.number(n));
};
const setItemState = (change: (old: number, n: number) => number): Act => (r, [a, n]) => {
  const item = r.item(a);
  r.state.setItemState(item, change(r.state.itemState[item], n === undefined ? 0 : r.number(n)));
};
const arithmetic = (f: (a: number, b: number) => number, second: 'number' | 'variable'): Act => (r, [v, n]) => {
  const at = r.number(v);
  const { unknown: unsure } = r.state;
  const other = r.number(n);
  // An unknown number stays unknown; only a test on it is in doubt.
  if (unsure.has(at) || (second === 'variable' && unsure.has(other))) {
    unsure.add(at);
    return;
  }
  const b = second === 'variable' ? r.state.vars[other] : other;
  const value = f(r.state.vars[at], b);
  if (Number.isFinite(value)) r.set(at, value);
};
const add = (a: number, b: number): number => a + b;
const subtract = (a: number, b: number): number => a - b;
const multiply = (a: number, b: number): number => Math.imul(a, b);
const divide = (a: number, b: number): number => (b === 0 ? NaN : Math.trunc(a / b));
const rest = (a: number, b: number): number => (b === 0 ? NaN : a % b);
const copyVar: Act = (r, [from, to]) => {
  const a = r.number(from);
  const b = r.number(to);
  if (r.state.unknown.has(a)) r.state.unknown.add(b);
  else r.set(b, r.state.vars[a]);
};
const clampState = (n: number): number => Math.min(30000, Math.max(0, n));

/** Commands that mean the same in all three games, under Elvira's (old) and the later (new) numbers. */
const SHARED: [old: number, later: number, act: Act][] = [
  [0, 1, tests.playerIn],
  [1, 2, not(tests.playerIn)],
  [2, 3, tests.here],
  [3, 4, not(tests.here)],
  [6, 5, tests.carried],
  [7, 6, not(tests.carried)],
  [8, 7, tests.isIn],
  [9, 8, not(tests.isIn)],
  [10, 9, tests.sameParent],
  [11, 10, not(tests.sameParent)],
  [12, 11, tests.zero],
  [13, 12, not(tests.zero)],
  [14, 13, tests.equal],
  [15, 14, not(tests.equal)],
  [16, 15, tests.more],
  [17, 16, tests.less],
  [18, 17, tests.equalVar],
  [19, 18, not(tests.equalVar)],
  [20, 19, tests.lessVar],
  [21, 20, tests.moreVar],
  [22, 21, tests.inside],
  [23, 22, not(tests.inside)],
  [29, 23, unknown],
  // The program gives the player property 3 itself.
  [30, 24, (r, [a]) => r.item(a) === ME || r.state.property(r.item(a), 3) !== undefined],
  [32, 25, tests.hasProperty(1)],
  [34, 27, tests.state],
  [47, 30, (r, [a]) => r.state.move(r.item(a), r.state.parent[ME])],
  [48, 31, (r, [a]) => r.state.move(r.item(a), 0, true)],
  [51, 33, (r, [a, b]) => r.state.move(r.item(a), r.item(b))],
  [56, 36, copyVar],
  [59, 39, (r, [a, v]) => r.set(r.number(v), measure(r, r.item(a), 0))],
  [60, 40, (r, [v]) => r.set(r.number(v), 255)],
  [61, 41, (r, [v]) => r.set(r.number(v), 0)],
  [64, 42, (r, [v, n]) => r.set(r.number(v), r.number(n))],
  [65, 43, arithmetic(add, 'number')],
  [66, 44, arithmetic(subtract, 'number')],
  [67, 45, arithmetic(add, 'variable')],
  [68, 46, arithmetic(subtract, 'variable')],
  [69, 47, arithmetic(multiply, 'number')],
  [70, 48, arithmetic(divide, 'number')],
  [71, 49, arithmetic(multiply, 'variable')],
  [72, 50, arithmetic(divide, 'variable')],
  [73, 51, arithmetic(rest, 'number')],
  [74, 52, arithmetic(rest, 'variable')],
  [75, 53, (r, [v]) => void r.state.unknown.add(r.number(v))],
  [77, 55, (r, [a]) => r.state.move(ME, r.item(a))],
  [84, 58, (r, [a, b]) => r.state.move(r.item(a), r.state.parent[r.item(b)])],
  [85, 59, setItemState((old) => (old > 30000 ? old : old + 1))],
  [86, 60, setItemState((old) => (old < 0 ? old : old - 1))],
  [87, 61, setItemState((_old, n) => clampState(n))],
  [98, 69, () => STOP],
  [105, 71, runScript],
  [106, 72, (r, [a, bit, which]) => r.startLoop(r.item(a), r.number(bit) & 0xffff, r.number(which))],
  [119, 76, nothing],
  [128, 77, (r) => r.state.subject !== 0],
  [129, 78, (r) => r.state.object !== 0],
  [136, 80, tests.same],
  [164, 83, () => AGAIN],
  [206, 90, (r, [a, which]) => r.found(r.number(which), r.state.parent[r.item(a)])],
  [207, 91, (r, [a, which]) => r.found(r.number(which), r.state.next[r.item(a)])],
  [208, 92, (r, [a, which]) => r.found(r.number(which), r.state.child[r.item(a)])],
  [219, 94, (r, [words, which]) => r.found(r.number(which), r.firstNamed(r.words(r.number(words)), 1))],
  [220, 95, (r, [a, words, which]) =>
    r.found(r.number(which), r.firstNamed(r.words(r.number(words)), r.item(a) + 1))],
  [224, 96, (r, [picture, window]) => r.draw(r.number(picture), r.number(window))],
  [226, 98, (r, [number, window, x, y, palette]) => {
    r.figures.push({
      number: r.number(number), window: r.number(window), x: r.number(x), y: r.number(y), palette: r.number(palette),
    });
  }],
  [227, 99, (r, [number]) => {
    const at = r.figures.findIndex((figure) => figure.number === r.number(number));
    if (at >= 0) r.figures.splice(at, 1);
  }],
  [228, 100, (r) => void r.figures.splice(0)],
  [243, 115, tests.classBit],
  [249, 116, (r, [a, bit]) => void (r.state.classes[r.item(a)] |= 1 << r.number(bit))],
  [250, 117, (r, [a, bit]) => void (r.state.classes[r.item(a)] &= ~(1 << r.number(bit)))],
  [257, 121, (r, [slot, a]) => void r.state.slots.set(r.number(slot), r.item(a))],
  [261, 125, (r, [a]) => r.state.parent[r.item(a)] === r.state.parent[ME]],
  [266, 130, (r, [which, adjective, noun]) => {
    const words: [number, number] = [adjective, noun];
    if (r.number(which) === 1) r.state.subjectWords = words;
    else r.state.objectWords = words;
  }],
  [275, 136, (r, [a, v]) => r.set(r.number(v), r.state.itemState[r.item(a)])],
  [280, 139, (r, [a, b]) => r.state.move(r.item(a), r.item(b))],
];

/** Later numbers whose handlers only show, play, wait or keep the clock. */
const QUIET_LATER = [
  62, 63, 64, 68, 73, 74, 75, 97, 101, 102, 103, 104, 105, 107, 108, 109, 110, 111, 112, 113, 114, 118, 119, 120, 122,
  123, 126, 127, 128, 131, 132, 133, 134, 135, 137, 138, 140, 160, 161, 162, 163, 174, 175, 177, 178,
];
const QUIET_ELVIRA = [
  91, 92, 93, 94, 95, 96, 97, 202, 225, 229, 230, 231, 232, 233, 234, 235, 236, 237, 238, 239, 240, 241, 242, 254,
  255, 256, 258, 262, 263, 264, 267, 268, 269, 270, 271, 272, 273, 274, 276, 277, 278, 279, 281, 282,
];
const QUIET_WAXWORKS = [65, 66, 67, 70, 106, 165, 166, 167, 168, 169, 170, 176, 184, 185, 186, 187, 188, 189, 190];

/** Elvira compares the texts themselves, small and capital letters alike; the later games their numbers. */
const isNamed: Act = (r, [a, text]) => {
  const name = r.rules.items.get(r.item(a))?.name;
  const { alike } = r.rules;
  return name !== undefined && (alike[name] ?? name) === (alike[text] ?? text);
};

const ELVIRA_ONLY: [number, Act][] = [
  [54, (r, [a, index, v]) => r.set(r.number(v), itemWord(r, r.item(a), r.number(index)))],
  [55, (r, [v, a, index]) => setItemWord(r, r.item(a), r.number(index), r.variable(r.number(v)))],
  [135, isNamed],
  // The middle operand is one of four places; the game's scripts only use the first.
  [176, (r, [a, , b]) => setPartner(r, r.item(a), r.item(b))],
  [177, (r, [a, , which]) => {
    const item = r.item(a);
    const p = r.state.property(item, 9);
    r.found(r.number(which), p ? r.state.value(r.state.owner(item, 9), 'partner', 0, p.item) : 0);
  }],
  [178, (r, [a]) => setPartner(r, r.item(a), 0)],
  [180, (r, [a, dir, which]) => r.found(r.number(which), r.state.exitItem(r.item(a), r.number(dir)))],
  [181, (r, [a, b, v]) => {
    const door = r.item(b);
    const way = r.state.property(r.item(a), 4)?.exits ?? [];
    const partner = r.state.property(door, 8)?.item ?? -1;
    const dir = way.findIndex((item) => item !== 0 && !r.state.property(item, 1) && (item === door || item === partner));
    r.set(r.number(v), dir < 0 ? 255 : dir);
  }],
  [251, (r, [v, bit]) => r.set(r.number(v), r.variable(r.number(v)) & ~(1 << r.number(bit)))],
  [252, (r, [v, bit]) => r.set(r.number(v), r.variable(r.number(v)) | (1 << r.number(bit)))],
  [253, (r, [v, bit]) => ((r.variable(r.number(v)) >> r.number(bit)) & 1) === 1],
];

const oneSide = (value: number): Act => (r, [a, dir]) => r.state.setRoomSide(r.item(a), r.number(dir), value);
const isSide = (value: number): Act => (r, [a, dir]) => r.state.roomSide(r.item(a), r.number(dir)) === value;
const bitTest = (offset: number): Act => (r, [bit]) => r.state.bits.has(offset + r.number(bit));
const bitClear = (offset: number): Act => (r, [bit]) => !r.state.bits.has(offset + r.number(bit));

const LATER_ONLY: [number, Act][] = [
  [26, tests.hasProperty(2)],
  [28, (r, [a, bit]) => (((r.state.property(r.item(a), 2)?.flags ?? 0) >> r.number(bit)) & 1) === 1],
  [32, (r, [a, b]) => {
    const [x, y] = [r.item(a), r.item(b)];
    const [px, py] = [r.state.parent[x], r.state.parent[y]];
    r.state.move(x, py);
    r.state.move(y, px);
  }],
  [34, (r, [a, index, v]) => r.set(r.number(v), itemWord(r, r.item(a), r.number(index)))],
  [35, (r, [v, a, index]) => setItemWord(r, r.item(a), r.number(index), r.variable(r.number(v)))],
  [37, (r, [which]) => r.found(r.number(which), r.firstNamed(r.words(r.number(which)), 1))],
  [38, (r, [which, a]) => r.found(r.number(which), r.firstNamedIn(r.words(r.number(which)), r.item(a)))],
  [85, (r, [a, dir, which]) => r.found(r.number(which), r.state.behind(r.item(a), r.number(dir)))],
  [86, (r, [a, b, v]) => {
    let dir = 0;
    while (dir < 6 && r.state.behind(r.item(a), dir) !== r.item(b)) dir++;
    r.set(r.number(v), dir === 6 ? 255 : dir);
  }],
  [141, (r, [which, a]) => r.found(r.number(which), r.item(a))],
  [143, (r, [a]) => {
    const room = r.state.property(r.item(a), 1);
    const maze = r.state.property(r.item(a), 5);
    if (room && r.script(room.word)) return;
    if (maze) r.script(maze.script);
  }],
  [144, oneSide(1)],
  [145, oneSide(2)],
  [146, oneSide(3)],
  [147, oneSide(2)],
  [148, isSide(1)],
  [149, isSide(2)],
  [150, isSide(3)],
  [151, (r, [slot, a]) => void r.state.kept.set(r.number(slot), r.item(a))],
  [152, (r, [slot, which]) => r.found(r.number(which), r.state.kept.get(r.number(slot)) ?? 0)],
  [153, (r, [bit]) => void r.state.bits.add(r.number(bit))],
  [154, (r, [bit]) => void r.state.bits.delete(r.number(bit))],
  [155, bitClear(0)],
  [156, bitTest(0)],
  [157, (r, [a, bit, v]) => {
    const item = r.item(a);
    const stored = r.state.property(item, 2)?.values.get(r.number(bit));
    r.set(r.number(v), stored === undefined ? 0 : r.state.value(r.state.owner(item, 2), 'value', r.number(bit), stored));
  }],
  [158, (r, [a, bit, n]) => {
    const item = r.item(a);
    if (r.state.property(item, 2)?.values.has(r.number(bit))) {
      r.state.setValue(r.state.owner(item, 2), 'value', r.number(bit), r.number(n));
    }
  }],
  [179, (r, [a, adjective, noun]) => {
    const item = r.rules.items.get(r.item(a));
    return item !== undefined && item.adjective === adjective && item.noun === noun;
  }],
  [180, (r, [bit]) => void r.state.bits.add(SECOND_BITS + r.number(bit))],
  [181, (r, [bit]) => void r.state.bits.delete(SECOND_BITS + r.number(bit))],
  [182, bitClear(SECOND_BITS)],
  [183, bitTest(SECOND_BITS)],
];

const mazeSet = (value: number): Act => (r, [a, cell, dir]) => {
  r.state.setMazeWall(r.item(a), r.number(cell), r.number(dir), value);
};
const mazeTest = (value: number): Act => (r, [a, cell, dir]) =>
  r.state.mazeSide(r.item(a), r.number(cell), r.number(dir)) === value;

const ELVIRA2_ONLY: [number, Act][] = [
  [70, () => FAIL],
  [79, (r, [a, text]) => r.rules.items.get(r.item(a))?.name === (text & 0xffff)],
  [165, (r, [n]) => void (r.state.cell = r.number(n) & 0xffff)],
  [166, (r, [v]) => r.set(r.number(v), r.state.cell)],
  [167, mazeSet(1)],
  [168, mazeSet(2)],
  [169, mazeSet(3)],
  [170, mazeSet(2)],
  [171, mazeTest(1)],
  [172, mazeTest(2)],
  [173, mazeTest(3)],
  [176, (r, [a, cell, dir, value]) =>
    r.state.setMazeSide(r.item(a), r.number(cell), r.number(dir), r.number(value) & 3)],
];
const WAXWORKS_ONLY: [number, Act][] = [
  [79, (r, [a, text]) => r.state.property(r.item(a), 2)?.name === (text & 0xffff)],
  [164, () => false],
  // Without reading their operands, so nothing sensible can follow a negated one. Not in the data.
  [171, () => false],
  [172, () => false],
  [173, () => false],
];

function itemWord(r: Runner, item: number, index: number): number {
  const p = r.state.property(item, 9);
  return p && index < p.words.length ? r.state.value(r.state.owner(item, 9), 'word', index, p.words[index]) : 0;
}

/** One number of an item (its property 2) with all that is in it. */
function measure(r: Runner, item: number, depth: number): number {
  if (depth > 32) return 0;
  const thing = r.state.property(item, 2);
  const stored = r.rules.game === 'elvira' ? thing?.words[1] : thing?.values.get(2);
  let sum = stored === undefined ? 0 : r.state.value(r.state.owner(item, 2), 'value', 2, stored);
  for (let at = r.state.child[item] ?? 0; at; at = r.state.next[at] ?? 0) sum += measure(r, at, depth + 1);
  return sum;
}

/** Words of an item without property 9: the program gives it one. */
function setItemWord(r: Runner, item: number, index: number, value: number): void {
  if (item === 0) return;
  r.state.need9(item);
  r.state.setValue(r.state.owner(item, 9), 'word', index, value);
}

function setPartner(r: Runner, item: number, partner: number): void {
  if (item === 0) return;
  r.state.need9(item);
  r.state.setValue(r.state.owner(item, 9), 'partner', 0, partner);
}

const quiet = (numbers: number[]): [number, Act][] => numbers.map((op) => [op, nothing]);
const ACTS_ELVIRA = new Map<number, Act>([
  ...SHARED.map(([old, , act]): [number, Act] => [old, act]), ...quiet(QUIET_ELVIRA), ...ELVIRA_ONLY,
  [99, () => FAIL], [100, () => STOP],
]);
const later: [number, Act][] = [
  ...SHARED.map(([, op, act]): [number, Act] => [op, act]), ...quiet(QUIET_LATER), ...LATER_ONLY,
];
const ACTS_ELVIRA2 = new Map<number, Act>([...later, ...ELVIRA2_ONLY]);
const ACTS_WAXWORKS = new Map<number, Act>([...later, ...quiet(QUIET_WAXWORKS), ...WAXWORKS_ONLY]);

// ------------------------------------------------------------------ the world

export type Side = 0 | 1 | 2 | 3;

export interface Exit {
  /** Room behind; 0 = none. */
  to: number;
  /** 0 none, 1 open, 2 closed, 3 locked. */
  state: Side;
}

export interface GridMaze {
  item: number;
  width: number;
  height: number;
  levels: number;
  /** One word a square: 2 bits a direction, N lowest. */
  cells: number[];
  script: number;
}

export interface View {
  /** Picture script drawn into the scene window last. */
  picture: number | null;
  /** Variables that were not 0 when it was drawn. */
  vars: Map<number, number>;
  /** Flag bits that were set; the second set starts at SECOND_BITS. */
  bits: Set<number>;
  /** Items the picture scripts can ask about, by slot. */
  slots: Map<number, SlotItem>;
  /** The room (or maze) the party stands in. */
  room: number;
  /** Animated figures the scripts started over the picture. */
  figures: Figure[];
  /** Commands met whose answer only a running game knows. */
  unsure: number[];
  /** Such a command kept something from being drawn. */
  gated: boolean;
  /**
   * The scripts never came to an end: they wait for the player, or the place cannot be entered
   * with the variables of a new game. `picture` is the last one asked for before that.
   */
  endless: boolean;
}

/** The game's memory after a trial, as far as it is ours; items only where they changed. */
export interface Aftermath {
  vars: Map<number, number>;
  bits: Set<number>;
  cell: number;
  /** The items the last commands found. */
  subject: number;
  object: number;
  /** item -> parent, child, next, state, classes */
  items: Map<number, number[]>;
  picture: number | null;
}

export interface World {
  game: HorrorsoftGame;
  items: Map<number, Item>;
  scripts: Map<number, Script>;
  commandShapes: readonly string[];
  /** Room the new-game script puts the player in. */
  firstRoom: number;
  rooms(): number[];
  /** N E S W up down. */
  exits(room: number): Exit[];
  gridMazes(): GridMaze[];
  /** `cell` counts from 1, as the scripts do. */
  mazeSide(item: number, cell: number, dir: number): Side;
  /** The square one step on, 0 at the edge. */
  mazeStep(item: number, cell: number, dir: number): number;
  /** facing: 0 N, 1 E, 2 S, 3 W. */
  roomView(room: number, facing: number): View;
  mazeView(item: number, cell: number, facing: number): View;
  /** Doorways between rooms and grid mazes, from the rooms' sides and the scripts. */
  doorways(): Doorway[];
  /** Run the first of some made-up scripts in a new game; the others can be called. For tests. */
  trial(scripts: Script[], place: number, cell: number, facing: number): Aftermath;
}

export interface Doorway {
  room: number;
  /** Side of the room the maze is on: 0 N 1 E 2 S 3 W 4 up 5 down. */
  direction: number;
  maze: number;
  /** Square of the maze in front of the room; 0 when no script names it. */
  cell: number;
  /** Way from that square into the room. */
  facing: number;
  /** The room's side when the game starts. */
  state: Side;
}

/** Script the program runs to set up a new game. */
const NEW_GAME = 101;
/** Variable with the facing. Elvira counts it 0 N, 6 E, 4 S, 2 W, the others as we do. */
const FACING = 150;

export function loadWorld(game: HorrorsoftGame, files: WorldFiles): World {
  const commandShapes = readCommandShapes(files.program);
  const { items, scripts: list, alike } = readDatabase(game, files.database, commandShapes);
  const scripts = new Map<number, Script>();
  // The database's scripts are always there; the last one loaded is found first.
  for (const script of list) scripts.set(script.number, script);
  if (files.scriptFiles) {
    const read = new Map<string, Script[]>();
    const byName = new Map([...files.scriptFiles].map(([name, bytes]) => [name.toLowerCase(), bytes]));
    for (const range of readScriptRanges(game, files.scriptFiles)) {
      const bytes = byName.get(range.file);
      if (!bytes) continue;
      let own = read.get(range.file);
      if (!own) read.set(range.file, (own = readScriptFile(game, range.file, bytes, commandShapes)));
      for (const script of own) {
        const inRange = script.number >= range.from && script.number <= range.to;
        if (inRange && !scripts.has(script.number)) scripts.set(script.number, script);
      }
    }
  }
  const rules: Rules = { game, items, scripts, count: Math.max(ME, ...items.keys()) + 1, alike };
  const start = new State(rules);
  new Runner(start).script(NEW_GAME);

  const view = (place: number, cell: number, facing: number): View => {
    const state = new State(rules, start);
    state.move(ME, place);
    state.cell = cell;
    state.vars[FACING] = game === 'elvira' ? (8 - 2 * facing) & 7 : facing;
    const run = new Runner(state);
    if (game === 'elvira') {
      run.script(5);
      run.script(9);
    } else run.script(7);
    const { drawn } = run;
    return {
      picture: drawn?.picture ?? null,
      vars: drawn?.vars ?? new Map(),
      bits: drawn?.bits ?? new Set(),
      slots: drawn?.slots ?? new Map(),
      room: place,
      figures: drawn?.figures ?? run.figures,
      unsure: [...run.unsure].sort((a, b) => a - b),
      gated: run.gated,
      endless: run.runaway,
    };
  };

  const maze = (item: number): GridMaze | undefined => {
    const p = findProperty(items, item, 5);
    return p && {
      item, width: p.width, height: p.height, levels: p.levels, cells: p.cells, script: p.script,
    };
  };

  return {
    game,
    items,
    scripts,
    commandShapes,
    firstRoom: start.parent[ME],
    rooms: () =>
      [...items.keys()]
        .filter((n) => findProperty(items, n, 1) && (game !== 'elvira' || findProperty(items, n, 4)))
        .sort((a, b) => a - b),
    exits: (room) =>
      Array.from({ length: 6 }, (_, dir): Exit => {
        if (game !== 'elvira') {
          const state = start.roomSide(room, dir) as Side;
          return { to: state === 0 ? 0 : (findProperty(items, room, 1)?.exits[dir] ?? 0), state };
        }
        const way = findProperty(items, room, 4)?.exits[dir] ?? 0;
        if (way === 0) return { to: 0, state: 0 };
        if (findProperty(items, way, 1)) return { to: way, state: 1 };
        const state = start.itemState[way];
        return { to: start.parent[way], state: state === 0 ? 1 : state === 1 ? 2 : 3 };
      }),
    gridMazes: () => [...items.keys()].flatMap((n) => maze(n) ?? []),
    mazeSide: (item, cell, dir) => start.mazeSide(item, cell, dir) as Side,
    mazeStep: (item, cell, dir) => {
      const m = maze(item);
      return m ? stepInMaze(m, cell, dir) : 0;
    },
    roomView: (room, facing) => view(room, 0, facing),
    mazeView: (item, cell, facing) => view(item, cell, facing),
    doorways: () => findDoorways(items, scripts, start),
    trial: (made, place, cell, facing) => {
      const own = new Map(scripts);
      for (const script of made) own.set(script.number, script);
      const state = new State({ ...rules, scripts: own }, start);
      state.move(ME, place);
      state.cell = cell;
      state.vars[FACING] = game === 'elvira' ? (8 - 2 * facing) & 7 : facing;
      const run = new Runner(state);
      run.script(made[0].number);
      const changed = new Map<number, number[]>();
      for (let n = 1; n < rules.count; n++) {
        const row = (s: State): number[] => [s.parent[n], s.child[n], s.next[n], s.itemState[n], s.classes[n]];
        const now = row(state);
        if (row(start).some((v, i) => v !== now[i])) changed.set(n, now);
      }
      return {
        vars: new Map([...state.vars].flatMap((v, n): [number, number][] => (v === 0 ? [] : [[n, v]]))),
        bits: state.bits, cell: state.cell, subject: state.subject, object: state.object, items: changed,
        picture: run.drawn?.picture ?? null,
      };
    },
  };
}

/**
 * A room of Elvira II says on which side it has the maze, but not at which square. That is in the
 * scripts: a line that asks "is variable v equal to n" and then moves the player to the room.
 */
function findDoorways(items: Map<number, Item>, scripts: Map<number, Script>, start: State): Doorway[] {
  const cells = new Map<number, number>();
  for (const { lines } of scripts.values()) {
    for (const { commands } of lines) {
      const test = commands[0];
      const move = commands.find((c) => c.op === 55);
      if (test?.op === 13 && test.args[0] === 0 && move && move.args[0] > 0) cells.set(move.args[0], test.args[1]);
    }
  }
  const found: Doorway[] = [];
  for (const { number: room } of items.values()) {
    findProperty(items, room, 1)?.exits.forEach((maze, direction) => {
      if (!maze || !findProperty(items, maze, 5)) return;
      found.push({
        room, direction, maze, cell: cells.get(room) ?? 0, facing: OPPOSITE[direction],
        state: start.roomSide(room, direction) as Side,
      });
    });
  }
  return found;
}

/** Commands whose handler changes or asks something we keep; the rest only show, or need a running game. */
export function modelledCommands(game: HorrorsoftGame): number[] {
  const acts = game === 'elvira' ? ACTS_ELVIRA : game === 'elvira2' ? ACTS_ELVIRA2 : ACTS_WAXWORKS;
  return [...acts].filter(([, act]) => act !== nothing && act !== unknown).map(([op]) => op).sort((a, b) => a - b);
}

function stepInMaze({ width, height, levels }: { width: number; height: number; levels: number }, cell: number, dir: number): number {
  const at = cell - 1;
  const floor = width * height;
  const x = at % width;
  const y = Math.trunc((at % floor) / width);
  const level = Math.trunc(at / floor);
  const ok = [y > 0, x < width - 1, y < height - 1, x > 0, level > 0, level < levels - 1][dir];
  return ok ? cell + [-width, 1, width, -1, -floor, floor][dir] : 0;
}
