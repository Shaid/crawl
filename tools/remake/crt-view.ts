/**
 * The display simulation's DOM half (logic and tests: display.ts): the shell's 2D picture canvas stays the surface every title draws into; while a profile is on, it is
 * hidden and this module shows a WebGL2 canvas from `@seer-project/retro-display` in its place, fed each frame through an upscale canvas (`upscalePlan`). With no
 * WebGL2 (or a renderer that throws) it reports why and the plain canvas stays. View only: nothing here reads or writes game state.
 */
import { createRetroDisplayRenderer, type RetroDisplayRenderer } from '@seer-project/retro-display';
import { rendererOptions, upscalePlan, gameLines, type DisplayChoice } from './display';

export class CrtPresenter {
  /** why the simulation is unavailable (no WebGL2, shader error); null = fine or never tried */
  error: string | null = null;
  private renderer: RetroDisplayRenderer | null = null;
  private readonly up: HTMLCanvasElement;
  private choice: DisplayChoice = { profile: 'none', knobs: {} };
  private readonly src: HTMLCanvasElement;
  private readonly create: typeof createRetroDisplayRenderer;
  constructor(src: HTMLCanvasElement, create: typeof createRetroDisplayRenderer = createRetroDisplayRenderer) {
    this.src = src; this.create = create;
    this.up = src.ownerDocument.createElement('canvas');
  }
  /** the canvas on the page now: the simulation's output while a profile is on and it works, else the source canvas */
  get shown(): HTMLCanvasElement { return this.active ? this.renderer!.canvas : this.src; }
  get active(): boolean { return this.choice.profile !== 'none' && this.renderer !== null && this.error === null; }
  get curvature(): number { return this.active ? (this.choice.knobs.curvature ?? 0) : 0; }

  set(c: DisplayChoice) {
    this.choice = c;
    const o = rendererOptions(c);
    if (!o) return;
    if (this.error) return;
    try {
      if (!this.renderer) { this.renderer = this.create(o); this.renderer.canvas.className = this.src.className; }
      this.renderer.setOptions(o);
    } catch (e) { this.error = (e as Error).message ?? String(e); this.renderer = null; }
  }

  /** draw the current source picture through the shader at the displayed CSS size; call after the view rendered and on resize (no-op while off) */
  render(cssW: number, cssH: number, dpr: number) {
    if (!this.active) return;
    const s = this.src, r = this.renderer!;
    if (!s.width || !s.height) return;
    const p = upscalePlan(s.width, s.height, gameLines(s.width, s.height), cssW, cssH, dpr);
    if (this.up.width !== p.upW) this.up.width = p.upW;
    if (this.up.height !== p.upH) this.up.height = p.upH;
    const g = this.up.getContext('2d');
    if (!g) return;
    g.imageSmoothingEnabled = p.smoothRows;
    if (p.smoothRows) g.imageSmoothingQuality = 'high';
    g.clearRect(0, 0, p.upW, p.upH);
    g.drawImage(s, 0, 0, p.upW, p.upH);
    try { r.render(this.up); } catch (e) { this.error = (e as Error).message ?? String(e); return; }
    r.canvas.style.width = `${cssW}px`; r.canvas.style.height = `${cssH}px`;
    r.canvas.style.imageRendering = p.pixelated ? 'pixelated' : 'auto';
  }

  dispose() { try { this.renderer?.dispose(); } catch { /* ignore */ } this.renderer = null; }
}
