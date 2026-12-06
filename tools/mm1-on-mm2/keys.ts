/**
 * MM1 on the MM2 engine, the view's modal keys (R7 play audit). The mode's play picture is the MM1 walker surface, whose keys are MM2's `modalKey`
 * (services, event scripts, chests) plus the entry's key map. Neither answered the game-over routine's wait: CODE+0x14106 waits for Enter (code,
 * game-rules 29.3; MM2's classic adapter lists only `answer` 0x0D there), but the key map sends Enter as a battle round and Space / Esc as answers the
 * 'over' mode refuses, so a wiped party could only start a new game from the shell's button (finding 3). Enter at game over now continues as in MM2.
 */
import { modalKey } from '../mm2/remake/keys';
import type { Mm2Cmd, Mm2View } from '../mm2/remake/engine';

export function m1m2ModalKey(code: string, v: Mm2View): Mm2Cmd | null {
  if (v.gameOver) return code === 'Enter' || code === 'NumpadEnter' ? { kind: 'answer', key: 0x0d } : null;
  return modalKey(code, v);
}
