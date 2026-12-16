// Builds animation frames for a drawn eye on a dark background:
// the iris can slide sideways and the upper lid can close.
// Works on the cropped grayscale bitmap; frames are mosaicked later.
import sharp from 'sharp';

export async function loadGray(file, crop) {
  let img = sharp(file);
  if (crop) {
    const [left, top, width, height] = crop;
    img = img.extract({ left, top, width, height });
  }
  const { data, info } = await img.greyscale().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  const bytesPer = data.length / (n * info.channels);
  const px = new Uint8Array(n);
  for (let i = 0; i < n; i++)
    px[i] = bytesPer === 2 ? data.readUInt16LE(i * info.channels * 2) >> 8 : data[i * info.channels];
  return { w: info.width, h: info.height, px };
}

// Convex hull (monotone chain) of bright pixels -> filled mask.
function hullMask({ w, h, px }) {
  const pts = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[y * w + x] > 40) pts.push([x, y]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  const poly = lower.slice(0, -1).concat(upper.slice(0, -1));
  const mask = new Uint8Array(w * h);
  const top = new Float64Array(w).fill(Infinity), bottom = new Float64Array(w).fill(-Infinity);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let inside = true;
      for (let i = 0; i < poly.length && inside; i++) if (cross(poly[i], poly[(i + 1) % poly.length], [x, y]) < 0) inside = false;
      if (inside) {
        mask[y * w + x] = 1;
        top[x] = Math.min(top[x], y);
        bottom[x] = Math.max(bottom[x], y);
      }
    }
  return { mask, top, bottom };
}

// eye = { iris: [cx, cy, r], glint: [dx, dy, r] } in crop pixels.
export function eyeFrames(src, eye) {
  const { w, h, px } = src;
  const { mask, top, bottom } = hullMask(src);
  const [icx, icy, ir] = eye.iris;
  const [gdx, gdy, gr] = eye.glint;
  const inDisk = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;

  // look: iris shift in px (0 = as drawn). lid: 0 open .. 1 closed.
  return function frame(look, lid) {
    const out = new Uint8Array(px);
    if (look) {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!mask[i]) continue;
          if (inDisk(x, y, icx, icy, ir + 1)) out[i] = 255;
          if (inDisk(x, y, icx + look, icy, ir)) out[i] = 0;
          if (inDisk(x, y, icx + look + gdx, icy + gdy, gr)) out[i] = 255;
        }
    }
    if (lid) {
      for (let x = 0; x < w; x++) {
        if (top[x] === Infinity) continue;
        const edge = top[x] + lid * (bottom[x] - top[x]);
        for (let y = 0; y < h; y++) {
          const i = y * w + x;
          if (!mask[i]) continue;
          if (y < edge) out[i] = 0;
        }
        // The lid's edge stays visible as a line, so a closed eye reads as a closed eye.
        const t = 5;
        for (let y = Math.floor(edge - t / 2); y <= Math.ceil(edge + t / 2); y++)
          if (y >= 0 && y < h && mask[y * w + x] && bottom[x] - top[x] > 6) out[y * w + x] = 255;
      }
    }
    return out;
  };
}

// Mosaic levels (0..5) for a grayscale frame.
export async function mosaicLevels(buf, w, h, n) {
  const { data, info } = await sharp(Buffer.from(buf), { raw: { width: w, height: h, channels: 1 } })
    .resize(n, n, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return Array.from({ length: n * n }, (_, i) => {
    const l = data[i * info.channels] / 255;
    return l < 0.08 ? 0 : l < 0.25 ? 1 : l < 0.45 ? 2 : l < 0.65 ? 3 : l < 0.85 ? 4 : 5;
  });
}
