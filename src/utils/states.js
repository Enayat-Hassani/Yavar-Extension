// What a list or a sheet shows when it has nothing to show yet: it is still
// loading, it is empty, or it failed. One look for all three, and never a
// dead end: a message says what happened and carries the buttons that lead on.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Loading. `rows`: grey rows where a list will be; `live`: room for the
// AI's reply as it streams
export function waiting(text, { rows = 0, live = false } = {}) {
  return `<div class="state is-waiting" role="status"><p><span class="files-spinner" aria-hidden="true"></span>${esc(text)}</p>` +
    (rows ? `<div class="state-rows" aria-hidden="true">${'<i></i>'.repeat(rows)}</div>` : '') +
    (live ? '<div class="sheet-live"></div>' : '') + '</div>';
}

// Empty, or failed. actions: [{ label, attr: 'data-wk="folders"' }], the main
// one first. An error that Settings can fix gets a way there by itself.
export function message(text, { failed = false, actions = [] } = {}) {
  const fix = failed && /GitHub token|free token/.test(text) ? [{ label: 'Add a GitHub token', attr: 'data-settings="data"' }] : [];
  return `<div class="state${failed ? ' is-failed' : ''}"${failed ? ' role="alert"' : ''}><p>${esc(text)}</p>` +
    ([...actions, ...fix].length ? '<div class="state-actions">' + [...actions, ...fix].map((a, i) =>
      `<button type="button" class="state-btn${i ? '' : ' is-main'}" ${a.attr}>${esc(a.label)}</button>`).join('') + '</div>' : '') + '</div>';
}
