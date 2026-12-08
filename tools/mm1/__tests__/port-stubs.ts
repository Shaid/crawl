/**
 * The screen-layer ports (tools/mm1/screen.ts) substituted into the interpreter's runs of the recorded vectors: a stub at each ported routine's entry runs
 * the port on the same memory (the vector's StrictMem), the same video and the same port log, logs the stubbed leaves the port calls into the run's call
 * log (its own entry is removed), and continues where the routine would: a return (most), `stclr` 0x11D3 for `draw` (which falls into it), `draw` for
 * `resfrinn` (which jumps to it). A recorded whole run that still matches strictly with the ports in place shows each port equal to the routine at every
 * call the run makes (memory footprint, video, ports, call order, and whatever the following code reads of the routine's registers).
 */
import type { StubDef } from '../x86.ts';
import type { Mm1Video } from '../remake/video.ts';
import { PORTS, installScreenPorts } from '../screen-ports.ts';

export { PORTS };

/** install the ports (all, or the named ones) into a recorded run's stub map where it has no leaf stub; the pictures read through the run's own `readpix_` stub (its synthetic bytes) */
export function installPorts(stubs: Map<number, StubDef>, video: Mm1Video, names?: Set<string>, pix?: { wallpix?: Uint8Array; monpix?: Uint8Array }): { hits: Map<string, number> } {
  return installScreenPorts(stubs, video, { names, pix, runReadpix: true });
}
