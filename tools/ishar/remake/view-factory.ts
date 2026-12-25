/** The in-shell view: the VM's picture on the shell's canvas, the pointer and keys handed to the game. */
import type { SurfaceKey, SurfacePointer, ViewContext, ViewSurface } from '../../remake/registry.ts';
import type { Cmd, View } from './engine.ts';

const KEYS: Record<string, number> = { Enter: 13, NumpadEnter: 13, Backspace: 8, Escape: 27, Space: 32 };

export function isharView(ctx: ViewContext): ViewSurface {
  ctx.canvas.width = 320;
  ctx.canvas.height = 200;
  const g = ctx.canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  const image = g.createImageData(320, 200);
  let buttons = 0;
  return {
    render(view) {
      const v = view as View;
      image.data.set(v.rgba());
      g.putImageData(image, 0, 0);
      if (v.halted) ctx.setStatus(`the script VM stopped: ${v.halted}`);
    },
    pointer(e: SurfacePointer) {
      const bit = e.button === 'right' ? 2 : 1;
      if (e.type === 'down') buttons |= bit;
      else if (e.type === 'up') buttons &= ~bit;
      ctx.command({ t: 'mouse', x: e.x, y: e.y, buttons } satisfies Cmd);
    },
    key(e: SurfaceKey) {
      if (e.type !== 'down' || e.repeat || e.ctrl || e.meta || e.alt) return false;
      const code = KEYS[e.code] ?? (e.key?.length === 1 ? e.key.charCodeAt(0) : 0);
      if (!code || code > 0x7e) return false;
      ctx.command({ t: 'key', code } satisfies Cmd);
      return true;
    },
    dispose() {},
  };
}
