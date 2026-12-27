import { api } from './api.js';
import { state, roleHome, can, resetStore, loadDesigners } from './store.js';
import { icon } from './icons.js';
import { el, clear, avatar, timeAgo, toast, openModal, fieldWrap, input, buildQuery } from './ui.js';
import { registerRoute, matchRoute, startRouter, currentPath, navigate, currentQuery } from './router.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderJobs } from './pages/jobs.js';
import { renderJobDetail } from './pages/job-detail.js';
import { renderDaily } from './pages/daily.js';
import { renderPending } from './pages/pending.js';
import { renderCompleted } from './pages/completed.js';
import { renderLibrary } from './pages/library.js';
import { renderProduction } from './pages/production.js';
import { renderWorkspace } from './pages/workspace.js';
import { renderReports } from './pages/reports.js';
import { renderJobAssignments } from './pages/job-assignments.js';
import { renderUsers } from './pages/users.js';
import { renderAdminAccount, renderPublicAdminAccount } from './pages/admin-account.js';
import { renderActivity } from './pages/activity.js';
import { renderSettings } from './pages/settings.js';

const appRoot = document.getElementById('app');

const NAV = [
  {
    label: 'Overview',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: 'dashboard', roles: ['admin', 'manager', 'customer_service'] },
      { href: '/workspace', label: 'My Workspace', icon: 'briefcase', roles: ['designer'] },
    ],
  },
  {
    label: 'Work',
    items: [
      { href: '/jobs', label: 'Jobs', icon: 'clipboard', roles: ['admin', 'manager', 'customer_service'] },
      { href: '/production', label: 'Production', icon: 'package', roles: ['admin', 'manager', 'customer_service'] },
      { href: '/daily', label: 'Daily Tracking', icon: 'calendarCheck', roles: ['admin', 'manager', 'customer_service'] },
      { href: '/pending', label: 'Pending Items', icon: 'clock', roles: ['admin', 'manager', 'designer'] },
      { href: '/completed', label: 'Finished Jobs', icon: 'checkCircle', roles: ['admin', 'manager', 'designer'] },
      { href: '/library', label: 'Design Library', icon: 'archive', roles: ['admin', 'manager', 'customer_service', 'designer'] },
      { href: '/reports', label: 'Performance', icon: 'chart', roles: ['admin', 'manager'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      { href: '/job-assignments', label: 'Job Assignment Report', icon: 'chart', roles: ['admin'] },
      { href: '/users', label: 'User Management', icon: 'users', roles: ['admin'] },
      { href: '/admin-account', label: 'Register Admin', icon: 'userCog', roles: ['admin'] },
      { href: '/activity', label: 'Activity History', icon: 'activity', roles: ['admin'] },
      { href: '/settings', label: 'Settings', icon: 'settings', roles: ['admin'] },
    ],
  },
];

const PAGE_TITLES = {
  '/dashboard': 'Dashboard',
  '/workspace': 'My Workspace',
  '/jobs': 'Jobs',
  '/production': 'Production Check-in',
  '/daily': 'Daily Tracking',
  '/pending': 'Pending Items',
  '/completed': 'Finished Jobs',
  '/library': 'Dieline & Design Library',
  '/reports': 'Performance Reports',
  '/job-assignments': 'Job Assignment Report',
  '/users': 'User Management',
  '/admin-account': 'Register Admin Account',
  '/activity': 'Activity History',
  '/settings': 'Settings',
};

const ROUTES = [
  { path: '/dashboard', roles: ['admin', 'manager', 'customer_service'], render: renderDashboard },
  { path: '/workspace', roles: ['designer'], render: renderWorkspace },
  { path: '/jobs', roles: ['admin', 'manager', 'customer_service'], render: renderJobs },
  { path: '/jobs/:id', roles: ['admin', 'manager', 'customer_service', 'designer'], render: renderJobDetail },
  { path: '/production', roles: ['admin', 'manager', 'customer_service'], render: renderProduction },
  { path: '/daily', roles: ['admin', 'manager', 'customer_service'], render: renderDaily },
  { path: '/pending', roles: ['admin', 'manager', 'designer'], render: renderPending },
  { path: '/completed', roles: ['admin', 'manager', 'designer'], render: renderCompleted },
  { path: '/library', roles: ['admin', 'manager', 'customer_service', 'designer'], render: renderLibrary },
  { path: '/reports', roles: ['admin', 'manager'], render: renderReports },
  { path: '/job-assignments', roles: ['admin'], render: renderJobAssignments },
  { path: '/users', roles: ['admin'], render: renderUsers },
  { path: '/admin-account', roles: ['admin'], render: renderAdminAccount },
  { path: '/activity', roles: ['admin'], render: renderActivity },
  { path: '/settings', roles: ['admin'], render: renderSettings },
];

let currentCleanup = null;
let shellRefs = null;
let notifTimer = null;
let searchAbort = null;
let updateUserMenu = () => {};

function metaFor(path) {
  if (path.startsWith('/jobs/')) return 'Job Details';
  return PAGE_TITLES[path] || 'Designer Job Tracker';
}

function navItemsFor(role) {
  return NAV.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.roles.includes(role)),
  })).filter((section) => section.items.length);
}

