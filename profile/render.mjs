// Renders the profile cards (cards/*.svg), ../README.md and preview.html
// from config.json + data.json. Run fetch.mjs first to refresh data.json.
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as icons from 'simple-icons';
import { Card, P, CHAR, esc, r2, hash, rand, fmt, truncate, wrap } from './lib/svg.mjs';
import { dotMatrix } from './lib/pixelfont.mjs';
import { loadGray, eyeFrames, mosaicLevels } from './lib/eye.mjs';

const dir = new URL('.', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const data = JSON.parse(await readFile(new URL('data.json', dir), 'utf8'));

const W = 840; // full-width card
const HALF = 414; // two per row
const LINK = 196; // up to four per row
const profileUrl = `https://github.com/${config.username}`;
const now = new Date(data.fetchedAt);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parseDay = (s) => new Date(s + 'T00:00:00Z');
const dayLabel = (s) => {
  const d = parseDay(s);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
const dayLabelYear = (s) => `${dayLabel(s)}, ${parseDay(s).getUTCFullYear()}`;

// Shared keyframes.
const FADE = '@keyframes fade{from{opacity:0}to{opacity:1}}';
const RISE = '@keyframes rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}';
const BLINK = '@keyframes blink{50%{opacity:0}}';

function icon(slug) {
  const custom = {
    web: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.93 6h-2.95a15.6 15.6 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14a7.9 7.9 0 0 1 0-4h3.38a16.5 16.5 0 0 0 0 4H4.26Zm.81 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.07 16Zm2.95-8H5.07a7.99 7.99 0 0 1 4.33-3.56A15.6 15.6 0 0 0 8.02 8ZM12 19.96A14.1 14.1 0 0 1 10.09 16h3.82A14.1 14.1 0 0 1 12 19.96ZM14.34 14H9.66a14.7 14.7 0 0 1 0-4h4.68a14.7 14.7 0 0 1 0 4Zm.26 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14a16.5 16.5 0 0 0 0-4h3.38a7.9 7.9 0 0 1 0 4h-3.38Z',
    mail: 'M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Zm0 4.24-8 5-8-5V6l8 5 8-5v2.24Z',
  };
  if (custom[slug]) return custom[slug];
  const key = 'si' + slug[0].toUpperCase() + slug.slice(1);
  if (!icons[key]) throw new Error(`Unknown icon "${slug}" (simple-icons slug expected)`);
  return icons[key].path;
}

// ---------------------------------------------------------------- data helpers

const days = data.calendar.days;
const lastDay = days[days.length - 1].date;

function streaks() {
  let longest = { len: 0, from: null, to: null };
  let run = 0;
  let runFrom = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runFrom = d.date;
      run++;
      if (run > longest.len) longest = { len: run, from: runFrom, to: d.date };
    } else run = 0;
  }
  // Current streak: today may still be empty without breaking it.
  let i = days.length - 1;
  if (days[i].count === 0) i--;
  let cur = { len: 0, from: null, to: null };
  if (i >= 0 && days[i].count > 0) {
    cur.to = days[i].date;
    while (i >= 0 && days[i].count > 0) {
      cur.len++;
      cur.from = days[i].date;
      i--;
    }
  }
  return { longest, current: cur };
}

function languageShares() {
  const hidden = new Set(config.hideLanguages ?? []);
  const excluded = new Set(config.excludeRepos ?? []);
  const totals = new Map();
  let repos = 0;
  for (const r of data.repos.list) {
    if (excluded.has(r.name)) continue;
    const langs = r.languages.filter((l) => !hidden.has(l.name));
    const sum = langs.reduce((a, l) => a + l.size, 0);
    if (!sum) continue;
    repos++;
    // Every repo counts equally, split by its own language mix,
    // so one repo with a vendored folder does not decide the whole card.
    for (const l of langs) totals.set(l.name, (totals.get(l.name) ?? 0) + l.size / sum);
  }
  const list = [...totals].map(([name, v]) => ({ name, share: v / repos })).sort((a, b) => b.share - a.share);
  const top = list.slice(0, 4);
  const rest = list.slice(4).reduce((a, l) => a + l.share, 0);
  if (rest > 0) top.push({ name: 'Other', share: rest, other: true });
  return { list: top, repos };
}

const metricDefs = {
  commits: () => ({ label: 'commits', value: data.work.commits }),
  prs: () => ({ label: 'PRs', value: data.work.prs }),
  contributions: () => ({ label: 'contribs', value: data.calendar.total }),
  activeDays: () => ({ label: 'active days', value: days.filter((d) => d.count > 0).length }),
  repos: () => ({ label: 'repos', value: data.repos.total }),
  stars: () => ({ label: 'stars', value: data.repos.list.reduce((a, r) => a + r.stars, 0) }),
};

// ---------------------------------------------------------------- cards

