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

export async function renderJobs(container, params, query) {
  const filters = {
    q: query.q || query.search || '',
    customer: query.customer || '',
    priority: query.priority || '',
    status: query.status || '',
    designer: query.designer || '',
    from: query.from || '',
    to: query.to || '',
  };
  try {
    await loadDesigners();
  } catch {
    // ignore
  }

  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading jobs…')));
  const refreshBtn = el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh');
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
              await downloadFile(`/api/export/jobs${buildQuery(filters)}`, 'jobs.xlsx');
              toast('Jobs exported to Excel', 'success');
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
  actions.push(el('button', { class: 'btn primary', type: 'button', onclick: createJob }, icon('plus', 15), 'New job'));

  const searchField = input('q', { value: filters.q, placeholder: 'Search job number, name or company…' });
  searchField.addEventListener('input', debounce(() => { filters.q = searchField.value.trim(); load(); }, 260));

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field search-field' }, el('label', {}, 'Search'), searchField),
    el('div', { class: 'field' }, el('label', {}, 'Company'), (() => {
      const i = input('customer', { value: filters.customer, placeholder: 'Company' });
      i.addEventListener('change', () => { filters.customer = i.value.trim(); load(); });
      return i;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Designer'), (() => {
      const s = select('designer', designerOptions({ includeAll: true }), { value: filters.designer });
      s.addEventListener('change', () => { filters.designer = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Priority'), (() => {
      const s = select('priority', [{ value: '', label: 'All' }, ...PRIORITIES], { value: filters.priority });
      s.addEventListener('change', () => { filters.priority = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Item status'), (() => {
      const s = select('status', [{ value: '', label: 'All' }, ...STATUSES], { value: filters.status });
      s.addEventListener('change', () => { filters.status = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'From'), (() => {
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
            load();
          },
        },
        'Reset'
      )
    )
  );

  container.append(
    pageHead({ title: 'Job Management', subtitle: 'Customer jobs and all design items inside them', actions }),
    filterBar,
    listCard
  );

  function createJob() {
    openJobForm({
      onSaved: (data) => {
        if (data?.job?.id) navigate(`/jobs/${data.job.id}`);
        else load();
      },
    });
  }

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading jobs…')));
    try {
      const data = await api(`/api/jobs${buildQuery(filters)}`);
      renderList(data.jobs || []);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function renderList(jobs) {
    if (!jobs.length) {
      listCard.replaceChildren(
        emptyState({
          title: 'No jobs match your filters',
          text: 'Create a new customer job or adjust the search filters.',
          iconName: 'clipboard',
          action: el('button', { class: 'btn primary', type: 'button', onclick: createJob }, icon('plus', 15), 'New job'),
        })
      );
      return;
    }

    listCard.replaceChildren(
      card({
        title: `${jobs.length} job${jobs.length === 1 ? '' : 's'}`,
        subtitle: 'Only job names are shown — click a job to expand every item and its details',
        body: expandableJobList({
          jobs,
          loadJob: (job) => api(`/api/jobs/${job.id}`),
          renderJobActions: (job) =>
            el('button', { class: 'btn xs', type: 'button', onclick: () => navigate(`/jobs/${job.id}`) }, 'Open job page'),
          rowClass: (job) => (job.overall_status === 'overdue' ? 'row-overdue' : ''),
        }),
      })
    );
  }

  await load();
}