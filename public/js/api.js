const APP_HEADER = { 'X-Requested-With': 'DesignerJobTracker' };

export async function api(path, { method = 'GET', body, signal } = {}) {
  const headers = { ...APP_HEADER };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    signal,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    const error = new Error((data && data.error) || `Request failed (${res.status})`);
    error.status = res.status;
    error.data = data;
    if (res.status === 401 && path !== '/api/auth/login') {
      window.dispatchEvent(new CustomEvent('djt:unauthorized'));
    }
    throw error;
  }
  return data;
}

export async function apiUpload(path, formData, { method = 'POST', signal } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...APP_HEADER },
    credentials: 'same-origin',
    signal,
    body: formData,
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    const error = new Error((data && data.error) || `Upload failed (${res.status})`);
    error.status = res.status;
    error.data = data;
    if (res.status === 401) window.dispatchEvent(new CustomEvent('djt:unauthorized'));
    throw error;
  }
  return data;
}

export async function downloadFile(path, fallbackName) {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    try {
      const data = await res.json();
      if (data.error) message = data.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const disposition = res.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return filename;
}