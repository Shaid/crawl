/** Entity variables: position, direction vectors, messages, flags, sprite attributes set on the entity. */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import { ev, op } from './util.ts';

export const atentVram = (vm: Vm, handle: number) => vm.ram.r32(vm.ram.r32(G.atent) + handle);
const add16 = (vm: Vm, a: number, v: number) => vm.ram.w16(a, vm.ram.r16(a) + v);

// cset / cmov / cvmov
op(0x4c, vm => { for (const o of [0, 2, 4]) vm.ram.w16(vm.a6 + o, ev(vm)); });
op(0x4d, vm => { for (const o of [0, 2, 4]) { const v = ev(vm); add16(vm, vm.a6 + o, v); } });
op(0x90, vm => { for (let i = 0; i < 3; i++) add16(vm, vm.a6 + i * 2, vm.ram.r8s(vm.a6 + 9 + i)); });

/** address of form `id` of the script at `script` */
export function formAddress(vm: Vm, script: number, id: number): number {
  const r = vm.ram;
  const dir = script + r.r32s(script + 0x0e);
  if (id >= r.r16s(dir + 0x0a)) throw new VmError(`form ${id} out of range`, 0x10);
  const forms = dir + r.r32s(dir + 6);
  return forms + r.r16s(forms + s16(id * 2));
}
export const ownForm = (vm: Vm, id: number) => formAddress(vm, vm.ram.r32(vm.a6 - 0x14), id);

/** centre of one of the entity's forms, relative to the entity; one operand (the form id) */
export function formCentre(vm: Vm): [number, number, number] {
  const r = vm.ram;
  const id = ev(vm);
  const a = ownForm(vm, id);
  vm.d7 = s16(id * 2);
  const type = r.r8s(a);
  let v: number[];
  if (type < 0) throw new VmError('composite form has no centre', 0x14);
  if (type === 0) v = [0, 1, 2].map(i => s16(r.r8s(a + 4 + i) + (r.r8s(a + 7 + i) >> 1)));
  else if (type === 1) v = [0, 1, 2].map(i => s16(r.r16s(a + 4 + i * 2) + (r.r16s(a + 10 + i * 2) >> 1)));
  else v = [0, 1, 2].map(i => r.r16s(a + 2 + i * 2));
  if (r.r8s(vm.a6 - 0x2e) >= 0x15 && r.r8(vm.a6 - 3) !== 0) v[0] = s16(-v[0]!);
  return v as [number, number, number];
}
op(0xa2, vm => { const v = formCentre(vm); for (let i = 0; i < 3; i++) add16(vm, vm.a6 + i * 2, v[i]!); });

// ---------------------------------------------------------------- direction vector tables
const vectorTable = (vm: Vm): number => {
  const off = vm.ram.r16s(vm.a6 - 0x20);
  return off ? vm.ram.r32(vm.a6 - 0x14) + off : G.dirTableDefault;
};
// corient
op(0x5f, vm => {
  const d7 = ev(vm);
  const a = vectorTable(vm) + 1 + s16(d7 * 3);
  for (let i = 0; i < 3; i++) vm.ram.w8(vm.a6 + 9 + i, vm.ram.r8(a + i));
});
/** capproach (keep the vector most aligned with the target) / cescape (least aligned) */
function steer(vm: Vm, escape: boolean): void {
  const r = vm.ram;
  const handle = ev(vm);
  if (handle === -1) return;
  const other = atentVram(vm, handle);
  const delta = [0, 2, 4].map(o => s16(r.r16(other + o) - r.r16(vm.a6 + o)));
  let p = vectorTable(vm);
  const count = r.r8(p++);
  r.w8(vm.a6 + 8, count);
  let best = escape ? 0x7fffffff : -0x80000000, bestIndex = 0, bestAt = p;
  for (let n = count; n >= 0; n--) {
    let dot = 0;
    for (let i = 0; i < 3; i++) {
      const c = r.r8s(p + i);
      if (c) dot = (dot + c * delta[i]!) | 0;
    }
    if (escape ? best > dot : best < dot) { best = dot; bestIndex = n; bestAt = p; }
    p += 3;
  }
  vm.d7 = -1;
  r.w8(vm.a6 + 8, count - bestIndex);
  for (let i = 0; i < 3; i++) r.w8(vm.a6 + 9 + i, r.r8(bestAt + i));
}
op(0x8c, vm => steer(vm, false));
op(0x8d, vm => steer(vm, true));

