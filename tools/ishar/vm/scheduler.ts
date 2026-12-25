/**
 * The interpreter's main loop: one pass over the entity list (each entity's message handler, then its main
 * routine when its countdown runs out, then its interrupt handler), followed by the screen redraw.
 */
import { VmSignal, type Vm } from './core.ts';
import { drawFrame } from './frame.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import { followEntity, savePosition } from './sprites.ts';

/** run entity `vm.d5` for one pass */
export function runEntity(vm: Vm): void {
  const r = vm.ram;
  vm.a6 = r.r32(r.r32(G.atent) + vm.d5);
  r.w8(G.callEntity, 0);
  r.w8(G.inCoroutine, 0);
  vm.a4 = G.evalStack;
  const a6 = vm.a6;
  const enter = (code: number) => {
    vm.d4 = r.r16s(vm.a6 - 0x0a);
    r.w16(G.entryD4, vm.d4);
    vm.a3 = code;
    vm.run();
  };
  // a pending message runs the message handler at once
  if (r.r8s(a6 - 0x24) < 0 && !(r.r8(a6 - 0x24) & 2)) {
    const script = r.r32(a6 - 0x14);
    const h = r.r32(script + 0x0a);
    if (h !== 0) {
      savePosition(vm);
      enter((script + 0x0a + h) >>> 0);
      followEntity(vm);
    }
  }
  const status = r.r8s(vm.a6 - 4);
  if (status === 0) return;
  if (status < 0) r.w8(vm.a6 - 4, 1);
  r.w8(vm.a6 - 1, r.r8(vm.a6 - 1) - 1);
  if (r.r8(vm.a6 - 1) !== 0) return;
  savePosition(vm);
  r.w8(G.inCoroutine, r.r8(G.inCoroutine) + 1);
  vm.d4 = r.r16s(vm.a6 - 0x0a);
  vm.a3 = r.r32(vm.a6 - 8);
  vm.run();
  r.w16(vm.a6 - 0x0a, vm.d4);
  r.w32(vm.a6 - 8, vm.a3);
  const script = r.r32(vm.a6 - 0x14);
  const h = r.r32(script + 6);
  if (h !== 0) {
    r.w8(G.inCoroutine, 0);
    enter((script + 6 + h) >>> 0);
  }
  followEntity(vm);
  r.w8(vm.a6 - 1, r.r8(vm.a6 - 2));
}

/** one pass over every entity and the redraw; `restart` is left to the caller */
export function runFrame(vm: Vm): void {
  const r = vm.ram;
  vm.d5 = 0;
  for (;;) {
    let next: number;
    try {
      runEntity(vm);
      next = r.r16s(r.r32(G.atent) + vm.d5 + 4);
    } catch (e) {
      if (!(e instanceof VmSignal) || e.kind !== 'killedSelf') throw e;
      // the running entity is gone: go on behind its predecessor
      next = r.r16s(r.r32(G.atent) + e.prev + 4);
    }
    if (next === 0) break;
    vm.d5 = s16(next);
  }
  drawFrame(vm);
  vm.d5 = 0;
}
