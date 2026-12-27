import { api, apiUpload, downloadFile } from '../api.js';
import { state } from '../store.js';
import { icon } from '../icons.js';
import {
  el,
  pageHead,
  card,
  statCard,
  loadingBlock,
  errorBlock,
  emptyState,
  input,
  select,
  fieldWrap,
  formErrorBox,
  showFormError,
  openModal,
  confirmDialog,
  toast,
  fmtDate,
  debounce,
} from '../ui.js';

const CAN_UPLOAD = new Set(['admin', 'designer']);
const PAGE_SIZE = 24;
const KIND_META = {
  dieline: { label: 'Dieline', cls: 'kind-dieline' },
  design: { label: 'Design file', cls: 'kind-design' },
};
const ACCEPT = '.ai,.pdf,.eps,.svg,.cdr,.psd,.png,.jpg,.jpeg';

function fmtBytes(value) {
  const n = Number(value || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function dimensions(file) {
  const parts = [file.width, file.height, file.length].filter((v) => v !== null && v !== undefined && v !== '');
  return parts.length ? `${parts.join(' × ')} ${file.unit || 'mm'}` : '—';
}

function kindBadge(kind) {
  const meta = KIND_META[kind] || KIND_META.dieline;
  return el('span', { class: `badge ${meta.cls}`, text: meta.label });
}

function thumb(file, { large = false } = {}) {
  if (file.image_preview) {
    const img = el('img', {
      src: file.preview_url,
      alt: file.title,
      loading: 'lazy',
      decoding: 'async',
    });
    img.addEventListener('error', () => {
      img.replaceWith(placeholderThumb(file));
    });
    return el('div', { class: `lib-thumb ${large ? 'large' : ''}` }, img);
  }
  return placeholderThumb(file, large);
}

function placeholderThumb(file, large = false) {
  const ext = String(file.extension || '').toUpperCase();
  return el(
    'div',
    { class: `lib-thumb placeholder ${large ? 'large' : ''} ext-${String(file.extension || 'file').toLowerCase()}` },
    el('span', { class: 'lib-ext-badge', text: ext || 'FILE' }),
    el('span', { class: 'lib-ext-icon' }, icon(file.extension === 'pdf' ? 'file' : 'package', large ? 38 : 26))
  );
}

function fileCard(file, { onOpen, onDownload }) {
  return el(
    'article',
    {
      class: 'lib-card',
      role: 'button',
      tabindex: '0',
      onclick: () => onOpen(file),
      onkeydown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen(file);
      },
    },
    el(
      'div',
      { class: 'lib-thumb-wrap' },
      thumb(file),
      el('span', { class: 'lib-kind' }, kindBadge(file.kind)),
      file.extension ? el('span', { class: 'lib-ext' }, file.extension.toUpperCase()) : null
    ),
    el(
      'div',
      { class: 'lib-card-body' },
      el('h3', { class: 'lib-card-title', text: file.title }),
      el('div', { class: 'lib-card-product', text: file.product_name }),
      el(
        'div',
        { class: 'lib-card-meta' },
        el('span', { class: 'lib-category', text: file.category_name }),
        el('span', { class: 'dot-sep' }, '·'),
        el('span', { text: dimensions(file) })
      ),
      el(
        'div',
        { class: 'lib-card-foot' },
        el('div', { class: 'lib-foot-meta' }, el('span', { text: fmtBytes(file.size_bytes) }), el('span', { class: 'dot-sep' }, '·'), el('span', { text: fmtDate(file.created_at) })),
        el(
          'button',
          {
            class: 'btn xs',
            type: 'button',
            title: 'Download original file',
            onclick: (event) => {
              event.stopPropagation();
              onDownload(file);
            },
          },
          icon('download', 12),
          'Download'
        )
      )
    )
  );
}

export async function renderLibrary(container) {
  const canUpload = CAN_UPLOAD.has(state.user.role);
  const isAdmin = state.user.role === 'admin';
  const filters = { q: '', category: '', kind: '', sort: 'newest', page: 1 };
  let categories = [];
  let overview = null;
  let requestSeq = 0;

  const statsEl = el('div', { class: 'stats-grid', style: { marginBottom: '18px' } });
  const recentEl = el('div', { class: 'library-mini-list' });
  const categoryEl = el('div', { class: 'library-category-list' });
  const filesEl = el('div', { class: 'library-grid' });
  const pagerEl = el('div', { class: 'pagination hidden' });
  const resultInfo = el('div', { class: 'small muted', style: { marginBottom: '10px' } });

  const searchField = input('q', { placeholder: 'Search file, product, category or dimensions…' });
  searchField.addEventListener('input', debounce(() => { filters.q = searchField.value.trim(); filters.page = 1; loadFiles(); }, 260));
  searchField.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      filters.q = searchField.value.trim();
      filters.page = 1;
      loadFiles();
    }
  });

  const categoryField = select('category', [{ value: '', label: 'All categories' }], { value: '' });
  categoryField.addEventListener('change', () => { filters.category = categoryField.value; filters.page = 1; loadFiles(); });

  const kindField = select(
    'kind',
    [
      { value: '', label: 'All file types' },
      { value: 'dieline', label: 'Dielines' },
      { value: 'design', label: 'Design files' },
    ],
    { value: '' }
  );
  kindField.addEventListener('change', () => { filters.kind = kindField.value; filters.page = 1; loadFiles(); });

  const sortField = select(
    'sort',
    [
      { value: 'newest', label: 'Newest first' },
      { value: 'oldest', label: 'Oldest first' },
      { value: 'name', label: 'Name A–Z' },
    ],
    { value: 'newest' }
  );
  sortField.addEventListener('change', () => { filters.sort = sortField.value; filters.page = 1; loadFiles(); });

  const uploadBtn = canUpload
    ? el('button', { class: 'btn primary', type: 'button', onclick: () => openUploadModal() }, icon('plus', 15), 'Upload file')
    : null;
  const categoriesBtn = isAdmin
    ? el('button', { class: 'btn', type: 'button', onclick: () => openCategoryManager() }, icon('settings', 15), 'Categories')
    : null;

  container.append(
    pageHead({
      title: 'Dieline & Design Library',
      subtitle: 'Central library for dielines and design files — search, preview and download production-ready artwork',
      actions: [
        el('button', { class: 'btn', type: 'button', onclick: () => loadAll() }, icon('refresh', 15), 'Refresh'),
        categoriesBtn,
        uploadBtn,
      ].filter(Boolean),
    }),
    statsEl,
    el(
      'div',
      { class: 'grid-2', style: { marginBottom: '18px' } },
      card({ title: 'Recently uploaded', subtitle: 'The latest files added to the library', body: recentEl }),
      card({ title: 'Category overview', subtitle: 'Browse the library by packaging type', body: categoryEl })
    ),
    el(
      'div',
      { class: 'filters' },
      el('div', { class: 'field search-field' }, el('label', {}, 'Search'), searchField),
      el('div', { class: 'field' }, el('label', {}, 'Category'), categoryField),
      el('div', { class: 'field' }, el('label', {}, 'File type'), kindField),
      el('div', { class: 'field' }, el('label', {}, 'Sort by'), sortField),
      el(
        'div',
        { class: 'filter-actions' },
        el(
          'button',
          {
            class: 'btn ghost',
            type: 'button',
            onclick: () => {
              filters.q = '';
              filters.category = '';
              filters.kind = '';
              filters.sort = 'newest';
              filters.page = 1;
              searchField.value = '';
              categoryField.value = '';
              kindField.value = '';
              sortField.value = 'newest';
              loadFiles();
            },
          },
          'Reset'
        )
      )
    ),
    resultInfo,
    el('div', { class: 'card' }, filesEl, pagerEl)
  );

  function showLoading() {
    filesEl.replaceChildren(loadingBlock('Loading library files…'));
  }

  async function loadAll() {
    try {
      const data = await api('/api/library/overview');
      overview = data;
      categories = data.categories || [];
      renderStats(data.stats || {});
      renderCategories();
      renderRecent(data.recent || []);
      populateCategoryField();
      await loadFiles();
    } catch (err) {
      filesEl.replaceChildren(errorBlock(err, loadAll));
      statsEl.replaceChildren();
      recentEl.replaceChildren();
      categoryEl.replaceChildren();
    }
  }

  function renderStats(stats) {
    statsEl.replaceChildren(
      statCard({ label: 'Total files', value: stats.total || 0, tone: 'navy', iconName: 'archive' }),
      statCard({ label: 'Dielines', value: stats.dielines || 0, tone: 'blue', iconName: 'package' }),
      statCard({ label: 'Design files', value: stats.designs || 0, tone: 'purple', iconName: 'file' }),
      statCard({ label: 'Categories', value: stats.categories || 0, tone: 'green', iconName: 'inbox' })
    );
  }

  function renderRecent(recent) {
    if (!recent.length) {
      recentEl.replaceChildren(el('div', { class: 'muted small', style: { padding: '8px 0' } }, 'No files have been uploaded yet.'));
      return;
    }
    recentEl.replaceChildren(
      ...recent.slice(0, 5).map((file) =>
        el(
          'button',
          { class: 'library-mini-row', type: 'button', onclick: () => openFileDetail(file) },
          thumb(file),
          el(
            'span',
            { class: 'library-mini-info' },
            el('strong', { text: file.title }),
            el('span', { class: 'small muted', text: `${file.category_name} · ${fmtDate(file.created_at)}` })
          ),
          icon('chevronRight', 15)
        )
      )
    );
  }

  function renderCategories() {
    if (!categories.length) {
      categoryEl.replaceChildren(el('div', { class: 'muted small' }, 'No categories yet.'));
      return;
    }
    categoryEl.replaceChildren(
      ...categories.map((category) =>
        el(
          'button',
          {
            class: `library-category-chip ${filters.category === String(category.id) ? 'active' : ''}`,
            type: 'button',
            onclick: () => {
              filters.category = filters.category === String(category.id) ? '' : String(category.id);
              filters.page = 1;
              categoryField.value = filters.category;
              renderCategories();
              loadFiles();
            },
          },
          el('span', { text: category.name }),
          el('span', { class: 'pill-count', text: String(category.file_count || 0) })
        )
      )
    );
  }

  function populateCategoryField() {
    const current = filters.category;
    categoryField.replaceChildren(el('option', { value: '' }, 'All categories'));
    for (const category of categories) {
      const option = el('option', { value: String(category.id) }, category.name);
      if (String(category.id) === String(current)) option.selected = true;
      categoryField.append(option);
    }
  }

  async function loadFiles() {
    showLoading();
    pagerEl.classList.add('hidden');
    const seq = ++requestSeq;
    try {
      const data = await api(
        `/api/library/files${buildLibraryQuery()}`
      );
      if (seq !== requestSeq) return;
      renderFiles(data);
    } catch (err) {
      if (seq !== requestSeq) return;
      filesEl.replaceChildren(errorBlock(err, loadFiles));
    }
  }

  function buildLibraryQuery() {
    const params = new URLSearchParams();
    if (filters.q) params.set('q', filters.q);
    if (filters.category) params.set('category', filters.category);
    if (filters.kind) params.set('kind', filters.kind);
    if (filters.sort) params.set('sort', filters.sort);
    params.set('page', String(filters.page));
    params.set('pageSize', String(PAGE_SIZE));
    return `?${params.toString()}`;
  }

  function renderFiles(data) {
    const files = data.files || [];
    const total = Number(data.total || 0);
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (!files.length && total > 0 && filters.page > lastPage) {
      filters.page = lastPage;
      loadFiles();
      return;
    }
    resultInfo.textContent = `${total} file${total === 1 ? '' : 's'}${filters.q ? ` matching “${filters.q}”` : ''}`;
    if (!files.length) {
      filesEl.replaceChildren(
        emptyState({
          title: filters.q || filters.category || filters.kind ? 'No matching files' : 'The library is empty',
          text:
            filters.q || filters.category || filters.kind
              ? 'Try a different search term or clear the filters.'
              : canUpload
                ? 'Upload the first dieline or design file to get started.'
                : 'Files uploaded by administrators and designers will appear here.',
          iconName: 'archive',
          action: canUpload && !filters.q && !filters.category && !filters.kind
            ? el('button', { class: 'btn primary', type: 'button', onclick: () => openUploadModal() }, icon('plus', 15), 'Upload file')
            : null,
        })
      );
      pagerEl.classList.add('hidden');
      return;
    }
    filesEl.replaceChildren(
      ...files.map((file) =>
        fileCard(file, {
          onOpen: openFileDetail,
          onDownload: (f) => doDownload(f),
        })
      )
    );
    renderPager(total, data.page || 1);
    if (overview) renderCategories();
  }

  function renderPager(total, page) {
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (totalPages <= 1) {
      pagerEl.classList.add('hidden');
      return;
    }
    const pages = [];
    const pushPage = (p) => pages.push(p);
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i += 1) pushPage(i);
    } else {
      pushPage(1);
      const start = Math.max(2, page - 1);
      const end = Math.min(totalPages - 1, page + 1);
      if (start > 2) pushPage('…');
      for (let i = start; i <= end; i += 1) pushPage(i);
      if (end < totalPages - 1) pushPage('…');
      pushPage(totalPages);
    }
    pagerEl.replaceChildren(
      el('div', { class: 'pagination-info', text: `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}` }),
      el(
        'div',
        { class: 'pagination-controls' },
        el('button', { class: 'page-btn', type: 'button', disabled: page <= 1, onclick: () => gotoPage(page - 1) }, icon('chevronLeft', 13), 'Prev'),
        ...pages.map((p) =>
          p === '…'
            ? el('span', { class: 'page-ellipsis' }, '…')
            : el('button', { class: `page-btn ${p === page ? 'active' : ''}`, type: 'button', onclick: () => gotoPage(p) }, String(p))
        ),
        el('button', { class: 'page-btn', type: 'button', disabled: page >= totalPages, onclick: () => gotoPage(page + 1) }, 'Next', icon('chevronRight', 13))
      )
    );
    pagerEl.classList.remove('hidden');
  }

  function gotoPage(page) {
    filters.page = page;
    loadFiles();
  }

  async function doDownload(file) {
    try {
      await downloadFile(file.download_url, file.file_name);
      toast('Download started', 'success');
    } catch (err) {
      toast(err.message || 'Could not download the file', 'error');
    }
  }

  function canManage(file) {
    return isAdmin || (state.user.role === 'designer' && file.uploaded_by === state.user.id);
  }

  function openFileDetail(file) {
    const preview = file.image_preview
      ? el('img', { class: 'lib-detail-img', src: file.preview_url, alt: file.title })
      : file.previewable
        ? el('iframe', { class: 'lib-detail-pdf', src: file.preview_url, title: `${file.title} preview` })
        : el('div', { class: 'lib-detail-nopreview' }, icon('file', 34), el('strong', { text: file.extension.toUpperCase() }), el('span', { class: 'small muted', text: 'Preview is not available for this format — download to open it in its original application.' }));

    const infoGrid = el(
      'div',
      { class: 'kv-grid lib-detail-meta' },
      kv('Category', el('span', { class: 'badge neutral', text: file.category_name })),
      kv('File type', kindBadge(file.kind)),
      kv('Dimensions', dimensions(file)),
      kv('File size', fmtBytes(file.size_bytes)),
      kv('Original file', el('span', { class: 'mono small', text: file.file_name })),
      kv('Uploaded by', file.uploaded_by_name || '—'),
      kv('Upload date', fmtDate(file.created_at)),
      file.updated_at && file.updated_at !== file.created_at ? kv('Last updated', fmtDate(file.updated_at)) : null,
      el('div', { class: 'kv span-3' }, el('div', { class: 'k', text: 'Description' }), el('div', { class: 'v', text: file.description || 'No description provided.' }))
    );

    const footer = [
      el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Close'),
      el('button', { class: 'btn', type: 'button', onclick: () => doDownload(file) }, icon('download', 15), 'Download'),
    ];
    if (canManage(file)) {
      footer.push(
        el('button', { class: 'btn', type: 'button', onclick: () => { modal.close(); openEditModal(file); } }, icon('edit', 15), 'Edit'),
        el('button', { class: 'btn', type: 'button', onclick: () => { modal.close(); openReplaceModal(file); } }, icon('refresh', 15), 'Replace file')
      );
    }
    if (isAdmin) {
      footer.push(
        el(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            onclick: async () => {
              const ok = await confirmDialog({
                title: 'Delete this file?',
                message: `${file.title} will be removed from the library. This cannot be undone.`,
                confirmText: 'Delete file',
                danger: true,
              });
              if (!ok) return;
              try {
                await api(`/api/library/files/${file.id}`, { method: 'DELETE' });
                modal.close();
                toast('File deleted', 'success');
                await loadAll();
              } catch (err) {
                toast(err.message || 'Could not delete the file', 'error');
              }
            },
          },
          icon('x', 15),
          'Delete'
        )
      );
    }

    const modal = openModal({
      title: file.title,
      subtitle: `${file.product_name} · ${file.category_name}`,
      size: 'lg',
      body: el('div', { class: 'lib-detail' }, el('div', { class: 'lib-detail-preview' }, preview), infoGrid),
      footer,
    });
  }

  function categoryOptions() {
    return categories.map((c) => ({ value: c.id, label: c.name }));
  }

  function openUploadModal() {
    if (!categories.length) {
      toast('Add a category before uploading files', 'error');
      return;
    }
    const fileInput = el('input', { class: 'input', type: 'file', accept: ACCEPT, required: true });
    const titleField = input('title', { placeholder: 'e.g. Shopping Bag — Medium' });
    const productField = input('product_name', { placeholder: 'e.g. Kraft Shopping Bag 250×100×320' });
    const kindInput = select('kind', [{ value: 'dieline', label: 'Dieline' }, { value: 'design', label: 'Design file' }], { value: 'dieline' });
    const categoryInput = select('category_id', categoryOptions(), { value: categories[0]?.id || '' });
    const widthInput = input('width', { type: 'number', min: 0, step: '0.01', placeholder: 'Width' });
    const heightInput = input('height', { type: 'number', min: 0, step: '0.01', placeholder: 'Height' });
    const lengthInput = input('length', { type: 'number', min: 0, step: '0.01', placeholder: 'Length' });
    const unitInput = select('unit', [{ value: 'mm', label: 'mm' }, { value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }], { value: 'mm' });
    const descriptionInput = el('textarea', { class: 'input', rows: 3, placeholder: 'Material, printing notes, folds, bleed, special finishes…' });
    const errorBox = formErrorBox();

    const fileHint = el('div', { class: 'hint', text: 'AI, PDF, EPS, SVG, CDR, PSD, PNG or JPG · up to 40 MB' });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (file) {
        if (!titleField.value.trim()) titleField.value = file.name.replace(/\.[^.]+$/, '');
        fileHint.textContent = `${file.name} · ${fmtBytes(file.size)}`;
      }
    });

    const body = el(
      'form',
      { novalidate: true },
      el('div', { class: 'form-section-title', text: 'File' }),
      fieldWrap('Choose file', fileInput, { required: true, className: 'span-2' }),
      fileHint,
      el('div', { class: 'form-section-title mt-2', text: 'File information' }),
      el(
        'div',
        { class: 'form-grid' },
        fieldWrap('File name', titleField, { required: true, hint: 'Defaults to the uploaded file name' }),
        fieldWrap('Product / item name', productField, { required: true }),
        fieldWrap('Category', categoryInput, { required: true }),
        fieldWrap('File type', kindInput),
        fieldWrap('Width', widthInput),
        fieldWrap('Height', heightInput),
        fieldWrap('Length', lengthInput),
        fieldWrap('Unit', unitInput),
        el('div', { class: 'span-2' }, fieldWrap('Description', descriptionInput, { className: 'span-2' }))
      ),
      errorBox
    );

    const submitBtn = el('button', { class: 'btn primary', type: 'button' }, icon('plus', 15), 'Upload file');
    const modal = openModal({
      title: 'Upload dieline or design',
      subtitle: 'Files are stored in the library for every role to search, preview and download',
      size: 'md',
      body,
      footer: [el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Cancel'), submitBtn],
    });

    submitBtn.addEventListener('click', async () => {
      errorBox.classList.add('hidden');
      const picked = fileInput.files && fileInput.files[0];
      if (!picked) return showFormError(errorBox, 'Choose a file to upload');
      if (!productField.value.trim()) return showFormError(errorBox, 'Enter the product or item name');
      if (!titleField.value.trim()) return showFormError(errorBox, 'Enter a file name');
      const formData = new FormData();
      formData.append('file', picked);
      formData.append('title', titleField.value.trim());
      formData.append('product_name', productField.value.trim());
      formData.append('kind', kindInput.value);
      formData.append('category_id', categoryInput.value);
      if (widthInput.value !== '') formData.append('width', widthInput.value);
      if (heightInput.value !== '') formData.append('height', heightInput.value);
      if (lengthInput.value !== '') formData.append('length', lengthInput.value);
      formData.append('unit', unitInput.value);
      formData.append('description', descriptionInput.value.trim());
      submitBtn.disabled = true;
      submitBtn.replaceChildren(el('span', { class: 'spinner' }), 'Uploading…');
      try {
        await apiUpload('/api/library/files', formData);
        modal.close();
        toast('File uploaded to the library', 'success');
        filters.page = 1;
        await loadAll();
      } catch (err) {
        showFormError(errorBox, err.message || 'Could not upload the file');
        submitBtn.disabled = false;
        submitBtn.replaceChildren(icon('plus', 15), 'Upload file');
      }
    });
  }

  function metadataForm(file) {
    const titleField = input('title', { value: file.title });
    const productField = input('product_name', { value: file.product_name });
    const kindInput = select('kind', [{ value: 'dieline', label: 'Dieline' }, { value: 'design', label: 'Design file' }], { value: file.kind });
    const categoryInput = select('category_id', categoryOptions(), { value: file.category_id });
    const widthInput = input('width', { type: 'number', min: 0, step: '0.01', value: file.width ?? '' });
    const heightInput = input('height', { type: 'number', min: 0, step: '0.01', value: file.height ?? '' });
    const lengthInput = input('length', { type: 'number', min: 0, step: '0.01', value: file.length ?? '' });
    const unitInput = select('unit', [{ value: 'mm', label: 'mm' }, { value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }], { value: file.unit || 'mm' });
    const descriptionInput = el('textarea', { class: 'input', rows: 3, text: file.description || '' });
    const grid = el(
      'div',
      { class: 'form-grid' },
      fieldWrap('File name', titleField, { required: true }),
      fieldWrap('Product / item name', productField, { required: true }),
      fieldWrap('Category', categoryInput, { required: true }),
      fieldWrap('File type', kindInput),
      fieldWrap('Width', widthInput),
      fieldWrap('Height', heightInput),
      fieldWrap('Length', lengthInput),
      fieldWrap('Unit', unitInput),
      el('div', { class: 'span-2' }, fieldWrap('Description', descriptionInput, { className: 'span-2' }))
    );
    return {
      grid,
      values: () => ({
        title: titleField.value.trim(),
        product_name: productField.value.trim(),
        kind: kindInput.value,
        category_id: categoryInput.value,
        width: widthInput.value === '' ? null : widthInput.value,
        height: heightInput.value === '' ? null : heightInput.value,
        length: lengthInput.value === '' ? null : lengthInput.value,
        unit: unitInput.value,
        description: descriptionInput.value.trim(),
      }),
    };
  }

  function openEditModal(file) {
    const meta = metadataForm(file);
    const errorBox = formErrorBox();
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, 'Save changes');
    const modal = openModal({
      title: 'Edit file information',
      subtitle: `${file.file_name} · ${fmtBytes(file.size_bytes)}`,
      size: 'md',
      body: el('div', {}, meta.grid, errorBox),
      footer: [el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveBtn],
    });
    saveBtn.addEventListener('click', async () => {
      errorBox.classList.add('hidden');
      const values = meta.values();
      if (!values.title) return showFormError(errorBox, 'Enter a file name');
      if (!values.product_name) return showFormError(errorBox, 'Enter the product or item name');
      saveBtn.disabled = true;
      saveBtn.replaceChildren(el('span', { class: 'spinner' }), 'Saving…');
      try {
        await api(`/api/library/files/${file.id}`, { method: 'PATCH', body: values });
        modal.close();
        toast('File information updated', 'success');
        await loadAll();
      } catch (err) {
        showFormError(errorBox, err.message || 'Could not save the changes');
        saveBtn.disabled = false;
        saveBtn.replaceChildren('Save changes');
      }
    });
  }

  function openReplaceModal(file) {
    const fileInput = el('input', { class: 'input', type: 'file', accept: ACCEPT, required: true });
    const hint = el('div', { class: 'hint', text: `Current file: ${file.file_name} · ${fmtBytes(file.size_bytes)}` });
    const errorBox = formErrorBox();
    fileInput.addEventListener('change', () => {
      const picked = fileInput.files && fileInput.files[0];
      if (picked) hint.textContent = `New file: ${picked.name} · ${fmtBytes(picked.size)}`;
    });
    const replaceBtn = el('button', { class: 'btn primary', type: 'button' }, icon('refresh', 15), 'Replace file');
    const modal = openModal({
      title: 'Replace file',
      subtitle: `${file.title} · the file information stays the same`,
      body: el('div', {}, fieldWrap('New file', fileInput, { required: true }), hint, errorBox),
      footer: [el('button', { class: 'btn ghost', type: 'button', onclick: () => modal.close() }, 'Cancel'), replaceBtn],
    });
    replaceBtn.addEventListener('click', async () => {
      errorBox.classList.add('hidden');
      const picked = fileInput.files && fileInput.files[0];
      if (!picked) return showFormError(errorBox, 'Choose the replacement file');
      const formData = new FormData();
      formData.append('file', picked);
      replaceBtn.disabled = true;
      replaceBtn.replaceChildren(el('span', { class: 'spinner' }), 'Uploading…');
      try {
        await apiUpload(`/api/library/files/${file.id}/replace`, formData);
        modal.close();
        toast('File replaced', 'success');
        await loadAll();
      } catch (err) {
        showFormError(errorBox, err.message || 'Could not replace the file');
        replaceBtn.disabled = false;
        replaceBtn.replaceChildren(icon('refresh', 15), 'Replace file');
      }
    });
  }

  function openCategoryManager() {
    const listEl = el('div', { class: 'category-manager-list' });
    const nameInput = input('name', { placeholder: 'New category name' });
    const errorBox = formErrorBox();
    const addBtn = el('button', { class: 'btn primary sm', type: 'button' }, icon('plus', 13), 'Add');
    const modal = openModal({
      title: 'Manage categories',
      subtitle: 'Categories organize dielines and design files across the library',
      body: el(
        'div',
        {},
        el('div', { class: 'category-add-row' }, nameInput, addBtn),
        errorBox,
        listEl
      ),
      footer: [el('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Done')],
    });

    function renderList() {
      if (!categories.length) {
        listEl.replaceChildren(el('div', { class: 'muted small' }, 'No categories yet.'));
        return;
      }
      listEl.replaceChildren(
        ...categories.map((category) => {
          const rename = input('rename', { value: category.name, className: '' });
          const save = el('button', { class: 'btn xs', type: 'button' }, 'Rename');
          const remove = el(
            'button',
            { class: 'btn xs danger', type: 'button', disabled: Number(category.file_count) > 0, title: Number(category.file_count) > 0 ? 'Move or delete its files first' : 'Delete category' },
            'Delete'
          );
          save.addEventListener('click', async () => {
            const value = rename.value.trim();
            if (!value) return;
            try {
              await api(`/api/library/categories/${category.id}`, { method: 'PATCH', body: { name: value } });
              toast('Category renamed', 'success');
              await refreshCategories();
              renderList();
            } catch (err) {
              showFormError(errorBox, err.message || 'Could not rename the category');
            }
          });
          remove.addEventListener('click', async () => {
            try {
              await api(`/api/library/categories/${category.id}`, { method: 'DELETE' });
              toast('Category deleted', 'success');
              await refreshCategories();
              renderList();
            } catch (err) {
              showFormError(errorBox, err.message || 'Could not delete the category');
            }
          });
          return el(
            'div',
            { class: 'category-manager-row' },
            rename,
            el('span', { class: 'pill-count', text: String(category.file_count || 0) }),
            save,
            remove
          );
        })
      );
    }

    async function refreshCategories() {
      const data = await api('/api/library/overview');
      overview = data;
      categories = data.categories || [];
      renderStats(data.stats || {});
      renderCategories();
      renderRecent(data.recent || []);
      populateCategoryField();
      await loadFiles();
    }

    addBtn.addEventListener('click', async () => {
      errorBox.classList.add('hidden');
      const value = nameInput.value.trim();
      if (!value) return showFormError(errorBox, 'Enter a category name');
      addBtn.disabled = true;
      try {
        await api('/api/library/categories', { method: 'POST', body: { name: value } });
        nameInput.value = '';
        toast('Category added', 'success');
        await refreshCategories();
        renderList();
      } catch (err) {
        showFormError(errorBox, err.message || 'Could not add the category');
      } finally {
        addBtn.disabled = false;
      }
    });

    renderList();
  }

  await loadAll();
}

function kv(label, value) {
  return el('div', { class: 'kv' }, el('div', { class: 'k', text: label }), el('div', { class: 'v' }, value));
}
