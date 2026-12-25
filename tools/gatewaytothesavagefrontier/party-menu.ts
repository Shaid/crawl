/**
 * Gateway to the Savage Frontier (Amiga): which lines the party menu offers,
 * as 0x285F2 sets them before its selector (checked against the game's code,
 * oracle/partymenu.py).
 */

export const PARTY_LINES = ['create', 'drop', 'modify', 'train', 'changeClass', 'view', 'add', 'remove', 'load', 'save', 'begin', 'exit'] as const;
export type PartyLine = (typeof PARTY_LINES)[number];

export interface PartyMenu {
  /** record byte +0xF7 of each member, in party order (0x80 up: not a player's character) */
  kinds: readonly number[];
  current: number;
  /** script word 0x7EA8: the classes a training hall here takes */
  trainer: number;
  /** area word 0x4CFD: no setting out from here */
  noBegin: number;
  /** the argument of the call: loading offered with a party (the script command passes 0) */
  load: boolean;
  /** 0x45FF2 and race 0x11 of the current member: may change class */
  canChange: boolean;
  human: boolean;
}

export function partyLines(m: PartyMenu): PartyLine[] {
  const some = m.current >= 0;
  const players = m.kinds.filter((k) => k < 0x80).length;
  const train = some && m.trainer !== 0;
  const on: Record<PartyLine, boolean> = {
    create: true, drop: some, modify: some, train, changeClass: train && m.canChange && m.human, view: some,
    add: !some || players <= 5, remove: some && players > 0, load: some ? m.load : true, save: some, begin: some && !m.noBegin, exit: true,
  };
  return PARTY_LINES.filter((l) => on[l]);
}
