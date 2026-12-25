/** Opcodes for screens and sprites: definition, scrolling and camera, put and erase, linking and projection. */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import * as S from './sprites.ts';
import { ev, ev2, op } from './util.ts';

const rec = (vm: Vm, off: number) => vm.mainVram + off;
const dirty = (vm: Vm, s: number) => vm.ram.w8(s, vm.ram.r8(s) | 0x80);
/** the entity's current screen record, 0 offset meaning none */
const current = (vm: Vm) => vm.ram.r16s(vm.a6 - 0x16);

// cdefsc: define a screen in main variables from 32 bytes of the script
op(0x46, vm => {
  const r = vm.ram;
  const d0 = vm.i16();
  const s = rec(vm, d0);
  r.w8(s, r.r8(s) | 0x40);
  r.w8(s + 1, vm.u8());
  for (let i = 0; i < 32; i++) r.w8(s + 6 + i, vm.u8());
  const a1 = r.r32(G.sprites);
  const e = r.r16s(G.sprFree);
  if (e === 0) throw new VmError('out of sprite elements', 0x0a);
  r.w16(G.sprFree, r.r16(a1 + e + 4));
  r.w16(s + 2, e);
  r.w16(a1 + e + 6, 0);
  r.w16(s + 4, 0);
  r.w8(a1 + e + 1, r.r8(s + 1));
  r.w16(a1 + e + 0x0c, r.r16(s + 0x0e) & 0xfff0);
  r.w16(a1 + e + 0x0e, r.r16(s + 0x10));
  r.w16(a1 + e + 0x10, 0x7fff);
  r.w16(a1 + e + 0x16, (r.r16(s + 0x0e) + r.r16(s + 0x12)) | 0x0f);
  r.w16(a1 + e + 0x18, r.r16(s + 0x10) + r.r16(s + 0x14));
  for (const o of [0x2a, 0x2c, 0x2e]) r.w16(s + o, 0);
  S.appendScreen(vm, d0);
  S.matrix(vm, s);
});
// copensc / cclosesc
op(0x4e, vm => {
  const d0 = vm.i16();
  const s = rec(vm, d0);
  vm.ram.w8(s, (vm.ram.r8(s) & ~0x40) | 0x80);
  S.removeScreen(vm, d0);
  S.appendScreen(vm, d0);
});
op(0x4f, vm => { const s = rec(vm, vm.i16()); vm.ram.w8(s, vm.ram.r8(s) | 0x40); });
// cscreen
op(0x47, vm => { const d0 = vm.i16(); if (d0 !== current(vm)) vm.ram.w16(vm.a6 - 0x16, d0); });

