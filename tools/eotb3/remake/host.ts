/**
 * The host side of AESOP/16 for Eye of the Beholder III: the runtime functions the game's bytecode calls that are not
 * drawing: events, object creation and removal, the level and item files, arithmetic and strings. After the natives
 * of INTERP.EXE (docs/eotb3/dosvga/data-structure.md section 11). A function that is not here is counted by name in
 * `missing` and answers 0; nothing is guessed.
 */
import { Interpreter, ObjectSystem, Space, makeAddr, type NativeFrame, type SopClassData, type Value } from '../../aesop/vm.ts';
import { arrowCount, itemAttrib, playerAttrib, prepareParty, type TransferTables } from './transfer.ts';
import { Events, type Dispatch } from './events.ts';

export const START_OBJECT = 2000; // the program object the interpreter creates at boot
export const MSG_CREATE = 0, MSG_DESTROY = 1, MSG_RESTORE = 2;
const PROGRAMS_FROM = 2000, PROGRAMS_TO = 2048;
/** the handler of this message asks a question out of the printed manual; like the other remakes we leave it out */
const LEFT_OUT: Record<string, number> = { camp: 313 };

export type HostFn = (host: Host, args: Value[], vm: Interpreter) => Value | void;

interface Load { file: string; slot: number; last: number; pos: number; restore: number; step: number; rec?: { cls: number; at: number; size: number } }

/** SAVEGAME.DIR in memory (12 titles of 27 bytes); a pseudo class holds it so that the program can point into it */
const DIRECTORY = 0xffe, TITLE = 27, DIR_SIZE = 12 * TITLE, DIR_FILE = 'SAVEGAME.DIR';
const two = (n: number): string => String(n).padStart(2, '0');
const ITEMS = 999, LEVEL_FIRST = 1000, LEVEL_LAST = 1999, LEVELS = 14;

export class Host {
  readonly sys = new ObjectSystem();
  readonly events = new Events();
  /** the game's files by upper-case name; what it writes stays here */
  readonly disk = new Map<string, Uint8Array>();
  /** the party file while it is open (opened, read and closed in one run of the program) */
  party: Uint8Array | null = null;
  tables: TransferTables = { names: [], slots: [] };
  /** the few bytes of low memory the programs use to talk across restarts */
  readonly memory = new Map<number, number>();
  rng = 1;
  readonly missing = new Map<string, number>();
  /** set by `launch`: the game asked to be replaced by another program */
  launched: string[] | null = null;

  readonly extra: Record<string, HostFn>;
  readonly directory: Uint8Array;

  constructor(classes: Iterable<SopClassData>, extra: Record<string, HostFn> = {}) {
    this.extra = extra;
    for (const c of classes) this.sys.addClass(c);
    this.directory = new Uint8Array(DIR_SIZE);
    this.sys.addClass({ number: DIRECTORY, name: '(save directory)', staticSize: 0, parent: -1, handlers: new Map(), exportedVars: new Map(),
      runtimeFns: new Map(), externs: new Map(), code: this.directory });
    for (const [name, msg] of Object.entries(LEFT_OUT)) {
      const c = this.sys.classes.get(this.sys.byName.get(name) ?? -1);
      c?.handlers.delete(msg);
    }
    this.sys.runtimeFn = (vm, name, args) => {
      const f = this.extra[name] ?? RUNTIME[name];
      if (!f) { this.missing.set(name, (this.missing.get(name) ?? 0) + 1); return 0; }
      return f(this, args, vm) ?? 0;
    };
    this.sys.natives.set('dispatch', f => this.stepDispatch(f.data as Dispatch));
    this.sys.natives.set('drain', () => {
      if (!this.events.pending()) return true;
      this.dispatch();
      return false;
    });
    this.sys.natives.set('load', f => this.stepLoad(f));
  }

  /** how often the game has written its saved games (the program writes the directory with each) */
  saved = 0;

  /** what INTERP.EXE does first: the object named by the command line, created as object 2000 */
  boot(program = 'start'): void {
    this.create(START_OBJECT, this.sys.classByName(program));
  }

  /** run until the game waits for the outside world (true) or `budget` instructions have passed */
  run(budget = 2_000_000): boolean {
    this.sys.vm.steps = 0;
    const done = this.sys.vm.run(0, budget);
    return done || this.sys.vm.steps < budget;
  }

  // -- objects -------------------------------------------------------------

  create(index: number, cls: number): Value {
    if (index === -1) {
      index = PROGRAMS_FROM;
      while (index < PROGRAMS_TO && this.sys.classOf(index) !== -1) index++;
      if (index === PROGRAMS_TO) return -1;
    }
    this.sys.allocAt(index, cls);
    this.sys.invoke(index, MSG_CREATE, []);
    return index;
  }

  /** message 1, then the object, its notifications and its windows go */
  destroy(index: number, resultAt = -1): Value {
    const frame = this.sys.invoke(index, MSG_DESTROY, [], resultAt);
    if (!frame) { this.free(index); return -1; }
    frame.frees = index;
    return 0;
  }

