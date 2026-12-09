// Shared ARIA combobox + listbox primitive (combobox, listbox, aria-activedescendant, Arrow/Enter/Esc).
import { h, uid } from '../dom.js';

/**
 * Build a searchable combobox field with an accessible popup listbox.
 * Options are supplied dynamically via `getItems(query)`.
 */
export function createCombobox({
  id = uid('combo'),
  name,
  label,
  hint = '',
  placeholder = '',
  required = false,
  autofocus = false,
  initialText = '',
  initialValue = '',
  openOnEmpty = true,
  openOnFocus = false,
  autoActivateFirst = true,
  allowEmptySelection = false,
  emptyText = '',
  getItems,
  renderItem,
  onSelect,
  onInput,
  onClear,
  onBlur,
  controlDataAttrs = {},
  getItemAttrs = null
}) {
  const listboxId = `${id}-listbox`;
  const hintId = hint ? `${id}-hint` : null;
  const errorId = `${id}-error`;

  let items = [];
  let activeIndex = -1;
  let open = false;
  let selectedValue = initialValue;
  let cleanupOutside = null;

  const hiddenValue = name ? h('input', { type: 'hidden', name, value: selectedValue }) : null;
  const input = h('input', {
    id,
    type: 'text',
    class: 'combo-input',
    value: initialText,
    placeholder,
    required,
    autocomplete: 'off',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': listboxId,
    'aria-describedby': [hintId, errorId].filter(Boolean).join(' '),
    'data-autofocus': autofocus,
    ...controlDataAttrs
  });

  const listbox = h('div', {
    id: listboxId,
    class: 'combo-listbox',
    role: 'listbox',
    'aria-label': `${label} options`,
    hidden: true
  });

  const clearBtn = h('button', {
    type: 'button',
    class: 'combo-clear',
    'aria-label': `Clear ${label}`,
    hidden: true,
    onclick: () => {
      const prevValue = selectedValue;
      selectedValue = '';
      if (hiddenValue) hiddenValue.value = '';
      input.value = '';
      syncClear();
      onClear?.(prevValue);
      if (wrapper.isConnected !== false) {
        refreshList(true);
        input.focus();
      } else {
        closeList();
      }
    }
  }, '×');

  const error = h('p', { class: 'field-error', id: errorId, hidden: true });
  const comboWrap = h('div', { class: 'combo-wrap' },
    h('div', { class: 'combo-control' }, input, clearBtn),
    listbox);
  const wrapper = h('div', { class: 'field combo-field' },
    h('label', { for: id }, label, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    comboWrap,
    hint ? h('p', { class: 'hint', id: hintId }, hint) : null,
    error,
    hiddenValue);

  const syncClear = () => {
    const show = Boolean(selectedValue && !input.hasAttribute('disabled'));
    if (show) clearBtn.removeAttribute('hidden'); else clearBtn.setAttribute('hidden', '');
  };

  const setActive = next => {
    activeIndex = items.length ? Math.max(-1, Math.min(next, items.length - 1)) : -1;
    const optionEls = listbox.querySelectorAll('[role="option"]');
    optionEls.forEach((opt, idx) => {
      if (idx === activeIndex) {
        opt.setAttribute('data-active', 'true');
        input.setAttribute('aria-activedescendant', opt.getAttribute('id'));
        opt.scrollIntoView?.({ block: 'nearest' });
      } else {
        opt.removeAttribute('data-active');
      }
    });
    if (activeIndex < 0) input.removeAttribute('aria-activedescendant');
  };

  const attachOutside = () => {
    if (cleanupOutside) return;
    const doc = globalThis.document;
    const onPointerDown = event => {
      if (wrapper.isConnected === false) { cleanupOutside?.(); return; }
      const inside = typeof comboWrap.contains === 'function' ? comboWrap.contains(event.target) : false;
      if (!inside) closeList();
    };
    doc?.addEventListener?.('pointerdown', onPointerDown);
    cleanupOutside = () => {
      doc?.removeEventListener?.('pointerdown', onPointerDown);
      cleanupOutside = null;
    };
  };

  const closeList = () => {
    if (!open) return;
    open = false;
    activeIndex = -1;
    listbox.setAttribute('hidden', '');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    cleanupOutside?.();
  };

  const renderList = () => {
    if (!items.length) {
      if (!emptyText || !input.value.trim()) { closeList(); return; }
      listbox.replaceChildren(h('div', { class: 'combo-empty', role: 'status' }, emptyText));
      open = true;
      listbox.removeAttribute('hidden');
      input.setAttribute('aria-expanded', 'true');
      input.removeAttribute('aria-activedescendant');
      attachOutside();
      return;
    }
    const nodes = items.map((item, idx) => {
      const optId = `${listboxId}-opt-${idx}`;
      const isSelected = Boolean(
        item.value === selectedValue && (allowEmptySelection ? selectedValue !== null && selectedValue !== undefined : Boolean(selectedValue))
      );
      return h('div', {
        id: optId,
        class: 'combo-option',
        role: 'option',
        'aria-selected': String(isSelected),
        'data-value': item.value ?? '',
        ...(getItemAttrs ? getItemAttrs(item) : {}),
        onmousedown: event => event.preventDefault?.(),
        onclick: () => choose(idx)
      }, renderItem(item));
    });
    listbox.replaceChildren(...nodes);
    open = true;
    listbox.removeAttribute('hidden');
    input.setAttribute('aria-expanded', 'true');
    const nextActive = (activeIndex >= 0 && activeIndex < items.length)
      ? activeIndex
      : (autoActivateFirst ? 0 : -1);
    setActive(nextActive);
    attachOutside();
  };

  const refreshList = (shouldOpen = open) => {
    const query = input.value;
    if (!shouldOpen && !query.trim() && !openOnEmpty) { closeList(); return; }
    items = getItems(query) || [];
    if (!shouldOpen) { closeList(); return; }
    renderList();
  };

  const choose = index => {
    const item = items[index];
    if (!item) return;
    if (!item.actionOnly) {
      selectedValue = item.value ?? '';
      if (hiddenValue) hiddenValue.value = selectedValue;
      input.value = item.displayText ?? item.label ?? '';
    }
    syncClear();
    closeList();
    onSelect?.(item);
  };

  input.addEventListener('focus', () => {
    if (input.hasAttribute('disabled')) return;
    if (openOnFocus || (input.value.trim() && items.length)) refreshList(true);
  });

  input.addEventListener('input', () => {
    const prevValue = selectedValue;
    selectedValue = '';
    activeIndex = autoActivateFirst ? 0 : -1;
    if (hiddenValue) hiddenValue.value = '';
    syncClear();
    onInput?.(input.value, { previousValue: prevValue });
    const hasQuery = Boolean(input.value.trim());
    if (hasQuery || openOnEmpty) {
      items = getItems(input.value) || [];
      if (items.length || (emptyText && hasQuery)) renderList();
      else closeList();
    } else {
      closeList();
    }
  });

  input.addEventListener('blur', () => {
    closeList();
    onBlur?.(input.value);
  });

  input.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      closeList();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault?.();
      if (!open) {
        activeIndex = 0;
        refreshList(true);
      } else if (items.length) {
        setActive((activeIndex + 1) % items.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault?.();
      if (!open) {
        items = getItems(input.value) || [];
        activeIndex = items.length - 1;
        if (items.length) renderList();
      } else if (items.length) {
        setActive(activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
      }
      return;
    }
    if (event.key === 'Enter' && open && activeIndex >= 0 && items[activeIndex]) {
      event.preventDefault?.();
      choose(activeIndex);
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault?.();
      event.stopPropagation?.();
      closeList();
    }
  });

  syncClear();

  return {
    wrapper,
    control: input,
    hiddenInput: hiddenValue,
    listbox,
    openList: () => { activeIndex = 0; refreshList(true); },
    closeList,
    getValue: () => selectedValue,
    setValue(value, text = '') {
      selectedValue = value ?? '';
      if (hiddenValue) hiddenValue.value = selectedValue;
      input.value = text;
      syncClear();
      closeList();
    },
    setText(text) {
      input.value = text ?? '';
    },
    setDisabled(disabled) {
      if (disabled) {
        input.setAttribute('disabled', '');
        closeList();
      } else {
        input.removeAttribute('disabled');
      }
      syncClear();
    },
    setError(message) {
      error.textContent = message || '';
      if (message) {
        error.removeAttribute('hidden');
        input.setAttribute('aria-invalid', 'true');
      } else {
        error.setAttribute('hidden', '');
        input.removeAttribute('aria-invalid');
      }
    }
  };
}