async function headerCard() {
  const H = 300;
  const c = new Card(W, H, `${config.fullName}: ${config.role}${config.location ? ', ' + config.location : ''}`);

  // Avatar as a green mosaic.
  const ax = 24, ay = 24, as = 252, pad = 10;
  const N = config.avatar.cells;
  const inner = as - pad * 2;
  const pitch = inner / N;
  const src = await loadGray(fileURLToPath(new URL(config.avatar.file, dir)), config.avatar.crop);
  const avColors = ['#112019', '#123a24', '#175f38', '#1f8d47', '#30bd58', '#62f283'];
  const bgColors = ['#0e1a14', '#11221a', '#142b1f'];
  // Colour of one mosaic cell. Dark cells glow a little toward the middle, like a CRT.
  const cellColor = (i, lv) => {
    if (lv > 0) return avColors[lv];
    if (rand(i + 7) < 0.05) return avColors[1];
    const d = Math.hypot((i % N) / (N - 1) - 0.5, Math.floor(i / N) / (N - 1) - 0.5);
    return bgColors[d < 0.28 ? 2 : d < 0.48 ? 1 : 0];
  };
  const frameColors = async (buf) => (await mosaicLevels(buf, src.w, src.h, N)).map((lv, i) => cellColor(i, lv));
  // Cells in mosaic units inside a scaled group keep the paths short.
  const cell = (i) => `M${i % N} ${Math.floor(i / N)}h.82v.82h-.82z`;
  const paths = (colors, only) => {
    const by = new Map();
    colors.forEach((col, i) => {
      if (only && !only(i)) return;
      if (!by.has(col)) by.set(col, []);
      by.get(col).push(cell(i));
    });
    return [...by].map(([col, d]) => `<path fill="${col}" d="${d.join('')}"/>`).join('');
  };
  const place = `transform="translate(${ax + pad} ${ay + pad}) scale(${r2(pitch * 1000) / 1000})"`;

  const base = await frameColors(src.px);
  c.add(`<rect x="${ax}" y="${ay}" width="${as}" height="${as}" rx="8" fill="${P.panel}" stroke="${P.panelBorder}"/>`);
  c.add(`<g ${place}>${paths(base)}</g>`);

  // The eye looks at the viewer, blinks and looks away again.
  // Each frame only draws the cells that differ from the still picture.
  const eye = config.avatar.eye;
  if (eye) {
    const frame = eyeFrames(src, eye);
    const L = eye.look;
    const cycle = 10; // seconds
    const shots = [
      // [look, lid, [from, to] seconds within the cycle]
      [L / 2, 0, [[3.0, 3.1], [6.3, 6.4]]],
      [L, 0, [[3.1, 4.6], [4.82, 6.3]]],
      [L, 0.5, [[4.6, 4.66], [4.76, 4.82]]],
      [L, 1, [[4.66, 4.76]]],
      [0, 0.5, [[8.3, 8.36], [8.46, 8.52]]],
      [0, 1, [[8.36, 8.46]]],
    ];
    const pct = (t) => r2((t / cycle) * 100);
    let k = 0;
    for (const [look, lid, spans] of shots) {
      const colors = await frameColors(frame(look, lid));
      const changed = (i) => colors[i] !== base[i];
      // Erase the still cell first (a full panel-coloured square), so no anti-aliased
      // edge of a bright cell shows through a darker one.
      const erase = colors.map((_, i) => (changed(i) ? `M${(i % N) - 0.08} ${Math.floor(i / N) - 0.08}h.98v.98h-.98z` : '')).join('');
      const stops = ['0%{opacity:0}'];
      for (const [a, b] of spans) stops.push(`${pct(a)}%{opacity:1}`, `${pct(b)}%{opacity:0}`);
      c.add(`<g class="eye e${k}" ${place}><path fill="${P.panel}" d="${erase}"/>${paths(colors, changed)}</g>`);
      // The eye is the one animation the owner asked for, so it also plays for
      // viewers with reduced motion: a slow glance and a blink every 10 s, no flashing.
      c.style(`.e${k}{animation:e${k} ${cycle}s steps(1,end) infinite}@keyframes e${k}{${stops.join('')}100%{opacity:0}}`);
      k++;
    }
    c.style('.eye{opacity:0}');
  }
  // Scanline sweeping over the avatar: a thin bright edge with a soft trail.
  c.add(
    `<defs><clipPath id="av"><rect x="${ax + pad}" y="${ay + pad}" width="${inner}" height="${inner}"/></clipPath>` +
      `<linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${P.g4}" stop-opacity="0"/>` +
      `<stop offset=".9" stop-color="${P.g4}" stop-opacity=".07"/><stop offset=".97" stop-color="${P.hot}" stop-opacity=".22"/>` +
      `<stop offset="1" stop-color="${P.hot}" stop-opacity="0"/></linearGradient></defs>` +
      `<g clip-path="url(#av)"><rect class="scan" x="${ax + pad}" y="${ay + pad - 60}" width="${inner}" height="60" fill="url(#sg)"/></g>`,
  );
  c.anim(`.scan{animation:scan 7s linear infinite}@keyframes scan{from{transform:translateY(0)}to{transform:translateY(${inner + 60}px)}}`);

  // Name on a dot-matrix display.
  const m = dotMatrix(config.name);
  const cols = m[0].length + 2;
  const rows = m.length + 2;
  const nx = 304, nw = W - 24 - nx;
  const np = nw / cols, ns = np * 0.8, ny = 26;
  const off = [];
  const twinkles = [];
  const lit = []; // per column: [bright paths, mid paths]
  for (let col = 0; col < cols; col++) lit.push([[], []]);
  for (let r = 0; r < rows; r++)
    for (let col = 0; col < cols; col++) {
      const on = r > 0 && r < rows - 1 && col > 0 && col < cols - 1 && m[r - 1][col - 1];
      const x = nx + col * np, y = ny + r * np;
      const cell = `M${r2(x)} ${r2(y)}h${r2(ns)}v${r2(ns)}h${r2(-ns)}z`;
      const seed = r * 131 + col;
      if (on) lit[col][rand(seed) < 0.2 ? 1 : 0].push(cell);
      else {
        off.push(cell);
        if (rand(seed + 3) < 0.07) twinkles.push({ x, y, seed });
      }
    }
  c.add(`<path fill="${P.off}" d="${off.join('')}"/>`);
  twinkles.forEach((t, i) =>
    c.add(
      `<rect class="tw" x="${r2(t.x)}" y="${r2(t.y)}" width="${r2(ns)}" height="${r2(ns)}" fill="${i % 3 ? P.g1 : P.g2}" ` +
        `style="animation-delay:${r2(rand(t.seed + 9) * 5)}s;animation-duration:${r2(3 + rand(t.seed + 5) * 4)}s"/>`,
    ),
  );
  lit.forEach(([bright, mid], col) => {
    if (!bright.length && !mid.length) return;
    c.add(
      `<g class="on" style="animation-delay:${r2(0.15 + col * 0.022)}s">` +
        (bright.length ? `<path fill="${P.g4}" d="${bright.join('')}"/>` : '') +
        (mid.length ? `<path fill="${P.g3}" d="${mid.join('')}"/>` : '') +
        `</g>`,
    );
  });
  c.anim(`.on{animation:fade .45s ease-out both}.tw{animation:tw 5s ease-in-out infinite}${FADE}@keyframes tw{0%,100%{opacity:.25}50%{opacity:1}}`);

  // Role, location, link.
  const roleY = ny + rows * np + 54;
  c.add(c.text(nx, roleY, config.role, { size: 26, weight: 700 }));
  const curX = nx + config.role.length * 26 * CHAR + 8;
  c.add(`<rect class="cur" x="${r2(curX)}" y="${r2(roleY - 21)}" width="13" height="25" fill="${P.g4}"/>`);
  c.anim(`.cur{animation:blink 1.1s steps(1) infinite}${BLINK}`);
  if (config.location) c.add(c.text(nx, roleY + 34, config.location, { size: 15, fill: P.muted }));
  c.add(c.text(nx, roleY + (config.location ? 64 : 34), `github.com/${config.username}`, { size: 14, fill: P.g3 }));
  return c.render();
}

