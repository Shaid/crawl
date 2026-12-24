/**
 * The walker's debug views beside the picture (mini map, the strip that fills as you walk) show more than the games do, so they follow the title's assist switch
 * (docs/remake-game-view-plan.md phase 2): shown with assist on or with `?debug=1`, else not there at all. The switch is the title store's `assist` (`remake-ui/kit/assist.ts`
 * writes it), read as it is now, so a change in a title's own screen takes effect at once.
 */
interface Store { get(key: string): string | null; set(key: string, value: string): void }
const here = () => globalThis.location?.search ?? '';

/** `?assist=0|1` is kept when the game starts, also for a title that has no assist switch of its own */
export function keepAssistQuery(store: Store, search = here()) {
  const q = new URLSearchParams(search).get('assist');
  if (q === '1' || q === '0') store.set('assist', q === '1' ? 'on' : 'off');
}
export const debugViewsOn = (store: Pick<Store, 'get'> | undefined, search = here()): boolean => new URLSearchParams(search).get('debug') === '1' || store?.get('assist') === 'on';
/** nothing visible in the panel: its label goes too */
export const panelEmpty = (side: { children: ArrayLike<unknown> }): boolean => !Array.from(side.children).some(c => (c as HTMLElement).style.display !== 'none');
