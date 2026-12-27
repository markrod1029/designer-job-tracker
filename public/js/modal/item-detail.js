import { api } from '../api.js';
import { state, can } from '../store.js';
import {
  el,
  openModal,
  confirmDialog,
  toast,
  statusBadge,
  fmtDate,
  fmtDateTime,
  money,
  loadingBlock,
  errorBlock,
  progressBar,
  STATUS_META,
} from '../ui.js';
import { openItemForm } from './item-form.js';
import { openStatusModal } from './status.js';

export async function openItemDetail({ item, onChanged = null, onClosed = null }) {
  let current = item;
  const body = el('div', {}, loadingBlock('Loading item details…'));
  const editBtn = el('button', { class: 'btn', type: 'button', onclick: () => edit() }, 'Edit item');
  const statusBtn = el(
    'button',
    { class: 'btn blue', type: 'button', onclick: () => changeStatus() },
    state.user.role === 'customer_service' ? 'Request revision' : 'Update status'
  );
  const productionBtn = el('button', { class: 'btn blue', type: 'button', onclick: () => toggleProduction() }, 'Mark production finished');
  const archiveBtn = el(
    'button',
    {
      class: 'btn danger',
      type: 'button',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Archive this design item?',
          message: `${current.item_number} — ${current.name} will be removed from active lists. Its history is kept in the database.`,
          confirmText: 'Archive item',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/items/${current.id}/archive`, { method: 'POST' });
          toast('Design item archived', 'success');
          modal.close();
          if (onChanged) await onChanged(null);
        } catch (err) {
          toast(err.message || 'Could not archive item', 'error');
        }
      },
    },
    'Archive'
  );

  const modal = openModal({
    title: 'Design item',
    subtitle: current.item_number,
    size: 'md',
    body,
    footer: [
      el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Close'),
      can.editItems(state.user.role) ? editBtn : null,
      archiveBtn,
      statusBtn,
      productionBtn,
    ],
    onClose: () => {
      if (onClosed) onClosed();
    },
  });

  editBtn.classList.toggle('hidden', !can.editItems(state.user.role));
  archiveBtn.classList.toggle('hidden', !can.archiveItems(state.user.role) || Boolean(current.archived_at));
  const canStatus = can.editItems(state.user.role) || (state.user.role === 'designer' && current.designer_id === state.user.id);
  statusBtn.classList.toggle('hidden', !canStatus);
  productionBtn.classList.toggle('hidden', !canManageProduction(current));

  async function load() {
    body.replaceChildren(loadingBlock('Loading item details…'));
    try {
      const [itemData, historyData] = await Promise.all([
        api(`/api/items/${current.id}`),
        api(`/api/items/${current.id}/history`),
      ]);
      current = itemData.item;
      render(current, historyData);
    } catch (err) {
      body.replaceChildren(errorBlock(err, load));
    }
  }

  function render(item, history) {
    modal.overlay.querySelector('.modal-head h2').textContent = item.name;
    modal.overlay.querySelector('.modal-head .sub').textContent = `${item.item_number} · ${item.job_number}`;
    const canStatusNow = can.editItems(state.user.role) || (state.user.role === 'designer' && item.designer_id === state.user.id);
    statusBtn.classList.toggle('hidden', !canStatusNow);
    archiveBtn.classList.toggle('hidden', !can.archiveItems(state.user.role));
    productionBtn.classList.toggle('hidden', !canManageProduction(item));
    productionBtn.textContent = item.production_status === 'completed' ? 'Reopen production' : 'Mark production finished';
    productionBtn.className = item.production_status === 'completed' ? 'btn ghost' : 'btn blue';

    const spec = [
      ['Material', item.material],
      ['Quantity', item.quantity],
      ['Size', item.size],
      ['Lamination', item.lamination],
      ['Color', item.color],
      ['Finishing', item.finishing],
    ];

    const statusHistory = history.status_history || [];
    const assignmentHistory = history.assignment_history || [];
    const events = [
      ...statusHistory.map((h) => ({
        at: h.changed_at,
        kind: h.previous_status ? 'status' : 'created',
        status: h.new_status,
        title: h.previous_status
          ? `${STATUS_META[h.previous_status]?.label || h.previous_status} → ${STATUS_META[h.new_status]?.label || h.new_status}`
          : `Item created as ${STATUS_META[h.new_status]?.label || h.new_status}`,
        meta: `${h.updated_by_name || 'System'}${h.designer_name ? ` · designer ${h.designer_name}` : ''}`,
        remarks: h.remarks,
      })),
      ...assignmentHistory.map((a) => ({
        at: a.changed_at,
        kind: 'assignment',
        status: null,
        title: a.previous_designer_name
          ? `Reassigned from ${a.previous_designer_name} to ${a.new_designer_name || 'Unassigned'}`
          : `Assigned to ${a.new_designer_name || 'Unassigned'}`,
        meta: `${a.changed_by_name || 'System'}${a.note ? ` · ${a.note}` : ''}`,
        remarks: null,
      })),
    ].sort((a, b) => String(a.at).localeCompare(String(b.at)));

    const timeline = events.length
      ? el(
          'div',
          { class: 'timeline' },
          events.map((event) => {
            const cls = event.kind === 'status' && event.status === 'completed' ? 'completed' : event.kind === 'status' && event.status === 'on_hold' ? 'on-hold' : event.kind === 'status' && event.status === 'revision_required' ? 'revision' : '';
            return el(
              'div',
              { class: `timeline-item ${cls}` },
              el('div', { class: 'timeline-title' }, event.title),
              el('div', { class: 'timeline-meta' }, `${fmtDateTime(event.at)} · ${event.meta}`),
              event.remarks ? el('div', { class: 'timeline-remarks', text: event.remarks }) : null
            );
          })
        )
      : el('div', { class: 'muted small' }, 'No status history yet.');

    body.replaceChildren(
      ...[
      el(
        'div',
        { class: 'detail-hero mb-3', style: { marginBottom: '16px' } },
        el(
          'div',
          {},
          el('div', { class: 'flex flex-wrap', style: { gap: '8px' } }, statusBadge(item.status), productionBadge(item), item.is_overdue ? el('span', { class: 'badge overdue' }, 'Overdue') : null, item.is_production_overdue ? el('span', { class: 'badge overdue' }, 'Production overdue') : null),
          el('div', { class: 'detail-sub' }, `${item.job_name}${item.customer_company ? ` · ${item.customer_company}` : ''}`)
        ),
        el('div', { class: 'right' }, el('div', { class: 'small muted' }, 'Assigned designer'), el('div', { class: 'cell-strong', text: item.designer_name || 'Unassigned' }))
      ),
      el(
        'div',
        { class: 'kv-grid mb-3', style: { marginBottom: '18px' } },
        kv('Date received', fmtDate(item.date_received)),
        kv('Start date', fmtDate(item.start_date)),
        kv('Completed', item.completed_at ? fmtDateTime(item.completed_at) : '—'),
        kv('Days pending', item.days_pending === null || item.days_pending === undefined ? '—' : `${item.days_pending} days`),
        kv('Working days taken', item.working_days === null || item.working_days === undefined ? '—' : `${item.working_days} days`),
        kv('Cost', money(item.cost)),
        kv('Status', STATUS_META[item.status]?.label || item.status),
        kv('Sales rep', item.created_by_name || '—'),
        kv('Production deadline', fmtDate(item.production_deadline)),
        kv('Production', productionBadge(item)),
        kv(
          'Production finished',
          item.production_completed_at
            ? `${fmtDateTime(item.production_completed_at)}${item.production_completed_by_name ? ` · ${item.production_completed_by_name}` : ''}`
            : '—'
        )
      ),
      el(
        'div',
        { class: 'form-section-title', text: 'Production specification' },
        el('div', { class: 'kv-grid mb-3', style: { marginBottom: '16px' } }, spec.map(([k, v]) => kv(k, v || '—')))
      ),
      item.description ? el('div', { class: 'mb-2' }, el('div', { class: 'form-section-title', text: 'Description' }), el('p', { class: 'small', text: item.description })) : null,
      item.remarks ? el('div', { class: 'mb-2' }, el('div', { class: 'form-section-title', text: 'Remarks' }), el('p', { class: 'small', text: item.remarks })) : null,
      el('div', { class: 'divider' }),
      el('div', { class: 'form-section-title', text: 'Activity history' }),
      timeline
      ].filter(Boolean)
    );
  }

  function edit() {
    openItemForm({
      job: { id: current.job_id, job_number: current.job_number, name: current.job_name, priority: current.priority, date_received: current.date_received },
      item: current,
      onSaved: async (updated) => {
        current = { ...current, ...updated };
        await load();
        if (onChanged) await onChanged(updated);
      },
    });
  }

  function changeStatus() {
    openStatusModal({
      item: current,
      onSaved: async (updated) => {
        current = { ...current, ...updated };
        await load();
        if (onChanged) await onChanged(updated);
      },
    });
  }

  async function toggleProduction() {
    const nextCompleted = current.production_status !== 'completed';
    if (!nextCompleted) {
      const ok = await confirmDialog({
        title: 'Reopen production?',
        message: `${current.item_number} — ${current.name} will be marked as not finished in production.`,
        confirmText: 'Reopen production',
        danger: true,
      });
      if (!ok) return;
    }
    productionBtn.disabled = true;
    try {
      const data = await api(`/api/items/${current.id}/production`, { method: 'POST', body: { completed: nextCompleted } });
      toast(nextCompleted ? 'Production marked as finished' : 'Production reopened', 'success');
      await load();
      if (onChanged) await onChanged(data.item);
    } catch (err) {
      toast(err.message || 'Could not update production', 'error');
    } finally {
      productionBtn.disabled = false;
    }
  }

  await load();
  return modal;
}

function kv(k, v) {
  return el('div', { class: 'kv' }, el('div', { class: 'k', text: k }), el('div', { class: 'v' }, v instanceof Node ? v : String(v)));
}

function canManageProduction(item) {
  return ['admin', 'manager', 'customer_service'].includes(state.user.role) && !item.archived_at && item.status === 'completed';
}

function productionBadge(item) {
  if (item.production_status === 'completed') return el('span', { class: 'badge completed' }, 'Production finished');
  if (item.status !== 'completed') return el('span', { class: 'badge neutral' }, 'Awaiting design');
  return el('span', { class: 'badge pending' }, 'Production pending');
}