// Where the keyboard is: an open sheet keeps the focus and gives it back when
// it closes, and menus are walked with the arrow keys.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

export class FocusPart {
  // Sheets are shown and hidden from many places by their `hidden` class, so
  // that is what is watched. While one is open, what's behind it is inert:
  // Tab and a screen reader stay in the sheet.
  setupSheets() {
    this._sheets = [...document.querySelectorAll('.sheet')];
    const behind = [this.appView, document.querySelector('.iframe-container'), document.getElementById('chat-bar')].filter(Boolean);
    let opener = null;   // the last focus outside any sheet: a sheet may take it before this sees the sheet open
    let open = null;
    document.addEventListener('focusin', (e) => { if (!e.target.closest('.sheet')) opener = e.target; });
    const update = () => {
      this.placeNotification();
      const now = this._sheets.filter(s => !s.classList.contains('hidden')).at(-1) || null;
      if (now === open) return;
      if (now) {
        behind.forEach(el => { el.inert = true; });
        if (!now.contains(document.activeElement)) (now.querySelector('.sheet-body') || now.querySelector('button'))?.focus({ preventScroll: true });
      } else {
        behind.forEach(el => { el.inert = false; });
        if (this._view === 'app' && (document.activeElement === document.body || open.contains(document.activeElement))) {
          if (opener?.isConnected) opener.focus({ preventScroll: true });
          if (document.activeElement !== opener) this.threadInput?.focus({ preventScroll: true });   // what opened it is gone
        }
      }
      open = now;
    };
    const watch = new MutationObserver(update);
    this._sheets.forEach(s => watch.observe(s, { attributes: true, attributeFilter: ['class'] }));
  }

  // ← → between the tabs of a row (Library, a project)
  setupTabKeys() {
    document.addEventListener('keydown', (e) => {
      const tab = e.target.closest?.('[role="tab"]');
      if (!tab || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
      tabs[(tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].focus();
    });
  }

  // ↓ ↑ Home End in a menu; true when the key was used
  menuKey(menu, e) {
    const items = [...menu.querySelectorAll('button:not(:disabled)')].filter(b => b.offsetParent);
    if (!items.length) return false;
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: (at + 1) % items.length, ArrowUp: at <= 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to == null) return false;
    e.preventDefault();
    e.stopPropagation();
    items[to].focus();
    return true;
  }

  // Close the menu; `refocus`: back to the button that opened it
  closeToolMenu({ refocus = false } = {}) {
    this.toolMenu.classList.add('hidden');
    this._menuAnchor?.setAttribute('aria-expanded', 'false');
    if (refocus) this._menuAnchor?.focus();
    this._menuAnchor = null;
  }
}
