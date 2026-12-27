// The bridge focuses a chat site's message box to type in it, and that takes
// the keyboard from the panel even when the chat is hidden behind it: Esc
// wouldn't stop the answer, and your next words would land in the site's box.
// While hidden() is true, the keyboard goes straight back to where you were
// typing. Returns what ends it.
export function keepFocus(frame, hidden) {
  let typingIn = null;
  // Captured: a field's own blur comes first, then the window's
  const onBlur = (event) => {
    if (event.target !== window) { typingIn = event.target; return; }
    // A tick later: focus given back during the change itself loses the next keys
    setTimeout(() => {
      if (document.activeElement !== frame || !hidden()) return;
      if (typingIn?.isConnected) typingIn.focus({ preventScroll: true });
      else { frame.blur(); window.focus(); }
    });
  };
  window.addEventListener('blur', onBlur, true);
  return () => window.removeEventListener('blur', onBlur, true);
}