  private free(index: number): void {
    this.sys.destroy(index);
    this.events.drop(index);
    this.onFree(index);
  }

  /** the screen lets go of an object's windows */
  onFree: (index: number) => void = () => {};

  // -- events --------------------------------------------------------------

  dispatch(): void {
    const d = this.events.begin();
    if (d) this.sys.vm.callNative('dispatch', d);
  }

  private stepDispatch(d: Dispatch): boolean {
    for (let m = this.events.next(d); m; m = this.events.next(d)) {
      if (this.sys.invoke(m.client, m.msg, [...m.args])) return false;
    }
    return true;
  }

  // -- files ---------------------------------------------------------------

  /** `load_range`: slot by slot, each object replaced by the file's (create, then its bytes, then restore) */
  load(file: string, first: number, last: number, restore: number): void {
    const bytes = this.disk.get(file);
    if (!bytes || bytes[0] !== 0x1a) throw new Error(`no readable ${file}`);
    this.sys.vm.callNative('load', { file, slot: first, last, pos: 1, restore, step: 0 } satisfies Load);
  }

  private stepLoad(frame: NativeFrame): boolean {
    const l = frame.data as Load;
    const bytes = this.disk.get(l.file)!;
    while (l.slot <= l.last) {
      if (!l.rec) {
        if (l.pos + 8 > bytes.length) return true;
        const v = new DataView(bytes.buffer, bytes.byteOffset + l.pos, 8);
        if (v.getUint16(0, true) !== l.slot) throw new Error(`${l.file} is out of step at slot ${l.slot}`);
        l.rec = { cls: v.getInt32(2, true), size: v.getUint16(6, true), at: l.pos + 8 };
        l.pos += 8 + l.rec.size;
      }
      const { cls, at, size } = l.rec;
      if (l.step === 0) { // clear the slot
        l.step = 1;
        const have = this.sys.classOf(l.slot);
        if (have !== -1 && have !== cls) { this.destroy(l.slot); return false; }
        if (have !== -1) { this.events.drop(l.slot); this.onFree(l.slot); }
      }
      if (l.step === 1) {
        l.step = 2;
        if (cls !== -1 && this.sys.classOf(l.slot) === -1) { this.create(l.slot, cls); return false; }
      }
      if (l.step === 2) {
        l.step = 3;
        const statics = cls !== -1 ? this.sys.staticsOf(l.slot) : null;
        if (statics) {
          statics.set(bytes.subarray(at, at + Math.min(size, statics.length)));
          if (l.restore && this.sys.invoke(l.slot, MSG_RESTORE, [])) return false;
        }
      }
      l.step = 0;
      l.rec = undefined;
      l.slot++;
    }
    return true;
  }

  /** `save_range`: the same stream */
  save(file: string, first: number, last: number): void {
    const out: number[] = [0x1a];
    const word = (v: number) => out.push(v & 0xff, (v >> 8) & 0xff);
    for (let slot = first; slot <= last; slot++) {
      const cls = this.sys.classOf(slot);
      const statics = this.sys.staticsOf(slot);
      word(slot); word(cls); word(cls >> 16); word(statics?.length ?? 0);
      if (statics) for (const b of statics) out.push(b);
    }
    this.disk.set(file, Uint8Array.from(out));
  }

  copy(from: string, to: string): void {
    const b = this.disk.get(from);
    if (!b) throw new Error(`no ${from}`);
    this.disk.set(to, b.slice());
  }

  // -- memory and strings ----------------------------------------------------

  string(vm: Interpreter, addr: Value): string { return vm.readCodeString(addr); }
}

const levelTmp = (n: number): string => `LVL${two(n)}.TMP`;
const levelBin = (n: number, slot: number): string => `LVL${two(n)}_${two(slot)}.BIN`;
const itemsBin = (slot: number): string => `ITEMS_${two(slot)}.BIN`;

/** Watcom's rand(): the generator INTERP.EXE links */
function rand(h: Host): number {
  h.rng = (Math.imul(h.rng, 0x41c64e6d) + 0x3039) >>> 0;
  return (h.rng >>> 16) & 0x7fff;
}
const range = (h: Host, lo: number, hi: number): number => (lo + ((rand(h) >>> 0) % ((hi - lo + 1) >>> 0))) | 0;

