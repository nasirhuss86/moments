/**
 * Offscreen document (reason CLIPBOARD): clears the clipboard 30 s after the popup copied a username
 * or password. Without the clipboardRead permission it can't check what's there, so it always clears
 * (the brief asked to compare first; see the 7.1 report). It never holds the copied value.
 */
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.target !== 'offscreen' || msg.type !== 'clipboard.clear') return;
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', '');
    e.preventDefault();
  };
  document.addEventListener('copy', onCopy, { once: true });
  document.execCommand('copy');
  document.removeEventListener('copy', onCopy);
  setTimeout(() => window.close(), 100);
});
