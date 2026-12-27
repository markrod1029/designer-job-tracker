import { icon } from './icons.js';
import { state } from './store.js';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (['value', 'checked', 'disabled', 'selected', 'required', 'multiple', 'min', 'max', 'step'].includes(key)) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export const STATUS_META = {
  pending: { label: 'Pending', cls: 'pending' },
  in_progress: { label: 'In Progress', cls: 'in-progress' },
  completed: { label: 'Completed', cls: 'completed' },
  on_hold: { label: 'On Hold', cls: 'on-hold' },
  revision_required: { label: 'Revision Required', cls: 'revision' },
  overdue: { label: 'Overdue', cls: 'overdue' },
};

export const PRIORITY_META = {
  low: { label: 'Low', cls: 'prio-low' },
  normal: { label: 'Normal', cls: 'prio-normal' },
  high: { label: 'High', cls: 'prio-high' },
  urgent: { label: 'Urgent', cls: 'prio-urgent' },
};

export const ROLE_META = {
  admin: { label: 'Admin', cls: 'role-admin' },
  manager: { label: 'Manager', cls: 'role-manager' },
  customer_service: { label: 'Customer Service', cls: 'role-customer_service' },
  designer: { label: 'Designer', cls: 'role-designer' },
};

export function statusBadge(status) {
  const meta = STATUS_META[status] || { label: status, cls: 'neutral' };
  return el('span', { class: `badge ${meta.cls}` }, el('span', { class: 'dot' }), meta.label);
}

export function overdueBadge() {
  return el('span', { class: 'badge overdue' }, icon('alert', 12), 'Overdue');
}

export function priorityBadge(priority) {
  const meta = PRIORITY_META[priority] || { label: priority, cls: 'neutral' };
  return el('span', { class: `badge ${meta.cls}` }, meta.label);
}

export function roleBadge(role) {
  const meta = ROLE_META[role] || { label: role, cls: 'neutral' };
  return el('span', { class: `badge ${meta.cls}` }, meta.label);
}

export function accountBadge(status) {
  return el('span', { class: `badge ${status === 'active' ? 'active' : 'inactive'}` }, status === 'active' ? 'Active' : 'Inactive');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(value) {
  if (!value) return '—';
  let y;
  let m;
  let d;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    [y, m, d] = value.split('-').map(Number);
  } else {
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return '—';
    y = dt.getFullYear();
    m = dt.getMonth() + 1;
    d = dt.getDate();
  }
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function fmtDateShort(value) {
  if (!value) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${MONTHS[Number(value.slice(5, 7)) - 1]} ${Number(value.slice(8, 10))}`;
  return fmtDate(value);
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${MONTHS[dt.getMonth()]} ${dt.getDate()}, ${dt.getFullYear()} · ${hh}:${mm}`;
}

export function timeAgo(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  const diff = Math.round((Date.now() - dt.getTime()) / 1000);
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return fmtDate(value);
}

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function money(value) {
  if (value === null || value === undefined || value === '') return '—';
  const currency = (state.settings && state.settings.currency) || 'USD';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value));
  } catch {
    return Number(value).toFixed(2);
  }
}

export function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export function avatar(name, cls = '') {
  return el('span', { class: `avatar ${cls}` }, initials(name));
}

export function pageHead({ title, subtitle, actions = [] }) {
  return el(
    'div',
    { class: 'page-head' },
    el('div', {}, el('h1', { text: title }), subtitle ? el('div', { class: 'subtitle', text: subtitle }) : null),
    actions.length ? el('div', { class: 'page-actions' }, actions) : null
  );
}

export function card({ title, subtitle, actions = [], body, className = '' }) {
  return el(
    'section',
    { class: `card ${className}` },
    title || actions.length
      ? el(
          'div',
          { class: 'card-head' },
          el('div', {}, title ? el('h2', { text: title }) : null, subtitle ? el('div', { class: 'sub', text: subtitle }) : null),
          actions.length ? el('div', { class: 'flex flex-wrap' }, actions) : null
        )
      : null,
    el('div', { class: 'card-body p0' }, body)
  );
}