async function aboutCard() {
  const rows = config.about;
  const rowH = 33, top = 72;
  const H = top + (rows.length - 1) * rowH + 40;
  const c = new Card(W, H, `About ${config.fullName}: ` + rows.map((r) => r.message).join('; '));
  c.add(c.heading('about — git log --graph --oneline'));

  const gx = 45;
  const y0 = top - 5, y1 = top + (rows.length - 1) * rowH - 5;
  const len = y1 - y0;
  c.add(`<path class="line" d="M${gx} ${y0}V${y1}" stroke="${P.g2}" stroke-width="2" stroke-dasharray="${len}"/>`);
  c.anim(`.line{animation:draw 1.1s ease-out both}@keyframes draw{from{stroke-dashoffset:${len}}to{stroke-dashoffset:0}}`);

  const size = 14, cw = size * CHAR;
  rows.forEach((row, i) => {
    const base = top + i * rowH;
    const parts = [];
    parts.push(`<rect x="${gx - 5}" y="${base - 10}" width="10" height="10" rx="2" fill="${P.g4}"/>`);
    if (i === 0)
      parts.push(
        `<rect class="pulse" x="${gx - 5}" y="${base - 10}" width="10" height="10" rx="2" fill="none" stroke="${P.g4}" stroke-width="1.5"/>`,
      );
    let x = 68;
    parts.push(c.text(x, base, hash(row.message).slice(0, 7), { size, fill: P.g3 }));
    x += 8 * cw;
    if (i === 0) {
      parts.push(c.text(x, base, '(', { size, fill: P.muted }));
      parts.push(c.text(x + cw, base, 'HEAD', { size, weight: 700, fill: P.g4 }));
      parts.push(c.text(x + 6 * cw, base, '->', { size, fill: P.muted }));
      parts.push(c.text(x + 9 * cw, base, 'main', { size, fill: P.g3 }));
      parts.push(c.text(x + 13 * cw, base, ')', { size, fill: P.muted }));
      x += 15 * cw;
    }
    const dateW = row.date.length * 12.5 * CHAR;
    const room = Math.floor((W - 24 - dateW - 20 - x) / cw);
    parts.push(c.text(x, base, truncate(row.message, room), { size }));
    parts.push(c.text(W - 24, base, row.date, { size: 12.5, fill: P.muted, anchor: 'end' }));
    c.add(`<g class="row" style="animation-delay:${r2(0.25 + i * 0.12)}s">${parts.join('')}</g>`);
  });
  c.anim(
    `.row{animation:rise .45s ease-out both}${RISE}` +
      `.pulse{transform-box:fill-box;transform-origin:center;animation:pulse 2.4s ease-out infinite}` +
      `@keyframes pulse{0%{transform:scale(1);opacity:.8}80%,100%{transform:scale(2.6);opacity:0}}`,
  );
  return c.render();
}