function isActive(href, path) {
  if (href === '/jobs') return path === '/jobs' || path.startsWith('/jobs/');
  return path === href;
}

function roleMetaLabel(role) {
  return { admin: 'Administrator', manager: 'Manager', customer_service: 'Customer Service', designer: 'Designer' }[role] || role;
}

/* ------------------------------------------------------------------ */
/* Auth screens                                                        */
/* ------------------------------------------------------------------ */

function passwordInput(name, { placeholder = '', autocomplete = 'current-password', minLength } = {}) {
  const field = input(name, { type: 'password', placeholder, required: true, autocomplete, id: `pw-${name}` });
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
  Object.defineProperty(wrap, 'value', {
    get: () => field.value,
    set: (v) => { field.value = v; },
  });
  return wrap;
}

function authBrand() {
  return el(
    'div',
    { class: 'auth-brand' },
    el(
      'div',
      { class: 'brand-row' },
      el('div', { class: 'brand-mark' }, el('span', { text: 'DJ' })),
      el('div', {}, el('div', { class: 'brand-name', text: 'Designer Job Tracker' }), el('div', { class: 'brand-org', text: state.settings.org_name || 'Packaging & Print Co.' }))
    ),
    el(
      'div',
      { class: 'auth-hero' },
      el('div', { class: 'eyebrow' }, 'Design production control'),
      el('h1', {}, 'Every design job.', el('br'), 'On time. In one place.'),
      el('p', {
        text: 'Track packaging and print design work from customer request to final artwork — across every designer, every item, every deadline.',
      }),
      el(
        'ul',
        { class: 'auth-features' },
        [
          ['Daily job & item tracking', 'calendarCheck'],
          ['Designer workloads at a glance', 'users'],
          ['Deadlines, revisions & history', 'clock'],
          ['Secure, role-based access', 'lock'],
        ].map(([text, ic]) => el('li', {}, el('span', { class: 'feature-ic' }, icon(ic, 16)), text))
      )
    ),
    el('div', { class: 'auth-foot' }, `${state.settings.org_name || 'Packaging & Print Co.'} · Internal system`)
  );
}

function authTopMobile() {
  return el(
    'div',
    { class: 'auth-top-mobile' },
    el('div', { class: 'brand-mark' }, el('span', { text: 'DJ' })),
    el('div', {}, el('div', { class: 'brand-name', text: 'Designer Job Tracker' }), el('div', { class: 'brand-org', text: state.settings.org_name || '' }))
  );
}

function renderLogin() {
  if (currentCleanup) currentCleanup();
  currentCleanup = null;
  const errorBox = el('div', { class: 'form-error hidden' });
  const form = el('form', { novalidate: true });
  const usernameField = input('username', { placeholder: 'Your username', required: true, autocomplete: 'username' });
  const passwordField = passwordInput('password', { placeholder: 'Your password' });
  const submitBtn = el('button', { class: 'btn primary', type: 'submit' }, icon('lock', 16), 'Sign in');

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
  }

  form.append(fieldWrap('Username', usernameField, { required: true }), fieldWrap('Password', passwordField, { required: true }), errorBox, submitBtn);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), 'Signing in…');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { username: usernameField.value.trim(), password: passwordField.value },
      });
      state.user = data.user;
      state.settings = data.settings || state.settings;
      if (data.user.must_change_password) {
        renderForcePasswordChange();
      } else {
        await startApp();
      }
    } catch (err) {
      showError(err.message || 'Sign in failed');
      submitBtn.disabled = false;
      submitBtn.textContent = '';
      submitBtn.append(icon('lock', 16), 'Sign in');
      passwordField.querySelector('input').focus();
    }
  });

  const card = el(
    'div',
    { class: 'auth-card' },
    authTopMobile(),
    el('h2', {}, 'Welcome back'),
    el('div', { class: 'auth-sub' }, 'Sign in to manage design jobs, items and deadlines.'),
    form,
    el('div', { class: 'auth-note' }, 'Forgot your password? Ask an administrator to reset it for you.'),
    el(
      'div',
      { class: 'auth-note', style: { marginTop: '8px' } },
      'Need another administrator? ',
      el('a', { href: '/admin-account' }, 'Register admin account')
    )
  );
  const page = el('div', { class: 'auth-page' }, authBrand(), el('div', { class: 'auth-panel' }, card));
  clear(appRoot).append(page);
  setTimeout(() => usernameField.focus(), 30);
}

