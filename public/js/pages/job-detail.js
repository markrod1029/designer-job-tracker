import { api } from '../api.js';
import { state, can } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  dataTable,
  loadingBlock,
  errorBlock,
  statusBadge,
  priorityBadge,
  fmtDate,
  fmtDateTime,
  money,
  progressBar,
  toast,
  confirmDialog,
} from '../ui.js';
import { openJobForm } from '../modal/job-form.js';
import { openItemForm } from '../modal/item-form.js';
import { openItemDetail } from '../modal/item-detail.js';
import { openStatusModal } from '../modal/status.js';
import { navigate } from '../router.js';

export async function renderJobDetail(container, params, query = {}) {
  const jobId = Number(params.id);
  const autoItem = query.item || null;
  const content = el('div', {}, loadingBlock('Loading job details…'));
  container.append(content);
  let job = null;
  let items = [];

  async function load(autoOpenItemId = null) {
    try {
      const data = await api(`/api/jobs/${jobId}`);
      job = data.job;
      items = data.items || [];
      render(data);
      if (autoOpenItemId) {
        const target = items.find((i) => i.id === Number(autoOpenItemId));
        if (target) openDetail(target, null);
      }
    } catch (err) {
      content.replaceChildren(errorBlock(err, () => load()));
    }
  }

  function openDetail(item, after) {
    openItemDetail({
      item,
      onChanged: async (updated) => {
        await load();
        if (after) after();
      },
    });
  }

  function addItem() {
    openItemForm({
      job,
      onSaved: async () => {
        await load();
      },
    });
  }

  const canManageProduction = (item) => ['admin', 'manager', 'customer_service'].includes(state.user.role) && item.status === 'completed';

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

  function render(data) {
    const editAllowed = can.editItems(state.user.role) && !job.archived_at;
    const actions = [
      el('button', { class: 'btn ghost', type: 'button', onclick: () => navigate('/jobs') }, icon('arrowLeft', 15), 'All jobs'),
      editAllowed ? el('button', { class: 'btn', type: 'button', onclick: () => openJobForm({ job, onSaved: () => load() }) }, icon('edit', 15), 'Edit job') : null,
      editAllowed ? el('button', { class: 'btn', type: 'button', onclick: addItem }, icon('plus', 15), 'Add item') : null,
      can.archiveJobs(state.user.role) && !job.archived_at
        ? el(
            'button',
            {
              class: 'btn danger',
              type: 'button',
              onclick: async () => {
                const ok = await confirmDialog({
                  title: 'Archive this job?',
                  message: `${job.job_number} — ${job.name} will be removed from active job lists. Its history remains stored.`,
                  confirmText: 'Archive job',
                  danger: true,
                });
                if (!ok) return;
                try {
                  await api(`/api/jobs/${job.id}/archive`, { method: 'POST' });
                  toast('Job archived', 'success');
                  navigate('/jobs');
                } catch (err) {
                  toast(err.message || 'Could not archive job', 'error');
                }
              },
            },
            icon('archive', 15),
            'Archive'
          )
        : null,
    ];

    const info = el(
      'div',
      { class: 'detail-hero' },
      el(
        'div',
        { style: { minWidth: '0' } },
        el('div', { class: 'flex flex-wrap', style: { gap: '8px' } }, statusBadge(job.overall_status), priorityBadge(job.priority), job.archived_at ? el('span', { class: 'badge inactive' }, 'Archived') : null),
        el('div', { class: 'detail-sub mt-1' }, job.customer_company || 'No company specified'),
        job.description ? el('p', { class: 'small mt-2', style: { maxWidth: '720px' }, text: job.description }) : null,
        job.remarks ? el('p', { class: 'small muted mt-1', text: `Remarks: ${job.remarks}` }) : null
      ),
      el(
        'div',
        { class: 'right', style: { minWidth: '190px' } },
        el('div', { class: 'small muted' }, 'Item progress'),
        el('div', { class: 'stat-value', style: { fontSize: '20px' } }, `${data.progress.completed}/${data.progress.total}`),
        el('div', { style: { marginTop: '6px' } }, progressBar(data.progress.completed, data.progress.total, { green: data.progress.total > 0 && data.progress.completed === data.progress.total }))
      )
    );

    const meta = el(
      'div',
      { class: 'kv-grid mt-3', style: { marginTop: '18px' } },
      kv('Job number', job.job_number),
      kv('Date received', fmtDate(job.date_received)),
      kv('Production deadline', fmtDate(job.production_deadline)),
      kv('Assigned designer', job.designer_name || 'Unassigned'),
      kv('Sales rep', job.created_by_name || '—'),
      kv('Created date', fmtDateTime(job.created_at)),
      kv('Items', String(data.progress.total))
    );

    content.replaceChildren(
      pageHead({ title: job.name, subtitle: `${job.job_number}${job.customer_company ? ` · ${job.customer_company}` : ''}`, actions }),
      card({ body: el('div', { class: 'card-body' }, info, meta) }),
      el('div', { class: 'mt-3', style: { marginTop: '18px' } }),
      card({
        title: `Design items (${items.length})`,
        subtitle: 'All items share the job designer and production deadline',
        actions: [
          editAllowed
            ? el('button', { class: 'btn sm', type: 'button', onclick: addItem }, icon('plus', 14), 'Add item')
            : null,
        ].filter(Boolean),
        body: dataTable({
          columns: [
            { label: 'Item number', render: (i) => el('span', { class: 'cell-mono', text: i.item_number }) },
            {
              label: 'Design item',
              render: (i) =>
                el(
                  'div',
                  {},
                  el('div', { class: 'cell-strong', text: i.name }),
                  i.material || i.size ? el('div', { class: 'cell-sub', text: [i.material, i.size].filter(Boolean).join(' · ') }) : null
                ),
            },
            {
              label: 'Status',
              render: (i) =>
                el('div', { class: 'flex flex-wrap', style: { gap: '5px' } }, statusBadge(i.status), i.is_overdue ? el('span', { class: 'badge overdue' }, 'Overdue') : null),
            },
            {
              label: 'Production',
              render: (i) =>
                el(
                  'div',
                  { class: 'flex flex-wrap', style: { gap: '5px' } },
                  productionBadge(i),
                  i.is_production_overdue ? el('span', { class: 'badge overdue' }, 'Late') : null
                ),
            },
            { label: 'Received', render: (i) => fmtDate(i.date_received) },
            { label: 'Completed', render: (i) => (i.completed_at ? fmtDate(i.completed_at) : '—') },
            { label: 'Cost', numeric: true, render: (i) => money(i.cost) },
            {
              label: '',
              render: (i) =>
                el(
                  'div',
                  { class: 'flex', style: { gap: '4px', justifyContent: 'flex-end' } },
                  el(
                    'button',
                    {
                      class: 'btn xs',
                      type: 'button',
                      onclick: (event) => {
                        event.stopPropagation();
                        openDetail(i);
                      },
                    },
                    'View'
                  ),
                  can.editItems(state.user.role) || (state.user.role === 'designer' && i.designer_id === state.user.id)
                    ? el(
                        'button',
                        {
                          class: 'btn xs',
                          type: 'button',
                          onclick: (event) => {
                            event.stopPropagation();
                            openStatusModal({ item: i, onSaved: async () => { await load(); } });
                          },
                        },
                        state.user.role === 'customer_service' ? 'Revision' : 'Status'
                      )
                    : null,
                  canManageProduction(i)
                    ? el(
                        'button',
                        {
                          class: 'btn xs',
                          type: 'button',
                          onclick: (event) => {
                            event.stopPropagation();
                            toggleProduction(i);
                          },
                        },
                        i.production_status === 'completed' ? 'Reopen' : 'Finish'
                      )
                    : null
                ),
            },
          ],
          rows: items,
          emptyTitle: 'No design items yet',
          emptyText: editAllowed ? 'Add the first design item for this job.' : 'This job has no active items.',
          emptyIcon: 'package',
          emptyAction: editAllowed ? el('button', { class: 'btn primary', type: 'button', onclick: addItem }, icon('plus', 15), 'Add item') : null,
          rowClass: (i) => (i.is_overdue ? 'row-overdue' : ''),
          onRowClick: (i) => openDetail(i),
        }),
      })
    );
  }

  await load(autoItem);
}

function kv(k, v) {
  return el('div', { class: 'kv' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }));
}

function productionBadge(item) {
  if (item.production_status === 'completed') return el('span', { class: 'badge completed' }, 'Finished');
  if (item.status !== 'completed') return el('span', { class: 'badge neutral' }, 'Awaiting design');
  return el('span', { class: 'badge pending' }, 'Pending');
}