/**
 * `alldead` CODE+0x6555 as TypeScript (`rt-port-mm1-mainloop`, inventory phase P4, first piece): the party's death screen and its Enter wait.
 *
 * What the game does (listing `alldead`, game-rules 11.1): `home`, `settext`, `putod(1, 1)` (DS:[0x132] + 1 = 1), `loadgo` (the roster file back into DS:0x3CFA),
 * `dosound(4)`, eight `ptext` lines, `clearkey`; then the key loop 0x6619..0x6627: `mykbhit` until it reports a key, `mygetch`, back to the poll for every key but Enter (0x0D);
 * Enter: `Noteoff_`, the playing flag CS:0x1878 = 0, the party count DS:0x3BC0 = 0 and the 19 bytes DS:0x3C95.. = 0, then `gostart` -> 0x5202 (the main menu, still the image's run).
 *
 * Every screen / sound call goes through battle-driver.ts's `Host` (the screen ports and the clip sound model). The instructions between the calls are charged on the
 * sound clock as the interpreter counted them (counts read off the listing and checked against the image run's trace: `dead.test.ts`): the key loop is the game's own
 * `mykbhit` polls (no key the first time, then a key, as the runtime's `kbk` policy answers them) and one `mygetch` per key; a non-Enter key only goes round the loop.
 */
import { Host } from './battle-driver.ts';
import { ROSTER, ROSTER_SIZE, NPARTY, type Mm1Mem } from './image.ts';
import { CS } from '../rules-mem.ts';
import { SOUND } from './sound.ts';

/** the `mygetch` call's return address of the Enter wait (what `waitOf` reports) */
export const DEAD_WAIT = 0x6625;
/** the instruction count from the Enter key to the main menu's entry 0x5202 (`cmp`, `jne`, `call Noteoff_`; then 0x662C..0x6646 and the two jumps) */
const ENTER_INSNS = 3, TAIL_INSNS = 83;
const TEXTS = [[4, 0, 0x2538], [6, 0x0a, 0x2561], [8, 7, 0x2575], [10, 7, 0x2591], [12, 8, 0x25ac], [14, 8, 0x25c5], [16, 0x0a, 0x25dd], [18, 0, 0x2538]] as const;

/** 0x6555..0x6618: the screen, the roster, the sound; stops at the key wait (`mykbhit` until the run's keyboard policy answers "key", `mygetch` next) */
export function deadScreen(h: Host, roster: Uint8Array): void {
  const m = h.m;
  h.charge(1); h.port(x => x.home());                                    // call home
  h.charge(1); h.port(x => x.settext());                                 // call settext
  h.charge(11);                                                       // mov al, mov bx, call putod (6), call loadgo, call readrost
  m.w8(m.r16(0x132) + 1, 1);                                          // putod: DS:[0x132] + BX = AL
  for (let i = 0; i < ROSTER_SIZE; i++) m.w8(ROSTER + i, roster[i] ?? 0);   // readrost_
  h.charge(3); h.sink.dosound(m, 4);                                  // ret, mov ax, 4, call dosound
  for (let i = 0; i < TEXTS.length; i++) {
    const [row, col, at] = TEXTS[i];
    h.charge(6);                                                      // (inc, inc,) mov al / mov [bdw+9] / mov al / mov [bdw+8] / mov word [bdw] / call ptext
    // the first two lines set the row; the others add 2 to the row the last `ptext` left (`inc byte [0x3BDD]` twice)
    m.w8(0x3bdd, i < 2 ? row : (m.r8(0x3bdd) + 2) & 0xff); m.w8(0x3bdc, col); m.w16(0x3bd4, at);
    h.port(x => x.ptext());
  }
  h.charge(1);                                                        // call clearkey
  // the key loop's polls as the run's keyboard policy answers them (`Host.kbhit`: by default the first "no key", the second "key"; none in a chained arrival)
  h.charge(1);                                                        // call mykbhit
  while (!h.kbhit()) h.charge(3);                                     // or, jns, call mykbhit
  h.charge(4);                                                        // or, jns, mov al, 0, call mygetch
}

/** a key at the wait: false = a key other than Enter (the loop goes round and asks again), true = Enter (the death screen is left, the tail has run) */
export function deadKey(h: Host, key: number): boolean {
  const m = h.m, s = h.sink;
  if ((key & 0xff) !== 0x0d) {
    h.charge(2 + 1); s.polls(1); h.charge(4);                         // cmp, jne; call mykbhit (a key); or, jns, mov al, 0, call mygetch
    return false;
  }
  h.charge(ENTER_INSNS); s.noteoff();
  s.stop(); m.w8(CS + SOUND.FLAG, 0);
  m.w8(NPARTY, 0);
  for (let bl = 0; bl < 0x13; bl++) m.w8(0x3c95 + bl, 0);
  h.charge(TAIL_INSNS);
  return true;
}

export type { Mm1Mem };
