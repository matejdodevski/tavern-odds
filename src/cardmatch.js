// Recognises the cards Hearthstone offers in an Arena draft from what is on screen. Hearthstone's logs name each
// card you pick but never the three on offer, and this app does not read the game's memory, so the overlay sends
// the pixels where each card's portrait sits and they are compared with the official card renders.
//
// A card's portrait is reduced to a small grid of average colours. Each render gives one such grid; each screen
// capture is searched for the shift and size that fits best, so a capture box a little off the card still works.

/** The part of a card render compared, in the coordinates of a 256-pixel-wide render: the middle of the art. */
export const PORTRAIT = { x: 80, y: 50, width: 96, height: 120 };
export const GRID = { cols: 12, rows: 15 };

/**
 * Below this correlation nothing is named, and the winner must also beat the runner-up by MARGIN. On Arena
 * Tracker's two draft screenshots the right card scored 0.97 to 0.99 against 377 others, the runner-up at most
 * 0.57, and patches of the screen with no card on them at most 0.67.
 */
export const MIN_SCORE = 0.8;
export const MARGIN = 0.12;
/**
 * Golden cards show the same art tinted and animated, and score lower: a golden Evasive Wyrm on the user's screen
 * scored 0.70, with the next card at 0.48. A winner that far ahead is named too. No patch of screen without a card
 * has come within 0.13 of its runner-up.
 */
export const LOOSE_SCORE = 0.6;
export const LOOSE_MARGIN = 0.18;

/** Averages a rectangle of an RGBA image into a grid of colours, scaled to zero mean and unit length. */
export function gridSignature(image, rect, grid = GRID) {
  const { width, data } = image;
  const out = new Float32Array(grid.cols * grid.rows * 3);
  const cellW = rect.width / grid.cols;
  const cellH = rect.height / grid.rows;
  for (let gy = 0; gy < grid.rows; gy++) {
    const y0 = Math.max(0, Math.floor(rect.y + gy * cellH));
    const y1 = Math.min(image.height, Math.max(y0 + 1, Math.floor(rect.y + (gy + 1) * cellH)));
    for (let gx = 0; gx < grid.cols; gx++) {
      const x0 = Math.max(0, Math.floor(rect.x + gx * cellW));
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor(rect.x + (gx + 1) * cellW)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * width + x) * 4;
          r += data[o];
          g += data[o + 1];
          b += data[o + 2];
          n++;
        }
      }
      const i = (gy * grid.cols + gx) * 3;
      out[i] = n ? r / n : 0;
      out[i + 1] = n ? g / n : 0;
      out[i + 2] = n ? b / n : 0;
    }
  }
  return normalise(out);
}

/** Zero mean and unit length per colour channel, so a darker or washed-out screen still correlates with the render. */
function normalise(values) {
  for (let channel = 0; channel < 3; channel++) {
    let mean = 0;
    let count = 0;
    for (let i = channel; i < values.length; i += 3) {
      mean += values[i];
      count++;
    }
    mean /= count;
    let length = 0;
    for (let i = channel; i < values.length; i += 3) {
      values[i] -= mean;
      length += values[i] * values[i];
    }
    length = Math.sqrt(length) || 1;
    for (let i = channel; i < values.length; i += 3) values[i] /= length * Math.sqrt(3);
  }
  return values;
}

