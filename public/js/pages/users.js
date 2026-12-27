import { api } from '../api.js';
import { state, loadDesigners } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  dataTable,
  loadingBlock,
  errorBlock,
  input,
  select,
  toast,
  fmtDate,
  fmtDateTime,
  roleBadge,
  accountBadge,
  avatar,
  debounce,
  confirmDialog,
  buildQuery,
} from '../ui.js';
import { openUserForm, openResetPassword } from '../modal/user-form.js';

export async function renderUsers(container) {
  const filters = { search: '', role: '', status: '' };
  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading users…')));
  const summaryEl = el('div', { class: 'flex flex-wrap', style: { marginBottom: '14px' } });

  const searchField = input('search', { placeholder: 'Search name, username or email…' });
  searchField.addEventListener('input', debounce(() => { filters.search = searchField.value.trim(); load(); }, 250));

  const filterBar = el(
    'div',
    { class: 'filters' },
    el('div', { class: 'field search-field' }, el('label', {}, 'Search'), searchField),
    el('div', { class: 'field' }, el('label', {}, 'Role'), (() => {
      const s = select('role', [
        { value: '', label: 'All roles' },
        { value: 'admin', label: 'Admin' },
        { value: 'manager', label: 'Manager' },
        { value: 'customer_service', label: 'Customer Service' },
        { value: 'designer', label: 'Designer' },
      ], { value: filters.role });
      s.addEventListener('change', () => { filters.role = s.value; load(); });
      return s;
    })()),
    el('div', { class: 'field' }, el('label', {}, 'Status'), (() => {
      const s = select('status', [
        { value: '', label: 'All statuses' },
        { value: 'active', label: 'Active' },
        { value: 'inactive', label: 'Inactive' },
      ], { value: filters.status });
      s.addEventListener('change', () => { filters.status = s.value; load(); });
      return s;
    })()),
    el(
      'div',
      { class: 'filter-actions' },
      el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh'),
      el(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => openUserForm({ onSaved: afterChange }),
        },
        icon('plus', 15),
        'Add new user'
      )
    )
  );

  container.append(
    pageHead({ title: 'User Management', subtitle: 'Create accounts, manage roles and keep access secure', actions: [] }),
    filterBar,
    summaryEl,
    listCard
  );

  async function afterChange() {
    await loadDesigners(true).catch(() => {});
    await load();
  }

  async function toggleStatus(user) {
    const deactivate = user.status === 'active';
    const ok = await confirmDialog({
      title: deactivate ? 'Deactivate account?' : 'Reactivate account?',
      message: deactivate
        ? `${user.full_name} (@${user.username}) will be signed out and blocked from signing in. Their historical jobs and items are kept.`
        : `${user.full_name} (@${user.username}) will be able to sign in again.`,
      confirmText: deactivate ? 'Deactivate' : 'Reactivate',
      danger: deactivate,
    });
    if (!ok) return;
    try {
      await api(`/api/users/${user.id}/status`, { method: 'POST', body: { status: deactivate ? 'inactive' : 'active' } });
      toast(deactivate ? 'Account deactivated' : 'Account reactivated', 'success');
      await afterChange();
    } catch (err) {
      toast(err.message || 'Could not update account status', 'error');
    }
  }

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading users…')));
    try {
      const data = await api(`/api/users${buildQuery(filters)}`);
      render(data.users || []);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function render(users) {
    const active = users.filter((u) => u.status === 'active').length;
    summaryEl.replaceChildren(
      el('span', { class: 'badge neutral', text: `${users.length} accounts` }),
      el('span', { class: 'badge active', text: `${active} active` }),
      el('span', { class: 'badge inactive', text: `${users.length - active} inactive` })
    );

    const table = dataTable({
      columns: [
        {
          label: 'Full name',
          render: (u) =>
            el(
              'div',
              { class: 'flex' },
              avatar(u.full_name),
              el('div', {}, el('div', { class: 'cell-strong', text: u.full_name }), u.must_change_password ? el('div', { class: 'cell-sub', text: 'Temporary password pending' }) : null)
            ),
        },
        { label: 'Username', render: (u) => el('span', { class: 'cell-mono', text: u.username }) },
        { label: 'Email', render: (u) => u.email },
        { label: 'Role', render: (u) => roleBadge(u.role) },
        { label: 'Status', render: (u) => accountBadge(u.status) },
        { label: 'Date created', render: (u) => fmtDate(u.created_at) },
        { label: 'Last login', render: (u) => (u.last_login_at ? fmtDateTime(u.last_login_at) : el('span', { class: 'muted' }, 'Never')) },
        {
          label: 'Actions',
          render: (u) =>
            el(
              'div',
              { class: 'flex', style: { gap: '4px', flexWrap: 'wrap' } },
              el('button', { class: 'btn xs', type: 'button', onclick: () => openUserForm({ user: u, onSaved: afterChange }) }, 'Edit'),
              el(
                'button',
                {
                  class: 'btn xs',
                  type: 'button',
                  onclick: async () => {
                    const temp = await openResetPassword(u);
                    if (temp) await load();
                  },
                },
                'Reset password'
              ),
              u.id === state.user.id
                ? el('span', { class: 'badge neutral', text: 'You' })
                : el(
                    'button',
                    {
                      class: `btn xs ${u.status === 'active' ? 'danger' : ''}`,
                      type: 'button',
                      onclick: () => toggleStatus(u),
                    },
                    u.status === 'active' ? 'Deactivate' : 'Activate'
                  )
            ),
        },
      ],
      rows: users,
      emptyTitle: 'No users match your search',
      emptyText: 'Try a different search or role filter.',
      emptyIcon: 'users',
    });
    listCard.replaceChildren(card({ title: `${users.length} account${users.length === 1 ? '' : 's'}`, subtitle: 'Roles and access are enforced by the server on every request', body: table }));
  }

  await load();
}