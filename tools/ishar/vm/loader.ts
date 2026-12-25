/**
 * The interpreter's memory manager: script table, entity table, variable spaces and sprite elements, start-up,
 * loading, unloading (which compacts code) and killing (which compacts variables).
 */
import { VmError, VmSignal, type Vm } from './core.ts';
import type { ScriptFile } from './host.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import { eraseAll } from './sprites.ts';

/** table offset of the script with this id, or -1 (binary search over the id-sorted table) */
export function findScript(vm: Vm, id: number): number {
  const r = vm.ram, table = r.r32(G.scriptTable);
  let lo = 0, hi = s16(r.r16(G.scriptCount) - 1);
  id &= 0xffff;
  while (hi >= lo) {
    const mid = ((hi + lo) & 0xffff) >>> 1;
    const v = r.r16(r.r32(table + mid * 4));
    if (v === id) return mid * 4;
    if (id > v) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** reserve `size` bytes at the top of script memory for the script just read there and enter it in the table */
export function insertScript(vm: Vm, at: number, size: number): void {
  const r = vm.ram;
  if (size & 1) size++;
  const top = r.r32(G.scriptPtr500) + size;
  r.w32(G.scriptPtr500, top);
  if (top > r.r32(G.memEnd)) throw new VmError('out of script memory', 0x0b);
  const id = r.r16(at);
  let p = r.r32(G.scriptTable);
  for (;;) {
    const entry = r.r32(p);
    p += 4;
    if (p > r.r32(G.scriptTableEnd)) break;
    if (id > r.r16(entry)) continue;
    // every entry from the greater one (at p - 4) on moves up
    let q = r.r32(G.scriptTableEnd);
    do { q -= 4; r.w32(q + 4, r.r32(q)); } while (q >= p);
    break;
  }
  r.w32(p - 4, at);
  r.w32(G.scriptTableEnd, r.r32(G.scriptTableEnd) + 4);
  const count = r.r16(G.scriptCount) + 1;
  r.w16(G.scriptCount, count);
  if (count > r.r16(G.maxScripts)) throw new VmError('too many scripts', 0x13);
  vm.host.call('scriptLoaded', at);
}

/** allocate and initialise the variable space of the entity at table offset `handle` running `script` */
export function initEntity(vm: Vm, script: number, handle: number): number {
  const r = vm.ram;
  const top = r.r32(G.vramPtr) + r.r16s(script + 0x12);
  const vram = top + r.r16s(script + 0x16) + 0x34;
  r.w32(r.r32(G.atent) + handle, vram);
  const size = r.r16(script + 0x14);
  if (vram + size >= r.r32(G.spriteBase)) throw new VmError('out of variable memory', 0x0c);
  r.w32(G.vramPtr, vram + size);
  for (let i = size; i !== 0; i -= 2) r.w16(vram + i - 2, 0);
  const at = (o: number) => vram + o;
  const bottom = (top - vram) & 0xffff;
  for (const o of [-0x0a, -0x1c, -0x1e]) r.w16(at(o), bottom);
  r.w32(at(-8), r.r16(script + 4) + 2 + script);
  r.w16(at(-0x10), r.r16(script));
  r.w32(at(-0x14), script);
  r.w8(at(-0x2e), r.r8(script + 2));
  r.w8(at(-2), 1);
  r.w8(at(-1), 1);
  r.w8(at(-4), 0xff);
  r.w16(at(-0x1a), 0xffff);
  r.w16(at(-0x0e), handle);
  r.w8(at(-0x24), 2);
  for (const o of [-0x18, -0x0c, -0x22, -0x20]) r.w16(at(o), 0);
  r.w8(at(-3), 0);
  r.w8(at(-0x25), 0);
  r.w8(at(-0x26), 0xff);
  r.w8(at(-0x2a), 0);
  r.w8(at(-0x2c), 0);
  r.w8(at(-0x2d), 0);
  r.w16(at(-0x28), 0);
  r.w8(at(-0x2f), 0);
  r.w16(at(-0x32), 0);
  r.w16(at(-0x34), 0);
  r.w8(at(-0x30), 0);
  return vram;
}

/** take a free entity slot, link it after the current entity and initialise it; returns [handle, vram] */
export function createEntity(vm: Vm, script: number): [number, number] {
  const r = vm.ram, table = r.r32(G.atent);
  const next = r.r16(table + vm.d5 + 4);
  const h = r.r16(G.entFree);
  r.w16(table + vm.d5 + 4, h);
  r.w16(G.entFree, r.r16(table + h + 4));
  r.w16(table + h + 4, next);
  const count = r.r16(G.entCount) + 1;
  r.w16(G.entCount, count);
  if (count > r.r16(G.maxEnt)) throw new VmError('too many entities', 5);
  return [h, initEntity(vm, script, h)];
}

function initEntityTable(vm: Vm): void {
  const r = vm.ram, table = r.r32(G.atent);
  for (let i = 6; ; i += 6) {
    r.w16(table + i - 2, i);
    r.w32(table + i - 6, 0);
    if (table + i >= r.r32(G.atentEnd)) break;
  }
  r.w16(table + 4, 0);
  r.w16(G.entCount, 1);
  r.w16(G.entFree, 6);
}

function initSprites(vm: Vm): void {
  const r = vm.ram;
  const a0 = r.r32(G.spriteBase) + 0x8000;
  r.w32(G.sprites, a0);
  // element numbers are signed words relative to the middle of a 64 KB window
  const el = (d: number) => a0 + s16(d);
  let d = 0x8000;
  r.w16(G.sprFirstScreen, d);
  r.w32(el(d) + 0x0c, 0);
  r.w16(el(d) + 0x16, 0x13f);
  r.w16(el(d) + 0x18, 0xc7);
  d += 36;
  r.w8(el(d) + 1, 0);
  r.w16(G.sprMouse, d);
  d += 36;
  r.w16(G.sprCursor, d);
  r.w32(el(d) + 0x0c, 0);
  r.w8(el(d), 0xfe);
  r.w8(G.cursorFlag, 0);
  d += 36;
  r.w16(G.sprFree, d);
  let prev = el(d);
  for (;;) {
    d = (d + 36) & 0xffff;
    if (d === 0) continue;
    if (s16(d) > 0x7fff) break;
    r.w16(prev + 4, d);
    prev = el(d);
    if (!(prev < r.r32(G.spriteEnd))) break;
  }
  r.w16(prev - 0x20, 0);
}

/** lay out all memory for a main script and create its entity (entity 0) */
export function startMain(vm: Vm, file: ScriptFile, memStart: number): void {
  const r = vm.ram;
  const spec = file.spec;
  if (!spec) throw new VmError('not a main script');
  const w = (o: number) => (spec[o]! << 8) | spec[o + 1]!;
  const l = (o: number) => w(o) * 0x10000 + w(o + 2);
  const maxScripts = w(0), maxEnt = w(2), memory = l(4), vramBytes = l(8), elements = l(12);
  r.w32(G.memBase, memStart);
  r.w16(G.maxScripts, maxScripts);
  r.w32(G.scriptTable, memStart);
  r.w32(G.scriptTableEnd, memStart);
  r.w16(G.scriptCount, 0);
  r.w8(G.switching, 0);
  r.w8(G.frameTicks, 0);
  r.w32(G.firstScreen, 0);
  r.w16(G.wantSleepRedraw, 0);
  r.w8(G.cursorFlag, 0);
  r.w8(G.mouseState, 0xff);
  r.w16(G.fontBase, 0xffff);
  r.w8(0xb674, 0);
  const atent = memStart + maxScripts * 4;
  r.w32(G.atent, atent);
  r.w16(G.maxEnt, maxEnt);
  const atentEnd = atent + maxEnt * 6;
  r.w32(G.atentEnd, atentEnd);
  r.w32(G.vramPtr, atentEnd);
  const spriteBase = ((atentEnd + vramBytes) | 0x0f) + 1;
  r.w32(G.spriteBase, spriteBase);
  const spriteEnd = spriteBase + (elements + 3) * 36;
  r.w32(G.spriteEnd, spriteEnd);
  r.w32(G.memStart, spriteEnd);
  r.w32(G.scriptPtr500, spriteEnd);
  if (spriteEnd + memory > r.r32(G.memEnd)) r.w32(G.memEnd, spriteEnd + memory);
  initEntityTable(vm);
  initSprites(vm);
  for (let i = 0; i < file.data.length; i++) r.w8(spriteEnd + i, file.data[i]!);
  insertScript(vm, spriteEnd, file.data.length);
  const vram = initEntity(vm, spriteEnd, 0);
  r.w16(vram - 0x16, 0);
  r.w32(G.mainVram, vram);
}

/** load a script by file name; `id` is the script id the caller expects */
export function loadScript(vm: Vm, name: string, id: number): void {
  const r = vm.ram;
  if (findScript(vm, id) >= 0) return;
  r.w16(G.wantedScript, id);
  const file = vm.host.script(name);
  if (!file) throw new VmError(`script file missing: ${name}`, 1);
  if (file.isMain) throw new VmError(`main script loaded as a module: ${name}`);
  const at = r.r32(G.scriptPtr500);
  for (let i = 0; i < file.data.length; i++) r.w8(at + i, file.data[i]!);
  const got = r.r16(at);
  if (got !== r.r16(G.wantedScript) && findScript(vm, got) >= 0) return;
  insertScript(vm, at, file.data.length);
}

/**
 * Remove the bytes [at, at+size) from script memory and fix every pointer behind `floor`. With `script` set the
 * script at table slot `entry` goes away, together with the entities running it (`id`).
 */
export function compactCode(vm: Vm, at: number, size: number, script: { entry: number; id: number } | null): void {
  const r = vm.ram;
  const floor = at;
  const top = r.r32(G.scriptPtr500);
  let to = at, from = at + size;
  do { r.w16(to, r.r16(from)); to += 2; from += 2; } while (from < top);
  r.w32(G.scriptPtr500, top - size);
  if (script) {
    let p = script.entry + 4;
    const end = r.r32(G.scriptTableEnd);
    do { r.w32(p - 4, r.r32(p)); p += 4; } while (p < end);
    r.w32(G.scriptTableEnd, end - 4);
    r.w16(G.scriptCount, r.r16(G.scriptCount) - 1);
  }
  const end = r.r32(G.scriptTableEnd);
  let p = r.r32(G.scriptTable);
  do {
    const v = r.r32(p);
    p += 4;
    if (v > floor) r.w32(p - 4, v - size);
  } while (p < end);

  if (script) {
    const table = r.r32(G.atent);
    let h = 0;
    for (;;) {
      h = r.r16(table + h + 4);
      if (h === 0) break;
      const vram = r.r32(table + h);
      if (r.r16(vram - 0x10) === script.id) {
        h = killEntity(vm, h);
        continue;
      }
      const code = r.r32(vram - 0x14);
      if (code < floor) continue;
      r.w32(vram - 0x14, code - size);
      r.w32(vram - 8, r.r32(vram - 8) - size);
      const bottom = s16(-r.r16(code - size + 0x16) - 0x34);
      // return addresses saved on the entity's stack
      for (let o = bottom; o > r.r16s(vram - 0x0a);) {
        o = s16(o - 4);
        r.w32(vram + o, r.r32(vram + o) - size);
      }
    }
  }

  // bitmap pointers held by sprite elements
  const sprites = r.r32(G.sprites);
  for (let s = r.r16s(G.firstScreen); s !== 0; s = r.r16s(vm.mainVram + s + 4)) {
    let e = r.r16s(vm.mainVram + s + 2);
    for (;;) {
      e = r.r16s(sprites + e + 6);
      if (e === 0) break;
      for (const o of [8, 0x12]) {
        const v = r.r32(sprites + e + o), ptr = v & 0xffffff;
        if (ptr <= floor) continue;
        const moved = ptr - size;
        r.w16(sprites + e + o + 2, moved);
        r.w8(sprites + e + o + 1, moved >>> 16);
      }
    }
  }
  vm.host.call('scriptMoved', floor, size);
  if (floor <= vm.a3) vm.a3 -= size;
}

/** `cunload` */
export function unloadScript(vm: Vm, id: number): void {
  const r = vm.ram;
  if (id === -1 || id === r.r16s(vm.a6 - 0x10)) return;
  const slot = findScript(vm, id);
  if (slot < 0) return;
  const table = r.r32(G.scriptTable), entry = table + slot, start = r.r32(entry);
  let next = 0xfffffff;
  for (let p = table; p !== r.r32(G.scriptTableEnd); p += 4) {
    const v = r.r32(p);
    if (start < v && next > v) next = v;
  }
  if (next === 0xfffffff) next = r.r32(G.scriptPtr500);
  // the original marks the request in the low byte of d7
  vm.d7 = s16((vm.d7 & 0xff00) | 1);
  compactCode(vm, start, next - start, { entry, id: id & 0xffff });
}

/**
 * Destroy the entity at `handle`: free its sprites, close the gap in variable memory and unlink it. Returns the
 * handle of its predecessor. Killing the running entity unwinds with a `killedSelf` signal.
 */
export function killEntity(vm: Vm, handle: number): number {
  const r = vm.ram, table = r.r32(G.atent);
  const vram = r.r32(table + handle);
  if (vram === 0) { r.w8(G.clearSaved, 0); return handle; }
  const saved = vm.a6;
  vm.a6 = vram;
  eraseAll(vm);
  vm.a6 = saved;
  const script = r.r32(vram - 0x14);
  const below = (r.r16(script + 0x12) + r.r16(script + 0x16) + 0x34) & 0xffff;
  const size = below + r.r16(script + 0x14);
  let to = vram - below, from = to + size;
  const end = r.r32(G.vramPtr);
  do { r.w16(to, r.r16(from)); to += 2; from += 2; } while (from < end);
  r.w32(G.vramPtr, end - size);
  let prev = 0, i = 0;
  for (;;) {
    const next = r.r16(table + i + 4);
    if (handle === next) prev = i;
    i = next;
    if (next === 0) break;
    const v = r.r32(table + next);
    if (vram > v) continue;
    r.w32(table + next, v - size);
    vm.host.call('entityMoved', next);
  }
  r.w16(table + prev + 4, r.r16(table + handle + 4));
  r.w32(table + handle, 0);
  r.w16(table + handle + 4, r.r16(G.entFree));
  r.w16(G.entFree, handle);
  r.w16(G.entCount, r.r16(G.entCount) - 1);
  if (handle === vm.d5) throw new VmSignal('killedSelf', prev);
  vm.a6 = r.r32(table + vm.d5);
  return prev;
}
