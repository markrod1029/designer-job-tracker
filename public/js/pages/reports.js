import { api, downloadFile } from '../api.js';
import { state, loadDesigners } from '../store.js';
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
  todayStr,
  addDays,
  fmtDate,
  progressBar,
} from '../ui.js';
import { lineChart, barChart, hBars } from '../charts.js';
import { navigate } from '../router.js';

function defaultRange(period) {
  const today = todayStr();
  if (period === 'weekly') return { from: addDays(today, -83), to: today };
  if (period === 'monthly') {
    const [y, m] = today.split('-').map(Number);
    return { from: `${y - 1}-${String(m).padStart(2, '0')}-01`, to: today };
  }
  return { from: addDays(today, -29), to: today };
}

export async function renderReports(container, params, query) {
  const period = ['daily', 'weekly', 'monthly'].includes(query.period) ? query.period : 'daily';
  const range = defaultRange(period);
  const filters = {
    period,
    from: query.from || range.from,
    to: query.to || range.to,
    designer: query.designer || '',
  };
  try {
    await loadDesigners();
  } catch {
    // ignore
  }
  const content = el('div', {}, loadingBlock('Calculating performance…'));

  const fromInput = input('from', { type: 'date', value: filters.from });
  fromInput.addEventListener('change', () => { if (fromInput.value) { filters.from = fromInput.value; load(); } });
  const toInput = input('to', { type: 'date', value: filters.to });
  toInput.addEventListener('change', () => { if (toInput.value) { filters.to = toInput.value; load(); } });
  const designerSelect = select('designer', designerOptions({ includeAll: true }), { value: filters.designer });
  designerSelect.addEventListener('change', () => { filters.designer = designerSelect.value; load(); });

  const periodTabs = [
    ['daily', 'Daily'],
    ['weekly', 'Weekly'],
    ['monthly', 'Monthly'],
  ].map(([key, label]) =>
    el(
      'button',
      {
        class: `tab ${period === key ? 'active' : ''}`,
        type: 'button',
        dataset: { period: key },
        onclick: () => selectPeriod(key),
      },
      label
    )
  );
  const tabs = el('div', { class: 'tabs' }, periodTabs);

  function selectPeriod(key) {
    if (filters.period === key) return;
    filters.period = key;
    for (const node of periodTabs) node.classList.toggle('active', node.dataset.period === key);
    const r = defaultRange(key);
    filters.from = r.from;
    filters.to = r.to;
    fromInput.value = r.from;
    toInput.value = r.to;
    load();
  }

  const exportBtn = el(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: async () => {
        try {
          await downloadFile(`/api/export/performance${buildQuery(filters)}`, `designer-performance-${filters.period}.xlsx`);
          toast('Performance report exported', 'success');
        } catch (err) {
          toast(err.message || 'Export failed', 'error');
        }
      },
    },
    icon('download', 15),
    'Export Excel'
  );

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field' }, el('label', {}, 'Period'), tabs),
    el('div', { class: 'field' }, el('label', {}, 'From'), fromInput),
    el('div', { class: 'field' }, el('label', {}, 'To'), toInput),
    el('div', { class: 'field' }, el('label', {}, 'Designer'), designerSelect),
    el('div', { class: 'filter-actions' }, exportBtn)
  );

  container.append(
    pageHead({
      title: 'Designer Performance',
      subtitle: 'Completed design items counted from immutable status history — not just main jobs.',
      actions: [el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh')],
    }),
    filterBar,
    content
  );

  async function load() {
    content.replaceChildren(loadingBlock('Calculating performance…'));
    try {
      const data = await api(`/api/reports/performance${buildQuery(filters)}`);
      render(data);
    } catch (err) {
      content.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    const rows = data.designers || [];
    const totals = data.totals || { assigned: 0, completed: 0, pending: 0, in_progress: 0, overdue: 0 };
    const avgValues = rows.map((r) => r.avg_completion_days).filter((v) => v !== null && v !== undefined);
    const avg = avgValues.length ? Math.round((avgValues.reduce((a, b) => a + b, 0) / avgValues.length) * 10) / 10 : null;

    content.replaceChildren(
      el(
        'div',
        { class: 'stats-grid', style: { marginBottom: '18px' } },
        statCard({ label: 'Items assigned', value: totals.assigned, tone: 'navy', iconName: 'package', hint: `${fmtDate(data.from)} – ${fmtDate(data.to)}` }),
        statCard({ label: 'Items completed', value: totals.completed, tone: 'green', iconName: 'checkCircle' }),
        statCard({ label: 'Still pending', value: totals.pending, tone: 'orange', iconName: 'clock' }),
        statCard({ label: 'Overdue', value: totals.overdue, tone: 'red', iconName: 'alert' }),
        statCard({ label: 'In progress', value: totals.in_progress, tone: 'blue', iconName: 'play' }),
        statCard({ label: 'Avg completion time', value: avg === null ? '—' : `${avg}d`, tone: 'grey', iconName: 'trend', hint: 'Average of designers, working days' })
      ),
      el(
        'div',
        { class: 'stack' },
        el(
          'div',
          { class: 'grid-2' },
          card({
            title: `${filters.period === 'daily' ? 'Daily' : filters.period === 'weekly' ? 'Weekly' : 'Monthly'} completion trend`,
            subtitle: `${fmtDate(data.from)} – ${fmtDate(data.to)}`,
            body: el('div', { class: 'card-body' }, filters.period === 'daily' ? lineChart(data.trend || [], { color: '#1d63d8' }) : barChart(data.trend || [], { color: '#1d63d8' })),
          }),
          card({
            title: 'Items completed by designer',
            subtitle: 'Comparison across the team',
            body: el(
              'div',
              { class: 'card-body' },
              el('div', { class: 'form-section-title', text: 'Completed items' }),
              hBars(rows.map((r) => ({ label: r.designer_name, value: r.completed })), { color: '#15803d' }),
              el('div', { class: 'form-section-title mt-3', text: 'Assigned items' }),
              hBars(rows.map((r) => ({ label: r.designer_name, value: r.assigned })), { color: '#2f7ae5' })
            ),
          })
        ),
        card({
          title: 'Designer breakdown',
          subtitle: 'Click a designer to open their pending items',
          body: dataTable({
            columns: [
              { label: 'Designer', render: (r) => el('div', {}, el('div', { class: 'cell-strong', text: r.designer_name }), r.designer_status !== 'active' ? el('div', { class: 'cell-sub', text: 'Inactive account' }) : null) },
              { label: 'Assigned', numeric: true, render: (r) => String(r.assigned) },
              { label: 'Completed', numeric: true, render: (r) => el('span', { class: 'badge completed', text: String(r.completed) }) },
              { label: 'Pending', numeric: true, render: (r) => String(r.pending) },
              { label: 'In progress', numeric: true, render: (r) => String(r.in_progress) },
              { label: 'On hold', numeric: true, render: (r) => String(r.on_hold + r.revision) },
              { label: 'Overdue', numeric: true, render: (r) => el('span', { class: `badge ${r.overdue ? 'overdue' : 'neutral'}`, text: String(r.overdue) }) },
              { label: 'Avg days', numeric: true, render: (r) => (r.avg_completion_days === null ? '—' : String(r.avg_completion_days)) },
              { label: 'Completion rate', render: (r) => progressBar(r.completed, r.assigned, { green: r.assigned > 0 && r.completed >= r.assigned }) },
            ],
            rows,
            emptyTitle: 'No designers in this range',
            emptyText: 'Try a wider date range or another period.',
            emptyIcon: 'users',
            onRowClick: (r) => navigate(`/pending${buildQuery({ designer: r.designer_id })}`),
          }),
        })
      )
    );
  }

  await load();
}