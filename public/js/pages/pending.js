import { api, downloadFile } from '../api.js';
import { state, can, loadDesigners } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  loadingBlock,
  errorBlock,
  emptyState,
  input,
  select,
  designerOptions,
  buildQuery,
  toast,
  debounce,
} from '../ui.js';
import { expandableJobList } from '../expandable-job-list.js';
import { designerStatusButtons } from '../designer-actions.js';
import { openItemDetail } from '../modal/item-detail.js';

export async function renderPending(container, params, query) {
  const filters = {
    q: query.q || '',
    designer: query.designer || '',
    customer: query.customer || '',
    status: query.status || '',
    from: query.from || '',
    to: query.to || '',
    overdue: query.overdue === 'true' || query.overdue === '1' ? 'true' : '',
  };
  if (state.user.role !== 'designer') {
    try {
      await loadDesigners();
    } catch {
      // ignore
    }
  }
  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading pending items…')));
  const summaryEl = el('div', { class: 'page-head', style: { marginBottom: '14px' } });

  const actions = [el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh')];
  if (can.exportReports(state.user.role)) {
    actions.push(
      el(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: async () => {
            try {
              await downloadFile(`/api/export/pending${buildQuery(filters)}`, 'pending-items.xlsx');
              toast('Pending items exported', 'success');
            } catch (err) {
              toast(err.message || 'Export failed', 'error');
            }
          },
        },
        icon('download', 15),
        'Export'
      )
    );
  }

  const searchField = input('q', { value: filters.q, placeholder: 'Search item, job, company or designer…' });
  searchField.addEventListener('input', debounce(() => { filters.q = searchField.value.trim(); load(); }, 260));

  const overdueToggle = el(
    'div',
    { class: 'tabs', style: { marginBottom: '0' } },
    tabBtn('All pending', !filters.overdue, () => { filters.overdue = ''; syncTabs(); load(); }),
    tabBtn('Overdue only', Boolean(filters.overdue), () => { filters.overdue = 'true'; syncTabs(); load(); })
  );
  function syncTabs() {
    const [all, overdue] = overdueToggle.querySelectorAll('.tab');
    all.classList.toggle('active', !filters.overdue);
    overdue.classList.toggle('active', Boolean(filters.overdue));
  }
  function tabBtn(label, active, onclick) {
    return el('button', { class: `tab ${active ? 'active' : ''}`, type: 'button', onclick }, label);
  }

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field search-field' }, el('label', {}, 'Search'), searchField),
    state.user.role !== 'designer'
      ? el('div', { class: 'field' }, el('label', {}, 'Designer'), (() => {
          const s = select('designer', designerOptions({ includeAll: true }), { value: filters.designer });
          s.addEventListener('change', () => { filters.designer = s.value; load(); });
          return s;
        })())
      : null,
    el('div', { class: 'field' }, el('label', {}, 'Company'), (() => {
      const i = input('customer', { value: filters.customer, placeholder: 'Company' });
      i.addEventListener('change', () => { filters.customer = i.value.trim(); load(); });
      return i;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Status'), (() => {
      const s = select('status', [
        { value: '', label: 'All' },
        { value: 'pending', label: 'Pending' },
        { value: 'in_progress', label: 'In Progress' },
        { value: 'on_hold', label: 'On Hold' },
        { value: 'revision_required', label: 'Revision Required' },
      ], { value: filters.status });
      s.addEventListener('change', () => { filters.status = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Received from'), (() => {
      const i = input('from', { type: 'date', value: filters.from });
      i.addEventListener('change', () => { filters.from = i.value; load(); });
      return i;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'To'), (() => {
      const i = input('to', { type: 'date', value: filters.to });
      i.addEventListener('change', () => { filters.to = i.value; load(); });
      return i;
    })()),
    el(
      'div',
      { class: 'filter-actions' },
      overdueToggle,
      el(
        'button',
        {
          class: 'btn ghost',
          type: 'button',
          onclick: () => {
            for (const key of Object.keys(filters)) filters[key] = '';
            searchField.value = '';
            container.querySelectorAll('.filters input, .filters select').forEach((node) => {
              node.value = '';
            });
            syncTabs();
            load();
          },
        },
        'Reset'
      )
    )
  );

  container.append(
    pageHead({ title: 'Pending Items', subtitle: 'Every design item still in progress', actions }),
    filterBar,
    summaryEl,
    listCard
  );

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading pending items…')));
    try {
      const data = await api(`/api/pending${buildQuery(filters)}`);
      render(data);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    const items = data.items || [];
    summaryEl.replaceChildren(
      el('div', { class: 'flex flex-wrap' }, el('span', { class: 'badge neutral', text: `${data.summary.total} open items` }), el('span', { class: 'badge overdue', text: `${data.summary.overdue} overdue` }), filters.overdue ? el('span', { class: 'badge neutral', text: 'Overdue view' }) : null)
    );

    if (!items.length) {
      listCard.replaceChildren(
        emptyState({
          title: filters.overdue ? 'Nothing is overdue — great work' : 'No pending items',
          text: 'Pending items appear here as soon as they are assigned to a designer.',
          iconName: filters.overdue ? 'checkCircle' : 'inbox',
        })
      );
      return;
    }

    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.job_id)) {
        groups.set(item.job_id, {
          id: item.job_id,
          job_number: item.job_number,
          name: item.job_name,
          customer_company: item.customer_company,
          designer_name: item.designer_name,
          created_by_name: item.created_by_name,
          deadline: item.deadline,
          production_deadline: item.production_deadline,
        });
      }
    }
    const jobs = [...groups.values()];

    listCard.replaceChildren(
      card({
        title: `${items.length} pending item${items.length === 1 ? '' : 's'} across ${jobs.length} job${jobs.length === 1 ? '' : 's'}`,
        subtitle: 'Only job names are shown — click a job to expand every item and its details',
        body: expandableJobList({
          jobs,
          loadJob: (job) => api(`/api/jobs/${job.id}`),
          renderItemActions: (item) =>
            el(
              'div',
              { class: 'quick-actions' },
              designerStatusButtons(item, () => load()),
              el('button', { class: 'btn xs', type: 'button', onclick: () => openItemDetail({ item, onChanged: () => load() }) }, 'View details')
            ),
          rowClass: (job) => items.some((i) => i.job_id === job.id && i.is_overdue) ? 'row-overdue' : '',
        }),
      })
    );
  }

  await load();
}