async function stackCard() {
  const items = config.stack;
  const perRow = 8, gap = 10, top = 50;
  const tw = (W - 48 - gap * (perRow - 1)) / perRow, th = 88;
  const nRows = Math.ceil(items.length / perRow);
  const H = top + nRows * th + (nRows - 1) * gap + 24;
  const c = new Card(W, H, 'Tech stack: ' + items.map((s) => s.name).join(', '));
  c.add(c.heading('stack'));
  items.forEach((s, i) => {
    const x = 24 + (i % perRow) * (tw + gap);
    const y = top + Math.floor(i / perRow) * (th + gap);
    const cx = x + tw / 2;
    const k = 30 / 24;
    c.add(
      `<g class="tile" style="animation-delay:${r2(0.1 + i * 0.04)}s">` +
        `<rect x="${r2(x)}" y="${y}" width="${r2(tw)}" height="${th}" rx="8" fill="${P.panel}" stroke="${P.panelBorder}"/>` +
        `<path transform="translate(${r2(cx - 15)} ${y + 16}) scale(${k})" fill="${P.g4}" d="${icon(s.icon)}"/>` +
        c.text(cx, y + 70, truncate(s.name, 13), { size: 11.5, fill: P.muted, anchor: 'middle' }) +
        `</g>`,
    );
  });
  c.anim(`.tile{animation:rise .5s cubic-bezier(.2,.8,.2,1) both}${RISE}`);
  return c.render();
}

async function statsCard() {
  const H = 300;
  const metrics = config.stats.map((k) => {
    if (!metricDefs[k]) throw new Error(`Unknown stat "${k}"`);
    return metricDefs[k]();
  });
  const c = new Card(HALF, H, 'GitHub stats: ' + metrics.map((m) => `${m.value} ${m.label}`).join(', '));
  c.add(c.heading('stats'));
  const segs = 10, segH = 10, segGap = 4, bw = 38, bottom = 232;
  const slot = (HALF - 48) / metrics.length;
  const max = Math.max(...metrics.map((m) => m.value));
  const segColor = (k) => (k < 3 ? P.g2 : k < 6 ? P.g3 : k < 9 ? P.g4 : P.hot);
  metrics.forEach((m, b) => {
    const cx = 24 + slot * b + slot / 2;
    const x = cx - bw / 2;
    const litN = m.value > 0 ? Math.max(1, Math.round((segs * Math.log(m.value + 1)) / Math.log(max + 1))) : 0;
    for (let k = 0; k < segs; k++) {
      const y = bottom - (k + 1) * segH - k * segGap;
      const on = k < litN;
      c.add(
        `<rect${on ? ` class="seg" style="animation-delay:${r2(0.2 + b * 0.08 + k * 0.05)}s"` : ''} x="${r2(x)}" y="${y}" width="${bw}" height="${segH}" rx="2" fill="${on ? segColor(k) : P.off}"/>`,
      );
    }
    const topY = bottom - litN * (segH + segGap) - 10;
    c.add(
      c.text(cx, topY, fmt(m.value), {
        size: 15,
        weight: 700,
        anchor: 'middle',
        cls: 'val',
        attrs: `style="animation-delay:${r2(0.3 + b * 0.08 + litN * 0.05)}s"`,
      }),
    );
    c.add(c.text(cx, bottom + 22, m.label, { size: 11, fill: P.muted, anchor: 'middle' }));
  });
  const periodic = metrics.filter((m) => ['commits', 'PRs', 'contribs', 'active days'].includes(m.label)).map((m) => m.label);
  if (periodic.length) c.add(c.text(24, H - 18, `${periodic.join(', ')}: last 12 months`, { size: 10.5, fill: P.faint }));
  c.anim(`.seg{animation:fade .3s ease-out both}.val{animation:fade .4s ease-out both}${FADE}`);
  return c.render();
}

