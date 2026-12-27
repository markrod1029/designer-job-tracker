import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  dataTable,
  statCard,
  loadingBlock,
  errorBlock,
  emptyState,
  fmtDate,
} from '../ui.js';
import { expandableJobList } from '../expandable-job-list.js';
import { designerStatusButtons } from '../designer-actions.js';
import { lineChart } from '../charts.js';
import { openItemDetail } from '../modal/item-detail.js';
import { navigate } from '../router.js';

export async function renderWorkspace(container) {
  const content = el('div', {}, loadingBlock('Loading your workspace…'));
  container.append(
    pageHead({
      title: 'My Workspace',
      subtitle: `Welcome back, ${state.user.full_name}. Here is everything assigned to you.`,
      actions: [
        el('button', { class: 'btn', type: 'button', onclick: () => navigate('/pending') }, icon('clock', 15), 'My pending'),
        el('button', { class: 'btn', type: 'button', onclick: () => navigate('/completed') }, icon('checkCircle', 15), 'My completed'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh'),
      ],
    }),
    content
  );

  let data = null;
  let activeFilter = 'active';

  async function load() {
    content.replaceChildren(loadingBlock('Loading your workspace…'));
    try {
      data = await api('/api/workspace');
      render();
    } catch (err) {
      content.replaceChildren(errorBlock(err, load));
    }
  }

  function activeItems() {
    return (data.items || []).filter((i) => i.status !== 'completed');
  }

  function filteredItems() {
    const items = activeItems();
    if (activeFilter === 'overdue') return items.filter((i) => i.is_overdue);
    if (activeFilter !== 'active') return items.filter((i) => i.status === activeFilter);
    return items;
  }

  function taskActions(item) {
    return el(
      'div',
      { class: 'quick-actions' },
      designerStatusButtons(item, () => load()),
      el(
        'button',
        { class: 'btn xs', type: 'button', onclick: () => navigate(`/jobs/${item.job_id}`) },
        icon('clipboard', 12),
        'View job'
      )
    );
  }

  function groupItemsByJob(items) {
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.job_id)) {
        groups.set(item.job_id, {
          id: item.job_id,
          name: item.job_name,
          job_number: item.job_number,
          customer_company: item.customer_company,
        });
      }
    }
    return [...groups.values()];
  }

  function itemActions(item) {
    const actions = taskActions(item);
    actions.append(
      el(
        'button',
        { class: 'btn xs', type: 'button', onclick: () => openItemDetail({ item, onChanged: () => load() }) },
        icon('eye', 12),
        'Details'
      )
    );
    return actions;
  }

  function render() {
    const s = data.stats;
    const stats = el(
      'div',
      { class: 'stats-grid', style: { marginBottom: '18px' } },
      statCard({ label: 'My assigned items', value: s.assigned, tone: 'navy', iconName: 'briefcase', hint: 'All time, active & completed' }),
      statCard({ label: 'Pending', value: s.pending, tone: 'orange', iconName: 'clock' }),
      statCard({ label: 'In progress', value: s.in_progress, tone: 'blue', iconName: 'play' }),
      statCard({ label: 'Completed today', value: s.completed_today, tone: 'green', iconName: 'checkCircle' }),
      statCard({ label: 'Overdue', value: s.overdue, tone: 'red', iconName: 'alert' }),
      statCard({ label: 'On hold', value: s.on_hold, tone: 'grey', iconName: 'pause' }),
      statCard({ label: 'Revision required', value: s.revision, tone: 'purple', iconName: 'rotate' }),
      statCard({ label: 'Completed total', value: s.completed_total, tone: 'green', iconName: 'spark' })
    );

    const tabs = [
      ['active', 'Active', activeItems().length],
      ['pending', 'Pending', (data.items || []).filter((i) => i.status === 'pending').length],
      ['in_progress', 'In progress', (data.items || []).filter((i) => i.status === 'in_progress').length],
      ['on_hold', 'On hold', (data.items || []).filter((i) => i.status === 'on_hold').length],
      ['revision_required', 'Revision', (data.items || []).filter((i) => i.status === 'revision_required').length],
      ['overdue', 'Overdue', activeItems().filter((i) => i.is_overdue).length],
    ];
    const tabBar = el(
      'div',
      { class: 'tabs', style: { marginBottom: '14px' } },
      tabs.map(([key, label, count]) =>
        el(
          'button',
          {
            class: `tab ${activeFilter === key ? 'active' : ''}`,
            type: 'button',
            onclick: () => {
              activeFilter = key;
              render();
            },
          },
          `${label} (${count})`
        )
      )
    );

    const items = filteredItems();
    const jobs = groupItemsByJob(items);
    const taskList = jobs.length
      ? expandableJobList({
          jobs,
          loadJob: (job) => api(`/api/jobs/${job.id}`),
          renderItemActions: itemActions,
          rowClass: (job) => items.some((i) => i.job_id === job.id && i.is_overdue) ? 'row-overdue' : '',
        })
      : emptyState({
          title: activeFilter === 'active' ? 'You have no active design items' : 'Nothing in this view',
          text: 'New assignments from your manager will appear here automatically.',
          iconName: 'checkCircle',
        });

    const recent = data.recent_completed || [];
    const recentTable = dataTable({
      columns: [
        { label: 'Job number', render: (i) => el('span', { class: 'cell-mono', text: i.job_number }) },
        { label: 'Design item', render: (i) => el('div', { class: 'cell-strong', text: i.name }) },
        { label: 'Company', render: (i) => i.customer_company || el('span', { class: 'muted' }, '—') },
        { label: 'Completed', render: (i) => fmtDate(i.completed_at) },
        { label: 'Working days', numeric: true, render: (i) => (i.working_days === null ? '—' : String(i.working_days)) },
      ],
      rows: recent,
      emptyTitle: 'No completed work yet',
      emptyText: 'Your completed items will be kept here for reference.',
      emptyIcon: 'checkCircle',
      onRowClick: (i) => openItemDetail({ item: i, onChanged: () => load() }),
    });

    content.replaceChildren(
      stats,
      el(
        'div',
        { class: 'stack' },
        card({
          title: 'My task list',
          subtitle: `${jobs.length} job${jobs.length === 1 ? '' : 's'} · ${items.length} item${items.length === 1 ? '' : 's'} in this view — click a job name to expand`,
          actions: [tabBar],
          body: taskList,
        }),
        el(
          'div',
          { class: 'grid-2' },
          card({ title: 'My completion trend', subtitle: 'Last 14 days', body: el('div', { class: 'card-body' }, lineChart(data.trend || [], { color: '#15803d' })) }),
          card({ title: 'Recently completed', subtitle: 'Your latest finished items', body: recentTable })
        )
      )
    );
  }

  await load();
}