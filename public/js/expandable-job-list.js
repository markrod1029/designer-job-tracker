import { icon } from './icons.js';
import {
  el,
  fmtDate,
  fmtDateTime,
  money,
  statusBadge,
  priorityBadge,
  loadingBlock,
  errorBlock,
} from './ui.js';

const ITEM_TYPES = [
  [/\bbox(es)?\b|carton/i, 'Box'],
  [/bag|pouch|sack/i, 'Paper Bag'],
  [/cup|sleeve/i, 'Paper Cup'],
  [/label|sticker|decal|tag/i, 'Label / Sticker'],
  [/flyer|poster|brochure|booklet|leaflet|letterhead|menu|card/i, 'Digital Printing'],
];

export function itemType(name) {
  for (const [pattern, label] of ITEM_TYPES) {
    if (pattern.test(name || '')) return label;
  }
  return '—';
}

export function finishingText(item) {
  return [item.lamination, item.finishing].filter(Boolean).join(' · ') || '—';
}

function kv(label, value) {
  const v = el('div', { class: 'v' }, value instanceof Node ? value : String(value ?? '—'));
  return el('div', { class: 'kv' }, el('div', { class: 'k', text: label }), v);
}

function jobOverallStatus(job, items) {
  if (job.overall_status) return job.overall_status;
  if (!items.length) return 'pending';
  if (items.every((i) => i.status === 'completed')) return 'completed';
  if (items.some((i) => i.status === 'revision_required')) return 'revision_required';
  if (items.some((i) => i.status === 'on_hold')) return 'on_hold';
  if (items.some((i) => i.status === 'in_progress' || i.status === 'completed')) return 'in_progress';
  return 'pending';
}

function productionStatus(item) {
  if (item.production_status === 'completed') return el('span', { class: 'badge completed' }, 'Finished');
  if (item.status !== 'completed') return el('span', { class: 'badge neutral' }, 'Awaiting design');
  return el('span', { class: 'badge pending' }, 'Pending');
}

function jobMetaGrid(job, items) {
  const fields = [
    kv('Job number', job.job_number || '—'),
    kv('Company', job.customer_company || '—'),
    kv('Designer', job.designer_name || '—'),
    kv('Customer service', job.created_by_name || '—'),
    kv('Date received', fmtDate(job.date_received)),
    kv('Production deadline', fmtDate(job.production_deadline)),
    kv('Priority', priorityBadge(job.priority || items[0]?.priority)),
    kv('Job status', statusBadge(jobOverallStatus(job, items))),
    kv('Items', String(items.length)),
  ];
  if (job.description) fields.push(el('div', { class: 'kv span-3' }, el('div', { class: 'k', text: 'Job description' }), el('div', { class: 'v', text: job.description })));
  if (job.remarks) fields.push(el('div', { class: 'kv span-3' }, el('div', { class: 'k', text: 'Job remarks' }), el('div', { class: 'v', text: job.remarks })));
  return el('div', { class: 'kv-grid' }, fields);
}

function itemCard(item, job, renderItemActions) {
  const actions = renderItemActions ? renderItemActions(item, job) : null;
  const fields = [
    kv('Item number', item.item_number || '—'),
    kv('Item type', itemType(item.name)),
    kv('Size', item.size || '—'),
    kv('Quantity', item.quantity || '—'),
    kv('Material', item.material || '—'),
    kv('Printing details', item.color || '—'),
    kv('Finishing details', finishingText(item)),
    kv('Cost', money(item.cost)),
    kv('Designer', item.designer_name || job.designer_name || '—'),
    kv('Customer service', item.created_by_name || job.created_by_name || '—'),
    kv('Job status', statusBadge(item.status)),
    kv('Priority', priorityBadge(item.priority || job.priority)),
    kv('Date received', fmtDate(item.date_received)),
    kv('Start date', fmtDate(item.start_date)),
    kv('Completed', fmtDateTime(item.completed_at)),
    kv('Production deadline', fmtDate(item.production_deadline)),
    kv('Production status', productionStatus(item)),
    kv(
      'Production completed',
      item.production_completed_at
        ? `${fmtDateTime(item.production_completed_at)}${item.production_completed_by_name ? ` · ${item.production_completed_by_name}` : ''}`
        : '—'
    ),
    kv('Notes', item.remarks || '—'),
  ];
  if (item.description) fields.push(el('div', { class: 'kv span-3' }, el('div', { class: 'k', text: 'Item description' }), el('div', { class: 'v', text: item.description })));

  return el(
    'div',
    { class: 'job-item-card' },
    el(
      'div',
      { class: 'job-item-head' },
      el(
        'div',
        { class: 'job-item-title' },
        el('span', { class: 'cell-strong', text: item.name }),
        el('span', { class: 'cell-sub', text: item.item_number || '' })
      ),
      el('div', { class: 'job-item-badges' }, statusBadge(item.status), productionStatus(item))
    ),
    el('div', { class: 'kv-grid' }, fields),
    actions ? el('div', { class: 'job-item-actions' }, actions) : null
  );
}

let listCounter = 0;