async function languagesCard() {
  const H = 300;
  const { list, repos } = languageShares();
  const c = new Card(
    HALF,
    H,
    'Top languages: ' + list.map((l) => `${l.name} ${Math.round(l.share * 100) < 1 ? '<1' : Math.round(l.share * 100)}%`).join(', '),
  );
  c.add(c.heading('languages'));
  const colors = ['#39d353', '#26a641', '#1b7f37', '#0f5f2c', '#0e4429'];
  const colorOf = (i, l) => (l.other ? '#2a4034' : colors[i] ?? colors[colors.length - 1]);
  // 100 cells split by largest remainder.
  const raw = list.map((l) => l.share * 100);
  const cells = raw.map(Math.floor);
  let left = 100 - cells.reduce((a, b) => a + b, 0);
  raw
    .map((v, i) => ({ i, f: v - Math.floor(v) }))
    .sort((a, b) => b.f - a.f)
    .forEach(({ i }) => left-- > 0 && cells[i]++);
  const fills = cells.flatMap((n, i) => Array(n).fill(colorOf(i, list[i])));
  const cs = 15, cp = 18.6, wx = 24, wy = 56;
  fills.forEach((f, i) =>
    c.add(
      `<rect class="wf" style="animation-delay:${r2(0.15 + i * 0.012)}s" x="${r2(wx + (i % 10) * cp)}" y="${r2(wy + Math.floor(i / 10) * cp)}" width="${cs}" height="${cs}" rx="2.5" fill="${f}"/>`,
    ),
  );
  const lx = 232, rx = HALF - 24;
  list.forEach((l, i) => {
    const y = 76 + i * 34;
    const pct = Math.round(l.share * 100);
    c.add(`<rect x="${lx}" y="${y - 10}" width="11" height="11" rx="2" fill="${colorOf(i, l)}"/>`);
    c.add(c.text(lx + 20, y, truncate(l.name, 11), { size: 13 }));
    c.add(c.text(rx, y, `${pct < 1 ? '<1' : pct}%`, { size: 13, weight: 700, anchor: 'end' }));
  });
  c.add(c.text(lx, H - 18, `across ${repos} public repo${repos === 1 ? '' : 's'}`, { size: 10.5, fill: P.faint }));
  c.anim(`.wf{animation:fade .25s ease-out both}${FADE}`);
  return c.render();
}

