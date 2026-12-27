import { api } from '../api.js';
import { icon } from '../icons.js';
import { navigate } from '../router.js';
import {
  el,
  pageHead,
  card,
  fieldWrap,
  input,
  formErrorBox,
  showFormError,
  toast,
} from '../ui.js';

function passwordFieldWithToggle(name, { placeholder = '', autocomplete = 'new-password', minLength } = {}) {
  const field = input(name, { type: 'password', placeholder, required: true, autocomplete, id: `admin-reg-${name}` });
  if (minLength) field.minLength = minLength;
  const toggle = el(
    'button',
    {
      class: 'password-toggle',
      type: 'button',
      'aria-label': 'Show password',
      onclick: () => {
        field.type = field.type === 'password' ? 'text' : 'password';
        toggle.setAttribute('aria-label', field.type === 'password' ? 'Show password' : 'Hide password');
      },
    },
    icon('eye', 17)
  );
  const wrap = el('div', { class: 'password-wrap', style: { width: '100%' } }, field, toggle);
  return { wrap, field };
}

function buildAdminForm({ isAuthenticated = false } = {}) {
  const errorBox = formErrorBox();
  const successBox = el('div', { class: 'status-note hidden', style: { marginBottom: '12px' } });

  const fullNameInput = input('full_name', { placeholder: 'e.g. Alex Rivera', required: true, autocomplete: 'name' });
  const usernameInput = input('username', { placeholder: 'e.g. alex.admin', required: true, autocomplete: 'username' });
  const emailInput = input('email', { type: 'email', placeholder: 'admin@company.com', required: true, autocomplete: 'email' });
  const pw = passwordFieldWithToggle('password', { placeholder: 'Create password', minLength: 8 });
  const confirmPw = passwordFieldWithToggle('confirm_password', { placeholder: 'Repeat password' });

  const submitBtn = el(
    'button',
    { class: 'btn primary', type: 'submit' },
    icon('userCog', 16),
    'Register admin account'
  );

  const form = el(
    'form',
    { novalidate: true },
    successBox,
    fieldWrap('Full name', fullNameInput, { required: true }),
    fieldWrap('Username', usernameInput, {
      required: true,
      hint: '3–32 characters: letters, numbers, dot, dash or underscore.',
    }),
    fieldWrap('Email', emailInput, { required: true }),
    fieldWrap('Password', pw.wrap, {
      required: true,
      hint: 'At least 8 characters, including a letter and a number.',
    }),
    fieldWrap('Confirm password', confirmPw.wrap, { required: true }),
    errorBox,
    submitBtn
  );

  function resetButton() {
    submitBtn.disabled = false;
    submitBtn.textContent = '';
    submitBtn.append(icon('userCog', 16), 'Register admin account');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.classList.add('hidden');
    successBox.classList.add('hidden');

    const fullName = fullNameInput.value.trim();
    const username = usernameInput.value.trim();
    const email = emailInput.value.trim();
    const password = pw.field.value;
    const confirm = confirmPw.field.value;

    if (!fullName) return showFormError(errorBox, 'Full name is required');
    if (!username) return showFormError(errorBox, 'Username is required');
    if (!email) return showFormError(errorBox, 'Email is required');
    if (!password) return showFormError(errorBox, 'Password is required');
    if (password !== confirm) return showFormError(errorBox, 'Password and confirmation do not match');

    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), 'Registering…');

    try {
      const data = await api('/api/auth/register-admin', {
        method: 'POST',
        body: { full_name: fullName, username, email, password },
      });
      form.reset();
      pw.field.value = '';
      confirmPw.field.value = '';
      successBox.replaceChildren(
        icon('checkCircle', 16),
        el(
          'span',
          {},
          `Administrator account @${data.user.username} is ready. You can register another admin or sign in now.`
        )
      );
      successBox.classList.remove('hidden');
      if (isAuthenticated) {
        toast(`Admin account @${data.user.username} registered`, 'success');
      }
      fullNameInput.focus();
    } catch (err) {
      showFormError(errorBox, err.message || 'Could not register admin account');
    } finally {
      resetButton();
    }
  });

  return { form, focus: () => fullNameInput.focus() };
}

export function renderPublicAdminAccount({ authBrand, authTopMobile }) {
  const { form, focus } = buildAdminForm({ isAuthenticated: false });
  const backLink = el(
    'a',
    {
      class: 'btn ghost',
      href: '/login',
      style: { width: '100%', marginTop: '10px', textDecoration: 'none' },
      onclick: (event) => {
        event.preventDefault();
        navigate('/login');
      },
    },
    icon('arrowLeft', 15),
    'Back to sign in'
  );

  const authCard = el(
    'div',
    { class: 'auth-card' },
    authTopMobile(),
    el('h2', {}, 'Register admin account'),
    el('div', { class: 'auth-sub' }, 'Create an administrator account with full system access.'),
    form,
    backLink
  );

  const page = el('div', { class: 'auth-page' }, authBrand(), el('div', { class: 'auth-panel' }, authCard));
  setTimeout(focus, 30);
  return page;
}

export async function renderAdminAccount(container) {
  const { form, focus } = buildAdminForm({ isAuthenticated: true });
  const actions = [
    el(
      'a',
      { class: 'btn', href: '/users' },
      icon('users', 15),
      'User Management'
    ),
  ];

  container.append(
    pageHead({
      title: 'Register Admin Account',
      subtitle: 'Create additional administrator accounts with full system access',
      actions,
    }),
    card({
      title: 'New Administrator',
      subtitle: 'Each registered account receives the Admin role and can sign in immediately.',
      body: el('div', { style: { maxWidth: '520px', padding: '20px' } }, form),
    })
  );
  setTimeout(focus, 30);
}