/** Correlation between two signatures, from -1 to 1. */
export function similarity(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * The art inside a hero card's arch, which is also how the Arena hero choice shows it. Measured by aligning
 * three hero renders on a 1920x1080 screenshot of the hero choice.
 */
export const HERO_PORTRAIT = { x: 92, y: 78, width: 76, height: 110 };

/** The signature of a card render of any width. */
export function renderSignature(image, region = PORTRAIT) {
  const scale = image.width / 256;
  return gridSignature(image, {
    x: region.x * scale,
    y: region.y * scale,
    width: region.width * scale,
    height: region.height * scale,
  });
}

/**
 * Every placement of the portrait box worth trying inside a capture. `expected` is where the portrait should be,
 * in capture pixels; the search covers `shift` of its size either way and sizes from `scales`.
 */
export function placements(expected, { shift = 0.12, steps = 4, scales = [0.94, 1, 1.06] } = {}) {
  const out = [];
  for (const scale of scales) {
    const width = expected.width * scale;
    const height = expected.height * scale;
    const cx = expected.x + expected.width / 2;
    const cy = expected.y + expected.height / 2;
    for (let sy = -steps; sy <= steps; sy++) {
      for (let sx = -steps; sx <= steps; sx++) {
        out.push({
          x: cx - width / 2 + (sx / steps) * shift * expected.width,
          y: cy - height / 2 + (sy / steps) * shift * expected.height,
          width,
          height,
          scale,
          sx,
          sy,
        });
      }
    }
  }
  return out;
}

function bestPlacement(signature, tries) {
  let score = -Infinity;
  let where = null;
  for (const attempt of tries) {
    const s = similarity(signature, attempt.signature);
    if (s > score) {
      score = s;
      where = attempt.place;
    }
  }
  return { score, where };
}

/**
 * Names the card in one capture. Every candidate is tried on a coarse grid of placements, then the few best are
 * tried again on a fine grid around where each fitted. Returns the best candidate, how sure it is, and where the
 * portrait was found, which tells how far off the capture box was.
 * @param {{ width: number, height: number, data: Uint8Array }} capture RGBA pixels around one card's portrait
 * @param {{ x: number, y: number, width: number, height: number }} expected where the portrait should be in it
 * @param {Map<string, Float32Array>} candidates card id to render signature
 */
export function identify(capture, expected, candidates, { shift = 0.2, steps = 3, scales = [0.94, 1, 1.06], shortlist = 8, group = id => id } = {}) {
  const coarse = placements(expected, { shift, steps, scales }).map(place => ({ place, signature: gridSignature(capture, place) }));
  const scored = [];
  for (const [id, signature] of candidates) scored.push({ id, signature, ...bestPlacement(signature, coarse) });
  scored.sort((a, b) => b.score - a.score);

  const stepX = (shift / steps) * expected.width;
  const stepY = (shift / steps) * expected.height;
  const fineCache = new Map();
  for (const entry of scored.slice(0, shortlist)) {
    const around = entry.where;
    const tries = [];
    for (const scale of [0.97, 1, 1.03]) {
      for (const fy of [-0.5, -0.25, 0, 0.25, 0.5]) {
        for (const fx of [-0.5, -0.25, 0, 0.25, 0.5]) {
          const width = around.width * scale;
          const height = around.height * scale;
          const place = {
            x: around.x + (around.width - width) / 2 + fx * stepX,
            y: around.y + (around.height - height) / 2 + fy * stepY,
            width,
            height,
          };
          const key = `${place.x.toFixed(1)},${place.y.toFixed(1)},${width.toFixed(1)}`;
          if (!fineCache.has(key)) fineCache.set(key, { place, signature: gridSignature(capture, place) });
          tries.push(fineCache.get(key));
        }
      }
    }
    const fine = bestPlacement(entry.signature, tries);
    if (fine.score > entry.score) Object.assign(entry, fine);
  }
  scored.sort((a, b) => b.score - a.score);

  const [first] = scored;
  if (!first) return { id: null, best: null, score: 0, margin: 0, ranked: [] };
  // Lookalikes that mean the same thing, such as two skins of one class, are no reason for doubt.
  const second = scored.find(entry => group(entry.id) !== group(first.id));
  const margin = first.score - (second?.score ?? 0);
  const sure = (first.score >= MIN_SCORE && margin >= MARGIN) || (first.score >= LOOSE_SCORE && margin >= LOOSE_MARGIN);
  const ranked = scored.slice(0, 5).map(({ id, score }) => ({ id, score }));
  return { id: sure ? first.id : null, best: first.id, score: first.score, margin, where: first.where, ranked };
}
