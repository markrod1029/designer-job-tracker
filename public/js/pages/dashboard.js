import { api, downloadFile } from '../api.js';
import { state, can, loadDesigners } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  statCard,
  card,
  dataTable,
  loadingBlock,
  errorBlock,
  select,
  input,
  designerOptions,
  buildQuery,
  toast,
  fmtDate,
  avatar,
  progressBar,
} from '../ui.js';
import { lineChart, barChart, hBars } from '../charts.js';
import { openJobForm } from '../modal/job-form.js';
import { navigate } from '../router.js';

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];
const STATUSES = [
  { value: 'pending', label: 'Pending' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'on_hold', label: 'On Hold' },
  { value: 'revision_required', label: 'Revision Required' },
  { value: 'completed', label: 'Completed' },
];

export async function renderDashboard(container, params, query) {
  const filters = {
    from: query.from || '',
    to: query.to || '',
    designer: query.designer || '',
    priority: query.priority || '',
    status: query.status || '',
  };
  if (state.user.role !== 'designer') {
    try {
      await loadDesigners();
    } catch {
      // filter simply shows no designers
    }
  }

  const statsGrid = el('div', { class: 'stats-grid mb-3', style: { marginBottom: '18px' } });
  const workloadCard = el('div');
  const dailyCard = el('div');
  const weeklyCard = el('div');
  const monthlyCard = el('div');
  const comparisonCard = el('div');
  const content = el('div', {}, loadingBlock('Loading live dashboard data…'));

  const refreshBtn = el('button', { class: 'btn', type: 'button' }, icon('refresh', 15), 'Refresh');
  const actions = [refreshBtn];
  if (can.exportReports(state.user.role)) {
    actions.push(
      el(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: async () => {
            try {
              await downloadFile(`/api/export/items${buildQuery(filters)}`, 'design-items.xlsx');
              toast('Excel export downloaded', 'success');
            } catch (err) {
              toast(err.message || 'Export failed', 'error');
            }
          },
        },
        icon('download', 15),
        'Export items'
      )
    );
  }
  actions.push(
    el(
      'button',
      {
        class: 'btn primary',
        type: 'button',
        onclick: () => {
          openJobForm({
            onSaved: (data) => {
              if (data?.job?.id) navigate(`/jobs/${data.job.id}`);
            },
          });
        },
      },
      icon('plus', 15),
      'New job'
    )
  );

  const filterEl = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field' }, el('label', {}, 'From'), (() => { const i = input('from', { type: 'date', value: filters.from }); i.addEventListener('change', () => { filters.from = i.value; load(); }); return i; })()),
    el('div', { class: 'field' }, el('label', {}, 'To'), (() => { const i = input('to', { type: 'date', value: filters.to }); i.addEventListener('change', () => { filters.to = i.value; load(); }); return i; })()),
    el('div', { class: 'field' }, el('label', {}, 'Designer'), (() => {
      const s = select('designer', designerOptions({ includeAll: true }), { value: filters.designer });
      s.addEventListener('change', () => { filters.designer = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Priority'), (() => {
      const s = select('priority', [{ value: '', label: 'All priorities' }, ...PRIORITIES], { value: filters.priority });
      s.addEventListener('change', () => { filters.priority = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Status'), (() => {
      const s = select('status', [{ value: '', label: 'All statuses' }, ...STATUSES], { value: filters.status });
      s.addEventListener('change', () => { filters.status = s.value; load(); });
      return s;
    })()),
    el(
      'div',
      { class: 'filter-actions' },
      el(
        'button',
        {
          class: 'btn ghost',
          type: 'button',
          onclick: () => {
            filters.from = '';
            filters.to = '';
            filters.designer = '';
            filters.priority = '';
            filters.status = '';
            load();
          },
        },
        'Reset'
      )
    )
  );

  container.append(
    pageHead({
      title: 'Dashboard',
      subtitle: `${state.settings.org_name || 'Designer Job Tracker'} · live production overview · ${fmtDate(new Date().toISOString())}`,
      actions,
    }),
    filterEl,
    content
  );

  let firstLoad = true;
  async function load(silent = false) {
    if (!silent) content.replaceChildren(loadingBlock('Loading live dashboard data…'));
    try {
      const data = await api(`/api/dashboard${buildQuery(filters)}`);
      render(data);
    } catch (err) {
      if (firstLoad) content.replaceChildren(errorBlock(err, () => load()));
      else toast(err.message || 'Could not refresh dashboard', 'error');
    } finally {
      firstLoad = false;
    }
  }

  function render(data) {
    const stats = data.stats;
    statsGrid.replaceChildren(
      statCard({ label: 'Total jobs', value: stats.total_jobs, tone: 'navy', iconName: 'clipboard', hint: 'Jobs matching filters' }),
      statCard({ label: 'Total design items', value: stats.total_items, tone: 'blue', iconName: 'package' }),
      statCard({ label: 'Pending items', value: stats.pending_items, tone: 'orange', iconName: 'clock' }),
      statCard({ label: 'In progress', value: stats.in_progress_items, tone: 'blue', iconName: 'play' }),
      statCard({ label: 'Completed items', value: stats.completed_items, tone: 'green', iconName: 'checkCircle' }),
      statCard({ label: 'Overdue items', value: stats.overdue_items, tone: 'red', iconName: 'alert' }),
      statCard({ label: 'Received today', value: stats.received_today, tone: 'grey', iconName: 'inbox' }),
      statCard({ label: 'Completed today', value: stats.completed_today, tone: 'green', iconName: 'spark' })
    );

    const workloadRows = data.workload || [];
    workloadCard.replaceChildren(
      card({
        title: 'Designer workload',
        subtitle: 'Live counts by designer across all matching items',
        body: dataTable({
          columns: [
            {
              label: 'Designer',
              render: (r) =>
                el(
                  'div',
                  { class: 'flex' },
                  r.is_unassigned ? el('span', { class: 'avatar', style: { background: '#94a3b8' } }, '—') : avatar(r.designer_name),
                  el('span', { class: 'cell-strong', text: r.designer_name })
                ),
            },
            { label: 'Assigned', numeric: true, render: (r) => r.assigned },
            { label: 'Pending', numeric: true, render: (r) => el('span', { class: 'badge pending', text: String(r.pending) }) },
            { label: 'In progress', numeric: true, render: (r) => el('span', { class: 'badge in-progress', text: String(r.in_progress) }) },
            { label: 'Completed', numeric: true, render: (r) => el('span', { class: 'badge completed', text: String(r.completed) }) },
            { label: 'On hold', numeric: true, render: (r) => String(r.on_hold + r.revision) },
            { label: 'Overdue', numeric: true, render: (r) => el('span', { class: `badge ${r.overdue ? 'overdue' : 'neutral'}`, text: String(r.overdue) }) },
            {
              label: 'Progress',
              render: (r) => progressBar(r.completed, r.assigned, { green: r.completed === r.assigned && r.assigned > 0 }),
            },
          ],
          rows: workloadRows,
          emptyTitle: 'No designers match these filters',
          emptyText: 'Adjust the filters or add design items with assigned designers.',
          emptyIcon: 'users',
        }),
      })
    );

    dailyCard.replaceChildren(card({ title: 'Daily completed items', subtitle: 'Last 14 days', body: el('div', { class: 'card-body' }, lineChart(data.charts.daily, { color: '#2f7ae5' })) }));
    weeklyCard.replaceChildren(card({ title: 'Weekly productivity', subtitle: 'Last 8 weeks (Mon–Sun)', body: el('div', { class: 'card-body' }, barChart(data.charts.weekly, { color: '#24548c' })) }));
    monthlyCard.replaceChildren(card({ title: 'Monthly productivity', subtitle: 'Last 6 months', body: el('div', { class: 'card-body' }, barChart(data.charts.monthly, { color: '#1d63d8' })) }));

    const comparison = data.charts.designer_comparison || [];
    comparisonCard.replaceChildren(
      card({
        title: 'Designer workload comparison',
        subtitle: 'Assigned vs completed items',
        body: el(
          'div',
          { class: 'card-body' },
          el('div', { class: 'form-section-title', text: 'Assigned items' }),
          hBars(comparison.map((c) => ({ label: c.label, value: c.assigned })), { color: '#2f7ae5' }),
          el('div', { class: 'form-section-title mt-3', text: 'Completed items' }),
          hBars(comparison.map((c) => ({ label: c.label, value: c.completed })), { color: '#15803d' })
        ),
      })
    );

    content.replaceChildren(statsGrid, el('div', { class: 'stack' }, workloadCard, el('div', { class: 'grid-2' }, dailyCard, weeklyCard), el('div', { class: 'grid-2' }, monthlyCard, comparisonCard)));
  }

  await load();
  refreshBtn.addEventListener('click', () => load());
  const timer = setInterval(() => load(true), 60000);
  return () => clearInterval(timer);
}