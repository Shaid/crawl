/**
 * The presentation choices both MM titles share (docs/mm-classic-ui-design.md principle 1: original is the default): the remaster is chosen with
 * `?mmui=remaster` / `?mmui=original` on the page and kept in the title's own store (`mmui`); the remaster's switch (F9 or its button) writes the store too.
 * The step / turn animations: `?tweens=0|1` (kept), else the store's `mmtween` ('off' = off); on by default.
 * Assist (remaster only, docs/remake-ui-design.md phase 0): information the original game's screens hide (monster HP, base stats, class restrictions, spell data ...)
 * is shown only with it on: `?assist=0|1` (kept), else the store's `assist` ('on' = on); off by default.
 * Text size: `ViewContext.textScale` (the shell's setting).
 * Dim darkness (remaster only, a deliberate non-canonical, view-only option): `?mmdark=0|1` (kept), else the store's `mmdark` ('on' = on); off by default.
 */
import type { ViewContext } from '../../remake/registry';

export function wantsRemaster(ctx: Pick<ViewContext, 'store'>, search = typeof location !== 'undefined' ? location.search : ''): boolean {
  const q = new URLSearchParams(search).get('mmui');
  if (q === 'remaster' || q === 'original') { ctx.store?.set('mmui', q); return q === 'remaster'; }
  return ctx.store?.get('mmui') === 'remaster';
}

export function wantsTweens(ctx: Pick<ViewContext, 'store'>, search = typeof location !== 'undefined' ? location.search : ''): boolean {
  const q = new URLSearchParams(search).get('tweens');
  if (q === '0' || q === '1') { ctx.store?.set('mmtween', q === '1' ? 'on' : 'off'); return q === '1'; }
  return ctx.store?.get('mmtween') !== 'off';
}

/** the remaster's 'dim darkness' (non-canonical, view only; docs/mm-classic-ui-design.md): a dark square shows the lit view at about 5% under the darkness word
 * instead of the game's black window. Off by default; never applies to the original screen */
export function wantsDimDark(ctx: Pick<ViewContext, 'store'>, search = typeof location !== 'undefined' ? location.search : ''): boolean {
  const q = new URLSearchParams(search).get('mmdark');
  if (q === '0' || q === '1') { ctx.store?.set('mmdark', q === '1' ? 'on' : 'off'); return q === '1'; }
  return ctx.store?.get('mmdark') === 'on';
}

/** the remaster's 'assist' switch, one per title: show what the original hides (view only; never changes a command or a save byte). Off by default */
export function wantsAssist(ctx: Pick<ViewContext, 'store'>, search = typeof location !== 'undefined' ? location.search : ''): boolean {
  const q = new URLSearchParams(search).get('assist');
  if (q === '0' || q === '1') { ctx.store?.set('assist', q === '1' ? 'on' : 'off'); return q === '1'; }
  return ctx.store?.get('assist') === 'on';
}