/**
 * Renders a job list whose collapsed rows show only the job name.
 * Each row expands independently to show full job metadata and every item.
 *
 * jobs: [{ id, name, items?, ... }]
 * loadJob(job): optional async loader returning { job, items }
 * renderJobActions(job, items): optional extra nodes for the expanded header
 * renderItemActions(item, job): optional action nodes for each item card
 */
export function expandableJobList({ jobs, loadJob = null, renderJobActions = null, renderItemActions = null, onToggle = null, rowClass = null, pageSize = 10 }) {
  listCounter += 1;
  const list = el('div', { class: 'job-expand-list' });
  const rows = [];
  const storageKey = `djt:open-jobs:${window.location.pathname}`;
  const openJobs = (() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  })();
  function persistOpenJobs() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify([...openJobs]));
    } catch {
      // expansion state is optional
    }
  }

  for (const job of jobs) {
    const bodyId = `job-expand-${listCounter}-${job.id}`;
    const body = el('div', { class: 'job-expand-body hidden', id: bodyId });
    const chevron = el('span', { class: 'job-expand-chevron' }, icon('chevronRight', 16));
    const toggle = el(
      'button',
      { class: 'job-expand-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': bodyId, dataset: { jobId: String(job.id) } },
      chevron,
      el('span', { class: 'job-expand-name', text: job.name })
    );
    const extraClass = rowClass ? rowClass(job) : '';
    const row = el('div', { class: `job-expand-item${extraClass ? ` ${extraClass}` : ''}` }, toggle, body);

    let loaded = false;
    let loading = false;

    async function fill() {
      if (loaded || loading) return;
      loading = true;
      let effectiveJob = job;
      let items = job.items || [];

      if (loadJob && !Array.isArray(job.items)) {
        body.replaceChildren(loadingBlock('Loading job details…'));
        try {
          const data = await loadJob(job);
          effectiveJob = { ...job, ...(data.job || {}) };
          items = data.items || [];
          Object.assign(job, effectiveJob, { items });
        } catch (err) {
          loading = false;
          body.replaceChildren(errorBlock(err, () => { body.replaceChildren(); fill(); }));
          return;
        }
      }

      const actions = renderJobActions ? renderJobActions(effectiveJob, items) : null;
      const itemsWrap = el(
        'div',
        { class: 'job-expand-items' },
        items.length
          ? items.map((item) => itemCard(item, effectiveJob, renderItemActions))
          : el('div', { class: 'status-note' }, 'This job has no items yet.')
      );

      body.replaceChildren(
        el(
          'div',
          { class: 'job-expand-details' },
          actions ? el('div', { class: 'job-expand-actions' }, actions) : null,
          jobMetaGrid(effectiveJob, items),
          el('div', { class: 'job-expand-section' }, el('div', { class: 'job-expand-section-title', text: `Items (${items.length})` }), itemsWrap)
        )
      );
      loaded = true;
      loading = false;
    }

    toggle.addEventListener('click', async () => {
      const open = !body.classList.toggle('hidden');
      toggle.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) openJobs.add(String(job.id));
      else openJobs.delete(String(job.id));
      persistOpenJobs();
      if (open) await fill();
      if (onToggle) onToggle(job, open);
    });

    rows.push(row);
  }

  const footer = el('div', { class: 'pagination hidden' });
  const shell = el('div', { class: 'table-shell' }, list, footer);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  let page = 1;

  function pageNumbers(current, total) {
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

  function renderPage(next = page) {
    page = Math.min(Math.max(1, next), totalPages);
    const start = (page - 1) * pageSize;
    list.replaceChildren(...rows.slice(start, start + pageSize));
    for (const toggle of list.querySelectorAll('.job-expand-toggle')) {
      if (!openJobs.has(toggle.dataset.jobId)) continue;
      if (!toggle.classList.contains('open')) toggle.click();
    }
    footer.classList.toggle('hidden', totalPages <= 1);
    if (totalPages <= 1) return;
    const pageButtons = pageNumbers(page, totalPages).map((p) =>
      p === '…'
        ? el('span', { class: 'page-ellipsis' }, '…')
        : el(
            'button',
            {
              class: `page-btn ${p === page ? 'active' : ''}`,
              type: 'button',
              'aria-current': p === page ? 'page' : null,
              onclick: () => renderPage(p),
            },
            String(p)
          )
    );
    footer.replaceChildren(
      el('div', { class: 'pagination-info', text: `Showing ${start + 1}–${Math.min(start + pageSize, rows.length)} of ${rows.length} jobs` }),
      el(
        'div',
        { class: 'pagination-controls' },
        el('button', { class: 'page-btn', type: 'button', disabled: page <= 1, 'aria-label': 'Previous page', onclick: () => renderPage(page - 1) }, icon('chevronLeft', 13), 'Prev'),
        ...pageButtons,
        el('button', { class: 'page-btn', type: 'button', disabled: page >= totalPages, 'aria-label': 'Next page', onclick: () => renderPage(page + 1) }, 'Next', icon('chevronRight', 13))
      )
    );
  }

  renderPage(1);
  return shell;
}
