/**
 * Hired Guns (Amiga): run the retail executable's own routines under `@seer-project/m68k-oracle`.
 *
 * The program is the RNC1-unpacked `Hired Guns` (one CODE hunk, 0x20 B of HUNK header), so a
 * protocol offset is the file offset minus 0x20. It is unpacked into the ignored build cache on
 * demand. Build the core with `npx build-m68k-oracle`; without it (or without the game data)
 * {@link hgAvailable} is false and the tests skip.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { OracleScript, oracleBinary, parseBytes, parseCall, parseChipLog, parseHex, parseStubs, type ChipWrite, type OracleReply, type OracleTarget } from '@seer-project/m68k-oracle';
import { ancientDecompressFile } from '@seer-project/pipeline';

export const DATA_DIR = resolve('data/hiredguns/amiga/game');
export const CACHE_DIR = resolve('build/cache/hiredguns/unpacked');
export const EXE = resolve(CACHE_DIR, 'Hired Guns');

/** Retail routines, CODE-hunk offsets (file offset - 0x20). Register ABIs are at the call sites. */
export const ROUTINE = {
  /** RNC1 unpacker: a0 packed, a1 output. Helpers follow it, up to `rncEnd`. */
  rnc: 0x21a0,
  rncEnd: 0x23cc,
  /** Figure decruncher (the dev archive's `decrunchc`): a0 packed, a1 output, D0.b = checksum residue. */
  decrunch: 0x259c,
  decrunchEnd: 0x267c,
  /** `scan_view`: a0 player struct (writes a0+118, 67 longs), a1 party cell address, a2 direction table. */
  scanView: 0x8534,
  /** `blit_view`: a0 player struct, a5 variables; draws through `drawBob` (patched to a recorder here). */
  blitView: 0x85dc,
  blitViewEnd: 0x9118,
  /** Player `forward` / `backward`: a0 player record, a2 its cell; both end in `move`. */
  forward: 0x13c78,
  backward: 0x13d60,
  /** Player `move`: a1 target cell, a2 current cell, d2/d3 the stair words for that direction. */
  move: 0x13a24,
  moveEnd: 0x13c72,
  /** Reached from `move` on a bump; all stubbed. */
  openDoor: 0x1c0d4,
  teleport: 0x17166,
  boost: 0x17112,
  /** Monster step: a1 target, a2 current, a3 monster, a4 monster definition; D0 0/1/2. */
  monsterMove: 0xdc8a,
  monsterMoveEnd: 0xde22,
  /** One player's fall tick: a0 player, a1 stats. */
  playerFall: 0x1cc76,
  playerFallEnd: 0x1ce86,
  findMonster: 0xe0d6,
  findPlayer: 0x16aa8,
  findSentry: 0x1c3a2,
  /** `damage_fitness` (a0 player, a1 stats, d0 hit) and `decr_fitness` behind it. */
  damageFitness: 0x1af46,
  damageFitnessEnd: 0x1af6a,
  decrFitness: 0x1afc6,
  decrFitnessEnd: 0x1b0d8,
  handleDead: 0x1ac68,
  /** Bob draw called by `blit_view`: a0 = record header. */
  drawBob: 0x0006,
  drawBobEnd: 0x0a00,
  /** north/east/south/west offset tables, 67 longs each. */
  dirTables: 0x188dc,
  /** Longword: base of chip memory (graphics banks are found relative to it). */
  chipBasePtr: 0x26a6,
  /** Words: the draw clip top / bottom. */
  clipLeft: 0x0c10,
  clipTop: 0x0c12,
  clipRight: 0x0c14,
  clipBottom: 0x0c16,
  /** Draw target: screen pointer (long), bytes per row (word), bytes from plane to plane (long). */
  screenPtr: 0x0c04,
  rowBytes: 0x0c08,
  planeBytes: 0x0c0a,
} as const;

export function hgAvailable(): boolean {
  return existsSync(oracleBinary()) && existsSync(resolve(DATA_DIR, 'Hired Guns'));
}