function renderPublicAdminPage() {
  if (currentCleanup) currentCleanup();
  currentCleanup = null;
  clear(appRoot).append(renderPublicAdminAccount({ authBrand, authTopMobile }));
}

function renderForcePasswordChange(message = '') {
  if (currentCleanup) currentCleanup();
  currentCleanup = null;
  const user = state.user;
  const errorBox = el('div', { class: 'form-error hidden', text: message });
  if (message) errorBox.classList.remove('hidden');
  const current = passwordInput('current_password', { placeholder: 'Temporary password from your administrator' });
  const next = passwordInput('new_password', { placeholder: 'New password', autocomplete: 'new-password', minLength: 8 });
  const confirm = passwordInput('confirm_password', { placeholder: 'Repeat new password', autocomplete: 'new-password' });
  const submitBtn = el('button', { class: 'btn primary', type: 'submit' }, icon('lock', 16), 'Update password');
  const logoutLink = el('button', { class: 'btn ghost', type: 'button', style: { width: '100%' }, onclick: logoutUser }, 'Sign out');

  const form = el(
    'form',
    { novalidate: true },
    el('div', { class: 'status-note mb-2' }, icon('info', 16), el('span', {}, 'For security, you must replace your temporary password before using the system.')),
    fieldWrap('Temporary password', current, { required: true }),
    fieldWrap('New password', next, { required: true, hint: 'At least 8 characters, including a letter and a number.' }),
    fieldWrap('Confirm new password', confirm, { required: true }),
    errorBox,
    submitBtn,
    el('div', { class: 'mt-2' }, logoutLink)
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.classList.add('hidden');
    if (next.value !== confirm.value) {
      errorBox.textContent = 'New password and confirmation do not match';
      errorBox.classList.remove('hidden');
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = '';
    submitBtn.append(el('span', { class: 'spinner' }), 'Updating…');
    try {
      const data = await api('/api/auth/change-password', {
        method: 'POST',
        body: { current_password: current.value, new_password: next.value },
      });
      state.user = data.user;
      toast('Password updated — welcome aboard', 'success');
      await startApp();
    } catch (err) {
      errorBox.textContent = err.message || 'Could not update password';
      errorBox.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = '';
      submitBtn.append(icon('lock', 16), 'Update password');
    }
  });

  const card = el(
    'div',
    { class: 'auth-card' },
    authTopMobile(),
    el('h2', {}, 'Set a new password'),
    el('div', { class: 'auth-sub' }, `Signed in as ${user?.full_name || user?.username || 'user'}. Choose a password only you know.`),
    form
  );
  clear(appRoot).append(el('div', { class: 'auth-page' }, authBrand(), el('div', { class: 'auth-panel' }, card)));
  setTimeout(() => current.querySelector('input').focus(), 30);
}

async function logoutUser() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    // session may already be gone
  }
  if (notifTimer) clearInterval(notifTimer);
  notifTimer = null;
  resetStore();
  shellRefs = null;
  currentCleanup = null;
  clear(appRoot);
  if (window.location.pathname === '/login') renderLogin();
  else navigate('/login', { replace: true });
}

/* ------------------------------------------------------------------ */
/* Change password modal (inside the app)                              */
/* ------------------------------------------------------------------ */

