/**
 * Checks a `GameView` snapshot: the version, the required fields, and that it is plain JSON (no functions, typed arrays, class instances or undefined holes that would
 * mean a reference into engine memory). Every adapter test runs it; a shared screen host may call `isCompatible` before drawing.
 */
import { GAME_VIEW_VERSION, type GameView } from './model';

export const isCompatible = (v: { version?: unknown; v?: unknown }): boolean => (v.version ?? v.v) === GAME_VIEW_VERSION;

/** every problem found, [] = fine */
export function checkGameView(v: GameView): string[] {
  const out: string[] = [];
  const need = (ok: boolean, what: string) => { if (!ok) out.push(what); };
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
  need(v.v === GAME_VIEW_VERSION, `version ${String(v.v)}, not ${GAME_VIEW_VERSION}`);
  need(typeof v.title === 'string' && v.title !== '', 'title');
  need(num(v.tick), 'tick');
  need(v.clock === 'realtime' || v.clock === 'turn', 'clock');
  need(Array.isArray(v.party?.members), 'party.members');
  (v.party?.members ?? []).forEach((m, i) => {
    const at = `party.members[${i}]`;
    need(num(m.id), `${at}.id`); need(num(m.pos), `${at}.pos`); need(typeof m.name === 'string', `${at}.name`); need(!!m.cls && num(m.cls.id), `${at}.cls`);
    need(num(m.level), `${at}.level`); need(!!m.hp && num(m.hp.cur), `${at}.hp`); need(typeof m.alive === 'boolean', `${at}.alive`);
  });
  need(Array.isArray(v.actions), 'actions');
  const ids = new Set<string>();
  for (const a of v.actions ?? []) {
    need(typeof a.id === 'string' && a.id !== '' && Array.isArray(a.keys) && typeof a.label === 'string', `action ${String(a.id)}`);
    need(!ids.has(a.id), `action ${a.id} listed twice`); ids.add(a.id);
  }
  // every action a section names is listed (a slot or a zone cannot offer what the title would not take)
  const named = (id: string | undefined, where: string) => { if (id !== undefined) need(ids.has(id), `${where} names the unlisted action ${id}`); };
  for (const m of v.party?.members ?? []) {
    for (const id of [m.select, m.activate, m.move, ...(m.badges ?? []).map(b => b.action), ...(m.hands ?? []).flatMap(h => [h.on?.take, h.on?.drop, h.on?.use])]) named(id, `member ${m.id}`);
  }
  const f = v.frame;
  if (f) {
    for (const id of [...Object.values(f.pad?.on ?? {}), ...(f.choices ?? []).map(c => c.action), f.menu?.action, ...(f.list?.tabs ?? []).map(t => t.action), ...(f.list?.rows ?? []).map(r => r.action), f.list?.open?.action, f.notice?.close, f.inventory, ...(f.panel?.rows ?? []).map(r => r.action)]) named(id, 'frame');
    for (const id of f.rows.flat()) need(v.party.members.some(m => m.id === id), `frame.rows names no member ${id}`);
  }
  for (const b of [...(f?.commands ?? []), ...(f?.notice?.keys ?? []), ...(f?.ask?.buttons ?? []), ...(v.sheet?.commands ?? []), ...(v.sheet?.ask?.buttons ?? [])]) named(b.action, `the button ${b.label}`);
  named(f?.inventory, 'frame.inventory'); named(f?.notice?.close, 'frame.notice'); named(v.sheet?.close, 'sheet.close'); named(v.sheet?.text?.close, 'sheet.text');
  for (const r of [...(v.sheet?.choose?.tabs ?? []), ...(v.sheet?.choose?.rows ?? [])]) named(r.action, `the choice ${r.label}`);
  for (const r of v.sheet?.choose?.rows ?? []) { named(r.step?.less, `less ${r.label}`); named(r.step?.more, `more ${r.label}`); }
  for (const c of v.sheet ? [v.sheet.worn, v.sheet.carried] : []) for (const s of c.slots) named(s.on.primary, `${c.id}.${s.id}`);
  for (const c of v.items?.containers ?? []) { named(c.flip, c.id); for (const s of c.slots) for (const k of ['primary', 'secondary', 'take', 'drop'] as const) named(s.on[k], `${c.id}.${s.id}`); }
  named(v.items?.close, 'items.close'); named(v.map?.knowledge.open, 'map.open'); named(v.map?.close, 'map.close');
  for (const z of v.picture?.zones ?? []) named(z.action, 'picture zone');
  plain(v, 'view', out, new Set());
  return out;
}

function plain(x: unknown, at: string, out: string[], open: Set<object>) {
  if (x === null || typeof x === 'string' || typeof x === 'boolean') return;
  if (typeof x === 'number') { if (!Number.isFinite(x)) out.push(`${at} is ${x}`); return; }
  if (typeof x !== 'object') { if (x !== undefined) out.push(`${at} is a ${typeof x}`); return; }   // an absent optional field may be undefined
  if (open.has(x)) { out.push(`${at} is circular`); return; }
  open.add(x);
  if (Array.isArray(x)) x.forEach((y, i) => { if (y === undefined) out.push(`${at}[${i}] is undefined`); plain(y, `${at}[${i}]`, out, open); });
  else if (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) out.push(`${at} is a ${(x as object).constructor?.name ?? 'class instance'}, not plain data`);
  else for (const [k, y] of Object.entries(x)) plain(y, `${at}.${k}`, out, open);
  open.delete(x);
}