// camera: cscmov / cscset
const camera = (relative: boolean) => (vm: Vm) => {
  const v = [ev(vm), ev(vm), ev(vm)];
  const s = rec(vm, current(vm));
  for (let i = 0; i < 3; i++) {
    vm.ram.w16(s + 0x2a + i * 2, relative ? v[i]! : v[i]! - vm.ram.r16(s + 0x16 + i * 2));
  }
  // `cscset` subtracts the camera in the operand register itself, x last
  if (!relative) vm.d7 = s16(v[0]! - vm.ram.r16(s + 0x16));
  dirty(vm, s);
};
op(0x38, camera(true));
op(0x39, camera(false));
// cscheart / cscpos / cscsize
const screenPair = (at: number) => (vm: Vm) => {
  const [a, b] = ev2(vm);
  const d0 = current(vm);
  if (!d0) return;
  const s = rec(vm, d0);
  vm.ram.w16(s + at, a);
  vm.ram.w16(s + at + 2, b);
  dirty(vm, s);
};
op(0xc0, screenPair(0x0a));
op(0xc1, screenPair(0x0e));
op(0xc2, screenPair(0x12));
// cschoriz / cscvertic: the direction vectors (only when the screen offset's high byte is non-zero)
const direction = (at: number, rebuild: boolean) => (vm: Vm) => {
  if (vm.ram.r8(vm.a6 - 0x16) === 0) return;
  const v = [ev(vm), ev(vm), ev(vm)];
  const s = rec(vm, current(vm));
  vm.ram.w8(s + at + 2, v[2]!);
  vm.ram.w8(s + at + 1, v[1]!);
  vm.ram.w8(s + at, v[0]!);
  vm.d7 = v[0]!;
  if (rebuild) S.matrix(vm, s);
  dirty(vm, s);
};
op(0xc3, direction(0x20, false));
op(0xc4, direction(0x23, true));
// cscreduce / cscscale
op(0xc5, vm => {
  const [a, b] = ev2(vm);
  const d0 = current(vm);
  if (!d0) return;
  const s = rec(vm, d0);
  vm.ram.w8(s + 0x1d, a);
  vm.d6 = s16(b - 1);
  vm.ram.w8(s + 0x1e, vm.d6);
  vm.ram.w8(s + 0x1f, ev(vm));
  dirty(vm, s);
});
op(0xc6, vm => {
  const v = ev(vm);
  const d0 = current(vm);
  if (!d0) return;
  const s = rec(vm, d0);
  vm.ram.w8(s + 0x1c, v);
  dirty(vm, s);
});
// cscrolpage / cscback
op(0xe0, vm => {
  const r = vm.ram;
  r.w8(0xb6a6, ev(vm));
  for (const a of [0xb6a8, 0xb6aa, 0xb6ac]) r.w16(a, ev(vm));
  if (r.r8(0xb6a6) !== 0) { const s = rec(vm, current(vm)); r.w8(s, r.r8(s) | 0x20); }
});
op(0xdf, vm => {
  // d6 carries the old mode byte across the operands
  const old = s16((vm.d6 & 0xff00) | vm.ram.r8(G.back.mode));
  vm.ram.w8(G.back.mode, ev(vm));
  for (const a of [G.back.a, G.back.b, G.back.c, G.back.d, G.back.e]) vm.ram.w16(a, ev(vm));
  vm.d6 = old;
});
// cclipping / cswitching
op(0x3a, vm => vm.ram.w8(G.switching, 0));
op(0x3b, vm => { if (vm.ram.r8(0x374d) === 0) vm.ram.w8(G.switching, 1); });

// ---------------------------------------------------------------- put
function begin(vm: Vm, main: boolean, mirrored: boolean): void {
  vm.ram.w8(G.putMain, main ? 1 : 0);
  vm.ram.w8(G.putInvert, vm.ram.r8(vm.a6 - 3) ^ (mirrored ? 1 : 0));
}
const putHere = (main: boolean, mirrored: boolean) => (vm: Vm) => {
  const r = vm.ram;
  begin(vm, main, mirrored);
  const index = ev(vm);
  r.w32(G.putX, 0);
  r.w16(G.putZ, 0);
  r.w8(G.numElem, 0);
  S.put(vm, index);
};
const putAt = (main: boolean, mirrored: boolean) => (vm: Vm) => {
  const r = vm.ram;
  begin(vm, main, mirrored);
  for (const a of [G.putX, G.putY, G.putZ]) { vm.operandSave(); r.w16(a, vm.d7); }
  vm.operandSave();
  const index = vm.d7;
  vm.pair();
  r.w8(G.numElem, vm.d6);
  S.put(vm, index);
};
op(0x48, putHere(false, false));
op(0x49, putAt(false, false));
op(0xa6, putHere(false, true));
op(0xa7, putAt(false, true));
op(0xa8, putHere(true, false));
op(0xa9, putAt(true, false));
op(0xaa, putHere(true, true));
op(0xab, putAt(true, true));

// ---------------------------------------------------------------- erase (cblast / ccan* free at once)
const atOnce = (vm: Vm) => vm.ram.w8(G.clearSaved, 1);
const eraseNum = (vm: Vm) => { vm.operandSave(); vm.ram.w8(G.numElem, vm.d7); S.eraseNumber(vm); };
op(0x4a, S.eraseScreen);
op(0x4b, eraseNum);
op(0x50, S.eraseAll);
op(0xdb, vm => { atOnce(vm); S.eraseScreen(vm); });
op(0xdc, vm => { atOnce(vm); S.eraseAll(vm); });
op(0xdd, vm => { atOnce(vm); eraseNum(vm); });
