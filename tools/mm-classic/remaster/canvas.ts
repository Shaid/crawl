/**
 * The remaster's browser back end: draws a `Scene` on a 2D canvas. Text uses a monospaced system font stack (no network font: the remake fetches nothing from
 * third parties); its cell width matches `charW`, so the composer's layout holds. Pictures (`image` ops) are resolved by name and scaled without smoothing.
 */
import { ICONS } from './icons';
import type { Scene } from './scene';

export const FONT_STACK = 'ui-monospace, "DejaVu Sans Mono", "Cascadia Mono", Menlo, Consolas, monospace';

export function drawScene(g: CanvasRenderingContext2D, scene: Scene, images: (src: string) => CanvasImageSource | null) {
  g.save();
  g.textBaseline = 'top';
  for (const op of scene.ops) {
    if (op.op === 'rect') {
      if (op.fill) { g.fillStyle = op.fill; g.fillRect(op.x, op.y, op.w, op.h); }
      if (op.stroke) { const lw = op.lw ?? 1; g.strokeStyle = op.stroke; g.lineWidth = lw; g.strokeRect(op.x + lw / 2, op.y + lw / 2, op.w - lw, op.h - lw); }
    } else if (op.op === 'text') {
      g.font = `${op.bold ? 'bold ' : ''}${op.size}px ${FONT_STACK}`;
      g.fillStyle = op.color; g.textAlign = op.align ?? 'left';
      g.fillText(op.text, op.x, op.y + 1);
    } else if (op.op === 'icon') {
      const s = op.size / 16;
      g.fillStyle = op.color; g.strokeStyle = op.color; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const sh of ICONS[op.id] ?? []) {
        g.beginPath();
        if (sh.k === 'circle') { g.arc(op.x + sh.x * s, op.y + sh.y * s, sh.r * s, 0, Math.PI * 2); if (sh.fill) g.fill(); else { g.lineWidth = Math.max(1, (sh.w ?? 1.4) * s); g.stroke(); } continue; }
        for (let i = 0; i < sh.p.length; i += 2) { const x = op.x + sh.p[i] * s, y = op.y + sh.p[i + 1] * s; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        if (sh.k === 'poly') { g.closePath(); g.fill(); } else { g.lineWidth = Math.max(1, sh.w * s); g.stroke(); }
      }
    } else {
      const img = images(op.src);
      if (!img) continue;
      g.imageSmoothingEnabled = false;
      g.drawImage(img, op.sx, op.sy, op.sw, op.sh, op.dx, op.dy, op.dw, op.dh);
    }
  }
  g.restore();
}
