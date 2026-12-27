import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  loadingBlock,
  errorBlock,
  emptyState,
  input,
  select,
  buildQuery,
  toast,
  fmtDate,
  fmtDateTime,
  confirmDialog,
  debounce,
  openModal,
  fieldWrap,
  formErrorBox,
  showFormError,
} from '../ui.js';
import { expandableJobList } from '../expandable-job-list.js';
import { openItemDetail } from '../modal/item-detail.js';

export async function renderProduction(container, params, query) {
  const filters = {
    q: query.q || '',
    customer: query.customer || '',
    due: query.due || '',
    sort: ['due_asc', 'due_desc', 'newest'].includes(query.sort) ? query.sort : 'due_asc',
  };
  const isAdmin = state.user?.role === 'admin';
  const defaultView = isAdmin ? 'all' : 'pending';
  let view =
    ['all', 'pending', 'completed', 'overdue', 'design'].includes(query.view) ? query.view : defaultView;
  if (view === 'all' && !isAdmin) view = 'pending';

  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading production items…')));
  const summaryEl = el('div', { class: 'flex flex-wrap', style: { marginBottom: '14px' } });
  const markAllBtn = el('button', { class: 'btn primary', type: 'button', disabled: true, onclick: () => markAllFinished() }, icon('checkCircle', 15), 'Mark all finished');
  let currentJobs = [];

  const searchField = input('q', { value: filters.q, placeholder: 'Search job, company, item or designer…' });
  searchField.addEventListener('input', debounce(() => { filters.q = searchField.value.trim(); load(); }, 260));

  const companyField = input('customer', { value: filters.customer, placeholder: 'Company' });
  companyField.addEventListener('change', () => { filters.customer = companyField.value.trim(); load(); });

  const dueField = input('due', { type: 'date', value: filters.due });
  dueField.addEventListener('change', () => { filters.due = dueField.value; load(); });

  const sortField = select(
    'sort',
    [
      { value: 'due_asc', label: 'Production due · soonest first' },
      { value: 'due_desc', label: 'Production due · latest first' },
      { value: 'newest', label: 'Newest job first' },
    ],
    { value: filters.sort }
  );
  sortField.addEventListener('change', () => { filters.sort = sortField.value; load(); });

  const tabsEl = el('div', { class: 'tabs', style: { marginBottom: '0' } });
  function tabBtn(label, active, onclick) {
    return el('button', { class: `tab ${active ? 'active' : ''}`, type: 'button', onclick }, label);
  }
  function syncTabs() {
    tabsEl.replaceChildren(
      ...[
        isAdmin ? tabBtn('All', view === 'all', () => { view = 'all'; syncTabs(); load(); }) : null,
        tabBtn('Awaiting production', view === 'pending', () => { view = 'pending'; syncTabs(); load(); }),
        tabBtn('Production finished', view === 'completed', () => { view = 'completed'; syncTabs(); load(); }),
        tabBtn('With designer', view === 'design', () => { view = 'design'; syncTabs(); load(); }),
        tabBtn('Overdue', view === 'overdue', () => { view = 'overdue'; syncTabs(); load(); }),
      ].filter(Boolean)
    );
  }
  syncTabs();

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field search-field' }, el('label', {}, 'Search'), searchField),
    el('div', { class: 'field' }, el('label', {}, 'Company'), companyField),
    el('div', { class: 'field' }, el('label', {}, 'Production due date'), dueField),
    el('div', { class: 'field' }, el('label', {}, 'Sort by'), sortField),
    el(
      'div',
      { class: 'filter-actions' },
      tabsEl,
      el(
        'button',
        {
          class: 'btn ghost',
          type: 'button',
          onclick: () => {
            filters.q = '';
            filters.customer = '';
            filters.due = '';
            filters.sort = 'due_asc';
            searchField.value = '';
            companyField.value = '';
            dueField.value = '';
            sortField.value = 'due_asc';
            view = defaultView;
            syncTabs();
            load();
          },
        },
        'Reset'
      )
    )
  );

  container.append(
    pageHead({
      title: 'Production Check-in',
      subtitle: 'Jobs the designer has finished — set the production deadline and check items in as production completes',
      actions: [
        markAllBtn,
        el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh'),
      ],
    }),
    filterBar,
    summaryEl,
    listCard
  );

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading production items…')));
    const queryParams = { q: filters.q, customer: filters.customer, due: filters.due, sort: filters.sort };
    if (view === 'all') {
      queryParams.stage = 'all';
    } else if (view === 'design') {
      queryParams.stage = 'design';
    } else {
      if (view === 'completed') queryParams.production = 'completed';
      else queryParams.production = 'pending';
      if (view === 'overdue') queryParams.overdue = 'true';
    }
    try {
      const data = await api(`/api/production${buildQuery(queryParams)}`);
      render(data);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function readyItemIds() {
    return currentJobs.flatMap((job) => job.items || [])
      .filter((item) => item.status === 'completed' && item.production_status !== 'completed')
      .map((item) => item.id);
  }

  function syncMarkAll() {
    markAllBtn.disabled = readyItemIds().length === 0;
  }

  async function markAllFinished() {
    const ids = readyItemIds();
    if (!ids.length) return;
    const ok = await confirmDialog({
      title: 'Mark all finished?',
      message: `${ids.length} item${ids.length === 1 ? '' : 's'} in the current view will be marked as finished in production.`,
      confirmText: 'Mark all finished',
    });
    if (!ok) return;
    markAllBtn.disabled = true;
    try {
      const result = await api('/api/items/production/bulk', { method: 'POST', body: { item_ids: ids } });
      const updated = result.updated?.length || 0;
      const skipped = result.skipped?.length || 0;
      toast(
        `Marked ${updated} item${updated === 1 ? '' : 's'} finished${skipped ? ` · ${skipped} skipped` : ''}`,
        updated ? 'success' : 'info'
      );
      await load();
    } catch (err) {
      toast(err.message || 'Could not finish the production items', 'error');
      syncMarkAll();
    }
  }

  async function toggleProduction(item) {
    const completed = item.production_status !== 'completed';
    if (!completed) {
      const ok = await confirmDialog({
        title: 'Reopen production?',
        message: `${item.item_number} — ${item.name} will be marked as not finished in production.`,
        confirmText: 'Reopen production',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      await api(`/api/items/${item.id}/production`, { method: 'POST', body: { completed } });
      toast(completed ? 'Production marked as finished' : 'Production reopened', 'success');
      await load();
    } catch (err) {
      toast(err.message || 'Could not update production', 'error');
    }
  }

  function openDeadlineEditor(job) {
    const productionField = input('production_deadline', { type: 'date', value: job.production_deadline || '' });
    const errBox = formErrorBox();
    const modal = openModal({
      title: job.production_deadline ? 'Update production deadline' : 'Set production deadline',
      subtitle: `${job.job_number} — ${job.name}`,
      body: el(
        'div',
        {},
        fieldWrap('Production deadline', productionField, { hint: 'The deadline applies to every item in this job.' }),
        errBox
      ),
      footer: [
        el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Cancel'),
        el(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            onclick: async () => {
              try {
                await api(`/api/jobs/${job.id}`, {
                  method: 'PATCH',
                  body: { production_deadline: productionField.value || null },
                });
                modal.close();
                toast('Production deadline saved', 'success');
                await load();
              } catch (err) {
                showFormError(errBox, err.message || 'Could not save the production deadline');
              }
            },
          },
          'Save deadline'
        ),
      ],
    });
  }

  function render(data) {
    const jobs = data.jobs || [];
    currentJobs = jobs;
    syncMarkAll();
    const summary = data.summary || { jobs: jobs.length, awaiting: 0, finished: 0, overdue: 0, design_pending: 0 };
    summaryEl.replaceChildren(
      ...[
        el('span', { class: 'badge neutral', text: `${jobs.length} job${jobs.length === 1 ? '' : 's'}${view === 'design' ? ' with designers' : view === 'all' ? ' total' : ' in production'}` }),
        view === 'design' || (view === 'all' && summary.design_pending > 0)
          ? el('span', { class: 'badge pending', text: `${summary.design_pending || 0} items still in design` })
          : null,
        view === 'design' ? null : el('span', { class: 'badge pending', text: `${summary.awaiting} awaiting production` }),
        view === 'design' ? null : el('span', { class: 'badge completed', text: `${summary.finished} finished` }),
        view !== 'design' && summary.overdue ? el('span', { class: 'badge overdue', text: `${summary.overdue} production overdue` }) : null,
      ].filter(Boolean)
    );

    if (!jobs.length) {
      listCard.replaceChildren(
        emptyState({
          title:
            view === 'all'
              ? 'No jobs found'
              : view === 'completed'
                ? 'No finished production yet'
                : view === 'overdue'
                  ? 'No production is overdue'
                  : view === 'design'
                    ? 'No jobs are fully with a designer'
                    : 'Nothing waiting for production',
          text:
            view === 'all'
              ? 'All active jobs across design and production will appear here.'
              : view === 'completed'
                ? 'Jobs appear here once the sales representative marks their production finished.'
                : view === 'design'
                  ? 'Jobs appear here while every one of their items is still in design.'
                  : 'A job appears here as soon as the designer finishes its design.',
          iconName: view === 'overdue' ? 'checkCircle' : 'package',
        })
      );
      return;
    }

    listCard.replaceChildren(
      el(
        'div',
        { class: 'card-body' },
        expandableJobList({
          jobs,
          renderJobActions: jobActions,
          renderItemActions: itemActions,
          rowClass: (job) => (job.items || []).some((i) => i.status === 'completed' && i.is_production_overdue) ? 'row-overdue' : '',
        })
      )
    );
  }

  function jobActions(job) {
    const items = job.items || [];
    const designDone = items.filter((i) => i.status === 'completed').length;
    const productionDone = items.filter((i) => i.status === 'completed' && i.production_status === 'completed').length;
    const overdue = items.filter((i) => i.status === 'completed' && i.is_production_overdue).length;
    const allDesignDone = items.length > 0 && designDone === items.length;

    let deadlineAction;
    if (state.user.role === 'customer_service' && !allDesignDone) {
      deadlineAction = el('span', { class: 'small muted', text: 'Deadline after design finishes' });
    } else {
      deadlineAction = el(
        'button',
        { class: 'btn xs', type: 'button', onclick: () => openDeadlineEditor(job) },
        icon('clock', 12),
        job.production_deadline ? 'Edit date' : 'Set date'
      );
    }

    return el(
      'div',
      { class: 'flex flex-wrap', style: { gap: '7px', alignItems: 'center' } },
      el('span', { class: 'badge neutral', text: `Design ${designDone}/${items.length}` }),
      el('span', { class: `badge ${productionDone > 0 && productionDone === designDone ? 'completed' : 'pending'}`, text: `Production ${productionDone}/${designDone}` }),
      overdue ? el('span', { class: 'badge overdue', text: `${overdue} overdue` }) : null,
      job.production_deadline ? el('span', { class: 'badge neutral', text: `Production due ${fmtDate(job.production_deadline)}` }) : el('span', { class: 'badge neutral', text: 'No production deadline' }),
      deadlineAction
    );
  }

  function itemActions(item) {
    if (item.status !== 'completed') return el('span', { class: 'small muted', text: 'Awaiting design' });
    return el(
      'div',
      { class: 'flex', style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      item.production_status === 'completed' && item.production_completed_at
        ? el('span', { class: 'small muted', text: `${fmtDateTime(item.production_completed_at)}${item.production_completed_by_name ? ` · ${item.production_completed_by_name}` : ''}` })
        : null,
      el(
        'button',
        { class: 'btn xs', type: 'button', onclick: () => toggleProduction(item) },
        item.production_status === 'completed' ? 'Reopen' : 'Mark finished'
      ),
      el(
        'button',
        { class: 'btn xs', type: 'button', onclick: () => openItemDetail({ item, onChanged: () => load() }) },
        icon('eye', 12),
        'Details'
      )
    );
  }

  await load();
}
