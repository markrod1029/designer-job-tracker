import { api, downloadFile } from '../api.js';
import { state, can, loadDesigners } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  dataTable,
  statCard,
  loadingBlock,
  errorBlock,
  input,
  select,
  designerOptions,
  buildQuery,
  toast,
  fmtDate,
  todayStr,
  addDays,
  statusBadge,
} from '../ui.js';
import { navigate } from '../router.js';

export async function renderDaily(container, params, query) {
  const filters = {
    date: query.date || todayStr(),
    designer: query.designer || '',
    status: query.status || '',
  };
  try {
    await loadDesigners();
  } catch {
    // ignore
  }

  const content = el('div', {}, loadingBlock('Loading daily activity…'));
  const dateInput = input('date', { type: 'date', value: filters.date });
  dateInput.addEventListener('change', () => {
    if (!dateInput.value) return;
    filters.date = dateInput.value;
    load();
  });
  const prevBtn = el('button', { class: 'btn sm icon-only', type: 'button', 'aria-label': 'Previous day', onclick: () => shiftDate(-1) }, icon('chevronLeft', 16));
  const nextBtn = el('button', { class: 'btn sm icon-only', type: 'button', 'aria-label': 'Next day', onclick: () => shiftDate(1) }, icon('chevronRight', 16));
  const todayBtn = el('button', { class: 'btn sm', type: 'button', onclick: () => { filters.date = todayStr(); dateInput.value = filters.date; load(); } }, 'Today');
  const exportBtn = can.exportReports(state.user.role)
    ? el(
        'button',
        {
          class: 'btn sm',
          type: 'button',
          onclick: async () => {
            try {
              await downloadFile(`/api/export/daily${buildQuery(filters)}`, `daily-report-${filters.date}.xlsx`);
              toast('Daily report exported', 'success');
            } catch (err) {
              toast(err.message || 'Export failed', 'error');
            }
          },
        },
        icon('download', 14),
        'Export day'
      )
    : null;

  const designerSelect = select('designer', designerOptions({ includeAll: true }), { value: filters.designer });
  designerSelect.addEventListener('change', () => { filters.designer = designerSelect.value; load(); });
  const statusSelect = select('status', [
    { value: '', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'on_hold', label: 'On Hold' },
    { value: 'revision_required', label: 'Revision Required' },
    { value: 'completed', label: 'Completed' },
  ], { value: filters.status });
  statusSelect.addEventListener('change', () => { filters.status = statusSelect.value; load(); });

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field' }, el('label', {}, 'Selected date'), el('div', { class: 'date-nav' }, prevBtn, dateInput, nextBtn, todayBtn)),
    el('div', { class: 'field' }, el('label', {}, 'Designer'), designerSelect),
    el('div', { class: 'field' }, el('label', {}, 'Status'), statusSelect),
    el('div', { class: 'filter-actions' }, exportBtn ? exportBtn : null)
  );

  container.append(
    pageHead({
      title: 'Daily Job Tracking',
      subtitle: 'What happened on a specific day — history never changes when today’s statuses do.',
      actions: [el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh')],
    }),
    filterBar,
    content
  );

  function shiftDate(days) {
    filters.date = addDays(filters.date, days);
    dateInput.value = filters.date;
    load();
  }

  async function load() {
    content.replaceChildren(loadingBlock('Loading daily activity…'));
    try {
      const data = await api(`/api/daily${buildQuery(filters)}`);
      render(data);
    } catch (err) {
      content.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    const c = data.counts;
    const stats = el(
      'div',
      { class: 'stats-grid', style: { marginBottom: '18px' } },
      statCard({ label: 'New jobs received', value: c.new_jobs, tone: 'navy', iconName: 'briefcase' }),
      statCard({ label: 'New items assigned', value: c.new_items, tone: 'blue', iconName: 'package' }),
      statCard({ label: 'Items started', value: c.started, tone: 'blue', iconName: 'play' }),
      statCard({ label: 'Items completed', value: c.completed, tone: 'green', iconName: 'checkCircle' }),
      statCard({ label: 'Still pending', value: c.pending, tone: 'orange', iconName: 'clock' }),
      statCard({ label: 'Overdue', value: c.overdue, tone: 'red', iconName: 'alert' }),
      statCard({ label: 'On hold', value: c.on_hold, tone: 'grey', iconName: 'pause' }),
      statCard({ label: 'Revision required', value: c.revision, tone: 'purple', iconName: 'rotate' })
    );

    const activityRows = data.activity || [];
    const activityTable = dataTable({
      columns: [
        {
          label: 'Date',
          render: (a) =>
            el(
              'div',
              {},
              el('div', { class: 'cell-strong', text: fmtDate(data.date) }),
              el('div', { class: 'cell-sub', text: `${a.time} · ${labelForType(a.type)}` })
            ),
        },
        { label: 'Job number', render: (a) => el('span', { class: 'cell-mono', text: a.job_number || '—' }) },
        { label: 'Job name', render: (a) => a.job_name || '—' },
        { label: 'Design item', render: (a) => a.item_name || el('span', { class: 'muted' }, '—') },
        { label: 'Designer', render: (a) => a.designer_name || el('span', { class: 'muted' }, 'Unassigned') },
        { label: 'Status', render: (a) => (a.status ? statusBadge(a.status) : '—') },
      ],
      rows: activityRows,
      emptyTitle: 'No tracked activity on this date',
      emptyText: 'Try another date. Daily reports only show events that actually happened that day.',
      emptyIcon: 'calendar',
      rowClass: (a) => (a.status === 'completed' ? '' : ''),
      onRowClick: (a) => {
        if (a.job_id) navigate(`/jobs/${a.job_id}${a.item_id ? `?item=${a.item_id}` : ''}`);
      },
    });

    const pendingTable = dataTable({
      columns: [
        { label: 'Job / item', render: (i) => el('div', {}, el('div', { class: 'cell-strong', text: i.name }), el('div', { class: 'cell-sub', text: `${i.job_number}${i.customer_company ? ` · ${i.customer_company}` : ''}` })) },
        { label: 'Designer', render: (i) => i.designer_name || 'Unassigned' },
        { label: 'Days pending', numeric: true, render: (i) => (i.days_pending === null ? '—' : String(i.days_pending)) },
      ],
      rows: (data.pending_items || []).slice(0, 30),
      emptyTitle: 'Nothing pending at the end of this day',
      emptyText: '',
      emptyIcon: 'checkCircle',
      rowClass: (i) => (i.is_overdue ? 'row-overdue' : ''),
      onRowClick: (i) => navigate(`/jobs/${i.job_id}?item=${i.id}`),
    });

    const overdueTable = dataTable({
      columns: [
        { label: 'Job / item', render: (i) => el('div', {}, el('div', { class: 'cell-strong', text: i.name }), el('div', { class: 'cell-sub', text: `${i.job_number}${i.customer_company ? ` · ${i.customer_company}` : ''}` })) },
        { label: 'Designer', render: (i) => i.designer_name || 'Unassigned' },
        { label: 'Status at date', render: (i) => statusBadge(i.status_asof) },
      ],
      rows: (data.overdue_items || []).slice(0, 30),
      emptyTitle: 'No items were overdue on this date',
      emptyText: '',
      emptyIcon: 'checkCircle',
      rowClass: () => 'row-overdue',
      onRowClick: (i) => navigate(`/jobs/${i.job_id}?item=${i.id}`),
    });

    content.replaceChildren(
      stats,
      el(
        'div',
        { class: 'stack' },
        card({ title: 'Activity timeline', subtitle: `${activityRows.length} event${activityRows.length === 1 ? '' : 's'} recorded on ${fmtDate(data.date)}`, body: activityTable }),
        el('div', { class: 'grid-2' }, card({ title: 'Pending at end of day', subtitle: `${c.pending} item${c.pending === 1 ? '' : 's'}`, body: pendingTable }), card({ title: 'Overdue at end of day', subtitle: `${c.overdue} item${c.overdue === 1 ? '' : 's'}`, body: overdueTable }))
      )
    );
  }

  await load();
}

function labelForType(type) {
  return (
    {
      started: 'Started',
      completed: 'Completed',
      on_hold: 'On hold',
      revision: 'Revision requested',
      new_item: 'New item',
      new_job: 'New job',
    }[type] || type
  );
}