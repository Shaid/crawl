/** Stand-alone page for the engine until it is registered in the shell (index.html beside this file). */
import { describeEvent, lolEntry, LOL_KEYMAP } from './shell-entry';
import type { LolEvent, LolState, LolWorld } from './engine';

async function main() {
  const canvas = document.querySelector('canvas')!, hud = document.querySelector('#hud')!, log = document.querySelector('#log')!;
  const exe = new Uint8Array(await (await fetch('/data/landsoflore/dosvga/MAIN.EXE')).arrayBuffer());
  const engine = await lolEntry.bind!({ json: async <T>(p: string) => (await (await fetch(`${lolEntry.assetBase}/${p}`)).json()) as T });
  const world = await engine.load({ has: () => true, read: n => (n === 'MAIN.EXE' ? exe : undefined), size: () => exe.length }, 'dosvga') as LolWorld;
  const q = new URLSearchParams(location.search);
  const state = engine.newGame(world, 1, { level: Number(q.get('level') ?? 1) }) as LolState;
  const cmds: unknown[] = [];
  const surface = await lolEntry.hints.viewFactory!({ canvas, side: document.querySelector('#side') as HTMLElement, assetBase: lolEntry.assetBase!, state: () => state, command: c => cmds.push(c), setStatus: t => { hud.textContent = t; } });
  addEventListener('keydown', e => { const b = LOL_KEYMAP[e.code]; if (b) { cmds.push(b.cmd); e.preventDefault(); } });
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect();
    surface.pointer?.({ type: 'down', x: (e.clientX - r.left) * 320 / r.width, y: (e.clientY - r.top) * 200 / r.height, button: 'left', shift: false, ctrl: false, alt: false, meta: false });
  });
  setInterval(() => {
    const events = engine.step(state, cmds.splice(0, 1)) as LolEvent[];
    for (const e of events) if (describeEvent(e) !== null) log.textContent = `${describeEvent(e)}\n${log.textContent ?? ''}`;
    const view = engine.view(state);
    surface.render(view, { dtMs: 55, ticks: 1, events });
    hud.textContent = lolEntry.hints.hud!(view).join(' | ');
  }, 55);
}
void main();
