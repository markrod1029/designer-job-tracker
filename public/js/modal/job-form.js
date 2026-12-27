import { api } from '../api.js';
import { loadDesigners } from '../store.js';
import {
  el,
  openModal,
  fieldWrap,
  input,
  textarea,
  select,
  designerOptions,
  formValues,
  formErrorBox,
  showFormError,
  toast,
  todayStr,
} from '../ui.js';

const PRIORITY_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

export async function openJobForm({ job = null, onSaved = null }) {
  try {
    await loadDesigners();
  } catch {
    // designers are optional; the job can stay unassigned
  }
  const isEdit = Boolean(job);
  const errorBox = formErrorBox();
  const form = el('form', { class: 'form-grid', novalidate: true });
  const itemList = el('div', {});
  let itemRows = [];

  form.append(
    fieldWrap('Job name', input('name', { value: job?.name || '', placeholder: 'e.g. ABC Company Packaging Design', required: true }), { required: true, span: true }),
    fieldWrap('Customer / company', input('customer_company', { value: job?.customer_company || '', placeholder: 'Company name' })),
    fieldWrap('Assigned designer', select('designer_id', designerOptions(), { value: job?.designer_id || '', placeholder: 'Unassigned' })),
    fieldWrap('Date received', input('date_received', { type: 'date', value: job?.date_received || todayStr(), required: true }), { required: true }),
    isEdit
      ? fieldWrap('Production deadline', input('production_deadline', { type: 'date', value: job?.production_deadline || '' }))
      : null,
    fieldWrap('Job priority', select('priority', PRIORITY_OPTIONS, { value: job?.priority || 'normal' })),
    fieldWrap('Job description', textarea('description', { value: job?.description || '', rows: 2, placeholder: 'Scope of the job' }), { span: true }),
    fieldWrap('Job remarks', textarea('remarks', { value: job?.remarks || '', rows: 2, placeholder: 'Internal notes' }), { span: true })
  );

  if (!isEdit) {
    const addBtn = el('button', { class: 'btn', type: 'button', onclick: () => addItemRow() }, 'Add item');
    form.append(
      el(
        'div',
        { class: 'span-2' },
        el('div', { class: 'flex', style: { justifyContent: 'space-between', marginBottom: '10px' } }, el('div', { class: 'form-section-title', style: { margin: '4px 0' }, text: 'Design items' }), addBtn),
        el('div', { class: 'status-note', style: { marginBottom: '12px' } }, 'All items in this job share the assigned designer. The production deadline is set later by customer service once the designer has finished. Add the production details for each item below; items can also be added later.'),
        itemList
      )
    );
  }

  form.append(el('div', { class: 'span-2' }, errorBox));

  const submitBtn = el('button', { class: 'btn primary', type: 'button' }, isEdit ? 'Save changes' : 'Create job');
  const modal = openModal({
    title: isEdit ? 'Edit job' : 'New customer job',
    subtitle: isEdit ? `${job.job_number} · ${job.name}` : 'Job numbers are generated automatically',
    size: 'lg',
    body: form,
    footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), submitBtn],
  });

  function addItemRow(prefill = null) {
    const index = itemRows.length + 1;
    const block = el('div', { class: 'item-block' });

    const fields = {
      name: input('item_name', { value: prefill?.name || '', placeholder: 'e.g. Paper Bag' }),
      material: input('item_material', { value: prefill?.material || '', placeholder: 'e.g. 250gsm art card' }),
      quantity: input('item_quantity', { value: prefill?.quantity || '', placeholder: 'e.g. 1,000 pcs' }),
      size: input('item_size', { value: prefill?.size || '', placeholder: 'e.g. 210 × 297 mm' }),
      lamination: input('item_lamination', { value: prefill?.lamination || '', placeholder: 'e.g. Matte' }),
      color: input('item_color', { value: prefill?.color || '', placeholder: 'e.g. CMYK' }),
      finishing: input('item_finishing', { value: prefill?.finishing || '', placeholder: 'e.g. Spot UV' }),
      cost: input('item_cost', { type: 'number', min: 0, step: '0.01', value: prefill?.cost ?? '', placeholder: '0.00' }),
      remarks: input('item_remarks', { value: prefill?.remarks || '', placeholder: 'Special instructions' }),
    };

    const removeBtn = el(
      'button',
      {
        class: 'btn ghost sm',
        type: 'button',
        onclick: () => {
          block.remove();
          itemRows = itemRows.filter((r) => r.block !== block);
          renumber();
        },
      },
      'Remove'
    );

    block.append(
      el('div', { class: 'item-block-head' }, el('div', { class: 'flex' }, el('span', { class: 'idx', text: String(index) }), el('span', { class: 'cell-strong', text: `Design item ${index}` })), removeBtn),
      el(
        'div',
        { class: 'form-grid' },
        fieldWrap('Item name', fields.name, { required: true, span: true }),
        fieldWrap('Material', fields.material),
        fieldWrap('Quantity', fields.quantity),
        fieldWrap('Size', fields.size),
        fieldWrap('Lamination', fields.lamination),
        fieldWrap('Color', fields.color),
        fieldWrap('Finishing', fields.finishing),
        fieldWrap('Cost', fields.cost),
        fieldWrap('Remarks', fields.remarks, { span: true })
      )
    );
    itemRows.push({ block, fields });
    itemList.append(block);
    renumber();
    return block;
  }

  function renumber() {
    itemRows.forEach((row, i) => {
      row.block.querySelector('.idx').textContent = String(i + 1);
      row.block.querySelector('.cell-strong').textContent = `Design item ${i + 1}`;
    });
    const counter = itemList.querySelectorAll('.item-block').length;
    if (counter) itemList.parentElement.querySelector('.form-section-title').textContent = `Design items (${counter})`;
    else itemList.parentElement.querySelector('.form-section-title').textContent = 'Design items';
  }

  if (!isEdit) {
    addItemRow();
    renumber();
  }

  async function submit() {
    errorBox.classList.add('hidden');
    const values = formValues(form);
    if (!values.name) return showFormError(errorBox, 'Job name is required');
    const payload = {
      name: values.name,
      customer_company: values.customer_company || null,
      designer_id: values.designer_id ? Number(values.designer_id) : null,
      date_received: values.date_received,
      production_deadline: values.production_deadline || null,
      priority: values.priority,
      description: values.description || null,
      remarks: values.remarks || null,
    };
    if (!isEdit) {
      payload.items = itemRows
        .map((row) => {
          const f = row.fields;
          const name = f.name.value.trim();
          if (!name) return null;
          return {
            name,
            material: f.material.value.trim() || null,
            quantity: f.quantity.value.trim() || null,
            size: f.size.value.trim() || null,
            lamination: f.lamination.value.trim() || null,
            color: f.color.value.trim() || null,
            finishing: f.finishing.value.trim() || null,
            cost: f.cost.value === '' ? null : f.cost.value,
            remarks: f.remarks.value.trim() || null,
          };
        })
        .filter(Boolean);
      if (itemRows.some((row) => !row.fields.name.value.trim())) {
        return showFormError(errorBox, 'Give every design item a name, or remove the empty item row');
      }
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), isEdit ? 'Saving…' : 'Creating…');
    try {
      const data = isEdit
        ? await api(`/api/jobs/${job.id}`, { method: 'PATCH', body: payload })
        : await api('/api/jobs', { method: 'POST', body: payload });
      modal.close();
      toast(isEdit ? 'Job updated' : `Job created with ${payload.items.length} item${payload.items.length === 1 ? '' : 's'}`, 'success');
      if (onSaved) await onSaved(isEdit ? { job: data.job, items: [] } : data);
    } catch (err) {
      showFormError(errorBox, err.message || 'Could not save the job');
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Save changes' : 'Create job';
    }
  }

  submitBtn.addEventListener('click', submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  setTimeout(() => form.querySelector('input[name="name"]').focus(), 60);
  return modal;
}