async function streakCard() {
  const H = 262;
  const { longest, current } = streaks();
  const total = data.calendar.total;
  const c = new Card(
    W,
    H,
    `${total} contributions in the last year. Current streak ${current.len} days, longest streak ${longest.len} days.`,
  );
  c.add(c.heading('contributions — last 12 months'));

  const firstDow = parseDay(days[0].date).getUTCDay();
  const nCols = Math.ceil((days.length + firstDow) / 7);
  const pitch = Math.min(11, 583 / nCols), cs = pitch - 2;
  const hx = 24, hy = 90;
  const nonzero = days.map((d) => d.count).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (p) => nonzero[Math.min(nonzero.length - 1, Math.floor(p * nonzero.length))] ?? 1;
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75);
  const level = (n) => (n === 0 ? 0 : n <= t1 ? 1 : n <= t2 ? 2 : n <= t3 ? 3 : 4);
  const levelColors = [P.off, P.g1, P.g2, P.g3, P.g4];
  const inLongest = (d) => longest.len > 1 && d >= longest.from && d <= longest.to;

  const columns = Array.from({ length: nCols }, () => []);
  let lastMonth = -1, lastLabelCol = -10;
  days.forEach((d, i) => {
    const col = Math.floor((i + firstDow) / 7);
    const row = (i + firstDow) % 7;
    const x = hx + col * pitch, y = hy + row * pitch;
    const lv = level(d.count);
    if (inLongest(d.date))
      columns[col].push(
        `<rect x="${r2(x + 0.7)}" y="${r2(y + 0.7)}" width="${r2(cs - 1.4)}" height="${r2(cs - 1.4)}" rx="1.5" fill="${P.bg}" stroke="${levelColors[Math.max(lv, 3)]}" stroke-width="1.4"/>`,
      );
    else columns[col].push(`<rect x="${r2(x)}" y="${r2(y)}" width="${r2(cs)}" height="${r2(cs)}" rx="2" fill="${levelColors[lv]}"/>`);
    const month = parseDay(d.date).getUTCMonth();
    if (row === 0 || i === 0) {
      if (month !== lastMonth && col - lastLabelCol >= 3) {
        c.add(c.text(x, hy - 9, MONTHS[month], { size: 10.5, fill: P.muted }));
        lastLabelCol = col;
      }
      lastMonth = month;
    }
  });
  columns.forEach((cells, col) =>
    c.add(`<g class="col" style="animation-delay:${r2(0.1 + col * 0.014)}s">${cells.join('')}</g>`),
  );
  // Today.
  const ti = days.length - 1;
  const tx = hx + Math.floor((ti + firstDow) / 7) * pitch, ty = hy + ((ti + firstDow) % 7) * pitch;
  if (days[ti].count > 0)
    c.add(
      `<rect class="pulse" x="${r2(tx)}" y="${r2(ty)}" width="${r2(cs)}" height="${r2(cs)}" rx="2" fill="none" stroke="${P.hot}" stroke-width="1.2"/>`,
    );

  // Legend.
  const ly = hy + 7 * pitch + 26;
  c.add(c.text(hx, ly, 'less', { size: 10.5, fill: P.muted }));
  levelColors.slice(1).forEach((f, i) =>
    c.add(`<rect x="${hx + 34 + i * 12}" y="${ly - 9}" width="9" height="9" rx="2" fill="${f}"/>`),
  );
  c.add(c.text(hx + 86, ly, 'more', { size: 10.5, fill: P.muted }));
  if (longest.len > 1) {
    c.add(`<rect x="${hx + 140.7}" y="${ly - 8.3}" width="7.6" height="7.6" rx="1.5" fill="none" stroke="${P.g4}" stroke-width="1.4"/>`);
    c.add(c.text(hx + 155, ly, 'longest streak', { size: 10.5, fill: P.muted }));
  }

  // Numbers.
  const sx = 650;
  const range = (s) => (s.len ? `${dayLabel(s.from)} – ${dayLabel(s.to)}` : '—');
  const block = (y, big, small, note) =>
    c.text(sx, y, big, { size: 21, weight: 700 }) +
    c.text(sx, y + 18, small, { size: 12, fill: P.muted }) +
    c.text(sx, y + 33, note, { size: 11, fill: P.g3 });
  const days_ = (n) => `${n} day${n === 1 ? '' : 's'}`;
  c.add(block(86, fmt(total), 'contributions', `since ${dayLabelYear(days[0].date)}`));
  c.add(block(148, days_(current.len), 'current streak', range(current)));
  c.add(block(210, days_(longest.len), 'longest streak', range(longest)));

  c.anim(
    `.col{animation:fade .35s ease-out both}${FADE}` +
      `.pulse{transform-box:fill-box;transform-origin:center;animation:pulse 2.4s ease-out infinite}` +
      `@keyframes pulse{0%{transform:scale(1);opacity:1}80%,100%{transform:scale(2.4);opacity:0}}`,
  );
  return c.render();
}

async function projectsTitleCard() {
  const H = 76;
  const c = new Card(W, H, 'Projects');
  c.add(c.text(24, 47, '$', { size: 22, weight: 700, fill: P.g4 }));
  const cmd = 'ls ~/projects';
  c.add(c.text(24 + 2 * 22 * CHAR, 47, cmd, { size: 22, weight: 700 }));
  const cx = 24 + (3 + cmd.length) * 22 * CHAR - 4;
  c.add(`<rect class="cur" x="${r2(cx)}" y="29" width="12" height="22" fill="${P.g4}"/>`);
  for (let i = 0; i < 12; i++) {
    const f = [P.g1, P.g2, P.g3, P.g4][Math.floor(rand(i + 40) * 4)];
    c.add(
      `<rect class="tw" style="animation-delay:${r2(rand(i + 60) * 4)}s" x="${r2(cx + 26 + i * 13)}" y="35" width="9" height="9" rx="1.5" fill="${f}"/>`,
    );
  }
  c.add(c.text(W - 24, 45, 'selected projects', { size: 12.5, fill: P.muted, anchor: 'end' }));
  c.anim(`.cur{animation:blink 1.1s steps(1) infinite}${BLINK}.tw{animation:tw 4s ease-in-out infinite}@keyframes tw{0%,100%{opacity:1}50%{opacity:.25}}`);
  return c.render();
}