export function statCard({ label, value, hint, tone = 'blue', iconName = 'chart' }) {
  return el(
    'div',
    { class: 'stat-card' },
    el('div', { class: `stat-icon ${tone}` }, icon(iconName, 21)),
    el(
      'div',
      { style: { minWidth: '0' } },
      el('div', { class: 'stat-value', text: String(value ?? 0) }),
      el('div', { class: 'stat-label', text: label }),
      hint ? el('div', { class: 'stat-hint', text: hint }) : null
    )
  );
}

export function fieldWrap(label, control, { hint, required = false, className = '', span = false } = {}) {
  return el(
    'div',
    { class: `field ${className} ${span ? 'span-2' : ''}` },
    el('label', {}, label, required ? el('span', { class: 'req' }, ' *') : null),
    control,
    hint ? el('span', { class: 'hint', text: hint }) : null
  );
}

export function input(name, { type = 'text', value = '', placeholder = '', required = false, min, max, step, id, autocomplete } = {}) {
  const props = { class: 'input', name, type, placeholder, value, required };
  if (min !== undefined) props.min = min;
  if (max !== undefined) props.max = max;
  if (step !== undefined) props.step = step;
  if (id) props.id = id;
  if (autocomplete) props.autocomplete = autocomplete;
  return el('input', props);
}

export function textarea(name, { value = '', placeholder = '', rows = 3, required = false } = {}) {
  return el('textarea', { class: 'input', name, placeholder, rows, required, text: value });
}

export function select(name, options, { value = '', placeholder = null, required = false, id } = {}) {
  const node = el('select', { class: 'select', name, required, id });
  if (placeholder !== null) node.append(el('option', { value: '' }, placeholder));
  for (const opt of options) {
    const option = el('option', { value: String(opt.value) }, opt.label);
    if (String(opt.value) === String(value ?? '')) option.selected = true;
    node.append(option);
  }
  return node;
}

export function designerOptions({ includeUnassigned = false, includeInactive = false, includeAll = false } = {}) {
  const list = (state.designers || []).filter((d) => includeInactive || d.status === 'active');
  const options = list.map((d) => ({ value: d.id, label: d.status === 'active' ? d.full_name : `${d.full_name} (inactive)` }));
  if (includeAll) options.unshift({ value: '', label: 'All designers' });
  if (includeUnassigned) options.unshift({ value: 'unassigned', label: 'Unassigned' });
  return options;
}

export function formValues(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) {
    data[key] = typeof value === 'string' ? value.trim() : value;
  }
  return data;
}

export function formErrorBox() {
  return el('div', { class: 'form-error hidden' });
}

export function showFormError(box, message) {
  box.textContent = message;
  box.classList.remove('hidden');
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

export function buildQuery(params) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === null || value === undefined || value === '') continue;
    q.set(key, value);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

export function readQuery() {
  return Object.fromEntries(new URLSearchParams(window.location.search).entries());
}