export const RUNTIME: Record<string, HostFn> = {
  absv: (_h, [a]) => Math.abs(a!),
  minv: (_h, [a, b]) => Math.min(a!, b!),
  maxv: (_h, [a, b]) => Math.max(a!, b!),
  rnd: (h, [lo, hi]) => range(h, lo!, hi!),
  dice: (h, [n, sides, bonus]) => { let v = bonus!; for (let i = 0; i < n! >>> 0; i++) v += range(h, 1, sides!); return v; },
  peekmem: (h, [at]) => h.memory.get(at!) ?? 0,
  pokemem: (h, [at, v]) => { h.memory.set(at!, v!); },

  notify: (h, [client, msg, type, param]) => h.events.notify(client!, msg!, type!, param!),
  cancel: (h, [client, msg, type, param]) => h.events.cancel(client!, msg!, type!, param!),
  post_event: (h, [owner, type, param]) => h.events.post(owner!, type!, param!),
  flush_event_queue: (h, [owner, type, param]) => h.events.flush(owner!, type!, param!),
  flush_input_events: h => h.events.flushInput(),
  peek_event: h => (h.events.pending() ? 1 : 0),
  // with nothing pending the program would spin; the machine stops here until the outside world has posted something
  dispatch_event: (h, _a, vm) => { if (h.events.pending()) h.dispatch(); else vm.suspend = true; },
  drain_event_queue: h => { if (h.events.pending()) h.sys.vm.callNative('drain', null); },

  create_program: (h, [index, cls]) => h.create(index!, cls!),
  destroy_object: (h, [index]) => h.destroy(index!, h.sys.callSlot),
  launch: (h, args, vm) => { h.launched = args.map(a => (a ? h.string(vm, a) : '')); vm.suspend = true; },

  // a text file, a title a line: read as 0x114a0 reads a line (26 characters kept, CR dropped, the rest of the line passed over); the line ends written back are ours
  read_save_directory: h => {
    const file = h.disk.get(DIR_FILE) ?? new Uint8Array();
    h.directory.fill(0);
    for (let slot = 0, at = 0; slot < 12; slot++) {
      for (let n = 0; at < file.length;) {
        const c = file[at++]!;
        if (c === 10) break;
        if (c !== 13 && n < TITLE - 1) h.directory[slot * TITLE + n++] = c;
      }
    }
  },
  write_save_directory: h => {
    const out: number[] = [];
    for (let slot = 0; slot < 12; slot++) {
      for (let n = 0; n < TITLE && h.directory[slot * TITLE + n]; n++) out.push(h.directory[slot * TITLE + n]!);
      out.push(13, 10);
    }
    h.disk.set(DIR_FILE, Uint8Array.from(out));
    h.saved++;
  },
  savegame_title: (_h, [slot]) => makeAddr(Space.Code, (slot! >>> 0) * TITLE, DIRECTORY),
  save_game: (h, [slot, level]) => {
    h.save(itemsBin(slot!), 0, ITEMS);
    h.save(levelBin(level!, slot!), LEVEL_FIRST, LEVEL_LAST);
    for (let n = 1; n <= LEVELS; n++) if (n !== level) h.copy(levelTmp(n), levelBin(n, slot!));
    return 1;
  },

  open_transfer_file: (h, [name], vm) => {
    // the program names the file with its directory; the remake's disk is flat
    const file = h.disk.get(h.string(vm, name!).split(/[\\/]/).at(-1)!.toUpperCase());
    if (!file?.length) return 0;
    h.party = file.slice();
    prepareParty(h.party, h.tables);
    return 1;
  },
  close_transfer_file: h => { h.party = null; },
  player_attrib: (h, [p, offset, size]) => playerAttrib(h.party!, p!, offset!, size!),
  item_attrib: (h, [p, slot, which]) => itemAttrib(h.party!, h.tables, p!, slot!, which!),
  arrow_count: (h, [p]) => arrowCount(h.party!, p!),
  create_initial_binary_files: () => {}, // the .BIN files are shipped; nothing is converted
  read_initial_items: h => h.load(itemsBin(0), 0, ITEMS, 0),
  write_initial_tempfiles: h => {
    h.save('ITEMS.TMP', 0, ITEMS);
    for (let n = 1; n <= LEVELS; n++) h.copy(levelBin(n, 0), levelTmp(n));
  },
  restore_items: (h, [slot]) => { h.onFree(-1); h.events.drop(-1); h.load(itemsBin(slot!), 0, ITEMS, 1); },
  resume_items: (h, [first, last, restore]) => { h.onFree(-1); h.events.drop(-1); h.load('ITEMS.TMP', first!, last!, restore!); },
  restore_level_objects: (h, [slot, level]) => {
    for (let n = 1; n <= LEVELS; n++) if (n !== level) h.copy(levelBin(n, slot!), levelTmp(n));
    h.load(levelBin(level!, slot!), LEVEL_FIRST, LEVEL_LAST, 1);
  },
  resume_level: (h, [level]) => h.load(levelTmp(level!), LEVEL_FIRST, LEVEL_LAST, 1),
  change_level: (h, [from, to]) => {
    h.save(levelTmp(from!), LEVEL_FIRST, LEVEL_LAST);
    h.load(levelTmp(to!), LEVEL_FIRST, LEVEL_LAST, 1);
  },
  suspend_game: (h, [level]) => { h.save('ITEMS.TMP', 0, ITEMS); h.save(levelTmp(level!), LEVEL_FIRST, LEVEL_LAST); },
};
