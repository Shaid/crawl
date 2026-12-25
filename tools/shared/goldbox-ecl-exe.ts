/**
 * Operand-group counts read from each title's own executable: what the
 * command dispatcher's handlers take from the script, per opcode (2026-12-25;
 * method and offsets in docs/goldbox-remake-survey.md "Script language").
 *
 * Each table is the closest table of `goldbox-ecl.ts` plus the differences.
 * Handlers that take no operands because the title does not implement the
 * opcode keep the base entry; no shipped script runs them.
 */
import { OPCODE_TABLE, OPCODE_TABLE_DQK, OPCODE_TABLE_TREASURE_V13X, type OpcodeInfo } from './goldbox-ecl.ts';

function derive(base: Record<number, OpcodeInfo>, deltas: Record<number, OpcodeInfo>): Record<number, OpcodeInfo> {
  return { ...base, ...deltas };
}

const menu = (name: string, head: number): OpcodeInfo => ({ n: 0, name, dynamicTailHeadCount: head });

/** Opcode 0x41 takes two operands in Champions and Death Knights. */
const OP41: OpcodeInfo = { n: 2, name: '0x41' };

export const OPCODE_TABLE_COK = derive(OPCODE_TABLE, {
  0x15: menu('VERTICAL MENU', 3),
  0x2b: menu('HORIZONTAL MENU', 2),
  0x34: { n: 2, name: 'ECL CLOCK' },
  0x36: { n: 2, name: 'ADD NPC' },
  0x41: OP41,
});

export const OPCODE_TABLE_GSF = derive(OPCODE_TABLE, {
  0x15: menu('VERTICAL MENU', 3),
  0x2b: menu('HORIZONTAL MENU', 2),
  0x32: { n: 4, name: 'FIND ITEM' },
  0x34: { n: 2, name: 'ECL CLOCK' },
  0x36: { n: 2, name: 'ADD NPC' },
  0x40: { n: 4, name: 'DESTROY ITEMS' },
});

/** Death Knights runs the later engine's shapes, not Champions'. */
export const OPCODE_TABLE_DKK = derive(OPCODE_TABLE_DQK, {
  0x21: { n: 3, name: 'LOAD FILES' },
  0x37: { n: 3, name: 'LOAD PIECES' },
  0x41: OP41,
});

export const OPCODE_TABLE_TSF = derive(OPCODE_TABLE_TREASURE_V13X, {
  0x31: menu('0x31 (shares ON GOTO handler)', 2),
  0x32: { n: 4, name: 'FIND ITEM' },
  0x40: { n: 4, name: 'DESTROY ITEMS' },
});
