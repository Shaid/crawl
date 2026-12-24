/** MM1's walked map (assist): off = nothing noted, nothing in the picture; on = the same commands and save bytes. The original has no map. Retail-gated; no retail text or data is asserted. */
import { describe, it, expect, vi } from 'vitest';
import { Mm1Engine, type Mm1Cmd, type Mm1State, type Mm1World } from '../../mm1/remake/engine';
import { haveRetail, retailFiles } from '../../mm1/remake/node-files';
import { MAZE0 } from '../../mm1/remake/image';
import { WalkedMap } from '../../remake-ui/assist-map';
import { Mm1Presenter } from './presenter';
import { Mm1Remaster } from './remaster';
import { mm1Record, mm1Walked } from './game-view';

vi.setConfig({ testTimeout: 180000 });
let W: Mm1World | null = null; const world = () => (W ??= Mm1Engine.load(retailFiles(), 'dosega') as Mm1World);
const store = () => { const m = new Map<string, string>(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v), remove: (k: string) => void m.delete(k) }; };
function side(assist: boolean, kv = store(), game = 'g') {
  const st = Mm1Engine.newGame(world(), 7, {}) as Mm1State, pres = new Mm1Presenter(); pres.msPerUnit = 0; const rem = new Mm1Remaster(pres); rem.assist = assist; rem.walked = new WalkedMap(kv, game); const log: Mm1Cmd[] = [];
  const frame = () => { if (rem.assist) mm1Record(st, rem.walked!); return rem.compose(st); };
  const click = (id: string) => { frame(); const r = rem.scene.regions.find(q => q.id === id); if (!r) throw new Error(`no region ${id}`); const x = r.x + r.w / 2, y = r.y + r.h / 2; rem.pointer(st, { type: 'down', x, y, button: 'left' }); return rem.pointer(st, { type: 'up', x, y, button: 'left' }); };
  return { st, rem, log, frame, click, act(id: string) { frame(); const c = pres.apply(st, id); if (c) { log.push(c); Mm1Engine.step(st, [c]); } frame(); } };
}
const save = (s: { st: Mm1State }) => Buffer.from(Mm1Engine.save(s.st)).toString('latin1');
const PATH = ['move.forward', 'turn.left', 'move.forward', 'move.forward', 'turn.right', 'move.forward', 'turn.right', 'move.forward'];

describe.skipIf(!haveRetail())('MM1 walked map', () => {
  it('assist on and off give the same commands and the same save bytes, with the map open while walking', () => {
    const on = side(true), off = side(false); let maps = 0;
    for (const id of PATH) { on.act(id); off.act(id); if (on.st.mode === 'explore' && !on.rem.mapUp) { expect(on.click('ui:walked')).toEqual({ send: [] }); on.frame(); } if (on.rem.scene.regions.some(r => r.id.startsWith('ui:map.'))) maps++; }
    expect(maps).toBeGreaterThan(2); expect(on.rem.walked!.squares(`mm1.${on.st.screen}`).length).toBeGreaterThan(1); expect(on.log).toEqual(off.log); expect(save(on)).toBe(save(off));
  });
  it('with assist off there is no button, no map and nothing noted; the picture is the one without the feature', () => {
    const s = side(false); for (const id of PATH) s.act(id); s.rem.mapUp = true; const a = s.frame(); expect(a.regions.some(r => /walked|^ui:map/.test(r.id))).toBe(false); expect(s.rem.walked!.squares(`mm1.${s.st.screen}`)).toEqual([]); expect(mm1Walked(s.st, s.rem.walked, false)).toBeNull();
    const n = JSON.stringify(a.ops); s.rem.walked = null; expect(JSON.stringify(s.frame().ops)).toBe(n);
  });
  it('the map: labelled assist, 960 x 600, walls as the picture shows them now; Close, right button and the assist button leave it', () => {
    const s = side(true); s.act('turn.left'); s.click('ui:walked'); const c = s.frame(); expect(c.h).toBe(600); expect(c.ops.some(o => o.op === 'text' && o.text === 'Assist')).toBe(true);
    const m = mm1Walked(s.st, s.rem.walked, true)!, at = m.party!, cell = () => mm1Walked(s.st, s.rem.walked, true)!.cells.find(q => q.x === at.x && q.y === at.y)!; expect(m.knowledge).toMatchObject({ source: 'assist-walked', persist: 'none', viewable: false });
    const a = MAZE0 + at.y * 16 + at.x, was = s.st.mem.r8(a); s.st.mem.w8(a, 0b10_01_00_11); expect(cell().edges).toEqual(['door', 'wall', 'open', 'torch']); s.st.mem.w8(a, 0); expect(cell().edges).toEqual(['open', 'open', 'open', 'open']); s.st.mem.w8(a, was);
    s.click('ui:map-close'); expect(s.frame().regions.some(r => r.id === 'ui:walked')).toBe(true); s.click('ui:walked'); s.frame(); s.rem.pointer(s.st, { type: 'down', x: 300, y: 300, button: 'right' }); expect(s.rem.mapUp).toBe(false);
    s.click('ui:walked'); expect(s.click('ui:assist')).toEqual({ send: [], assist: false }); expect(s.frame().regions.some(r => /walked|^ui:map/.test(r.id))).toBe(false);
  });
  it('a reload finds this game\'s squares again; another game has none; a question of the game closes the map', () => {
    const kv = store(), s = side(true, kv, 'g1'); for (const id of PATH) s.act(id); const n = s.rem.walked!.squares(`mm1.${s.st.screen}`); expect(new WalkedMap(kv, 'g1').squares(`mm1.${s.st.screen}`)).toEqual(n); expect(new WalkedMap(kv, 'g2').squares(`mm1.${s.st.screen}`)).toEqual([]);
    const q = side(true); q.click('ui:walked'); q.st.mode = 'event'; expect(mm1Walked(q.st, q.rem.walked, true)).toBeNull(); q.rem.mapShown(q.st); expect(q.rem.mapShown(q.st)).toBeNull();
  });
});
