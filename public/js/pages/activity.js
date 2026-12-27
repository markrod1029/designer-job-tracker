import { api } from '../api.js';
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
  buildQuery,
  fmtDateTime,
  debounce,
  toast,
} from '../ui.js';

const ACTION_LABELS = {
  login: 'Signed in',
  logout: 'Signed out',
  login_failed: 'Failed sign-in',
  login_blocked_inactive: 'Blocked sign-in (inactive)',
  password_changed: 'Changed own password',
  job_created: 'Created job',
  job_updated: 'Updated job',
  job_archived: 'Archived job',
  item_created: 'Created design item',
  item_updated: 'Updated design item',
  item_status_changed: 'Changed item status',
  item_reassigned: 'Reassigned design item',
  item_archived: 'Archived design item',
  user_created: 'Created user',
  user_updated: 'Updated user',
  user_role_changed: 'Changed user role',
  user_password_reset: 'Reset user password',
  user_deactivated: 'Deactivated user',
  user_activated: 'Activated user',
  settings_updated: 'Updated settings',
  export_jobs: 'Exported jobs',
  export_items: 'Exported design items',
  export_pending: 'Exported pending items',
  export_completed: 'Exported completed items',
  export_daily: 'Exported daily report',
  export_performance: 'Exported performance report',
};

export async function renderActivity(container) {
  const filters = { action: '', user: '', from: '', to: '' };
  const state = { limit: 100, offset: 0, total: 0 };
  let users = [];
  try {
    const data = await api('/api/users');
    users = data.users || [];
  } catch {
    users = [];
  }

  const listCard = el('div', { class: 'card' }, el('div', { class: 'card-body' }, loadingBlock('Loading activity history…')));
  const pagerEl = el('div', { class: 'flex', style: { justifyContent: 'space-between', marginTop: '14px' } });

  const actionField = input('action', { placeholder: 'e.g. login, item_status_changed' });
  actionField.addEventListener('input', debounce(() => { filters.action = actionField.value.trim(); state.offset = 0; load(); }, 260));
  const userField = select(
    'user',
    [{ value: '', label: 'All users' }, ...users.map((u) => ({ value: u.id, label: `${u.full_name} (@${u.username})` }))],
    { value: '' }
  );
  userField.addEventListener('change', () => { filters.user = userField.value; state.offset = 0; load(); });
  const fromField = input('from', { type: 'date' });
  fromField.addEventListener('change', () => { filters.from = fromField.value; state.offset = 0; load(); });
  const toField = input('to', { type: 'date' });
  toField.addEventListener('change', () => { filters.to = toField.value; state.offset = 0; load(); });

  container.append(
    pageHead({
      title: 'Activity History',
      subtitle: 'Immutable audit trail of sign-ins, job changes, status updates and account actions',
      actions: [el('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh', 15), 'Refresh')],
    }),
    el(
      'div',
      { class: 'filters' },
      el('div', { class: 'field search-field' }, el('label', {}, 'Action contains'), actionField),
      el('div', { class: 'field' }, el('label', {}, 'User'), userField),
      el('div', { class: 'field' }, el('label', {}, 'From'), fromField),
      el('div', { class: 'field' }, el('label', {}, 'To'), toField),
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
              actionField.value = '';
              userField.value = '';
              fromField.value = '';
              toField.value = '';
              state.offset = 0;
              load();
            },
          },
          'Reset'
        )
      )
    ),
    listCard
  );

  async function load() {
    listCard.replaceChildren(el('div', { class: 'card-body' }, loadingBlock('Loading activity history…')));
    try {
      const data = await api(`/api/activity${buildQuery({ ...filters, limit: state.limit, offset: state.offset })}`);
      state.total = data.total;
      render(data);
    } catch (err) {
      listCard.replaceChildren(errorBlock(err, load));
    }
  }

  function render(data) {
    const rows = data.activity || [];
    const table = dataTable({
      columns: [
        { label: 'When', render: (a) => el('div', { class: 'nowrap', text: fmtDateTime(a.created_at) }) },
        {
          label: 'User',
          render: (a) =>
            el(
              'div',
              {},
              el('div', { class: 'cell-strong', text: a.user_name || 'System' }),
              a.user_role ? el('div', { class: 'cell-sub', text: a.user_role.replace(/_/g, ' ') }) : null
            ),
        },
        { label: 'Action', render: (a) => el('span', { class: 'badge neutral', text: ACTION_LABELS[a.action] || a.action }) },
        { label: 'Entity', render: (a) => (a.entity_type ? `${a.entity_type}${a.entity_id ? ` #${a.entity_id}` : ''}` : '—') },
        { label: 'Details', render: (a) => el('span', { class: 'small muted', text: describeDetails(a.details) }) },
        { label: 'IP', render: (a) => el('span', { class: 'cell-mono small muted', text: a.ip || '—' }) },
      ],
      rows,
      emptyTitle: 'No activity found',
      emptyText: 'Adjust the filters or date range.',
      emptyIcon: 'activity',
    });

    const from = state.total ? state.offset + 1 : 0;
    const to = Math.min(state.offset + rows.length, state.total);
    pagerEl.replaceChildren(
      el('span', { class: 'small muted', text: `Showing ${from}–${to} of ${state.total}` }),
      el(
        'div',
        { class: 'flex' },
        el(
          'button',
          {
            class: 'btn sm',
            type: 'button',
            disabled: state.offset <= 0,
            onclick: () => {
              state.offset = Math.max(0, state.offset - state.limit);
              load();
            },
          },
          'Previous'
        ),
        el(
          'button',
          {
            class: 'btn sm',
            type: 'button',
            disabled: state.offset + state.limit >= state.total,
            onclick: () => {
              state.offset += state.limit;
              load();
            },
          },
          'Next'
        )
      )
    );

    listCard.replaceChildren(
      card({ title: 'Audit log', subtitle: 'Newest first', body: table }),
      el('div', { class: 'card', style: { marginTop: '14px' } }, el('div', { class: 'card-body' }, pagerEl))
    );
  }

  await load();
}

function describeDetails(details) {
  if (!details) return '—';
  try {
    const obj = JSON.parse(details);
    if (!obj || typeof obj !== 'object') return String(details);
    const text = Object.entries(obj)
      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join(' · ');
    return text.length > 170 ? `${text.slice(0, 167)}…` : text;
  } catch {
    return String(details).slice(0, 170);
  }
}