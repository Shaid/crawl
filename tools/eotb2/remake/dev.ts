/** Stand-alone page for the EOB2 engine until it is registered in the shell (index.html beside this file). */
import { describeEvent, eotb2Entry, EOTB2_KEYMAP } from './shell-entry';
import type { Eotb2Event, Eotb2State, Eotb2World } from './engine';

async function main() {
  const canvas = document.querySelector('canvas')!, hud = document.querySelector('#hud')!, log = document.querySelector('#log')!;
  const file = async (n: string) => new Uint8Array(await (await fetch(`/data/eotb2/dosvga/${n}`)).arrayBuffer());
  const files = new Map(await Promise.all(['START.EXE', 'ITEM.DAT', 'ITEMTYPE.DAT', 'TEXT.DAT', 'EOBDATA0.SAV'].map(async n => [n, await file(n)] as const)));
  const engine = await eotb2Entry.bind!({ json: async <T>(p: string) => (await (await fetch(`${eotb2Entry.assetBase}/${p}`)).json()) as T });
  const world = await engine.load({ has: n => files.has(n), read: n => files.get(n), size: n => files.get(n)?.length ?? 0 }, 'dosvga') as Eotb2World;
  const q = new URLSearchParams(location.search);
  const num = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
  const state = engine.newGame(world, 1, { level: num('level'), block: num('block'), dir: num('dir'), party: 'ready' }) as Eotb2State;
  const cmds: unknown[] = [];
  const surface = await eotb2Entry.hints.viewFactory!({ canvas, side: document.querySelector('#side')!, assetBase: eotb2Entry.assetBase!, state: () => state, command: c => cmds.push(c), setStatus: t => { hud.textContent = t; } });
  addEventListener('keydown', e => { const b = EOTB2_KEYMAP[e.code]; if (b) { cmds.push(b.cmd); e.preventDefault(); } });
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect();
    surface.pointer?.({ type: 'down', x: (e.clientX - r.left) * 320 / r.width, y: (e.clientY - r.top) * 200 / r.height, button: 'left', shift: false, ctrl: false, alt: false, meta: false });
  });
  setInterval(() => {
    const events = engine.step(state, cmds.splice(0, 1)) as Eotb2Event[];
    for (const e of events) if (describeEvent(e) !== null) log.textContent = `${describeEvent(e)}\n${log.textContent ?? ''}`;
    const view = engine.view(state);
    surface.render(view, { dtMs: 55, ticks: 1, events });
    hud.textContent = eotb2Entry.hints.hud!(view).join(' | ');
  }, 55);
  (window as unknown as { __eotb2: unknown }).__eotb2 = { state, view: () => engine.view(state) };
}
void main();
