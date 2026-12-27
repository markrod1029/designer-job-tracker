import { api } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  loadingBlock,
  errorBlock,
  fieldWrap,
  input,
  textarea,
  select,
  formValues,
  formErrorBox,
  showFormError,
  toast,
} from '../ui.js';

export async function renderSettings(container) {
  const content = el('div', {}, loadingBlock('Loading settings…'));
  container.append(pageHead({ title: 'Settings', subtitle: 'Company preferences, deadline alerts and security policy' }), content);

  async function load() {
    content.replaceChildren(loadingBlock('Loading settings…'));
    try {
      const data = await api('/api/settings');
      render(data.settings || {});
    } catch (err) {
      content.replaceChildren(errorBlock(err, load));
    }
  }

  function render(settings) {
    const errorBox = formErrorBox();
    const form = el('form', { class: 'form-grid', novalidate: true });
    form.append(
      fieldWrap('Company name', input('org_name', { value: settings.org_name || '', required: true }), { span: true, hint: 'Shown in the sidebar and on sign-in screens.' }),
      el('div', { class: 'span-2' }, el('div', { class: 'form-section-title', text: 'Deadline alerts' })),
      fieldWrap('Upcoming deadline alert (days)', input('upcoming_days', { type: 'number', min: 1, max: 30, value: settings.upcoming_days || '2' }), { hint: 'Designers are notified when a deadline is this close.' }),
      fieldWrap('Currency', select('currency', ['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'MYR', 'AED', 'INR', 'IDR', 'THB', 'PHP'].map((c) => ({ value: c, label: c })), { value: settings.currency || 'USD' }), { hint: 'Used for item costs and reports.' }),
      el('div', { class: 'span-2' }, el('div', { class: 'form-section-title', text: 'Security & sessions' })),
      fieldWrap('Session length (hours)', input('session_hours', { type: 'number', min: 1, max: 72, value: settings.session_hours || '12' }), { hint: 'Users are signed out after this period of inactivity (1–72 hours).' }),
      el('div', { class: 'span-2' }, el('div', { class: 'form-section-title', text: 'Internal note' })),
      fieldWrap('Company note', textarea('org_note', { value: settings.org_note || '', rows: 3, placeholder: 'Visible to administrators only' }), { span: true }),
      el('div', { class: 'span-2' }, errorBox)
    );

    const saveBtn = el('button', { class: 'btn primary', type: 'button', onclick: () => form.requestSubmit() }, icon('check', 15), 'Save settings');
    const formCard = card({
      title: 'Application settings',
      subtitle: 'Changes apply immediately to new actions and screens',
      body: el('div', { class: 'card-body' }, form, el('div', { class: 'flex', style: { justifyContent: 'flex-end' } }, saveBtn)),
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.classList.add('hidden');
      const values = formValues(form);
      saveBtn.disabled = true;
      saveBtn.textContent = '';
      saveBtn.append(el('span', { class: 'spinner' }), 'Saving…');
      try {
        const data = await api('/api/settings', {
          method: 'PATCH',
          body: {
            org_name: values.org_name,
            upcoming_days: Number(values.upcoming_days),
            currency: values.currency,
            session_hours: Number(values.session_hours),
            org_note: values.org_note || null,
          },
        });
        state.settings = { ...state.settings, ...data.settings };
        document.querySelectorAll('.brand-org').forEach((node) => {
          node.textContent = data.settings.org_name;
        });
        toast('Settings saved', 'success');
        saveBtn.disabled = false;
        saveBtn.textContent = '';
        saveBtn.append(icon('check', 15), 'Save settings');
      } catch (err) {
        showFormError(errorBox, err.message || 'Could not save settings');
        saveBtn.disabled = false;
        saveBtn.textContent = '';
        saveBtn.append(icon('check', 15), 'Save settings');
      }
    });

    const policyCard = card({
      title: 'Security policy in force',
      subtitle: 'Enforced by the server, not just the interface',
      body: el(
        'div',
        { class: 'card-body' },
        el(
          'ul',
          { class: 'small', style: { display: 'grid', gap: '10px', paddingLeft: '18px', listStyle: 'disc' } },
          el('li', {}, 'Passwords are stored using scrypt one-way hashing — plain-text passwords are never saved.'),
          el('li', {}, 'Every API request is authenticated and authorised by role on the backend.'),
          el('li', {}, 'New accounts and password resets issue a temporary password that must be changed at first sign-in.'),
          el('li', {}, 'Deactivating an account instantly revokes its sessions and blocks sign-in, while preserving job history.'),
          el('li', {}, 'All status changes, sign-ins and account actions are written to an immutable activity log.'),
          el('li', {}, 'Designers can only read and update their own assigned design items.')
        )
      ),
    });

    content.replaceChildren(el('div', { class: 'stack' }, formCard, policyCard));
  }

  await load();
}