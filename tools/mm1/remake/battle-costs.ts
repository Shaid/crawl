/**
 * Instruction counts the live battle driver (battle-driver.ts) puts on the sound clock where the interpreter counted them and the rule ports do not
 * (`rt-port-mm1-battle`; docs/mm1/remake-plan.md "Run-time ports, P3 control flow").
 *
 * The screen ports report their own counts exactly (`Scr.n`). The rule code between two screen / sound / key calls is charged the *mean* number (the gaps are often bimodal, a median would lose the totals the clock needs) of instructions
 * the interpreter executed between the same two calls in image runs of whole battles (`battle-costs-tool.ts`: 12 seeded debug encounters played by the census keys);
 * `wait_` is charged by its arithmetic (a poll that finds no key is 8 instructions, the key's tail `WAIT_KEY_INSNS`). The table holds integers only (counts of the
 * game's instructions), no bytes of the game. A sound starts at the first timer tick after the clock at its call, so a cost error flips a start only when the call lies
 * within the error of a tick boundary; the engine parity test (`port-parity.test.ts`) bounds the clock difference against the image path.
 * Generated; do not edit by hand.
 */
/** instructions of one `wait_` poll that found no key (or, js, mov, adc, mov, jmp, then the next iteration's inc and call) */
export const WAIT_POLL_INSNS = 8;
/** from the first `mykbhit` of a wait (key at once) to the end of its `Noteoff_` call, measured: 39..40 (median 39) */
export const WAIT_KEY_INSNS = 39;
/** `prev>next` -> mean instructions between the two calls */
export const GAPS: Record<string, number> = {
  'clearkey>clearkey': 41,
  'clearkey>clropt': 28,
  'clearkey>cout': 81,
  'clearkey>pnums': 1,
  'clearkey>pround': 174,
  'clragone>pcharco': 1,
  'clropt>clearkey': 2,
  'clropt>escl': 1,
  'clropt>pmonname': 7,
  'clropt>pmonst': 170,
  'clropt>ptext': 7,
  'clropt>puttoscr': 6,
  'clrtext4>getod': 141,
  'clrtext4>ph2': 32,
  'clrtext4>pnames': 106,
  'cout>clropt': 1,
  'cout>cout': 2,
  'cout>escleft': 1,
  'cout>ptext': 7,
  'delay>clearkey': 6,
  'delay>clropt': 2,
  'delay>pmonst': 117,
  'dosound>pmonname': 8,
  'escl>ptext': 8,
  'getod>clrtext4': 8,
  'getod>getod': 106,
  'getod>ph2': 10,
  'getod>ph2one': 231,
  'getod>pinit': 663,
  'home>getod': 744,
  'home>pdatal': 1,
  'monstpix>clrtext4': 1,
  'noises>delay': 2,
  'pcharco>clropt': 509,
  'pcharco>delay': 11,
  'pcharn>clearkey': 2,
  'pcharn>pnums': 1,
  'pdatal>pround': 1,
  'pdec>cout': 2,
  'pdec>ptext': 3,
  'ph2>home': 562,
  'ph2>monstpix': 8,
  'ph2>ph2': 19,
  'ph2>ph2one': 324,
  'ph2one>ph2': 2,
  'ph2one>ph2one': 2,
  'pinit>pcharn': 1,
  'pinit>pdatal': 2,
  'pinit>pmonst': 2,
  'pmonname>ptext': 278,
  'pmonst>clearkey': 138,
  'pmonst>clragone': 1,
  'pmonst>cout': 125,
  'pmonst>delay': 2,
  'pmonst>pcharn': 1,
  'pmonst>pinit': 1,
  'pmonst>ptext': 9,
  'pnames>draw': -48715,
  'pnums>clearkey': 5,
  'pnums>pmonst': 1,
  'pround>clropt': 2,
  'pround>pinit': 198,
  'pround>pmonst': 1,
  'pround>pnums': 1,
  'ptext>cout': 6,
  'ptext>delay': 5,
  'ptext>dosound': 25,
  'ptext>escleft': 1,
  'ptext>noises': 3,
  'ptext>pcharco': 166,
  'ptext>pdec': 4,
  'ptext>pmonname': 6,
  'ptext>pmonst': 76,
  'ptext>pround': 1,
  'ptext>ptext': 14,
  'ptext>puttoscr': 14,
  'puttoscr>clropt': 11,
  'puttoscr>ptext': 16,
  'puttoscr>puttoscr': 8,
  'wait_>clearkey': 99,
  'wait_>clropt': 71,
  'wait_>clrtext4': 306,
  'wait_>getod': 119,
  'wait_>home': 10,
};
/** a pair the table does not hold: the mean of all gaps */
export const DEFAULT_GAP = 27;
export const gapCost = (prev: string, next: string): number => prev === 'pending' ? 0 : GAPS[`${prev}>${next}`] ?? DEFAULT_GAP;
