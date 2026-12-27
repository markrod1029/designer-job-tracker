import { api } from '../api.js';
import { el, openModal, fieldWrap, input, select, formValues, formErrorBox, showFormError, toast, copyText } from '../ui.js';

const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin — full access' },
  { value: 'manager', label: 'Manager — jobs, designers, reports' },
  { value: 'customer_service', label: 'Customer Service — jobs & customers' },
  { value: 'designer', label: 'Designer — own assigned work' },
];

export function openUserForm({ user = null, onSaved = null }) {
  const isEdit = Boolean(user);
  const errorBox = formErrorBox();
  const form = el('form', { class: 'form-grid', novalidate: true });
  form.append(
    fieldWrap('Full name', input('full_name', { value: user?.full_name || '', placeholder: 'e.g. Maya Chen', required: true }), { required: true, span: true }),
    fieldWrap('Username', input('username', { value: user?.username || '', placeholder: 'e.g. maya.chen', required: true, autocomplete: 'off' }), { required: true, hint: '3–32 characters: letters, numbers, dot, dash or underscore.' }),
    fieldWrap('Email', input('email', { type: 'email', value: user?.email || '', placeholder: 'name@company.com', required: true }), { required: true }),
    fieldWrap('Role', select('role', ROLE_OPTIONS, { value: user?.role || 'designer', required: true }), { required: true }),
    isEdit
      ? el('div', { class: 'span-2' }, el('div', { class: 'status-note' }, 'Use “Reset password” from the users table to issue a new temporary password.'))
      : fieldWrap('Temporary password', input('password', { type: 'text', placeholder: 'Leave blank to auto-generate', autocomplete: 'new-password' }), { span: true, hint: 'At least 8 characters with a letter and a number. The user must change it at first sign-in.' }),
    el('div', { class: 'span-2' }, errorBox)
  );

  const submitBtn = el('button', { class: 'btn primary', type: 'button' }, isEdit ? 'Save changes' : 'Create account');
  const modal = openModal({
    title: isEdit ? 'Edit user' : 'Add new user',
    subtitle: isEdit ? `@${user.username}` : 'Only administrators can create accounts',
    body: form,
    footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), submitBtn],
  });

  async function submit() {
    errorBox.classList.add('hidden');
    const values = formValues(form);
    if (!values.full_name) return showFormError(errorBox, 'Full name is required');
    if (!values.username) return showFormError(errorBox, 'Username is required');
    if (!values.email) return showFormError(errorBox, 'Email is required');
    const payload = {
      full_name: values.full_name,
      username: values.username,
      email: values.email,
      role: values.role,
    };
    if (!isEdit && values.password) payload.password = values.password;
    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), 'Saving…');
    try {
      if (isEdit) {
        const data = await api(`/api/users/${user.id}`, { method: 'PATCH', body: payload });
        modal.close();
        toast('User updated', 'success');
        if (onSaved) await onSaved(data.user);
      } else {
        const data = await api('/api/users', { method: 'POST', body: payload });
        modal.close();
        openCredentialsModal({ user: data.user, password: data.temporary_password });
        if (onSaved) await onSaved(data.user);
      }
    } catch (err) {
      showFormError(errorBox, err.message || 'Could not save the user');
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Save changes' : 'Create account';
    }
  }

  submitBtn.addEventListener('click', submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  setTimeout(() => form.querySelector('input[name="full_name"]').focus(), 60);
  return modal;
}

export async function openResetPassword(user) {
  const ok = await new Promise((resolve) => {
    let settled = false;
    const modal = openModal({
      title: 'Reset password',
      body: el(
        'div',
        {},
        el('p', {}, `Issue a new temporary password for ${user.full_name} (@${user.username})?`),
        el('div', { class: 'status-note mt-2' }, 'Their current sessions will be signed out. They must choose a new password at their next sign-in.')
      ),
      footer: [
        el('button', { class: 'btn', type: 'button', onclick: () => { settled = true; resolve(false); modal.close(); } }, 'Cancel'),
        el('button', { class: 'btn primary', type: 'button', onclick: () => { settled = true; resolve(true); modal.close(); } }, 'Reset password'),
      ],
      onClose: () => {
        if (!settled) resolve(false);
      },
    });
  });
  if (!ok) return null;
  try {
    const data = await api(`/api/users/${user.id}/reset-password`, { method: 'POST' });
    openCredentialsModal({ user, password: data.temporary_password, reset: true });
    return data.temporary_password;
  } catch (err) {
    toast(err.message || 'Could not reset password', 'error');
    return null;
  }
}

export function openCredentialsModal({ user, password, reset = false }) {
  const modal = openModal({
    title: reset ? 'Temporary password issued' : 'Account created',
    subtitle: `${user.full_name} · @${user.username}`,
    body: el(
      'div',
      {},
      el('p', { class: 'muted small', text: 'Share these sign-in details securely. The password is shown only once and must be changed at first sign-in.' }),
      el('div', { class: 'mt-2' }, el('div', { class: 'form-section-title', text: 'Username' }), el('div', { class: 'mono-box' }, el('span', { text: user.username }))),
      el('div', { class: 'mt-2' }, el('div', { class: 'form-section-title', text: 'Temporary password' }), el('div', { class: 'mono-box' }, el('span', { text: password })))
    ),
    footer: [
      el(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => copyText(`Username: ${user.username}\nTemporary password: ${password}`),
        },
        'Copy credentials'
      ),
      el('button', { class: 'btn primary', type: 'button', onclick: () => modal.close() }, 'Done'),
    ],
  });
}