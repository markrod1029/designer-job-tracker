import { icon } from './icons.js';
import { state } from './store.js';
import { el, confirmDialog } from './ui.js';
import { openStatusModal, quickStatus } from './modal/status.js';

export function canDesignerUpdate(item) {
  return state.user.role === 'designer' && item.designer_id === state.user.id;
}

export function designerStatusButtons(item, onChanged) {
  if (!canDesignerUpdate(item)) return [];

  if (item.status === 'completed') {
    return [
      el(
        'button',
        {
          class: 'btn xs',
          type: 'button',
          onclick: async () => {
            const productionNote =
              item.production_status === 'completed'
                ? ' Its finished production status will also be reset.'
                : '';
            const ok = await confirmDialog({
              title: 'Reopen finished design?',
              message: `${item.item_number} — ${item.name} will go back to In Progress so the design can be updated.${productionNote}`,
              confirmText: 'Reopen design',
              danger: true,
            });
            if (!ok) return;
            await quickStatus(item, 'in_progress', onChanged);
          },
        },
        icon('rotate', 12),
        'Reopen design'
      ),
    ];
  }

  const buttons = [];
  if (item.status !== 'in_progress') {
    buttons.push(
      el(
        'button',
        { class: 'btn xs blue', type: 'button', onclick: () => quickStatus(item, 'in_progress', onChanged) },
        icon('play', 12),
        item.start_date ? 'Resume work' : 'Start work'
      )
    );
  }
  buttons.push(
    el(
      'button',
      { class: 'btn xs success', type: 'button', onclick: () => quickStatus(item, 'completed', onChanged) },
      icon('check', 12),
      'Mark design finished'
    )
  );
  if (item.status !== 'on_hold') {
    buttons.push(
      el(
        'button',
        {
          class: 'btn xs',
          type: 'button',
          onclick: () => openStatusModal({ item, initialStatus: 'on_hold', onSaved: onChanged }),
        },
        'Hold'
      )
    );
  }
  if (item.status !== 'revision_required') {
    buttons.push(
      el(
        'button',
        {
          class: 'btn xs',
          type: 'button',
          onclick: () => openStatusModal({ item, initialStatus: 'revision_required', onSaved: onChanged }),
        },
        'Revision'
      )
    );
  }
  return buttons;
}
