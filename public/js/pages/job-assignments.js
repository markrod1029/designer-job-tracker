import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  dataTable,
  loadingBlock,
  errorBlock,
  input,
  buildQuery,
  toast,
  todayStr,
  fmtDate,
  openModal,
} from '../ui.js';

const PRESETS = [
  ['all', 'All time'],
  ['today', 'Today'],
  ['week', 'This Week'],
  ['month', 'This Month'],
  ['year', 'This Year'],
  ['custom', 'Custom'],
];

function localDateString(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function presetRange(preset) {
  const today = todayStr();
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'week') {
    const start = new Date(`${today}T00:00:00`);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return { from: localDateString(start), to: today };
  }
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  return { from: '', to: '' };
}

function rangeLabel(data) {
  const from = data.range?.from;
  const to = data.range?.to;
  if (!from && !to) return 'All time';
  if (from && to && from === to) return fmtDate(from);
  return `${from ? fmtDate(from) : 'Beginning'} – ${to ? fmtDate(to) : 'Today'}`;
}

export async function renderJobAssignments(container) {
  const filters = { preset: 'all', from: '', to: '' };
  const content = el('div', {}, loadingBlock('Loading job assignments…'));
  const summaryEl = el('div', { class: 'flex flex-wrap', style: { marginBottom: '14px' } });

  const fromInput = input('from', { type: 'date', value: filters.from });
  const toInput = input('to', { type: 'date', value: filters.to });
  fromInput.addEventListener('change', () => { filters.from = fromInput.value; setPreset('custom', false); load(); });
  toInput.addEventListener('change', () => { filters.to = toInput.value; setPreset('custom', false); load(); });

  const presetButtons = PRESETS.map(([key, label]) =>
    el(
      'button',
      {
        class: `tab ${key === filters.preset ? 'active' : ''}`,
        type: 'button',
        dataset: { preset: key },
        onclick: () => {
          const range = presetRange(key);
          filters.from = range.from;
          filters.to = range.to;
          fromInput.value = range.from;
          toInput.value = range.to;
          setPreset(key, false);
          if (key === 'custom') {
            fromInput.focus();
            return;
          }
          load();
        },
      },
      label
    )
  );

  function setPreset(key, render = true) {
    filters.preset = key;
    for (const node of presetButtons) node.classList.toggle('active', node.dataset.preset === key);
    if (render) load();
  }

  container.append(
    pageHead({
      title: 'Job Assignment Report',
      subtitle: 'Jobs each customer service employee created, counted once per job under its current designer and filtered by date received. Reassignment history is preserved.',
      actions: [el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh')],
    }),
    el(
      'div',
      { class: 'filters' },
      el('div', { class: 'field' }, el('label', {}, 'Period'), el('div', { class: 'tabs' }, presetButtons)),
      el('div', { class: 'field' }, el('label', {}, 'From'), fromInput),
      el('div', { class: 'field' }, el('label', {}, 'To'), toInput)
    ),
    summaryEl,
    content
  );

  async function load() {
    if (filters.from && filters.to && filters.from > filters.to) {
      toast('From date must be before to date', 'error');
      return;
    }
    content.replaceChildren(loadingBlock('Loading job assignments…'));
    try {
      const data = await api(`/api/reports/job-assignments${buildQuery({ from: filters.from, to: filters.to })}`);
      render(data);
    } catch (err) {
      content.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    summaryEl.replaceChildren(
      el('span', { class: 'badge neutral', text: `${data.totals.jobs} jobs assigned` }),
      el('span', { class: 'badge completed', text: `${data.totals.completed} completed` }),
      el('span', { class: 'badge pending', text: `${data.totals.pending} pending` })
    );

    if (!data.totals.jobs) {
      content.replaceChildren(
        card({
          title: 'Customer Service → Designer',
          subtitle: rangeLabel(data),
          body: el(
            'div',
            { class: 'empty-state' },
            el('div', { class: 'empty-icon' }, icon('chart', 24)),
            el('h3', {}, 'No job assignments in this period'),
            el('p', {}, 'Assign a job to a designer, or widen the date range.')
          ),
        })
      );
      return;
    }

    const totalRow = {
      totalRow: true,
      name: 'TOTAL',
      total: data.totals.jobs,
      cells: Object.fromEntries(data.designers.map((d) => [d.id, { jobs: d.total }])),
    };
    const rows = [...data.customer_service, totalRow];

    const columns = [
      { label: 'Customer Service', render: (row) => el('span', { class: 'cell-strong', text: row.name }) },
      ...data.designers.map((designer) => ({
        label: el(
          'button',
          { class: 'link-btn', type: 'button', onclick: () => openDesignerDetail(designer, data) },
          designer.name
        ),
        numeric: true,
        render: (row) => {
          const cell = row.cells[designer.id];
          if (!cell || !cell.jobs) return el('span', { class: 'muted', text: '0' });
          if (!row.totalRow) {
            return el(
              'span',
              { class: 'cell-strong', title: `${cell.completed} completed · ${cell.pending} pending`, text: String(cell.jobs) }
            );
          }
          return el('span', { class: 'cell-strong', text: String(cell.jobs) });
        },
      })),
      { label: 'Total Jobs', numeric: true, render: (row) => el('span', { class: 'cell-strong', text: String(row.total) }) },
    ];

    content.replaceChildren(
      card({
        title: 'Customer Service → Designer',
        subtitle: `${rangeLabel(data)} · Click a designer's name to see which customer service employees assigned jobs`,
        body: dataTable({
          columns,
          rows,
          rowClass: (row) => (row.totalRow ? 'matrix-total' : ''),
          emptyTitle: 'No job assignments found',
          emptyText: 'No jobs were assigned to designers in this period.',
        }),
      })
    );
  }

  function openDesignerDetail(designer, data) {
    const breakdown = data.customer_service
      .map((cs) => ({ cs, cell: cs.cells[designer.id] }))
      .filter((entry) => entry.cell && entry.cell.jobs)
      .sort((a, b) => b.cell.jobs - a.cell.jobs || a.cs.name.localeCompare(b.cs.name));

    const rows = breakdown.map((entry) => ({
      name: entry.cs.name,
      jobs: entry.cell.jobs,
      completed: entry.cell.completed,
      pending: entry.cell.pending,
    }));
    if (rows.length) {
      rows.push({
        totalRow: true,
        name: 'TOTAL',
        jobs: designer.total,
        completed: designer.completed,
        pending: designer.pending,
      });
    }

    const table = dataTable({
      columns: [
        { label: 'Customer Service', render: (row) => el('span', { class: 'cell-strong', text: row.name }) },
        { label: 'Jobs received', numeric: true, render: (row) => String(row.jobs) },
        { label: 'Completed', numeric: true, render: (row) => String(row.completed) },
        { label: 'Pending', numeric: true, render: (row) => String(row.pending) },
      ],
      rows,
      rowClass: (row) => (row.totalRow ? 'matrix-total' : ''),
      emptyTitle: 'No jobs received',
      emptyText: 'No customer service employee assigned a job to this designer in the selected period.',
    });

    const modal = openModal({
      title: designer.name,
      subtitle: `${rangeLabel(data)} · Jobs received from customer service`,
      body: el(
        'div',
        {},
        el(
          'div',
          { class: 'flex flex-wrap', style: { gap: '8px', marginBottom: '14px' } },
          el('span', { class: 'badge neutral', text: `Total jobs ${designer.total}` }),
          el('span', { class: 'badge completed', text: `Completed ${designer.completed}` }),
          el('span', { class: 'badge pending', text: `Pending ${designer.pending}` })
        ),
        table
      ),
      footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Close')],
    });
  }

  await load();
}