async function projectCard(p) {
  const H = 176;
  const repo = data.repos.list.find((r) => r.name === p.repo);
  const title = p.title ?? p.repo;
  const desc = p.description ?? repo?.description ?? '';
  const c = new Card(HALF, H, `${title}: ${desc}`);
  c.add(c.text(24, 46, truncate(title, 29), { size: 17, weight: 700 }));
  if (p.badge) {
    const bx = 24 + Math.min(title.length, 29) * 17 * CHAR + 10;
    const bw = p.badge.length * 10.5 * CHAR + 16;
    c.add(`<rect x="${r2(bx)}" y="31.5" width="${r2(bw)}" height="19" rx="9.5" fill="none" stroke="${P.g2}"/>`);
    c.add(c.text(bx + bw / 2, 45, p.badge, { size: 10.5, fill: P.g3, anchor: 'middle' }));
  }

  // 5x5 mirrored identicon from the repo name.
  const h = hash(p.repo);
  for (let r = 0; r < 5; r++)
    for (let col = 0; col < 5; col++) {
      const src = col < 3 ? col : 4 - col;
      const v = parseInt(h[r * 3 + src], 16);
      const on = v > 6;
      const fill = on ? (parseInt(h[20 + r * 3 + src], 16) > 7 ? P.g4 : P.g3) : P.off;
      c.add(`<rect x="${HALF - 24 - 48 + col * 10}" y="${22 + r * 10}" width="8" height="8" rx="1.5" fill="${fill}"/>`);
    }

  wrap(desc, 47, 3).forEach((line, i) => c.add(c.text(24, 82 + i * 19, line, { size: 12.5, fill: P.muted })));

  const by = H - 24;
  const lang = p.language ?? repo?.language;
  let x = 24;
  if (lang) {
    c.add(`<rect x="${x}" y="${by - 10}" width="10" height="10" rx="2" fill="${P.g4}"/>`);
    c.add(c.text(x + 16, by, lang, { size: 12, weight: 700 }));
    x += 16 + lang.length * 12 * CHAR + 14;
  }
  for (const tag of p.tags ?? []) {
    const tw = tag.length * 10.5 * CHAR + 16;
    if (x + tw > HALF - (p.private ? 100 : 70)) break;
    c.add(`<rect x="${r2(x)}" y="${by - 13.5}" width="${r2(tw)}" height="19" rx="9.5" fill="${P.panel}" stroke="${P.panelBorder}"/>`);
    c.add(c.text(x + tw / 2, by, tag, { size: 10.5, fill: P.muted, anchor: 'middle' }));
    x += tw + 6;
  }
  if (p.private) {
    const label = 'private';
    const lx = HALF - 24 - label.length * 11.5 * CHAR;
    c.add(
      `<path transform="translate(${r2(lx - 16)} ${by - 11}) scale(.5)" fill="${P.muted}" d="M17 9V7a5 5 0 0 0-10 0v2a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2Zm-8-2a3 3 0 0 1 6 0v2H9V7Z"/>`,
    );
    c.add(c.text(HALF - 24, by, label, { size: 11.5, fill: P.muted, anchor: 'end' }));
    return c.render();
  }
  const stars = repo?.stars ?? 0;
  if (!stars) return c.render();
  const sText = String(stars);
  const sx = HALF - 24 - sText.length * 12 * CHAR;
  c.add(
    `<path transform="translate(${r2(sx - 17)} ${by - 11}) scale(.54)" fill="${P.g4}" d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>`,
  );
  c.add(c.text(HALF - 24, by, sText, { size: 12, weight: 700, anchor: 'end' }));
  return c.render();
}

async function linkCard(l) {
  const H = 64;
  const c = new Card(LINK, H, `${l.label}: ${l.handle}`);
  c.add(`<path transform="translate(16 21) scale(${22 / 24})" fill="${P.g4}" d="${icon(l.icon)}"/>`);
  c.add(c.text(50, 29, truncate(l.label, 18), { size: 13.5, weight: 700 }));
  c.add(c.text(50, 46, truncate(l.handle, 20), { size: 11, fill: P.muted }));
  return c.render();
}

async function footerCard() {
  const H = 158;
  const c = new Card(W, H, 'git push origin main: Everything up-to-date');
  c.add(c.text(24, 44, '$', { size: 16, weight: 700, fill: P.g4 }));
  c.add(c.text(24 + 2 * 16 * CHAR, 44, 'git push origin main', { size: 16, cls: 'typ' }));
  c.add(c.text(24, 74, 'Writing objects:', { size: 12, fill: P.muted, cls: 'wo' }));
  const n = 46, gw = W - 48 - 64, pitch = gw / n, sw = pitch - 4;
  const track = [], bar = [];
  const cols = [P.g2, P.g3, P.g4, P.hot];
  for (let i = 0; i < n; i++) {
    const x = 24 + i * pitch;
    track.push(`<rect x="${r2(x)}" y="86" width="${r2(sw)}" height="12" rx="2" fill="${P.off}"/>`);
    bar.push(`<rect x="${r2(x)}" y="86" width="${r2(sw)}" height="12" rx="2" fill="${cols[Math.min(3, Math.floor((i / n) * 4))]}"/>`);
  }
  c.add(track.join(''));
  c.add(`<g class="bar">${bar.join('')}</g>`);
  c.add(c.text(W - 24, 97, '100%', { size: 13, weight: 700, anchor: 'end', cls: 'done' }));
  c.add(c.text(24, 134, 'Everything up-to-date', { size: 15, weight: 700, fill: P.g4, cls: 'done' }));
  c.add(c.text(W - 24, 134, `© ${now.getUTCFullYear()} ${config.fullName}`, { size: 11.5, fill: P.muted, anchor: 'end' }));
  // One 9 s loop: type the command, fill the bar, print the result.
  c.anim(
    `.typ,.wo,.bar,.done{animation-duration:9s;animation-iteration-count:infinite;animation-fill-mode:both}` +
      `.typ{animation-name:typ}.wo{animation-name:wo}.bar{animation-name:bar}.done{animation-name:done}` +
      `@keyframes typ{0%{clip-path:inset(0 100% 0 0);animation-timing-function:steps(20,end)}12%,100%{clip-path:inset(0 0 0 0)}}` +
      `@keyframes wo{0%,13%{opacity:0}14%,100%{opacity:1}}` +
      `@keyframes bar{0%,15%{clip-path:inset(0 100% 0 0);animation-timing-function:steps(${n},end)}42%,100%{clip-path:inset(0 0 0 0)}}` +
      `@keyframes done{0%,43%{opacity:0}45%,100%{opacity:1}}`,
  );
  return c.render();
}