/** RNC1-unpacked game file (through `ancient`, cached). */
export function unpacked(rel: string): Uint8Array {
  const out = resolve(CACHE_DIR, rel);
  if (!existsSync(out)) {
    mkdirSync(dirname(out), { recursive: true });
    ancientDecompressFile(resolve(DATA_DIR, rel), out);
  }
  return new Uint8Array(readFileSync(out));
}

export function hgTarget(): OracleTarget {
  unpacked('Hired Guns');
  return {
    id: 'hiredguns',
    executables: [EXE],
    options: { memSize: 0x800000, stackTop: 0x1f0000, heap: 0x100000, a4: 'none' },
    expect: { mode: 'hunk', code: 0x20000, codeLength: 0x1f9b8 },
  };
}

/** Run one of the two unpackers on `packed`, returning `len` output bytes and D0. */
export function runUnpacker(which: 'rnc' | 'decrunch', packed: Uint8Array, len: number): { out: Uint8Array; d0: number; stubs: number } {
  const SRC = 0x200000, DST = 0x400000;
  const [lo, hi] = which === 'rnc' ? [ROUTINE.rnc, ROUTINE.rncEnd] : [ROUTINE.decrunch, ROUTINE.decrunchEnd];
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(lo, hi); // the routine and its own helpers; nothing in the range calls out
  s.wb(SRC, packed);
  s.setReg('a0', SRC);
  s.setReg('a1', DST);
  const c = s.call(lo);
  const m = s.readBytes(DST, len);
  const r = s.run();
  const call = parseCall(r[c]!);
  return { out: parseBytes(r[m]!), d0: call.d0, stubs: call.stubCount };
}

/** Offsets of the two graphics banks from the game's chip-memory base (`gamegfx`, `miscgfx`). */
export const CHIP_OFFSET = { style: 0x46a08, misc: 0x15cf0 } as const;

const CODE = 0x20000;
const CHIP = 0x600000, VARS = 0x500000, PLAYER = 0x380000, MAP = 0x390000, LOG_PTR = 0x300000, LOG = 0x310000;
const REC = 30;

const words = (...w: number[]): Uint8Array => new Uint8Array(w.flatMap((v) => [(v >> 8) & 255, v & 255]));
const long = (v: number): number[] => [(v >>> 16) & 0xffff, v & 0xffff];

/**
 * Stand-in for the bob draw at CODE+6: append the record header the game built (data pointer, size,
 * mask/control, plane ops), its x/y, flip, plane mask and clip to a log. It chooses nothing.
 */
const RECORDER = words(
  0x2279, ...long(LOG_PTR), 0x22d0, 0x22e8, 4, 0x22e8, 8, 0x22e8, 12, 0x32e8, 16,
  0x32c5, 0x32c7, 0x32c4, 0x32ed, 0x17be,
  0x32f9, ...long(CODE + ROUTINE.clipTop), 0x32f9, ...long(CODE + ROUTINE.clipBottom),
  0x23c9, ...long(LOG_PTR), 0x4e75,
);

/** Bake an unpacked game file into memory (`wfile`; `wb` is quadratic in the line length). */
function load(s: OracleScript, addr: number, rel: string): number {
  const len = unpacked(rel).length; // also fills the cache
  s.writeFile(addr, resolve(CACHE_DIR, rel));
  return len;
}

export interface GameDraw {
  bank: 'style' | 'misc' | 'other';
  data: number; w: number; h: number; x: number; y: number;
  flip: boolean; planes: number; clipTop: number; clipBottom: number;
}
export interface GameView { view: Uint32Array; draws: GameDraw[]; stubs: number }

/**
 * Run the game's `scan_view` then `blit_view` for each pose over one map image (the unpacked
 * `.map` file, whose planes are the game's memory image).
 */
