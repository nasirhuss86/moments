import './save';
/**
 * Offscreen document (reason CLIPBOARD). Writes a 2FA code to the clipboard after a password fill,
 * and clears the clipboard 30 s after a copy. Without the clipboardRead permission it can't check
 * what's there first, so clearing is unconditional (see the 7.1 report). It never keeps a value.
 */
function copyText(text: string) {
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
  };
  document.addEventListener('copy', onCopy, { once: true });
  document.execCommand('copy');
  document.removeEventListener('copy', onCopy);
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.target !== 'offscreen') return;
  if (msg.type === 'clipboard.write' && typeof msg.text === 'string' && msg.text.length <= 64) copyText(msg.text);
  // Clearing never closes this document any more: it may be busy saving files to Moments.
  if (msg.type === 'clipboard.clear') copyText('');
});
