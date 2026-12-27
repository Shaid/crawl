/**
 * The shell's view of MM3 without a browser, for tests: a canvas that keeps the last picture, the assets read from
 * `public/`, and keys handled as the shell handles them.
 */
import { readFileSync } from 'node:fs';
import type { ViewContext } from '../../remake/registry';
import type { makeMm3Engine, Mm3State } from '../remake/engine';
import { createMm3View } from '../remake/view-factory';
import { MM3_KEYMAP } from '../remake/shell-entry';

export async function openView(engine: ReturnType<typeof makeMm3Engine>, state: Mm3State, search: string) {
  const g = globalThis as { location?: unknown; fetch: unknown };
  g.location = { search };
  g.fetch = async (url: string) => {
    let text: string;
    try { text = readFileSync(`public${url}`, 'utf8'); } catch { return { ok: false, status: 404 }; }
    return { ok: true, status: 200, json: async () => JSON.parse(text) };
  };
  let picture = new Uint8ClampedArray(320 * 200 * 4);
  const queue: unknown[] = [], status: string[] = [], stored = new Map<string, string>();
  const canvas = { getContext: () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (d: { data: Uint8ClampedArray }) => { picture = d.data.slice(); }, fillText() {}, fillRect() {} }) };
  const surface = await createMm3View({ canvas, assetBase: '/assets/mm3/amiga/engine', state: () => state, command: (c: unknown) => queue.push(c), setStatus: (t: string) => status.push(t),
    store: { get: (k: string) => stored.get(k) ?? null, set: (k: string, v: string) => stored.set(k, v) } } as unknown as ViewContext);
  const step = (events: readonly unknown[] = []) => {
    const cmds = queue.splice(0);
    const got = cmds.length ? engine.step(state, cmds as never) as unknown as { events?: unknown[] } : null;
    surface.render(engine.view(state), { dtMs: 20, ticks: 1, events: got?.events ?? events });
  };
  /** the art loads by itself; wait for it before a test relies on it */
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  await settle();
  return {
    surface, status, stored, queue, step, settle,
    picture: () => picture,
    key(code: string) {
      const e = { type: 'down' as const, code, key: code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code, ctrl: false, alt: false, meta: false, shift: false };
      if (!surface.key?.(e as never)) { const cmd = MM3_KEYMAP[code]?.cmd; if (cmd) queue.push(cmd); }
      step();
    },
  };
}