export function dataTable({ columns, rows, emptyTitle = 'No records found', emptyText = '', emptyIcon = 'inbox', emptyAction = null, rowClass = null, onRowClick = null, pageSize = 10, sortable = true }) {
  if (!rows || !rows.length) {
    return emptyState({ title: emptyTitle, text: emptyText, iconName: emptyIcon, action: emptyAction });
  }
  const view = { page: 1, sortCol: null, sortDir: 'asc' };
  const totalPages = () => Math.max(1, Math.ceil(rows.length / pageSize));

  function valueFor(row, col) {
    try {
      if (col.sortValue) return col.sortValue(row);
      if (col.key) return row[col.key];
    } catch {
      return '';
    }
    return '';
  }

  function sortedRows() {
    if (!view.sortCol) return rows;
    const col = view.sortCol;
    const factor = view.sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = valueFor(a, col);
      const bv = valueFor(b, col);
      const aEmpty = av === null || av === undefined || av === '';
      const bEmpty = bv === null || bv === undefined || bv === '';
      if (aEmpty && bEmpty) return 0;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      const an = Number(av);
      const bn = Number(bv);
      if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * factor;
      return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * factor;
    });
  }

  const table = el('table', { class: 'data' });
  const thead = el('thead');
  const headRow = el('tr');
  const sortableCols = new Map();
  for (const col of columns) {
    const canSort = sortable && col.sortable !== false && (typeof col.sortValue === 'function' || col.key);
    const th = el('th', { class: `${col.numeric ? 'num' : ''} ${col.headerClass || ''} ${canSort ? 'sortable' : ''}` }, col.label);
    if (canSort) {
      sortableCols.set(th, col);
      th.addEventListener('click', () => {
        if (view.sortCol === col) {
          view.sortDir = view.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          view.sortCol = col;
          view.sortDir = 'asc';
        }
        view.page = 1;
        render();
      });
    }
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = el('tbody');
  table.append(thead, tbody);

  const info = el('div', { class: 'pagination-info' });
  const controls = el('div', { class: 'pagination-controls' });
  const pagination = el('div', { class: 'pagination hidden' }, info, controls);

  function pageList(current, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) pages.push('…');
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (end < total - 1) pages.push('…');
    pages.push(total);
    return pages;
  }

  function renderPagination(total) {
    const current = view.page;
    info.textContent = `Showing ${(current - 1) * pageSize + 1}–${Math.min(current * pageSize, rows.length)} of ${rows.length}`;
    const buttons = [];
    buttons.push(
      el('button', { class: 'page-btn', type: 'button', disabled: current <= 1, 'aria-label': 'Previous page', onclick: () => { view.page -= 1; render(); } }, icon('chevronLeft', 13), 'Prev')
    );
    for (const p of pageList(current, total)) {
      if (p === '…') {
        buttons.push(el('span', { class: 'page-ellipsis' }, '…'));
      } else {
        buttons.push(el('button', { class: `page-btn ${p === current ? 'active' : ''}`, type: 'button', 'aria-current': p === current ? 'page' : null, onclick: () => { view.page = p; render(); } }, String(p)));
      }
    }
    buttons.push(
      el('button', { class: 'page-btn', type: 'button', disabled: current >= total, 'aria-label': 'Next page', onclick: () => { view.page += 1; render(); } }, 'Next', icon('chevronRight', 13))
    );
    controls.replaceChildren(...buttons);
    pagination.classList.toggle('hidden', total <= 1);
  }

  function renderRows() {
    const total = totalPages();
    if (view.page > total) view.page = total;
    const ordered = sortedRows();
    const start = (view.page - 1) * pageSize;
    const pageRows = ordered.slice(start, start + pageSize);
    tbody.replaceChildren();
    for (const row of pageRows) {
      const tr = el('tr', { class: `${rowClass ? rowClass(row) : ''} ${onRowClick ? 'clickable' : ''}` });
      if (onRowClick) tr.addEventListener('click', () => onRowClick(row));
      for (const col of columns) {
        const td = el('td', { class: `${col.numeric ? 'num' : ''} ${col.className || ''}` });
        let value;
        try {
          value = col.render ? col.render(row) : row[col.key];
        } catch {
          value = '';
        }
        if (value instanceof Node) td.append(value);
        else td.textContent = value === null || value === undefined || value === '' ? '—' : String(value);
        tr.append(td);
      }
      tbody.append(tr);
    }
    for (const [th, col] of sortableCols) {
      const active = view.sortCol === col;
      th.classList.toggle('sorted-asc', active && view.sortDir === 'asc');
      th.classList.toggle('sorted-desc', active && view.sortDir === 'desc');
      if (active) th.setAttribute('aria-sort', view.sortDir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
    renderPagination(total);
  }

  function render() {
    renderRows();
  }

  render();
  return el('div', { class: 'table-shell' }, el('div', { class: 'table-wrap' }, table), pagination);
}

export function emptyState({ title = 'Nothing here yet', text = '', iconName = 'inbox', action = null }) {
  return el(
    'div',
    { class: 'empty-state' },
    el('div', { class: 'empty-icon' }, icon(iconName, 24)),
    el('h3', { text: title }),
    text ? el('p', { text }) : null,
    action ? el('div', { class: 'mt-2' }, action) : null
  );
}

export function progressBar(done, total, { green = false } = {}) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return el(
    'div',
    {},
    el('div', { class: `progress ${green ? 'green' : ''}` }, el('span', { style: { width: `${pct}%` } })),
    el('div', { class: 'progress-meta', text: `${done}/${total} completed` })
  );
}

