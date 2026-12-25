/** Opcodes 0x00-0x44 (and 0xc8/0xc9): jumps, branches, stores, switches, coroutines, dimensions. */
import { type OpFn, type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import { op, rts } from './util.ts';

const call = (vm: Vm, off: number) => {
  vm.d4 = s16(vm.d4 - 4);
  vm.ram.w32(vm.a6 + vm.d4, vm.a3);
  vm.a3 += off;
};
/** `cret`; in a handler it stops instead of returning past the handler's entry depth */
export function cret(vm: Vm): void {
  const r = vm.ram;
  if (r.r8(G.inCoroutine) === 0 && vm.d4 >= r.r16s(G.entryD4)) { vm.stop = true; return; }
  vm.a3 = r.r32(vm.a6 + vm.d4);
  if (vm.d4 === r.r16s(vm.a6 - 0x0c)) r.w16(vm.a6 - 0x0c, 0);
  vm.d4 = s16(vm.d4 + 4);
}

/** `cstart`: redirect the entity's main routine (from a handler) or call into it (from the main routine) */
function start(vm: Vm, off: number): void {
  const r = vm.ram, a6 = vm.a6;
  if (r.r8(G.inCoroutine) === 0) {
    if (r.r16(a6 - 0x0c) === 0) {
      const d1 = s16(r.r16s(a6 - 0x0a) - 4);
      r.w16(a6 - 0x0c, d1);
      r.w16(a6 - 0x0a, d1);
      r.w32(a6 + d1, r.r32(a6 - 8));
    } else r.w16(a6 - 0x0a, r.r16(a6 - 0x0c));
    r.w32(a6 - 8, vm.a3 + off);
    r.w8(a6 - 4, 1);
    r.w8(a6 - 1, 1);
    return;
  }
  if (r.r16(a6 - 0x0c) === 0) {
    vm.d4 = s16(vm.d4 - 4);
    r.w16(a6 - 0x0c, vm.d4);
    r.w32(a6 + vm.d4, vm.a3);
  } else vm.d4 = r.r16s(a6 - 0x0c);
  vm.a3 += off;
}

function leave(vm: Vm): void {
  const r = vm.ram, a6 = vm.a6;
  if (r.r8(G.inCoroutine) === 0) {
    const d1 = r.r16s(a6 - 0x0c);
    if (d1 === 0) return cret(vm);
    r.w16(a6 - 0x0c, 0);
    r.w32(a6 - 8, r.r32(a6 + d1));
    r.w16(a6 - 0x0a, d1 + 4);
    return;
  }
  vm.d4 = r.r16s(a6 - 0x0c);
  if (vm.d4 === 0) return cret(vm);
  r.w16(a6 - 0x0c, 0);
  vm.a3 = r.r32(a6 + vm.d4);
  vm.d4 = s16(vm.d4 + 4);
}

const offset = (vm: Vm, width: number) => width === 0 ? vm.i8() : width === 1 ? vm.i16() : vm.i24();

for (let c = 0; c <= 0x10; c++) if (!(c >= 5 && c <= 0x0a)) op(c, rts);
for (let w = 0; w < 3; w++) {
  op(0x05 + w, vm => call(vm, offset(vm, w)));
  op(0x08 + w, vm => { const o = offset(vm, w); vm.a3 += o; });
  const branch = (taken: (vm: Vm) => boolean): OpFn => vm => {
    if (taken(vm)) { const o = offset(vm, w); vm.a3 += o; } else vm.a3 += w + 1;
  };
  op(0x12 + w, branch(vm => vm.d7 === 0));
  op(0x15 + w, branch(vm => vm.d7 !== 0));
  op(0x18 + w, branch(vm => vm.d7 === vm.d6));
  op(0x1b + w, branch(vm => vm.d7 !== vm.d6));
  // add -1 to a variable and branch back while the result is not zero
  op(0x2b + w, vm => {
    const at = vm.a3;
    vm.ram.w32(G.switchPc, at);
    vm.a3 += w + 1;
    vm.d7 = -1;
    if (vm.add()) return;
    vm.a3 = at;
    const o = offset(vm, w);
    vm.a3 += o;
  });
  op(0x30 + w, vm => start(vm, offset(vm, w)));
}
op(0x11, cret);
op(0x1e, vm => { vm.operandSave(); vm.store(); });
op(0x1f, vm => vm.operandSave());
op(0x20, vm => { vm.operandSave(); vm.add(); });
op(0x21, vm => { vm.operandSave(); vm.d7 = s16(-vm.d7); vm.add(); });
op(0x22, rts);
op(0x23, rts);

// cdim
op(0x29, vm => {
  const r = vm.ram;
  let d0 = s16(vm.u16() - 1);
  const n = vm.u8();
  r.w8(vm.a6 + d0, n);
  d0 = s16(d0 - 1);
  r.w8(vm.a6 + d0, vm.u8());
  d0 = s16(d0 - 2);
  for (let i = 0; i < n; i++) {
    r.w16(vm.a6 + d0, vm.u16());
    d0 = s16(d0 - 2);
  }
});

// cswitch1: sorted list of (value, offset)
op(0x2e, vm => {
  const d7 = vm.ev();
  let n = vm.u8();
  if (vm.a3 & 1) vm.a3++;
  for (;;) {
    const v = vm.i16();
    if (d7 === v) { const o = vm.i16(); vm.a3 += o; return; }
    vm.a3 += 2;
    if (d7 < v) break;
    n = s16(n - 1);
    if (n === -1) break;
  }
  if (n >= 0) vm.a3 += s16(n * 4);
});
// cswitch2: jump table
op(0x2f, vm => {
  vm.ev();
  const n = vm.u8();
  if (vm.a3 & 1) vm.a3++;
  vm.d7 = s16(vm.d7 + vm.i16());
  if (vm.d7 >= 0 && (vm.d7 & 0xffff) <= n) {
    vm.d7 = s16(vm.d7 * 2);
    vm.a3 += vm.d7;
    const o = vm.i16();
    vm.a3 += o;
  } else vm.a3 += n * 2 + 2;
});

op(0x33, leave);
op(0x34, vm => { vm.ram.w16(G.wantSleepRedraw, vm.ev()); });
// casleep / csleep / cwakeup
const entityVram = (vm: Vm, handle: number) => vm.ram.r32(vm.ram.r32(G.atent) + handle);
op(0x35, vm => { const h = vm.ev(); if (h >= 0) vm.ram.w8(entityVram(vm, h) - 4, 0); });
op(0x36, rts);
op(0x37, rts);
op(0x3e, vm => { const h = vm.ev(); if (h >= 0) vm.ram.w8(entityVram(vm, h) - 4, 1); });
op(0x3f, vm => {
  vm.ram.w8(vm.a6 - 4, 0);
  if (vm.ram.r8(G.inCoroutine) !== 0) vm.stop = true;
});
// cstop / cstopret
op(0x42, vm => { vm.stop = true; });
op(0x43, vm => {
  if (vm.ram.r8(G.inCoroutine) !== 0) cret(vm);
  vm.stop = true;
});

// cprotect's neighbours in the table that only read operands
op(0x82, vm => { vm.ev(); vm.ev(); });
for (const c of [0x8b, 0xb2, 0xb3, 0xb4, 0xb5, 0xc8, 0xc9, 0xd4]) op(c, rts);
op(0xd3, vm => { for (let i = 0; i < 4; i++) vm.ev(); });
op(0xd9, vm => { vm.ev(); });
op(0xda, vm => vm.strOperand());
// cdefvect: skip an inline vector table
op(0x89, vm => { const n = vm.u8(); vm.a3 += ((n * 3) & 0xff) + 3; });
op(0x8a, vm => { vm.ram.w16(vm.a6 - 0x20, vm.u16()); });