export function runViews(mapRel: string, plane1: number, styleRel: string, miscRel: string, poses: Array<{ cell: number; facing: number }>): GameView[] {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(ROUTINE.drawBob, ROUTINE.drawBob + RECORDER.length);
  s.allow(ROUTINE.blitView, ROUTINE.blitViewEnd);
  s.wb(CODE + ROUTINE.drawBob, RECORDER);
  s.w32(CODE + ROUTINE.chipBasePtr, CHIP);
  load(s, CHIP + CHIP_OFFSET.style, styleRel);
  const miscSize = load(s, CHIP + CHIP_OFFSET.misc, miscRel);
  load(s, MAP, mapRel);
  const ids = poses.map((p) => {
    s.wb(PLAYER, new Uint8Array(512));
    s.w8(PLAYER + 5, p.facing);
    s.w32(PLAYER + 22, MAP + plane1 + 4 * p.cell);
    s.setReg('a0', PLAYER);
    s.setReg('a1', MAP + plane1 + 4 * p.cell);
    s.setReg('a2', CODE + ROUTINE.dirTables + 268 * p.facing);
    s.setReg('a5', VARS);
    s.setReg('d5', 0);
    s.setReg('d7', 0);
    s.w16(CODE + ROUTINE.clipTop, 0);
    s.w16(CODE + ROUTINE.clipBottom, 84);
    const scan = s.call(ROUTINE.scanView);
    const view = s.readBytes(PLAYER + 118, 268);
    s.w32(LOG_PTR, LOG);
    s.setReg('a0', PLAYER);
    s.setReg('d5', 0);
    s.setReg('d7', 0);
    const blit = s.call(ROUTINE.blitView);
    const end = s.read(32, LOG_PTR);
    const log = s.readBytes(LOG, 400 * REC);
    return { scan, view, blit, end, log };
  });
  const r = s.run();
  return ids.map((id) => {
    parseCall(r[id.scan]!);
    const call = parseCall(r[id.blit]!);
    const v = parseBytes(r[id.view]!);
    const view = new Uint32Array(67);
    const vd = new DataView(v.buffer, v.byteOffset, v.byteLength);
    for (let i = 0; i < 67; i++) view[i] = vd.getUint32(4 * i);
    const bytes = parseBytes(r[id.log]!);
    const n = (parseHex(r[id.end]!) - LOG) / REC;
    if (n > 400) throw new Error(`hiredguns: draw log overflow ${n} ${parseHex(r[id.end]!).toString(16)} ${r[id.blit]!.text} ${r[id.scan]!.text}`);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const draws: GameDraw[] = [];
    for (let k = 0; k < n; k++) {
      const o = k * REC;
      const ptr = dv.getUint32(o);
      const bank = ptr >= CHIP + CHIP_OFFSET.style ? 'style' : ptr >= CHIP + CHIP_OFFSET.misc && ptr < CHIP + CHIP_OFFSET.misc + miscSize ? 'misc' : 'other';
      draws.push({
        bank,
        data: bank === 'other' ? ptr : ptr - CHIP - CHIP_OFFSET[bank],
        w: dv.getInt16(o + 4), h: dv.getInt16(o + 6),
        x: dv.getInt16(o + 18), y: dv.getInt16(o + 20),
        flip: (dv.getUint16(o + 22) & 1) === 1,
        planes: dv.getUint16(o + 24),
        clipTop: dv.getInt16(o + 26), clipBottom: dv.getInt16(o + 28),
      });
    }
    return { view, draws, stubs: call.stubCount };
  });
}

/** Chip-memory layout for {@link runPixels}: below 2 MB, where the draw routine uses the blitter. */
export const PIXELS = { chip: 0x80000, screen: 0x180000, row: 40, plane: 40 * 200, margin: 40 * 60 + 4, x: 2, y: 14 } as const;

/**
 * Run `scan_view` + `blit_view` with the game's own draw routine and return, per pose, every
 * custom-register store it made (to be replayed by a blitter model). The view is drawn at
 * (PIXELS.x, PIXELS.y) of the screen at `PIXELS.screen + PIXELS.margin`, as the game places a
 * window (two pixels in, so the right clip edge x + 142 falls on a word boundary).
 */