export function loadingBlock(label = 'Loading…') {
  return el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), label);
}

export function errorBlock(error, retry) {
  return el(
    'div',
    { class: 'card' },
    el(
      'div',
      { class: 'card-body' },
      emptyState({
        title: 'Something went wrong',
        text: (error && error.message) || 'The page could not be loaded.',
        iconName: 'alert',
        action: retry
          ? el('button', { class: 'btn primary', type: 'button', onclick: retry }, icon('refresh', 15), 'Try again')
          : null,
      })
    )
  );
}

/* ---------- Modals ---------- */
let openModalCount = 0;

export function openModal({ title, subtitle = '', body, footer = null, size = '', onClose = null, closeOnOverlay = true }) {
  const root = document.getElementById('modal-root');
  const overlay = el('div', { class: 'modal-overlay' });
  const modalEl = el('div', { class: `modal ${size}`.trim() });
  const closeBtn = el('button', { class: 'modal-close', type: 'button', 'aria-label': 'Close' }, icon('x', 18));
  const bodyEl = el('div', { class: 'modal-body' }, body);
  const head = el(
    'div',
    { class: 'modal-head' },
    el('div', {}, el('h2', { text: title }), subtitle ? el('div', { class: 'sub', text: subtitle }) : null),
    closeBtn
  );
  modalEl.append(head, bodyEl);
  if (footer) modalEl.append(el('div', { class: 'modal-foot' }, footer));
  overlay.append(modalEl);
  root.append(overlay);
  openModalCount += 1;
  document.body.style.overflow = 'hidden';

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  document.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', close);
  if (closeOnOverlay) {
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) close();
    });
  }
  return { overlay, modal: modalEl, body: bodyEl, close };
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const modal = openModal({
      title,
      body: el('p', { class: 'muted', text: message }),
      footer: [
        el('button', { class: 'btn', type: 'button', onclick: () => { finish(false); modal.close(); } }, cancelText),
        el(
          'button',
          {
            class: `btn ${danger ? 'danger' : 'primary'}`,
            type: 'button',
            onclick: () => { finish(true); modal.close(); },
          },
          confirmText
        ),
      ],
      onClose: () => finish(false),
    });
  });
}

export function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const iconName = type === 'success' ? 'checkCircle' : type === 'error' ? 'alert' : type === 'warning' ? 'alert' : 'info';
  const node = el('div', { class: `toast ${type}` }, icon(iconName, 17), el('span', { text: message }));
  container.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .25s';
    setTimeout(() => node.remove(), 260);
  }, type === 'error' ? 5200 : 3400);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', 'success');
  } catch {
    const ta = el('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Copied to clipboard', 'success');
    } catch {
      toast('Could not copy — please copy manually', 'error');
    }
    ta.remove();
  }
}

export function debounce(fn, delay = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export function chips(items) {
  return el('div', { class: 'flex flex-wrap' }, items.map((i) => el('span', { class: 'badge neutral' }, `${i.label}: ${i.value}`)));
}