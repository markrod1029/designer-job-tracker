import { el } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
let chartSeq = 0;

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function niceMax(value) {
  if (value <= 4) return 4;
  const step = Math.pow(10, Math.floor(Math.log10(value)));
  const rounded = Math.ceil(value / step) * step;
  return rounded > value ? rounded : rounded + step;
}

function chartFrame(data, height, yMax, colorAreaId) {
  const W = 760;
  const H = height;
  const pad = { l: 36, r: 14, t: 16, b: 30 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const max = niceMax(yMax);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'chart' });
  for (let i = 0; i <= 4; i += 1) {
    const y = pad.t + (innerH * i) / 4;
    root.append(
      svg('line', {
        x1: pad.l,
        y1: y,
        x2: W - pad.r,
        y2: y,
        stroke: '#edf1f7',
        'stroke-width': 1,
      })
    );
    root.append(
      svg(
        'text',
        { x: pad.l - 9, y: y + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: '#93a0b5', 'font-family': 'inherit' },
        String(Math.round((max * (4 - i)) / 4))
      )
    );
  }
  return { root, W, H, pad, innerW, innerH, max, colorAreaId };
}

function xLabels(root, data, frame, y) {
  const { pad, innerW } = frame;
  const step = Math.max(1, Math.ceil(data.length / 7));
  data.forEach((point, i) => {
    if (i % step !== 0 && i !== data.length - 1) return;
    const x = data.length === 1 ? pad.l + innerW / 2 : pad.l + (innerW * i) / (data.length - 1);
    root.append(
      svg(
        'text',
        { x, y, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#8b99af', 'font-family': 'inherit' },
        point.label ?? ''
      )
    );
  });
}

export function lineChart(data, { height = 230, color = '#1d63d8' } = {}) {
  if (!data || !data.length) return el('div', { class: 'chart-empty', text: 'No data for this period' });
  const gradientId = `chart-grad-${(chartSeq += 1)}`;
  const frame = chartFrame(data, height, Math.max(...data.map((d) => d.value), 1), gradientId);
  const { root, pad, innerW, innerH, max } = frame;
  const points = data.map((d, i) => ({
    x: data.length === 1 ? pad.l + innerW / 2 : pad.l + (innerW * i) / (data.length - 1),
    y: pad.t + innerH - (Number(d.value) / max) * innerH,
    ...d,
  }));
  const defs = svg(
    'defs',
    {},
    svg(
      'linearGradient',
      { id: gradientId, x1: '0', y1: '0', x2: '0', y2: '1' },
      svg('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.22' }),
      svg('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0.01' })
    )
  );
  root.append(defs);
  const line = points.map((p) => `${p.x},${p.y}`).join(' ');
  const area = `${pad.l},${pad.t + innerH} ${line} ${pad.l + innerW},${pad.t + innerH}`;
  root.append(svg('polygon', { points: area, fill: `url(#${gradientId})` }));
  root.append(svg('polyline', { points: line, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  for (const p of points) {
    const circle = svg('circle', { cx: p.x, cy: p.y, r: 3.4, fill: '#fff', stroke: color, 'stroke-width': 2 });
    circle.append(svg('title', {}, `${p.label}: ${p.value}`));
    root.append(circle);
  }
  xLabels(root, data, frame, height - 10);
  return el('div', { class: 'chart-wrap' }, root);
}

export function barChart(data, { height = 230, color = '#2f7ae5' } = {}) {
  if (!data || !data.length) return el('div', { class: 'chart-empty', text: 'No data for this period' });
  const frame = chartFrame(data, height, Math.max(...data.map((d) => d.value), 1), null);
  const { root, pad, innerW, innerH, max } = frame;
  const slot = innerW / data.length;
  const barW = Math.max(4, Math.min(34, slot * 0.58));
  data.forEach((d, i) => {
    const h = (Number(d.value) / max) * innerH;
    const x = pad.l + slot * i + (slot - barW) / 2;
    const y = pad.t + innerH - h;
    const rect = svg('rect', {
      x,
      y,
      width: barW,
      height: Math.max(d.value > 0 ? 2 : 0, h),
      rx: Math.min(4, barW / 2),
      fill: color,
      opacity: 0.92,
    });
    rect.append(svg('title', {}, `${d.label}: ${d.value}`));
    root.append(rect);
    if (data.length <= 8 && d.value > 0) {
      root.append(
        svg('text', { x: x + barW / 2, y: y - 5, 'text-anchor': 'middle', 'font-size': 10, fill: '#6b7a93', 'font-family': 'inherit' }, String(d.value))
      );
    }
  });
  xLabels(root, data, frame, height - 10);
  return el('div', { class: 'chart-wrap' }, root);
}

export function hBars(items, { color = '#2f7ae5', emptyText = 'No data to compare yet' } = {}) {
  if (!items || !items.length) return el('div', { class: 'chart-empty', text: emptyText });
  const max = Math.max(...items.map((i) => i.value), 1);
  return el(
    'div',
    {},
    items.map((item) =>
      el(
        'div',
        { class: 'hbar-row', title: `${item.label}: ${item.value}` },
        el('span', { class: 'hbar-label', text: item.label }),
        el('span', { class: 'hbar-track' }, el('span', { class: 'hbar-fill', style: { width: `${Math.max(2, (item.value / max) * 100)}%`, background: color } })),
        el('span', { class: 'hbar-value', text: String(item.value) })
      )
    )
  );
}