export function runPixels(mapRel: string, plane1: number, styleRel: string, miscRel: string, poses: Array<{ cell: number; facing: number }>): Array<{ writes: ChipWrite[]; stubs: number }> {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allow(ROUTINE.drawBob, ROUTINE.drawBobEnd);
  s.allow(ROUTINE.blitView, ROUTINE.blitViewEnd);
  s.w32(CODE + ROUTINE.chipBasePtr, PIXELS.chip);
  load(s, PIXELS.chip + CHIP_OFFSET.misc, miscRel);
  load(s, PIXELS.chip + CHIP_OFFSET.style, styleRel);
  load(s, MAP, mapRel);
  s.w32(CODE + ROUTINE.screenPtr, PIXELS.screen + PIXELS.margin);
  s.w16(CODE + ROUTINE.rowBytes, PIXELS.row);
  s.w32(CODE + ROUTINE.planeBytes, PIXELS.plane);
  const ids = poses.map((p) => {
    s.wb(PLAYER, new Uint8Array(512));
    s.w8(PLAYER + 5, p.facing);
    s.w32(PLAYER + 22, MAP + plane1 + 4 * p.cell);
    s.setReg('a0', PLAYER);
    s.setReg('a1', MAP + plane1 + 4 * p.cell);
    s.setReg('a2', CODE + ROUTINE.dirTables + 268 * p.facing);
    s.setReg('a5', VARS);
    s.call(ROUTINE.scanView);
    s.w16(CODE + ROUTINE.clipLeft, PIXELS.x);
    s.w16(CODE + ROUTINE.clipTop, PIXELS.y);
    s.w16(CODE + ROUTINE.clipRight, PIXELS.x + 142);
    s.w16(CODE + ROUTINE.clipBottom, PIXELS.y + 84);
    s.chipClear();
    s.setReg('a0', PLAYER);
    s.setReg('a6', 0xdff000);
    s.setReg('d5', PIXELS.x);
    s.setReg('d7', PIXELS.y);
    return { call: s.call(ROUTINE.blitView), log: s.chipLog() };
  });
  const r = s.run();
  return ids.map((id) => ({ stubs: parseCall(r[id.call]!).stubCount, writes: parseChipLog(r[id.log]!) }));
}

export interface StepPose {
  cell: number;
  facing: number;
  backward?: boolean;
  /** `auto_move` (player +8): set for a character being walked by the game rather than the player. */
  auto?: boolean;
}
export type GameStepKind = 'moved' | 'door' | 'teleport' | 'boost' | 'exit' | 'refused';
export interface GameStep {
  /** Cell index the player ends on (unchanged when the step did not happen). */
  cell: number;
  x: number; y: number; z: number;
  kind: GameStepKind;
}

/**
 * Run the game's own `forward` / `backward` + `move` once per pose. Planted: the map image and a
 * player record (window type 0, facing, cell address, x, y, floor). Every call they make (leader
 * selection, door, teleport, boost, sounds, head placement) is stubbed; only `move` runs.
 */
export function runSteps(mapRel: string, plane1: number, cells: Uint32Array, poses: StepPose[]): GameStep[] {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allowTarget(ROUTINE.move, ROUTINE.moveEnd);
  load(s, MAP, mapRel);
  const ids = poses.map((p) => {
    const at = MAP + plane1 + 4 * p.cell;
    const rec = new Uint8Array(0x80);
    const dv = new DataView(rec.buffer);
    rec[0] = p.cell % 23;
    rec[1] = Math.floor(p.cell / 23) % 23;
    rec[4] = Math.floor(p.cell / 529);
    rec[5] = p.facing;
    dv.setUint16(8, p.auto ? 1 : 0);
    dv.setUint32(0x16, at);
    s.wb(PLAYER, rec);
    s.setReg('a0', PLAYER);
    s.setReg('a2', at); // what `set_leader` (stubbed) leaves
    s.setReg('a5', VARS);
    const call = s.call(p.backward ? ROUTINE.backward : ROUTINE.forward);
    const out = s.readBytes(PLAYER, 0x80);
    const log = s.stubLog();
    s.w32(at, cells[p.cell]!); // forward erases the player's head from the old cell
    return { call, out, log };
  });
  const r = s.run();
  let seen = 0;
  return ids.map((id, k) => {
    parseCall(r[id.call]!);
    const o = parseBytes(r[id.out]!);
    const dv = new DataView(o.buffer, o.byteOffset);
    const cell = (dv.getUint32(0x16) - MAP - plane1) / 4;
    const all = stubs(r[id.log]!);
    const fresh = all.slice(seen).map((c) => c.target);
    seen = all.length;
    const at = poses[k]!.cell;
    const kind: GameStepKind = cell !== at ? 'moved' : fresh.includes(ROUTINE.openDoor) ? 'door'
      : fresh.includes(ROUTINE.teleport) ? 'teleport' : fresh.includes(ROUTINE.boost) ? 'boost'
        : dv.getUint16(0x74) === 7 ? 'exit' : 'refused';
    return { cell, x: o[0]!, y: o[1]!, z: o[4]!, kind };
  });
}

