/**
 * The assist switch, one per title (docs/remake-ui-design.md phase 0): information the original game's screens hide is shown only with it on. View only: it never changes a
 * command or a save byte. Off by default; `?assist=0|1` sets and keeps it. The store is the title's own (`ViewContext.store`), taken by shape so the kit knows no shell.
 */
export interface PrefStore { get(key: string): string | null | undefined; set(key: string, value: string): void }
const search_ = () => (typeof location !== 'undefined' ? location.search : '');

/** a kept on/off preference: the page's `?<query>=on|off` value wins and is stored, else the store's, else off */
export function keptSwitch(store: PrefStore | undefined | null, key: string, q: string | null, on: string, off: string): boolean {
  if (q === on || q === off) { store?.set(key, q === on ? 'on' : 'off'); return q === on; }
  return store?.get(key) === 'on';
}
export function wantsAssist(ctx: { store?: PrefStore }, search = search_()): boolean {
  return keptSwitch(ctx.store, 'assist', new URLSearchParams(search).get('assist'), '1', '0');
}
/** the shared screens in place of the title's own (`?ui=enhanced` / `?ui=original`, kept as `enhanced`): off by default */
export function wantsEnhanced(ctx: { store?: PrefStore }, search = search_()): boolean {
  return keptSwitch(ctx.store, 'enhanced', new URLSearchParams(search).get('ui'), 'enhanced', 'original');
}