// ---------------------------------------------------------------- messages
op(0x61, vm => {
  const r = vm.ram;
  let n = vm.u8();
  const handle = ev(vm);
  const to = handle === -1 ? 0 : atentVram(vm, handle);
  const discard = () => { for (; n >= 0; n--) ev(vm); };
  if (!to || (r.r8(to - 0x24) & 1)) return discard();
  let write = r.r16s(to - 0x1c);
  const size = r.r16(r.r32(to - 0x14) + 0x16);
  for (;;) {
    const value = ev(vm);
    const at = write;
    write = s16(write + 2);
    if (write >= -0x34) write = s16(write - size);
    if (write === r.r16s(to - 0x1e)) {
      r.w16(to - 0x1c, write);
      n--;
      return discard();
    }
    r.w16(to + at, value);
    if (--n < 0) break;
  }
  r.w16(to - 0x1c, write);
  r.w8(to - 0x24, r.r8(to - 0x24) | 0x80);
});
const flag = (vm: Vm, set: number, clear: number) => vm.ram.w8(vm.a6 - 0x24, (vm.ram.r8(vm.a6 - 0x24) | set) & ~clear);
const scanClear = (vm: Vm) => { vm.ram.w16(vm.a6 - 0x1e, vm.ram.r16(vm.a6 - 0x1c)); flag(vm, 0, 0x80); };
op(0x62, vm => flag(vm, 0, 1));
op(0x63, vm => { flag(vm, 1, 0); scanClear(vm); });
op(0x64, vm => flag(vm, 0, 2));
op(0x65, vm => flag(vm, 2, 0));
op(0x66, scanClear);
op(0x67, vm => vm.ram.w8(G.callEntity, 1));

op(0x6a, vm => vm.ram.w8(G.frameTicks, ev(vm)));
// cinitab
op(0x6f, vm => {
  const at = vm.i16();
  const n = vm.u16();
  let to = vm.a6 + at;
  for (let i = (n - 1) & 0xffff; i >= 0; i--) vm.ram.w8(to++, vm.u8());
});
// cdefworld stores its six bytes into one address
op(0x91, vm => { const at = vm.i16(); for (let i = 0; i < 6; i++) vm.ram.w8(vm.a6 + at, vm.u8()); });
op(0x92, vm => { vm.ram.w8(vm.a6 - 0x22, vm.u8()); vm.ram.w8(vm.a6 - 0x21, vm.u8()); });

// ---------------------------------------------------------------- attributes of the sprites this entity puts
op(0x83, vm => vm.ram.w16(vm.a6 - 0x2a, ev(vm)));
op(0x99, vm => vm.ram.w8(vm.a6 - 3, vm.ram.r8(vm.a6 - 3) ^ 1));
op(0x9a, vm => vm.ram.w8(vm.a6 - 3, 1));
op(0x9b, vm => vm.ram.w8(vm.a6 - 3, 0));
op(0x9f, vm => vm.ram.w8(vm.a6 - 0x25, 0));
op(0xa0, vm => vm.ram.w8(vm.a6 - 0x25, 0xff));
op(0xc7, vm => { vm.ram.w8(vm.a6 - 0x26, ev(vm)); vm.ram.w8(vm.a6 - 0x27, ev(vm)); });
op(0xcf, vm => vm.ram.w8(vm.a6 - 0x2b, ev(vm)));
op(0xd0, vm => {
  const bits = ev(vm);
  let v = 0;
  for (let b = 4; b > 0; b--) if (bits & (1 << b)) { v = b; break; }
  vm.ram.w8(vm.a6 - 0x2c, v);
  vm.ram.w8(vm.a6 - 0x2d, ev(vm));
});
// chsprite (type 9 arms the engine's own sprite effect)
op(0xd6, vm => {
  const r = vm.ram;
  const kind = ev(vm);
  r.w8(vm.a6 - 0x2f, kind);
  if ((kind & 0xff) !== 9) {
    ev(vm); ev(vm); ev(vm);
    if (r.r8(vm.a6 - 0x2f) === 0) { r.w8(0xaea6, 0); r.w16(0xaea4, 0xffff); r.w16(0xaeb0, 0); }
    return;
  }
  r.w16(0xaea4, r.r16(vm.a6 - 0x0e));
  let v = ev(vm);
  // a zero count becomes 1 in the operand register, which the next operand may use as an index
  if ((v & 0xff) === 0) vm.d7 = v = s16((v & 0xff00) | 1);
  r.w8(0xaead, v);
  r.w8(0xaeac, v);
  r.w16(0xaeae, ev(vm));
  ev(vm);
  r.w16(0xaeb0, r.r16(vm.a6 - 0x18));
  r.w8(0xaeaa, 0xff);
  r.w8(0xaeab, 0);
  r.w8(0xaea6, 1);
});
