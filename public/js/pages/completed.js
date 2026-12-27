import { api, downloadFile } from '../api.js';
import { state, can, loadDesigners } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  loadingBlock,
  errorBlock,
  input,
  select,
  designerOptions,
  buildQuery,
  toast,
  debounce,
} from '../ui.js';
import { expandableJobList } from '../expandable-job-list.js';
import { designerStatusButtons } from '../designer-actions.js';

export async function renderCompleted(container, params, query) {
  const filters = {
    q: query.q || '',
    designer: query.designer || '',
    customer: query.customer || '',
    from: query.from || '',
    to: query.to || '',
  };
  if (state.user.role !== 'designer') {
    try {
      await loadDesigners();
    } catch {
      // ignore
    }
  }
  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading finished jobs…')));
  const summaryEl = el('div', { class: 'flex flex-wrap', style: { marginBottom: '14px' } });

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
              await downloadFile(`/api/export/completed${buildQuery(filters)}`, 'completed-items.xlsx');
              toast('Finished items exported', 'success');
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

  const searchField = input('q', { value: filters.q, placeholder: 'Search job name, company or designer…' });
  searchField.addEventListener('input', debounce(() => { filters.q = searchField.value.trim(); load(); }, 260));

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
    el('div', { class: 'field' }, el('label', {}, 'Finished from'), (() => {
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
    pageHead({ title: 'Finished Jobs', subtitle: 'Click a job name to expand or collapse the items that were completed for that job', actions }),
    filterBar,
    summaryEl,
    listCard
  );

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading finished jobs…')));
    try {
      const data = await api(`/api/finished-jobs${buildQuery(filters)}`);
      render(data);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    const jobs = data.jobs || [];
    summaryEl.replaceChildren(
      ...[
        el('span', { class: 'badge completed', text: `${jobs.length} finished job${jobs.length === 1 ? '' : 's'}` }),
        data.summary?.items ? el('span', { class: 'badge neutral', text: `${data.summary.items} items` }) : null,
      ].filter(Boolean)
    );

    if (!jobs.length) {
      listCard.replaceChildren(
        card({
          title: 'No finished jobs found',
          subtitle: 'A job appears here once every one of its design items is completed.',
          body: el('div', { class: 'empty-state' }, el('div', { class: 'empty-icon' }, icon('checkCircle', 24)), el('h3', {}, 'Nothing finished yet'), el('p', {}, 'Finished jobs will be listed here by job name.')),
        })
      );
      return;
    }

    listCard.replaceChildren(
      card({
        title: `${jobs.length} finished job${jobs.length === 1 ? '' : 's'}`,
        subtitle: 'Only job names are shown — expand a job to see every item and its full details',
        body: expandableJobList({
          jobs,
          renderItemActions: (item) => {
            const buttons = designerStatusButtons(item, () => load());
            return buttons.length ? el('div', { class: 'quick-actions' }, buttons) : null;
          },
        }),
      })
    );
  }

  await load();
}
