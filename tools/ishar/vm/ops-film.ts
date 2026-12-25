/**
 * Opcodes e3-e5: a film (a resource played over time). e3 and e4 fill the record that drives it, in the entity's
 * or the main script's variables; e5 puts its current frame on screen as an element whose "resource" is that record.
 *
 * The original holds the record's address in a register that reading a variable operand overwrites, so with other
 * than constant operands it writes elsewhere. That is not imitated: these are right for constant operands, and no
 * script of any of the four titles reaches them.
 */
import { type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';
import { dropUntouched, findElement, linkElement, newElement, sprites } from './sprites.ts';
import { ev, op } from './util.ts';

/** the record named by the word after the opcode: an offset in my variables, or (after 0) in the main ones */
function record(vm: Vm): number {
  let base = vm.a6, off = vm.i16();
  if (off === 0) { base = vm.mainVram; off = vm.i16(); }
  vm.d7 = off;   // the original reads the word into d7, where an array operand takes its index from
  return base + off;
}

op(0xe3, vm => {
  const r = vm.ram, at = record(vm);
  r.w8(at - 0x50, ev(vm));
  r.w16(at - 0x4e, ev(vm));
  r.w16(at - 0x4c, r.r16(vm.a6 - 0x0e));
  const first = ev(vm);
  r.w16(at - 0x4a, first);
  r.w16(at - 0x48, first);
  // the decrement is made in d7, which the next operand may index with
  vm.d7 = s16(ev(vm) - 1);
  r.w16(at - 0x48, r.r16(at - 0x48) + (vm.d7 & 0xffff));
  r.w16(at - 0x44, ev(vm));
  r.w16(at - 0x42, ev(vm));
  r.w16(at - 0x40, ev(vm));
  r.w8(at - 0x4f, 0);
  r.w32(at - 0x2c, 4);
  r.w8(at - 0x28, 0x7f);
});

op(0xe4, vm => {
  const r = vm.ram, at = record(vm);
  for (const o of [-0x3e, -0x3c, -0x3a]) r.w16(at + o, ev(vm));
  const width = ev(vm) & 0xffff;
  r.w16(at - 0x38, width);
  r.w16(at - 0x26, width - 1);
  vm.d7 = s16(((width - 1) & 0xffff) >>> 1);
  r.w16(at - 0x3e, r.r16(at - 0x3e) + vm.d7);
  r.w16(at - 0x36, ev(vm));
  const height = ev(vm) & 0xffff;
  r.w16(at - 0x34, height);
  r.w16(at - 0x24, height - 1);
  vm.d7 = s16(((height - 1) & 0xffff) >>> 1);
  r.w16(at - 0x3a, r.r16(at - 0x3a) + vm.d7);
});

op(0xe5, vm => {
  const r = vm.ram, at = record(vm);
  for (const o of [-0x32, -0x30, -0x2e]) r.w16(at + o, ev(vm));
  r.w8(G.numElem, ev(vm));
  const frames = r.r16(at - 0x40);
  if (frames === 0) throw new Error('film without frames');
  r.w16(at - 0x22, r.r16(at - 0x2e) % frames);
  r.w8(G.putComposite, 0);
  const a1 = sprites(vm);
  const c = findElement(vm);
  if (!c.found) newElement(vm, c);
  if (r.r8s(a1 + c.cur) >= 0) r.w8(a1 + c.cur, 2);
  linkElement(vm, a1 + c.cur, at - 0x2c);
  dropUntouched(vm);
  r.w8(G.putLoop, 0);
  const shown = findElement(vm);
  if (!shown.found) return;
  const e = a1 + shown.cur;
  r.w8(e + 0x1c, 0xff);
  r.w8(e + 0x12, 0);
  r.w8(e + 0x21, 0);
  r.w16(e + 0x16, r.r16(at - 0x3e));
  r.w16(e + 0x18, r.r16(at - 0x3c));
  r.w16(e + 0x1a, r.r16(at - 0x3a));
});
