import { api } from '../api.js';
import { el, openModal, fieldWrap, input, textarea, formValues, formErrorBox, showFormError, toast, todayStr } from '../ui.js';

export function openItemForm({ job, item = null, onSaved = null }) {
  const isEdit = Boolean(item);
  const errorBox = formErrorBox();
  const form = el('form', { class: 'form-grid', novalidate: true });
  const submitBtn = el('button', { class: 'btn primary', type: 'button' }, isEdit ? 'Save changes' : 'Add design item');

  form.append(
    fieldWrap('Item name', input('name', { value: item?.name || '', placeholder: 'e.g. Paper Bag', required: true }), { required: true, span: true }),
    fieldWrap('Date received', input('date_received', { type: 'date', value: item?.date_received || job.date_received || todayStr(), required: true }), { required: true }),
    el('div', { class: 'span-2 status-note' }, 'The assigned designer, priority and production deadline come from the job. Edit the job to change them.'),
    el('div', { class: 'span-2' }, el('div', { class: 'form-section-title', text: 'Production specification' })),
    fieldWrap('Material', input('material', { value: item?.material || '', placeholder: 'e.g. 250gsm art card' })),
    fieldWrap('Quantity', input('quantity', { value: item?.quantity || '', placeholder: 'e.g. 1,000 pcs' })),
    fieldWrap('Size', input('size', { value: item?.size || '', placeholder: 'e.g. 210 × 297 mm' })),
    fieldWrap('Lamination', input('lamination', { value: item?.lamination || '', placeholder: 'e.g. Matte' })),
    fieldWrap('Color', input('color', { value: item?.color || '', placeholder: 'e.g. CMYK + Pantone 185C' })),
    fieldWrap('Finishing', input('finishing', { value: item?.finishing || '', placeholder: 'e.g. Spot UV, foil stamping' })),
    fieldWrap('Cost', input('cost', { type: 'number', value: item?.cost ?? '', min: 0, step: '0.01', placeholder: '0.00' })),
    fieldWrap('Description', textarea('description', { value: item?.description || '', rows: 2, placeholder: 'What needs to be designed?' }), { span: true }),
    fieldWrap('Remarks / special instructions', textarea('remarks', { value: item?.remarks || '', rows: 2, placeholder: 'Anything the designer should know' }), { span: true }),
    el('div', { class: 'span-2' }, errorBox)
  );

  const modal = openModal({
    title: isEdit ? 'Edit design item' : 'Add design item',
    subtitle: `${job.job_number} · ${job.name}`,
    size: 'md',
    body: form,
    footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), submitBtn],
  });

  async function submit() {
    errorBox.classList.add('hidden');
    const values = formValues(form);
    if (!values.name) return showFormError(errorBox, 'Item name is required');
    const payload = {
      name: values.name,
      date_received: values.date_received,
      material: values.material || null,
      quantity: values.quantity || null,
      size: values.size || null,
      lamination: values.lamination || null,
      color: values.color || null,
      finishing: values.finishing || null,
      cost: values.cost === '' ? null : values.cost,
      description: values.description || null,
      remarks: values.remarks || null,
    };
    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), 'Saving…');
    try {
      const data = isEdit
        ? await api(`/api/items/${item.id}`, { method: 'PATCH', body: payload })
        : await api(`/api/jobs/${job.id}/items`, { method: 'POST', body: payload });
      modal.close();
      toast(isEdit ? 'Design item updated' : 'Design item added', 'success');
      if (onSaved) await onSaved(data.item);
    } catch (err) {
      showFormError(errorBox, err.message || 'Could not save the item');
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Save changes' : 'Add design item';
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