export function openChangePasswordModal() {
  const errorBox = el('div', { class: 'form-error hidden' });
  const current = passwordInput('current_password', { placeholder: 'Current password' });
  const next = passwordInput('new_password', { placeholder: 'New password', autocomplete: 'new-password', minLength: 8 });
  const confirm = passwordInput('confirm_password', { placeholder: 'Confirm new password', autocomplete: 'new-password' });
  const form = el(
    'form',
    { novalidate: true },
    fieldWrap('Current password', current, { required: true }),
    fieldWrap('New password', next, { required: true, hint: 'At least 8 characters, including a letter and a number.' }),
    fieldWrap('Confirm new password', confirm, { required: true }),
    errorBox
  );
  const modal = openModal({
    title: 'Change password',
    subtitle: 'You stay signed in here; your other sessions will be signed out.',
    body: form,
    footer: [
      el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'),
      el(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: async () => {
            errorBox.classList.add('hidden');
            if (next.value !== confirm.value) {
              errorBox.textContent = 'New password and confirmation do not match';
              errorBox.classList.remove('hidden');
              return;
            }
            try {
              const data = await api('/api/auth/change-password', {
                method: 'POST',
                body: { current_password: current.value, new_password: next.value },
              });
              state.user = data.user;
              modal.close();
              toast('Password changed', 'success');
              if (updateUserMenu) updateUserMenu();
            } catch (err) {
              errorBox.textContent = err.message || 'Could not change password';
              errorBox.classList.remove('hidden');
            }
          },
        },
        'Update password'
      ),
    ],
  });
  setTimeout(() => current.querySelector('input').focus(), 50);
  return modal;
}

/* ------------------------------------------------------------------ */
/* App shell                                                           */
/* ------------------------------------------------------------------ */

