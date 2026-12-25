/** Stand-alone page for the EOB1 engine until it is registered in the shell (index.html beside this file). */
import { eotb1Entry, EOTB_KEYMAP, describeEvent } from './shell-entry';
import type { EotbEvent, EotbState } from './engine';

const bytes = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer());

async function main() {
  const canvas = document.querySelector('canvas')!, hud = document.querySelector('#hud')!, log = document.querySelector('#log')!;
  const map = new Map<string, Uint8Array>();
  for (const n of ['EOB.EXE', 'EOBDATA3.PAK', 'EOBDATA6.PAK']) map.set(n, await bytes(`/data/eotb/dosvga/${n}`));
  const engine = await eotb1Entry.bind!({ json: async <T>(p: string) => (await (await fetch(`${eotb1Entry.assetBase}/${p}`)).json()) as T });
  const world = await engine.load({ has: n => map.has(n), read: n => map.get(n), size: n => map.get(n)?.length }, 'dosvga');
  const q = new URLSearchParams(location.search);
  const num = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
  const state = engine.newGame(world, 1, { level: num('level'), block: num('block'), dir: num('dir') }) as EotbState;
  const cmds: unknown[] = [];
  const surface = await eotb1Entry.hints.viewFactory!({ canvas, side: document.querySelector('#side')!, assetBase: eotb1Entry.assetBase!, state: () => state, command: c => cmds.push(c), setStatus: t => { hud.textContent = t; } });
  addEventListener('keydown', e => { const b = EOTB_KEYMAP[e.code]; if (b) { cmds.push(b.cmd); e.preventDefault(); } });
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect();
    surface.pointer?.({ type: 'down', x: (e.clientX - r.left) * 320 / r.width, y: (e.clientY - r.top) * 200 / r.height, button: 'left', shift: false, ctrl: false, alt: false, meta: false });
  });
  setInterval(() => {
    const events = engine.step(state, cmds.splice(0, 1)) as EotbEvent[];
    for (const e of events) { const t = describeEvent(e); if (t) log.textContent = `${t}\n${log.textContent ?? ''}`; }
    const view = engine.view(state);
    surface.render(view, { dtMs: 55, ticks: 1, events });
    hud.textContent = eotb1Entry.hints.hud!(view).join(' | ');
  }, 55);
  (window as unknown as { __eotb: unknown }).__eotb = { state, view: () => engine.view(state) };
}
void main();
