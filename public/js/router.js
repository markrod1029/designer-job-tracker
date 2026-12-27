const routes = [];
let listener = null;
let started = false;

export function registerRoute(pattern, handler) {
  const keys = [];
  const regex = new RegExp(
    `^${pattern
      .split('/')
      .map((part) => {
        if (part.startsWith(':')) {
          keys.push(part.slice(1));
          return '([^/]+)';
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/')}/?$`
  );
  routes.push({ pattern, regex, keys, handler });
}

export function matchRoute(path) {
  for (const route of routes) {
    const match = route.regex.exec(path);
    if (match) {
      const params = {};
      route.keys.forEach((key, i) => {
        params[key] = decodeURIComponent(match[i + 1]);
      });
      return { handler: route.handler, params, pattern: route.pattern };
    }
  }
  return null;
}

export function currentPath() {
  return window.location.pathname || '/';
}

export function currentQuery() {
  return new URLSearchParams(window.location.search);
}

export function navigate(path, { replace = false } = {}) {
  if (replace) {
    window.history.replaceState({}, '', path);
    if (listener) listener();
  } else if (window.location.pathname + window.location.search === path) {
    if (listener) listener();
  } else {
    window.history.pushState({}, '', path);
    if (listener) listener();
  }
}

export function startRouter(onChange) {
  listener = onChange;
  if (started) return;
  started = true;
  window.addEventListener('popstate', () => listener());
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (!href || !href.startsWith('/') || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return;
    event.preventDefault();
    navigate(url.pathname + url.search);
  });
}