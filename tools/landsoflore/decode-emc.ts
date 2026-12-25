/**
 * Disassembler for the script files (`FORM EMC2`: `.INF`, `.INI`) of Lands of Lore.
 *
 * Our own code, from the game's interpreter in the retail DOS `MAIN.EXE` (offsets are file offsets): the loader at
 * 0x12B94 (chunks `TEXT`, `ORDR`, `DATA`) and the step function at 0x12F20 with its table of 19 operations at 0x133C6
 * and of 18 binary operators at 0x133A2. The names below are ours. The instruction split is checked against the game's
 * own code (`emc_oracle.py`, vectors/emc-decode.json); what each operation does is read from the code, not run.
 *
 * `DATA` is a list of big-endian words. The top bit set: a jump to the word number in the other 15 bits. Otherwise bits
 * 8..12 are the operation and its parameter is the signed low byte (bit 14), else the next word (bit 13), else 0.
 * Code positions, in jumps and in `ORDR` (one start per function, 0xFFFF for none; the first word at the start is
 * skipped), count words.
 *
 * The stack holds 100 words and grows downwards, with 30 variables beside it. A call to a function of the game's own
 * (operation 14) names it by number only: what the numbers do has not been worked out.
 */

/** names of the game's native functions: none has been derived, so calls stay numbers */
export const LOL_SYSCALLS: (string | null)[] = [];

const MNEMONICS = [
  'jump',            // 0: continue at word `param`
  'set_result',      // 1: result = param
  'push_result',     // 2: param 0: push the result; 1: push the return position and the frame (start of a call)
  'push',            // 3: push param
  'push',            // 4: the same code as 3
  'push_var',        // 5: push variable `param`
  'push_local',      // 6: push frame word `param` below the saved frame
  'push_arg',        // 7: push argument `param` (1 = first above the frame)
  'pop',             // 8: param 0: result = pop; 1: return from a call
  'pop_var',         // 9
  'pop_local',       // 10
  'pop_arg',         // 11
  'drop',            // 12: discard `param` words
  'reserve',         // 13: make room for `param` words
  'call',            // 14: result = native function (param & 0xFF)
  'jump_if_zero',    // 15: pop; if zero continue at word (param & 0x7FFF)
  'unary',           // 16: param 0 not, 1 negate, 2 complement
  'binary',          // 17: pop right, pop left: and or eq ne lt le gt ge add sub mul div shr shl band bor mod xor
  'leave',           // 18: result = pop, then return
] as const;

export interface EmcInstruction {
  /** word number in `DATA` */
  offset: number;
  opcode: number;
  mnemonic: string;
  /** the low byte is signed; a parameter word and a jump target are not */
  param: number;
  syscall?: string;
}

/** The bytes of the first `DATA` chunk, found by walking the chunks. */
function dataChunk(data: Uint8Array): Uint8Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const id = (at: number) => String.fromCharCode(...data.subarray(at, at + 4));
  let at = data.length >= 12 && id(0) === 'FORM' ? 12 : 0;
  while (at + 8 <= data.length) {
    const size = view.getUint32(at + 4, false);
    if (id(at) === 'DATA') return data.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size & 1);
  }
  throw new Error('decodeEmc: no "DATA" chunk found');
}

export function disassembleEmc(data: Uint8Array): EmcInstruction[] {
  const code = dataChunk(data);
  if (code.length % 2 !== 0) throw new Error(`decodeEmc: DATA chunk size ${code.length} is not a whole number of words`);
  const count = code.length / 2;
  const word = (i: number) => (code[2 * i]! << 8) | code[2 * i + 1]!;

  const out: EmcInstruction[] = [];
  for (let i = 0; i < count; i++) {
    const offset = i;
    const w = word(i);
    let opcode = (w >> 8) & 0x1f;
    let param = 0;
    if (w & 0x8000) {
      opcode = 0;
      param = w & 0x7fff;
    } else if (w & 0x4000) {
      param = (w << 24) >> 24;
    } else if (w & 0x2000) {
      if (++i >= count) throw new Error(`decodeEmc: the parameter word of word ${offset} is missing`);
      param = word(i);
    }
    if (opcode >= MNEMONICS.length) {
      throw new Error(`decodeEmc: opcode ${opcode} out of range (0-18) at word ${offset}, code=0x${w.toString(16)}`);
    }
    out.push({ offset, opcode, mnemonic: MNEMONICS[opcode]!, param });
  }
  return out;
}

export function formatDisassembly(instructions: EmcInstruction[]): string {
  return instructions
    .map((i) => `${String(i.offset).padStart(5)}: ${i.syscall ?? i.mnemonic} ${i.param}`)
    .join('\n');
}
