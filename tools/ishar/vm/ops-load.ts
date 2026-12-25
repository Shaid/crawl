/** Opcodes that create, destroy, load and unload: cload, cunload, clive, ckill, cexit, cblast, cshrink. */
import { VmSignal, type Vm } from './core.ts';
import { G } from './layout.ts';
import { createEntity, findScript, killEntity, loadScript, unloadScript } from './loader.ts';
import { s16 } from './mem.ts';
import { formCentre } from './ops-entity.ts';
import { op } from './util.ts';

/** skip over an inline NUL-terminated string, returning its address */
export function inlineString(vm: Vm): number {
  const at = vm.a3;
  while (vm.u8() !== 0) { /* skip */ }
  return at;
}

op(0x45, vm => {
  const id = vm.u16();
  if (id) {
    loadScript(vm, vm.cstring(vm.a3), id);
    inlineString(vm);
    return;
  }
  vm.strOperand();
  vm.host.call('changeDirectory', vm.strA);
  throw new VmSignal('restart');
});
op(0x3d, vm => unloadScript(vm, vm.i16()));

/** `clive` / `cwlive`: create a child entity running the script whose id follows, at this entity's position */
function live(vm: Vm, atForm: boolean): void {
  const r = vm.ram;
  const save = vm.d4;
  let offset = [0, 0, 0];
  if (atForm) offset = formCentre(vm);
  r.w16(G.refX, offset[0]!);
  r.w16(G.refY, offset[1]!);
  r.w16(G.refZ, offset[2]!);
  const slot = findScript(vm, vm.u16());
  if (slot < 0) vm.d7 = -1;
  else {
    const [handle, vram] = createEntity(vm, r.r32(r.r32(G.scriptTable) + slot));
    vm.d7 = s16(handle);
    const a6 = vm.a6;
    r.w32(vram, r.r32(a6));
    r.w32(vram + 4, r.r32(a6 + 4));
    for (const o of [9, 10, 11]) r.w8(vram + o, r.r8(a6 + o));
    r.w16(vram - 0x28, r.r16(a6 - 0x0e));
    for (let i = 0; i < 3; i++) r.w16(vram + i * 2, r.r16(vram + i * 2) + r.r16(G.refX + i * 2));
    r.w16(vram - 0x16, r.r16(a6 - 0x16));
    r.w8(vram - 0x22, r.r8(a6 - 0x22));
    r.w8(vram - 0x21, r.r8(a6 - 0x21));
    r.w16(vram - 0x2a, r.r16(vram - 0x0e));
  }
  vm.d4 = save;
  vm.store();
}
op(0x3c, vm => live(vm, true));
op(0x40, vm => live(vm, false));

const kill = (vm: Vm) => { vm.operandSave(); if (vm.d7 >= 0) killEntity(vm, vm.d7); };
op(0x41, kill);
op(0xde, vm => { vm.ram.w8(G.clearSaved, 1); kill(vm); });
op(0x44, vm => {
  if (vm.d5 === 0) throw new VmSignal('exit');
  killEntity(vm, vm.d5);
});
