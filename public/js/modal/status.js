import { api } from '../api.js';
import { state } from '../store.js';
import { el, openModal, statusBadge, toast, textarea, formErrorBox, showFormError, STATUS_META } from '../ui.js';

const FLOW = ['pending', 'in_progress', 'on_hold', 'revision_required', 'completed'];

const DESCRIPTIONS = {
  pending: 'Not started yet',
  in_progress: 'Designer is actively working on it',
  on_hold: 'Paused — a remark is required',
  revision_required: 'Changes requested — a remark is required',
  completed: 'Finished — completion time is recorded',
};

export function openStatusModal({ item, initialStatus = null, onSaved = null }) {
  const errorBox = formErrorBox();
  let selected = initialStatus && initialStatus !== item.status ? initialStatus : null;
  const remark = textarea('remarks', {
    value: '',
    rows: 3,
    placeholder: 'Optional progress remark. Required when putting on hold or requesting revision.',
  });
  const choiceGrid = el('div', { class: 'status-choice-grid' });
  const isSalesRep = state.user.role === 'customer_service';
  const availableStatuses = isSalesRep ? FLOW.filter((s) => s === 'revision_required') : FLOW;

  const choices = availableStatuses.filter((s) => s !== item.status).map((status) => {
    const meta = STATUS_META[status];
    const btn = el(
      'button',
      {
        class: `status-choice ${selected === status ? 'selected' : ''}`,
        type: 'button',
        onclick: () => {
          selected = status;
          for (const node of choiceGrid.querySelectorAll('.status-choice')) node.classList.remove('selected');
          btn.classList.add('selected');
        },
      },
      el('span', { class: `badge ${meta.cls}` }, meta.label),
      el('span', { class: 'status-choice-desc', text: DESCRIPTIONS[status] })
    );
    return btn;
  });
  choiceGrid.append(...choices);
  if (!choices.length) {
    choiceGrid.append(el('div', { class: 'muted small' }, 'This item is already waiting for a revision.'));
  }

  const body = el(
    'div',
    {},
    el(
      'div',
      { class: 'item-block mb-3', style: { marginBottom: '16px' } },
      el('div', { class: 'flex flex-wrap', style: { gap: '8px' } }, statusBadge(item.status), el('span', { class: 'muted small', text: `${item.item_number} · ${item.job_number}` })),
      el('div', { class: 'cell-strong mt-1', text: item.name })
    ),
    item.status === 'completed'
      ? el('div', { class: 'status-note mb-2' }, 'This item is completed. Reopening it keeps its previous completion in the history.')
      : null,
    isSalesRep
      ? el('div', { class: 'status-note mb-2' }, 'Sales representatives can request a revision. The assigned designer updates design progress and marks the design completed before production can be checked in.')
      : null,
    el('div', { class: 'form-section-title', text: 'New status' }),
    choiceGrid,
    el('div', { class: 'mt-2' }),
    remark,
    errorBox
  );

  const updateBtn = el('button', { class: 'btn primary', type: 'button' }, isSalesRep ? 'Request revision' : 'Update status');
  const modal = openModal({
    title: isSalesRep ? 'Request a revision' : 'Update item status',
    subtitle: `${item.name} · ${item.job_number}`,
    body,
    footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), updateBtn],
  });

  async function submit() {
    errorBox.classList.add('hidden');
    if (!selected) return showFormError(errorBox, 'Choose a new status');
    if ((selected === 'on_hold' || selected === 'revision_required') && !remark.value.trim()) {
      return showFormError(errorBox, 'Please add a remark explaining why this item is on hold or needs revision');
    }
    updateBtn.disabled = true;
    updateBtn.textContent = '';
    updateBtn.append(el('span', { class: 'spinner' }), 'Updating…');
    try {
      const data = await api(`/api/items/${item.id}/status`, {
        method: 'POST',
        body: { status: selected, remarks: remark.value.trim() || null },
      });
      modal.close();
      toast(`Item moved to ${STATUS_META[selected].label}`, 'success');
      if (onSaved) await onSaved(data.item);
    } catch (err) {
      showFormError(errorBox, err.message || 'Could not update status');
      updateBtn.disabled = false;
      updateBtn.textContent = isSalesRep ? 'Request revision' : 'Update status';
    }
  }

  updateBtn.addEventListener('click', submit);
  return modal;
}

export async function quickStatus(item, status, onSaved) {
  try {
    const data = await api(`/api/items/${item.id}/status`, {
      method: 'POST',
      body: { status, remarks: null },
    });
    toast(`Moved to ${STATUS_META[status].label}`, 'success');
    if (onSaved) await onSaved(data.item);
    return data.item;
  } catch (err) {
    toast(err.message || 'Could not update status', 'error');
    return null;
  }
}