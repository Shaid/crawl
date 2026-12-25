import { Vm, VmError, type OpFn } from './core.ts';

/** register an opcode handler */
export function op(code: number, fn: OpFn): void {
  if (Vm.ops[code]) throw new VmError(`opcode ${code.toString(16)} registered twice`);
  Vm.ops[code] = fn;
}
export const rts: OpFn = () => {};
/** the original's `bsr 924e`: read one operand and return its value */
export const ev = (vm: Vm): number => vm.ev();
/** the original's `bsr 924e; bsr 9240`: two operands [first, second] */
export function ev2(vm: Vm): [number, number] {
  const a = vm.ev();
  vm.pair();
  return [a, vm.d6];
}