export interface MonsterPose { cell: number; dir: number; twoHigh: boolean; waterOnly: boolean }
export interface RuleCells {
  /** Plane-1 words and plane-3 words of a whole cube. */
  cells: Uint32Array;
  plane3: Uint32Array;
}

const CUBE = 0x400000, PLANE_GAP = 0xa8e8, STATS = 0x388000;

/** Cases per process: the core's stub log holds 4,096 entries and drops the rest silently. */
const BATCH = 400;
const batched = <A, B>(all: A[], run: (part: A[]) => B[]): B[] =>
  Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) => run(all.slice(i * BATCH, (i + 1) * BATCH))).flat();

/** `parseStubs`, refusing a full log. */
function stubs(reply: OracleReply): ReturnType<typeof parseStubs> {
  const all = parseStubs(reply);
  if (all.length >= 4096) throw new Error('hiredguns: stub log full');
  return all;
}

function plantCube(s: OracleScript, w: RuleCells): void {
  for (const [at, words32] of [[CUBE, w.cells], [CUBE + 2 * PLANE_GAP, w.plane3]] as const) {
    const b = new Uint8Array(words32.length * 4);
    const dv = new DataView(b.buffer);
    words32.forEach((v, i) => dv.setUint32(4 * i, v));
    mkdirSync(CACHE_DIR, { recursive: true });
    const file = resolve(CACHE_DIR, `cube-${process.pid}-${at.toString(16)}.bin`);
    writeFileSync(file, b);
    s.writeFile(at, file); // `wb` is quadratic in the line length
  }
}

/** The game's monster step over a planted cube. The door routine is stubbed. */
export function runMonsterSteps(w: RuleCells, poses: MonsterPose[]): Array<{ d0: number; cell: number; openedDoor: boolean }> {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allowTarget(ROUTINE.monsterMove, ROUTINE.monsterMoveEnd);
  plantCube(s, w);
  const STAIR_UP = [0x80000020, 0x90000020, 0xa0000020, 0xb0000020], STAIR_DOWN = [0x9002, 0x9802, 0x8002, 0x8802];
  const STEP = [-23, 1, 23, -1];
  const ids = poses.map((p) => {
    const at = CUBE + 4 * p.cell;
    s.w32(PLAYER + 4, at);
    const def = new Uint8Array(22);
    def[9] = p.twoHigh ? 1 : 0;
    def[10] = p.waterOnly ? 1 : 0;
    s.wb(STATS, def);
    s.setReg('a1', at + 4 * STEP[p.dir]!);
    s.setReg('a2', at);
    s.setReg('a3', PLAYER);
    s.setReg('a4', STATS);
    s.setReg('a5', VARS);
    s.setReg('d2', STAIR_UP[p.dir]!);
    s.setReg('d3', STAIR_DOWN[p.dir]!);
    s.setReg('d4', 0); s.setReg('d5', 0); s.setReg('d6', 0);
    return { call: s.call(ROUTINE.monsterMove), now: s.read(32, PLAYER + 4), log: s.stubLog() };
  });
  const r = s.run();
  let seen = 0;
  return ids.map((id) => {
    const call = parseCall(r[id.call]!);
    const all = stubs(r[id.log]!);
    const openedDoor = all.slice(seen).some((c) => c.target === ROUTINE.openDoor);
    seen = all.length;
    return { d0: call.d0, cell: (parseHex(r[id.now]!) - CUBE) / 4, openedDoor };
  });
}

export interface FallCase { cell: number; fallDamage: number; waterFall: number; weight: number; agility: number; physique: number }

