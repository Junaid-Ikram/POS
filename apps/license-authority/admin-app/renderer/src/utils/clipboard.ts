/**
 * Universal clipboard helper that works reliably across:
 * 1. Packaged Electron windows (via IPC clipboard.writeText)
 * 2. Secure HTTPS / localhost browser contexts (navigator.clipboard.writeText)
 * 3. Non-HTTPS LAN IP browser contexts or unfocused windows (hidden textarea + execCommand('copy'))
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  const win = window as any;

  // 1. Electron native clipboard bridge if available
  try {
    if (win.licenseAuthority?.copyText) {
      await win.licenseAuthority.copyText(text);
      return true;
    }
  } catch {
    // Continue to browser fallbacks
  }

  // 2. Modern Async Clipboard API
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  // 3. Synchronous DOM textarea selection fallback (works on HTTP LAN IPs & unfocused dialogs)
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