// ---------------------------------------------------------------- output

const cardsDir = new URL('cards/', dir);
await mkdir(cardsDir, { recursive: true });
for (const f of await readdir(cardsDir)) if (f.endsWith('.svg')) await unlink(new URL(f, cardsDir));

const out = [];
const save = async (name, svg, alt, href, width) => {
  await writeFile(new URL(`${name}.svg`, cardsDir), svg);
  const item = { name, alt, href, width };
  out.push(item);
  return item;
};

const header = await save('header', await headerCard(), `${config.fullName}: ${config.role}${config.location ? ', ' + config.location : ''}`, profileUrl, '100%');
const about = await save('about', await aboutCard(), `About ${config.fullName}: ` + config.about.map((r) => r.message).join('; '), profileUrl, '100%');
const stack = await save('stack', await stackCard(), 'Tech stack: ' + config.stack.map((s) => s.name).join(', '), profileUrl, '100%');
const stats = await save('stats', await statsCard(), 'GitHub stats', profileUrl, '49%');
const langs = await save('languages', await languagesCard(), 'Top languages', profileUrl, '49%');
const streak = await save('streak', await streakCard(), 'Contributions in the last 12 months', profileUrl, '100%');
const projTitle = await save('projects', await projectsTitleCard(), 'Projects', profileUrl, '100%');
const projects = [];
for (const [i, p] of config.projects.entries())
  projects.push(await save(`project-${i + 1}`, await projectCard(p), `${p.title ?? p.repo}: ${p.description ?? ''}`, p.url ?? (p.private ? profileUrl : `${profileUrl}/${p.repo}`), '49%'));
const links = [];
for (const [i, l] of (config.links ?? []).entries())
  links.push(await save(`link-${i + 1}`, await linkCard(l), `${l.label}: ${l.handle}`, l.url, '23%'));
const footer = await save('footer', await footerCard(), 'git push origin main: Everything up-to-date', profileUrl, '100%');

// Alt texts come from the SVG labels, so README and cards say the same thing.
for (const item of out) {
  const svg = await readFile(new URL(`${item.name}.svg`, cardsDir), 'utf8');
  item.alt = svg.match(/aria-label="([^"]*)"/)[1];
}

const img = (it) =>
  `<a href="${esc(it.href)}"><img src="profile/cards/${it.name}.svg" alt="${it.alt}" width="${it.width}"></a>`;
const row = (...items) => `<p align="center">\n${items.map(img).join('\n')}\n</p>`;
const pairs = (list) => {
  const res = [];
  for (let i = 0; i < list.length; i += 2) res.push(row(...list.slice(i, i + 2)));
  return res;
};

const blocks = [
  row(header),
  row(about),
  row(stack),
  row(stats, langs),
  row(streak),
  ...(projects.length ? [row(projTitle), ...pairs(projects)] : []),
  ...(links.length ? [row(...links)] : []),
  row(footer),
];
const readme =
  `<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->\n\n` + blocks.join('\n\n') + '\n';
await writeFile(new URL('../README.md', dir), readme);

// Local preview: the README as GitHub lays it out, in dark and light.
const body = blocks.join('\n').replaceAll('src="profile/', 'src="');
const preview = `<!doctype html><html><head><meta charset="utf-8"><title>Profile preview</title>
<style>
body{margin:0;display:flex;flex-wrap:wrap;font-family:system-ui}
.page{flex:1 1 900px;padding:24px 0;display:flex;justify-content:center}
.dark{background:#0d1117}.light{background:#ffffff}
.readme{width:830px;max-width:calc(100% - 32px)}
.readme p{margin:0 0 16px}.readme img{max-width:100%;vertical-align:top}
</style></head><body>
<div class="page dark"><div class="readme">${body}</div></div>
<div class="page light"><div class="readme">${body}</div></div>
</body></html>
`;
await writeFile(new URL('preview.html', dir), preview);

let bytes = 0;
for (const it of out) bytes += (await readFile(new URL(`${it.name}.svg`, cardsDir))).length;
console.log(`Rendered ${out.length} cards (${Math.round(bytes / 1024)} KB), README.md and preview.html`);