/** One tick of the game's `players_fall` per case. `damage_fitness` is replaced by a recorder of D0. */
export function runFalls(w: RuleCells, cases: FallCase[]): ReturnType<typeof fallBatch> {
  return batched(cases, (part) => fallBatch(w, part));
}

function fallBatch(w: RuleCells, cases: FallCase[]): Array<{ cell: number; fallDamage: number; waterFall: number; hit: number; calls: number[] }> {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allowTarget(ROUTINE.playerFall, ROUTINE.playerFallEnd);
  s.allowTarget(ROUTINE.damageFitness, ROUTINE.damageFitness + 8);
  s.wb(CODE + ROUTINE.damageFitness, words(0x23c0, ...long(LOG_PTR), 0x4e75));
  plantCube(s, w);
  const ids = cases.map((c) => {
    // Single-word writes: the other fields the routine reads stay zero.
    s.w32(PLAYER + 0x16, CUBE + 4 * c.cell);
    s.w32(PLAYER + 0x54, c.weight);
    s.w32(PLAYER + 0x5c, c.fallDamage);
    s.w8(PLAYER + 0x6e, 1); // control method: a player is at the controls
    s.w16(PLAYER + 0x4e4, c.waterFall);
    s.w16(STATS + 0x32, c.physique);
    s.w16(STATS + 0x34, c.agility);
    s.w32(LOG_PTR, 0);
    s.setReg('a0', PLAYER);
    s.setReg('a1', STATS);
    s.setReg('a5', VARS);
    s.setReg('d2', 0xffffffff); // the stubbed find-owner calls leave "nobody there"
    const id = { call: s.call(ROUTINE.playerFall), rec: s.readBytes(PLAYER, 0x500), hit: s.read(32, LOG_PTR), log: s.stubLog() };
    s.w32(CUBE + 4 * c.cell, w.cells[c.cell]!); // the fall erases the player's head
    return id;
  });
  const r = s.run();
  let seen = 0;
  return ids.map((id) => {
    parseCall(r[id.call]!);
    const o = parseBytes(r[id.rec]!);
    const dv = new DataView(o.buffer, o.byteOffset);
    const all = stubs(r[id.log]!);
    const calls = all.slice(seen).map((c) => c.target);
    seen = all.length;
    return { cell: (dv.getUint32(0x16) - CUBE) / 4, fallDamage: dv.getInt32(0x5c), waterFall: dv.getUint16(0x4e4), hit: parseHex(r[id.hit]!), calls };
  });
}

export interface DamageCase { hit: number; fitness: number; physique: number; shielded: boolean; resting: boolean }

/** The game's `damage_fitness` → `decr_fitness`. Death and sounds are stubbed. */
export function runDamage(cases: DamageCase[]): Array<{ fitness: number; dead: boolean }> {
  return batched(cases, damageBatch);
}

function damageBatch(cases: DamageCase[]): Array<{ fitness: number; dead: boolean }> {
  const s = new OracleScript(hgTarget());
  s.reset();
  s.allowTarget(ROUTINE.damageFitness, ROUTINE.damageFitnessEnd);
  s.allowTarget(ROUTINE.decrFitness, ROUTINE.decrFitnessEnd);
  const ids = cases.map((c) => {
    s.w16(PLAYER + 0x74, c.resting ? 4 : 0);
    s.w16(PLAYER + 0x4f0, c.shielded ? 87 : 0);
    s.w16(STATS + 0x30, c.fitness);
    s.w16(STATS + 0x32, c.physique);
    s.setReg('a0', PLAYER);
    s.setReg('a1', STATS);
    s.setReg('a5', VARS);
    s.setReg('d0', c.hit);
    return { call: s.call(ROUTINE.damageFitness), stats: s.readBytes(STATS, 0x92), log: s.stubLog() };
  });
  const r = s.run();
  let seen = 0;
  return ids.map((id) => {
    parseCall(r[id.call]!);
    const o = parseBytes(r[id.stats]!);
    const all = stubs(r[id.log]!);
    const dead = all.slice(seen).some((c) => c.target === ROUTINE.handleDead);
    seen = all.length;
    return { fitness: new DataView(o.buffer, o.byteOffset).getUint16(0x30), dead };
  });
}