function buildShell() {
  const user = state.user;
  let sidebarCollapsed = false;
  try {
    sidebarCollapsed = localStorage.getItem('djt:sidebar-collapsed') === '1';
  } catch {
    sidebarCollapsed = false;
  }
  document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);

  const navEl = el('nav', { class: 'nav' });
  for (const section of navItemsFor(user.role)) {
    navEl.append(el('div', { class: 'nav-section' }, el('div', { class: 'nav-label', text: section.label })));
    for (const item of section.items) {
      navEl.append(el('a', { class: 'nav-link', href: item.href, dataset: { href: item.href }, title: item.label }, icon(item.icon, 18), el('span', { text: item.label })));
    }
  }

  const collapseLabel = el('span', { text: 'Collapse menu' });
  const collapseBtn = el(
    'button',
    {
      class: 'sidebar-collapse',
      type: 'button',
      title: sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation',
      'aria-label': 'Toggle navigation width',
      onclick: () => {
        sidebarCollapsed = !sidebarCollapsed;
        document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);
        collapseLabel.textContent = sidebarCollapsed ? 'Expand menu' : 'Collapse menu';
        collapseBtn.title = sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation';
        try {
          localStorage.setItem('djt:sidebar-collapsed', sidebarCollapsed ? '1' : '0');
        } catch {
          // preference is optional
        }
      },
    },
    icon('chevronLeft', 16),
    collapseLabel
  );

  const sidebar = el(
    'aside',
    { class: 'sidebar', id: 'sidebar' },
    el(
      'div',
      { class: 'sidebar-brand' },
      el('div', { class: 'brand-mark' }, el('span', { text: 'DJ' })),
      el('div', { class: 'brand-text' }, el('div', { class: 'brand-name', text: 'Designer Job Tracker' }), el('div', { class: 'brand-org', text: state.settings.org_name || '' }))
    ),
    navEl,
    collapseBtn,
    el('div', { class: 'sidebar-footer' }, `v1.0 · © ${new Date().getFullYear()} ${state.settings.org_name || ''}`)
  );

  const menuBtn = el('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open navigation', onclick: () => document.body.classList.toggle('sidebar-open') }, icon('menu', 20));
  const titleEl = el('div', { class: 'topbar-title' });

  const searchInput = el('input', {
    type: 'search',
    placeholder: 'Search jobs, items, companies, designers…',
    'aria-label': 'Global search',
    autocomplete: 'off',
  });
  const searchResults = el('div', { class: 'search-results' });
  const searchWrap = el(
    'div',
    { class: 'topbar-search' },
    el('span', { class: 'search-icon' }, icon('search', 17)),
    searchInput,
    el('span', { class: 'search-kbd' }, 'Enter'),
    searchResults
  );

  const notifBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Notifications' }, icon('bell', 19));
  const notifDot = el('span', { class: 'badge-dot hidden' });
  notifBtn.append(notifDot);
  const notifPanel = el('div', { class: 'dropdown-panel notif-panel' });
  const notifDrop = el('div', { class: 'dropdown' }, notifBtn, notifPanel);

  const userBtn = el(
    'button',
    { class: 'user-menu-btn', type: 'button' },
    avatar(user.full_name),
    el('span', { class: 'user-meta' }, el('strong', { text: user.full_name }), el('span', { text: roleMetaLabel(user.role) }))
  );
  const userPanel = el('div', { class: 'dropdown-panel' });
  const userDrop = el('div', { class: 'dropdown' }, userBtn, userPanel);

  const topbar = el('header', { class: 'topbar' }, el('div', { class: 'topbar-left' }, menuBtn, titleEl), searchWrap, el('div', { class: 'topbar-right' }, notifDrop, userDrop));
  const main = el('main', { class: 'main', id: 'main' });
  const layout = el(
    'div',
    { class: 'layout' },
    sidebar,
    el('div', { class: 'sidebar-overlay', onclick: () => document.body.classList.remove('sidebar-open') }),
    el('div', { class: 'main-wrap' }, topbar, main)
  );

  clear(appRoot).append(layout);
  shellRefs = { sidebar, navEl, titleEl, main, notifBtn, notifDot, notifPanel, notifDrop, userPanel, userDrop, searchInput, searchResults };

  /* ----- Global search ----- */
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 2) {
      searchResults.classList.remove('open');
      searchResults.replaceChildren();
      return;
    }
    searchTimer = setTimeout(() => runSearch(q), 220);
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const q = searchInput.value.trim();
      searchResults.classList.remove('open');
      if (!q) return;
      if (state.user.role === 'designer') navigate(`/pending${buildQuery({ q })}`);
      else navigate(`/jobs${buildQuery({ q })}`);
    } else if (event.key === 'Escape') {
      searchResults.classList.remove('open');
      searchInput.blur();
    }
  });
  document.addEventListener('click', (event) => {
    if (!searchWrap.contains(event.target)) searchResults.classList.remove('open');
  });

  function runSearch(q) {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    api(`/api/search?q=${encodeURIComponent(q)}`, { signal: searchAbort.signal })
      .then((data) => {
        if (searchInput.value.trim() !== q) return;
        renderSearchResults(data);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') searchResults.replaceChildren(el('div', { class: 'search-empty', text: err.message || 'Search failed' }));
      });
  }

  function renderSearchResults(data) {
    const rows = [];
    const addGroup = (label, items) => {
      if (!items.length) return;
      rows.push(el('div', { class: 'search-group-label', text: label }), ...items);
    };

    const jobResults = (data.jobs || []).map((job) =>
      el(
        'div',
        { class: 'search-result', onclick: () => { searchResults.classList.remove('open'); navigate(`/jobs/${job.id}`); } },
        el('span', { class: 'notif-icon' }, icon('clipboard', 16)),
        el('div', {}, el('div', { class: 'sr-title', text: job.name }), el('div', { class: 'sr-sub', text: `${job.job_number}${job.customer_company ? ` · ${job.customer_company}` : ''} · ${job.designer_name || 'Unassigned'}` }))
      )
    );
    const itemResults = (data.items || []).map((item) =>
      el(
        'div',
        { class: 'search-result', onclick: () => { searchResults.classList.remove('open'); navigate(`/jobs/${item.job_id}?item=${item.id}`); } },
        el('span', { class: 'notif-icon' }, icon('package', 16)),
        el('div', {}, el('div', { class: 'sr-title', text: item.name }), el('div', { class: 'sr-sub', text: `${item.item_number} · ${item.job_number} · ${item.designer_name || 'Unassigned'}` }))
      )
    );
    const designerResults = (data.designers || []).map((d) =>
      el(
        'div',
        {
          class: 'search-result',
          onclick: () => {
            searchResults.classList.remove('open');
            if (state.user.role === 'customer_service') navigate(`/jobs${buildQuery({ designer: d.id })}`);
            else if (can.viewReports(state.user.role)) navigate(`/reports${buildQuery({ designer: d.id })}`);
            else navigate(`/pending${buildQuery({ designer: d.id })}`);
          },
        },
        el('span', { class: 'notif-icon' }, icon('user', 16)),
        el('div', {}, el('div', { class: 'sr-title', text: d.full_name }), el('div', { class: 'sr-sub', text: `@${d.username} · Designer` }))
      )
    );
    addGroup('Jobs', jobResults);
    addGroup('Design items', itemResults);
    addGroup('Designers', designerResults);
    if (!rows.length) rows.push(el('div', { class: 'search-empty', text: `No matches for “${data.query}”` }));
    searchResults.replaceChildren(...rows);
    searchResults.classList.add('open');
  }

  /* ----- Notifications ----- */
  let notifications = [];
  notifBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    userDrop.classList.remove('open');
    notifDrop.classList.toggle('open');
    if (notifDrop.classList.contains('open')) loadNotifications(true);
  });
  document.addEventListener('click', (event) => {
    if (!notifDrop.contains(event.target)) notifDrop.classList.remove('open');
    if (!userDrop.contains(event.target)) userDrop.classList.remove('open');
  });

  async function loadNotifications(renderPanel = false) {
    try {
      const data = await api('/api/notifications?limit=40');
      notifications = data.notifications || [];
      if (data.unread > 0) {
        notifDot.textContent = data.unread > 9 ? '9+' : String(data.unread);
        notifDot.classList.remove('hidden');
      } else {
        notifDot.classList.add('hidden');
      }
      if (renderPanel) renderNotifPanel();
    } catch {
      // ignore transient polling errors
    }
  }

  function renderNotifPanel() {
    const items = notifications.slice(0, 20);
    const list = items.length
      ? items.map((n) => {
          const typeCls = ['overdue', 'completed', 'revision', 'deadline_soon'].includes(n.type) ? n.type : '';
          const iconName = n.type === 'overdue' ? 'alert' : n.type === 'completed' ? 'checkCircle' : n.type === 'revision' ? 'rotate' : 'bell';
          return el(
            'div',
            {
              class: `notif-item ${n.is_read ? '' : 'unread'}`,
              onclick: async () => {
                if (!n.is_read) {
                  n.is_read = 1;
                  try {
                    await api('/api/notifications/read', { method: 'POST', body: { ids: [n.id] } });
                  } catch {
                    // ignore
                  }
                  loadNotifications(true);
                }
                notifDrop.classList.remove('open');
                if (n.job_id) navigate(`/jobs/${n.job_id}${n.item_id ? `?item=${n.item_id}` : ''}`);
              },
            },
            el('span', { class: `notif-icon ${typeCls}` }, icon(iconName, 16)),
            el('div', { class: 'notif-body' }, el('strong', { text: n.title }), n.message ? el('p', { text: n.message }) : null, el('time', { text: timeAgo(n.created_at) }))
          );
        })
      : [el('div', { class: 'notif-empty' }, 'You’re all caught up')];

    notifPanel.replaceChildren(
      el(
        'div',
        { class: 'notif-head' },
        el('h3', {}, 'Notifications'),
        el(
          'button',
          {
            class: 'btn ghost sm',
            type: 'button',
            onclick: async () => {
              try {
                await api('/api/notifications/read', { method: 'POST', body: { all: true } });
                notifications = notifications.map((n) => ({ ...n, is_read: 1 }));
                notifDot.classList.add('hidden');
                renderNotifPanel();
              } catch (err) {
                toast(err.message || 'Could not mark notifications read', 'error');
              }
            },
          },
          'Mark all read'
        )
      ),
      el('div', { class: 'notif-list' }, list)
    );
  }

  loadNotifications(false);
  if (notifTimer) clearInterval(notifTimer);
  notifTimer = setInterval(() => loadNotifications(notifDrop.classList.contains('open')), 45000);

  /* ----- User menu ----- */
  updateUserMenu = () => {
    const current = state.user || user;
    const menu = [
      el(
        'div',
        { style: { padding: '10px 10px 8px' } },
        el('div', { style: { fontWeight: '650' }, text: current.full_name }),
        el('div', { class: 'small muted', text: `${roleMetaLabel(current.role)} · @${current.username}` })
      ),
      el('div', { class: 'menu-divider' }),
      el('button', { class: 'menu-item', type: 'button', onclick: () => { userDrop.classList.remove('open'); openChangePasswordModal(); } }, icon('lock', 16), 'Change password'),
    ];
    if (can.viewReports(current.role)) menu.push(el('a', { class: 'menu-item', href: '/reports' }, icon('chart', 16), 'Performance reports'));
    if (can.viewSettings(current.role)) menu.push(el('a', { class: 'menu-item', href: '/settings' }, icon('settings', 16), 'Settings'));
    menu.push(el('div', { class: 'menu-divider' }));
    menu.push(el('button', { class: 'menu-item danger', type: 'button', onclick: logoutUser }, icon('logout', 16), 'Sign out'));
    userPanel.replaceChildren(...menu);
  };
  updateUserMenu();
  userBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    notifDrop.classList.remove('open');
    userDrop.classList.toggle('open');
  });
}

