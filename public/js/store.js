import { api } from './api.js';

export const state = {
  user: null,
  settings: {
    org_name: 'Designer Job Tracker',
    upcoming_days: '2',
    currency: 'USD',
  },
  designers: null,
};

export function roleHome(role) {
  if (role === 'designer') return '/workspace';
  return '/dashboard';
}

export const can = {
  manageJobs: (role) => ['admin', 'manager', 'customer_service'].includes(role),
  editItems: (role) => ['admin', 'manager', 'customer_service'].includes(role),
  manageUsers: (role) => role === 'admin',
  exportReports: (role) => ['admin', 'manager'].includes(role),
  archiveJobs: (role) => role === 'admin',
  archiveItems: (role) => ['admin', 'manager'].includes(role),
  viewReports: (role) => ['admin', 'manager'].includes(role),
  viewActivity: (role) => role === 'admin',
  viewSettings: (role) => role === 'admin',
  viewCompanyDashboard: (role) => ['admin', 'manager', 'customer_service'].includes(role),
};

export async function loadDesigners(force = false) {
  if (!state.user) return [];
  if (state.designers && !force) return state.designers;
  if (state.user.role === 'designer') {
    state.designers = [];
    return [];
  }
  const data = await api('/api/users/designers');
  state.designers = data.designers || [];
  return state.designers;
}

export function activeDesigners() {
  return (state.designers || []).filter((d) => d.status === 'active');
}

export function designerName(id) {
  if (!id) return 'Unassigned';
  const found = (state.designers || []).find((d) => d.id === id);
  return found ? found.full_name : 'Designer';
}

export function resetStore() {
  state.user = null;
  state.designers = null;
}