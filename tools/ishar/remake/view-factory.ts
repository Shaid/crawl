/** The in-shell view: the VM's picture on the shell's canvas, the pointer and keys handed to the game. */
import type { SurfaceKey, SurfacePointer, ViewContext, ViewSurface } from '../../remake/registry.ts';
import type { Cmd, View } from './engine.ts';
import { SoundQueue } from './paula.ts';

/** Amiga raw codes of the keys that type no character; what they give comes from the interpreter's table */
const RAW: Record<string, number> = {
  Backspace: 0x41, Tab: 0x42, NumpadEnter: 0x43, Enter: 0x44, Escape: 0x45, Delete: 0x46,
  ArrowUp: 0x4c, ArrowDown: 0x4d, ArrowRight: 0x4e, ArrowLeft: 0x4f,
  F1: 0x50, F2: 0x51, F3: 0x52, F4: 0x53, F6: 0x55, F7: 0x56, F8: 0x57, F9: 0x58, F10: 0x59,
};
const SHIFT: Record<string, number> = { ShiftRight: 1, ShiftLeft: 2, ControlLeft: 4, ControlRight: 4, AltLeft: 8 };
/** where the game's own files are kept in the shell's store for this title */
const DISK = 'disk';

export function isharView(ctx: ViewContext): ViewSurface {
  ctx.canvas.width = 320;
  ctx.canvas.height = 200;
  const g = ctx.canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  const image = g.createImageData(320, 200);
  const send = (c: Cmd) => ctx.command(c);
  const queue = new SoundQueue();
  const stream = ctx.audio?.stream(queue, { tag: 'ishar', leadMs: 80, chunk: 1024 });
  let buttons = 0, shift = 0, written = 0, view: View | null = null;
  /** characters sent down, by physical key, so that the release matches whatever the layout says then */
  const held = new Map<string, number>();
  const releaseAll = () => {
    for (const code of held.values()) send({ t: 'key', code, down: false });
    held.clear();
    if (shift) send({ t: 'shift', bits: (shift = 0) });
  };
  window.addEventListener('blur', releaseAll);
  const stored = ctx.store?.get(DISK);
  if (stored) send({ t: 'disk', files: JSON.parse(stored) as [string, string][] });
  return {
    render(v) {
      view = v as View;
      image.data.set(view.rgba());
      g.putImageData(image, 0, 0);
      if (stream) queue.push(view.sound());
      if (view.disk !== written) {
        written = view.disk;
        try { ctx.store?.set(DISK, JSON.stringify(view.files())); } catch { ctx.setStatus('the browser has no room left to keep the game\'s files'); }
      }
      if (view.halted) ctx.setStatus(`the script VM stopped: ${view.halted}`);
    },
    pointer(e: SurfacePointer) {
      const bit = e.button === 'right' ? 2 : 1;
      if (e.type === 'down') buttons |= bit;
      else if (e.type === 'up') buttons &= ~bit;
      send({ t: 'mouse', x: e.x, y: e.y, buttons });
    },
    key(e: SurfaceKey) {
      const mod = SHIFT[e.code];
      if (mod !== undefined) {
        shift = e.type === 'down' ? shift | mod : shift & ~mod;
        send({ t: 'shift', bits: shift });
        return false;
      }
      if (e.type === 'up') {
        const code = held.get(e.code);
        if (code === undefined) return false;
        held.delete(e.code);
        send({ t: 'key', code, down: false });
        return true;
      }
      if (e.ctrl || e.meta || e.alt) return false;
      const raw = RAW[e.code];
      // printable keys give the character the user's own layout typed (the original's table is a French one)
      const typed = raw === undefined && e.key?.length === 1 ? e.key.charCodeAt(0) : 0;
      const code = raw !== undefined ? view?.key(raw) ?? 0 : typed >= 0x20 && typed < 0x7f ? typed : 0;
      if (!code) return false;
      if (!e.repeat) {
        held.set(e.code, code);
        send({ t: 'key', code, down: true });
      }
      return true;
    },
    dispose() {
      stream?.stop();
      window.removeEventListener('blur', releaseAll);
    },
  };
}
