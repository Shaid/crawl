/**
 * Treasures of the Savage Frontier: the script machine.
 *
 * The computing commands are Gateway's machine
 * (`../gatewaytothesavagefrontier/vm.ts`) over this game's address space; they
 * were run on this game's handlers (dispatcher 0x2A108, oracle/vm.py,
 * vectors/vm.json.gz). Damage (0x2E), the menus and the commands that reach
 * outside the machine are not checked here.
 */
import { Vm, newVmState, type ScriptIo, type VmHost, type VmMember, type VmMemory, type VmState } from '../gatewaytothesavagefrontier/vm.ts';
import { scriptRead, scriptReadString, scriptWrite, scriptWriteString, type ScriptMemory } from './script-mem.ts';

export type TreasureVm = Vm<VmMemory>;

/** operand count the IF commands jump over, by command byte, as measured on the handlers (1 and 25 were not sampled: Gateway's) */
export const TSF_SKIP: readonly number[] = [
  0, 1, 1, 2, 3, 3, 3, 3, 2, 2, 1, 3, 4, 0, 1, 2, 2, 1, 1, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 1, 1, 2, 0, 0, 0, 0, 0, 0, 3, 0, 3, 0, 1, 1, 5, 3, 3, 0, 1, 0, 1, 3, 1, 2, 1, 1, 0, 3, 1, 0, 0, 1, 1, 2, 4, 4, 4,
];
/** where a division's remainder goes */
const REMAINDER = 0x29;

/** `engine` stands for the program's own words from 0x7C00 (0x33E the party's size) */
export function treasureVm(
  mem: ScriptMemory, engine: Uint16Array, host: VmHost, members: VmMember[], state: VmState = newVmState(),
): TreasureVm {
  const view: VmMemory = {
    script: mem.script,
    party: engine,
    get record() { return mem.record; },
    set record(r: Uint8Array) { mem.record = r; },
    globals: { once7D00: 0 },
  };
  const io: ScriptIo = {
    read: (addr) => scriptRead(mem, addr),
    write: (addr, v) => scriptWrite(mem, addr, v),
    readString: (addr) => scriptReadString(mem, addr),
    writeString: (addr, text) => scriptWriteString(mem, addr, text),
    // a kind 1 operand is the byte at its address, kind 3 the word
    fromMemory: (kind, word) => (kind === 1 ? word & 0xff : word),
    remainder: (v) => scriptWrite(mem, REMAINDER, v),
    skip: TSF_SKIP,
  };
  return new Vm(view, host, members, state, io);
}
