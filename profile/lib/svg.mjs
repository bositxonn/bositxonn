import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import subsetFont from 'subset-font';

const require = createRequire(import.meta.url);

export const P = {
  bg: '#0b120e',
  border: '#1c2e23',
  panel: '#0f1a14',
  panelBorder: '#1a2b21',
  text: '#e6efe9',
  muted: '#8ea698',
  faint: '#5a7064',
  off: '#14231b',
  g1: '#0e4429',
  g2: '#006d32',
  g3: '#26a641',
  g4: '#39d353',
  hot: '#6cf58d',
};

export const CHAR = 0.6; // JetBrains Mono advance width, in em

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const r2 = (n) => Math.round(n * 100) / 100;

export const hash = (s) => createHash('sha1').update(s).digest('hex');

// Deterministic 0..1 pseudo-random from an integer seed.
export const rand = (seed) => {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export const fmt = (n) => n.toLocaleString('en-US');

export function truncate(s, maxChars) {
  return s.length <= maxChars ? s : s.slice(0, Math.max(0, maxChars - 1)).trimEnd() + '…';
}

export function wrap(s, maxChars, maxLines) {
  const words = s.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (next.length <= maxChars) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = truncate(kept[maxLines - 1] + ' ' + lines[maxLines], maxChars);
    return kept;
  }
  return lines;
}

const fontFiles = {
  400: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'),
  700: require.resolve('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'),
};
const fontCache = {};
async function fontFace(weight, chars) {
  fontCache[weight] ??= await readFile(fontFiles[weight]);
  const sub = await subsetFont(fontCache[weight], chars, { targetFormat: 'woff2' });
  return `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
}

export class Card {
  constructor(w, h, label) {
    this.w = w;
    this.h = h;
    this.label = label;
    this.parts = [];
    this.css = [];
    this.motion = [];
    this.chars = { 400: new Set(), 700: new Set() };
  }

  add(svg) {
    this.parts.push(svg);
    return this;
  }

  // Static styles.
  style(css) {
    this.css.push(css);
    return this;
  }

  // Animation styles: only applied when the viewer has not asked for reduced motion.
  anim(css) {
    this.motion.push(css);
    return this;
  }

  text(x, y, s, { size = 13, weight = 400, fill = P.text, anchor, cls, attrs = '' } = {}) {
    for (const c of String(s)) this.chars[weight].add(c);
    const a = anchor ? ` text-anchor="${anchor}"` : '';
    const c = cls ? ` class="${cls}"` : '';
    return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${a}${c}${attrs ? ' ' + attrs : ''}>${esc(s)}</text>`;
  }

  // Small "■ title" header used by most cards.
  heading(title) {
    return (
      `<rect x="24" y="22" width="8" height="8" rx="1.5" fill="${P.g4}"/>` +
      this.text(40, 30.5, title, { size: 12.5, fill: P.muted })
    );
  }

  async render() {
    const faces = [];
    for (const w of [400, 700]) {
      if (this.chars[w].size) faces.push(await fontFace(w, [...this.chars[w]].join('') + ' '));
    }
    const motion = this.motion.length
      ? `@media (prefers-reduced-motion:no-preference){${this.motion.join('')}}`
      : '';
    const css =
      faces.join('') +
      `text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}` +
      this.css.join('') +
      motion;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(this.label)}">` +
      `<title>${esc(this.label)}</title><style>${css}</style>` +
      `<rect x="0.5" y="0.5" width="${this.w - 1}" height="${this.h - 1}" rx="10" fill="${P.bg}" stroke="${P.border}"/>` +
      this.parts.join('') +
      `</svg>`
    );
  }
}