function syncShell(path) {
  if (!shellRefs) return;
  shellRefs.titleEl.textContent = metaFor(path);
  for (const link of shellRefs.navEl.querySelectorAll('.nav-link')) {
    link.classList.toggle('active', isActive(link.dataset.href, path));
  }
  document.body.classList.remove('sidebar-open');
  document.title = `${metaFor(path)} · Designer Job Tracker`;
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

for (const route of ROUTES) {
  registerRoute(route.path, async (container, params, query) => {
    if (!route.roles.includes(state.user.role)) {
      toast('You do not have access to that page', 'error');
      navigate(roleHome(state.user.role), { replace: true });
      return;
    }
    if (currentCleanup) {
      try {
        currentCleanup();
      } catch {
        // ignore cleanup errors
      }
      currentCleanup = null;
    }
    syncShell(currentPath());
    clear(container);
    try {
      currentCleanup = (await route.render(container, params, query)) || null;
    } catch (err) {
      container.replaceChildren(
        el('div', { class: 'card' }, el('div', { class: 'card-body' }, el('p', { text: err.message || 'Could not load this page' })))
      );
    }
  });
}

async function startApp() {
  if (!shellRefs) buildShell();
  try {
    await loadDesigners();
  } catch {
    // pages will retry as needed
  }
  startRouter(async () => {
    const path = currentPath();
    if (!state.user) {
      if (path === '/admin-account') renderPublicAdminPage();
      else renderLogin();
      return;
    }
    if (path === '/login') {
      navigate(roleHome(state.user.role), { replace: true });
      return;
    }
    if (!shellRefs) buildShell();
    const match = matchRoute(path);
    if (!match) {
      navigate(roleHome(state.user.role), { replace: true });
      return;
    }
    await match.handler(shellRefs.main, match.params, currentQuery());
  });

  const path = currentPath();
  if (path === '/' || path === '/login') {
    navigate(roleHome(state.user.role), { replace: true });
  } else {
    const match = matchRoute(path);
    if (!match) navigate(roleHome(state.user.role), { replace: true });
    else await match.handler(shellRefs.main, match.params, currentQuery());
  }
}

async function boot() {
  try {
    const data = await api('/api/auth/me');
    state.settings = data.settings || state.settings;
    if (data.user) {
      state.user = data.user;
      if (data.user.must_change_password) {
        renderForcePasswordChange();
        return;
      }
      await startApp();
    } else {
      startRouter(async () => {
        if (state.user) return;
        if (currentPath() === '/admin-account') renderPublicAdminPage();
        else renderLogin();
      });
      const path = currentPath();
      if (path === '/admin-account') {
        renderPublicAdminPage();
      } else {
        if (path !== '/login') window.history.replaceState({}, '', '/login');
        renderLogin();
      }
    }
  } catch (err) {
    clear(appRoot).append(
      el(
        'div',
        { class: 'auth-page' },
        authBrand(),
        el(
          'div',
          { class: 'auth-panel' },
          el(
            'div',
            { class: 'auth-card' },
            el('h2', {}, 'Cannot reach the server'),
            el('p', { class: 'muted mt-2', text: err.message || 'Please check that the application server is running, then reload.' }),
            el('button', { class: 'btn primary mt-3', type: 'button', onclick: () => window.location.reload() }, 'Retry')
          )
        )
      )
    );
  }
}

window.addEventListener('djt:unauthorized', () => {
  if (!state.user) return;
  resetStore();
  shellRefs = null;
  currentCleanup = null;
  if (notifTimer) clearInterval(notifTimer);
  notifTimer = null;
  clear(appRoot);
  toast('Your session expired — please sign in again', 'warning');
  if (window.location.pathname === '/login') renderLogin();
  else navigate('/login', { replace: true });
});

boot();