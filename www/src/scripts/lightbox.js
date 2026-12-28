// lightbox.js — click-to-enlarge modal for gallery sprites/images (see
// Lightbox.astro's docblock for the full contract). Uses event delegation on
// `document`, so it works for elements added, shown, or hidden after
// initLightbox() runs (e.g. a SpriteGallery search filter toggling `hidden`)
// -- no per-gallery re-init needed. Any element anywhere on the page with a
// `data-lightbox` attribute becomes a trigger.
//
// `<img data-lightbox>` triggers can also be reached with Tab and opened with Enter or Space; focus goes back on close.
//
// Two kinds of trigger are auto-detected:
// - `<img data-lightbox>` -- enlarges that image's own `src`, or `data-lightbox-src` if set (a larger copy).
// - Any other element with `data-lightbox` and an inline CSS
//   `background-image`/`background-position`/`background-size` (the pattern
//   SpriteGallery uses to crop one frame from a shared atlas) -- enlarges
//   that exact crop, scaled up, rather than the whole underlying atlas.
// Optional `data-lightbox-label` (or a plain `aria-label`) sets a caption.
// Optional `data-lightbox-backdrop` (a CSS colour) is painted behind an <img> trigger's enlarged copy, for transparent images.

const MAX_SCALE = 8;
// The enlarged copy always fits inside these fractions of the overlay, so a picture larger than the screen is shrunk (scale below 1).
const MAX_WIDTH_FRACTION = 0.85;
const MAX_HEIGHT_FRACTION = 0.75;

function parsePair(value) {
	const [a, b] = (value || '0px 0px').split(' ').map((v) => parseFloat(v) || 0);
	return [a, b];
}

function computeScale(w, h, overlay) {
	const maxW = overlay.clientWidth * MAX_WIDTH_FRACTION;
	const maxH = overlay.clientHeight * MAX_HEIGHT_FRACTION;
	return Math.min(MAX_SCALE, maxW / w, maxH / h);
}

// Hard pixels suit an enlarged sprite; a shrunk render needs the browser's smoothing.
function setSmoothing(el, scale) {
	el.style.imageRendering = scale < 1 ? 'auto' : '';
}

function openImageTrigger(trigger, els) {
	els.image.hidden = false;
	els.crop.hidden = true;
	// Optional backing colour behind a transparent image (data-lightbox-backdrop, any CSS colour).
	els.image.style.background = trigger.dataset.lightboxBackdrop || '';
	// Kept invisible until its size is known, so it never flashes at the wrong size.
	els.image.style.visibility = 'hidden';
	els.image.onload = () => {
		fitImage(els);
		els.image.style.visibility = '';
	};
	els.image.src = trigger.dataset.lightboxSrc || trigger.currentSrc || trigger.src;
}

function fitImage({ image, overlay }) {
	const { naturalWidth, naturalHeight } = image;
	if (!naturalWidth || !naturalHeight) return;
	const scale = computeScale(naturalWidth, naturalHeight, overlay);
	image.style.width = `${Math.round(naturalWidth * scale)}px`;
	image.style.height = `${Math.round(naturalHeight * scale)}px`;
	setSmoothing(image, scale);
}

function openBackgroundTrigger(trigger, els) {
	const curW = trigger.offsetWidth || 1;
	const curH = trigger.offsetHeight || 1;
	const scale = computeScale(curW, curH, els.overlay);
	setSmoothing(els.crop, scale);
	const [sizeW, sizeH] = parsePair(trigger.style.backgroundSize);
	const [posX, posY] = parsePair(trigger.style.backgroundPosition);

	els.image.hidden = true;
	els.crop.hidden = false;
	els.crop.style.backgroundImage = trigger.style.backgroundImage;
	els.crop.style.backgroundRepeat = 'no-repeat';
	els.crop.style.width = `${Math.round(curW * scale)}px`;
	els.crop.style.height = `${Math.round(curH * scale)}px`;
	els.crop.style.backgroundSize = `${Math.round(sizeW * scale)}px ${Math.round(sizeH * scale)}px`;
	els.crop.style.backgroundPosition = `${Math.round(posX * scale)}px ${Math.round(posY * scale)}px`;
}

let opener = null;

// Re-fits whatever is open when the window changes size (a phone being turned).
let refit = null;

function open(trigger) {
	const overlay = document.getElementById('lightbox-overlay');
	if (!overlay) return;
	const els = {
		overlay,
		image: overlay.querySelector('.lightbox-image'),
		crop: overlay.querySelector('.lightbox-crop'),
		caption: overlay.querySelector('.lightbox-caption'),
	};
	if (!els.image || !els.crop || !els.caption) return;

	const isImage = trigger.tagName === 'IMG';
	if (!isImage && !trigger.style.backgroundImage) return;

	// Shown first: the fit is measured from the overlay itself.
	overlay.classList.add('lightbox-open');
	if (isImage) openImageTrigger(trigger, els);
	else openBackgroundTrigger(trigger, els);
	opener = trigger;
	overlay.querySelector('.lightbox-close')?.focus();
	refit = isImage ? () => fitImage(els) : () => openBackgroundTrigger(trigger, els);

	els.caption.textContent = trigger.dataset.lightboxLabel ?? trigger.getAttribute('aria-label') ?? '';
}

function close() {
	refit = null;
	document.getElementById('lightbox-overlay')?.classList.remove('lightbox-open');
	opener?.focus();
	opener = null;
}

let delegated = false;

export function initLightbox() {
	const overlay = document.getElementById('lightbox-overlay');
	if (!overlay) return;

	if (!overlay.dataset.lightboxWired) {
		overlay.dataset.lightboxWired = '1';
		// Out of the page content: Starlight's <main> is an isolated stacking context (the fixed header would paint over the
		// overlay whatever its z-index), and its .sl-markdown-content img rule (max-width: 100%) would squash the image.
		document.body.append(overlay);
		overlay.querySelector('.lightbox-close')?.addEventListener('click', close);
		overlay.addEventListener('click', (event) => {
			if (event.target === overlay) close();
		});
	}

	for (const image of document.querySelectorAll('img[data-lightbox]')) {
		image.tabIndex = 0;
		image.setAttribute('role', 'button');
	}

	if (delegated) return;
	delegated = true;
	document.addEventListener('click', (event) => {
		const trigger = event.target.closest('[data-lightbox]');
		if (trigger) open(trigger);
	});
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && refit) close();
		if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('img[data-lightbox]')) {
			event.preventDefault();
			open(event.target);
		}
	});
	window.addEventListener('resize', () => refit?.());
}
