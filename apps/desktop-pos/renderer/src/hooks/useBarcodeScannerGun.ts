import { useEffect, useRef, useState } from 'react';

export interface UseBarcodeScannerGunOptions {
  /** Whether global USB/Bluetooth keyboard-wedge capture is active */
  enabled: boolean;
  /** Invoked whenever a complete barcode scan burst finishes */
  onScan: (barcode: string) => void;
  /** Minimum character count to treat a burst as a valid barcode (default: 4) */
  minLength?: number;
  /** Maximum inter-key gap (ms) when NO text input is focused (default: 140ms — covers USB & Bluetooth HID) */
  unfocusedMaxGapMs?: number;
  /**
   * When true, even if a regular text/number input currently has focus (e.g. typing price/name in Bulk Scan table),
   * a verified hardware scan-gun burst (>= 6 chars, avg gap <= 32ms, max gap <= 50ms + Enter) is intercepted,
   * rolled back out of the focused input, and routed cleanly to onScan!
   */
  interceptHardwareBurstInInputs?: boolean;
}

function isEditableElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement {
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'range', 'color'].includes(type);
  }
  return Boolean((el as HTMLElement).isContentEditable);
}

function isDedicatedBarcodeInput(el: Element | null): el is HTMLInputElement {
  if (!el || el.tagName?.toUpperCase() !== 'INPUT') return false;
  return el.getAttribute('data-barcode-input') === 'true';
}

function setReactInputValue(input: HTMLInputElement | HTMLTextAreaElement, nextValue: string): void {
  const proto =
    input instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (nativeSetter) {
    nativeSetter.call(input, nextValue);
  } else {
    input.value = nextValue;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function useBarcodeScannerGun({
  enabled,
  onScan,
  minLength = 4,
  unfocusedMaxGapMs = 140,
  interceptHardwareBurstInInputs = true
}: UseBarcodeScannerGunOptions) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<number>(0);

  const bufferRef = useRef<{
    chars: string;
    timestamps: number[];
    startedInEditable: boolean;
    startedInBarcodeInput: boolean;
    targetEl: Element | null;
  }>({
    chars: '',
    timestamps: [],
    startedInEditable: false,
    startedInBarcodeInput: false,
    targetEl: null
  });

  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled) {
      bufferRef.current = {
        chars: '',
        timestamps: [],
        startedInEditable: false,
        startedInBarcodeInput: false,
        targetEl: null
      };
      return;
    }

    const clearBuffer = () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      bufferRef.current = {
        chars: '',
        timestamps: [],
        startedInEditable: false,
        startedInBarcodeInput: false,
        targetEl: null
      };
    };

    const scheduleBufferExpiry = (ms: number) => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(clearBuffer, ms);
    };

    const handleKeyDownCapture = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) {
        return;
      }

      const now = performance.now();
      const activeEl = document.activeElement;
      const inDedicatedBarcode = isDedicatedBarcodeInput(activeEl);
      const inEditable = isEditableElement(activeEl);

      // Ignore pure modifier presses (Shift is allowed before uppercase characters in Code-128 barcodes)
      if (e.key === 'Shift' || e.key === 'CapsLock' || e.key === 'NumLock') {
        return;
      }

      // Terminator key from USB / Bluetooth scanner (Enter or Tab)
      if (e.key === 'Enter' || e.key === 'Tab') {
        const buf = bufferRef.current;
        const candidate = buf.chars.trim();
        const ts = buf.timestamps;

        if (candidate.length >= minLength && ts.length >= minLength) {
          const lastGap = now - ts[ts.length - 1];
          const totalSpan = ts[ts.length - 1] - ts[0];
          const avgGap = ts.length > 1 ? totalSpan / (ts.length - 1) : 0;
          let maxCharGap = 0;
          for (let i = 1; i < ts.length; i++) {
            const g = ts[i] - ts[i - 1];
            if (g > maxCharGap) maxCharGap = g;
          }

          // Case 1: Focus was NOT in any editable input -> accept any continuous scan burst within unfocusedMaxGapMs
          if (!inEditable && !buf.startedInEditable && lastGap <= unfocusedMaxGapMs + 40) {
            e.preventDefault();
            e.stopPropagation();
            clearBuffer();
            setLastScannedCode(candidate);
            setLastScannedAt(Date.now());
            onScanRef.current(candidate);
            return;
          }

          // Case 2: Focus WAS in a dedicated [data-barcode-input="true"] input and a rapid scan burst arrived
          // Intercepting here guarantees back-to-back scans or scans on top of lingering search text never concatenate!
          if (
            inDedicatedBarcode &&
            avgGap <= 48 &&
            maxCharGap <= 85 &&
            lastGap <= 90
          ) {
            e.preventDefault();
            e.stopPropagation();
            clearBuffer();
            setReactInputValue(activeEl, '');
            setLastScannedCode(candidate);
            setLastScannedAt(Date.now());
            onScanRef.current(candidate);
            return;
          }

          // Case 3: Focus WAS in a regular form input (e.g., typing Name or Price in Bulk Scan row)
          // Only intercept unmistakable hardware scan-gun speed (>= 6 chars, avg <= 32ms, max <= 55ms, Enter <= 65ms)
          if (
            interceptHardwareBurstInInputs &&
            inEditable &&
            !inDedicatedBarcode &&
            candidate.length >= Math.max(6, minLength) &&
            avgGap <= 32 &&
            maxCharGap <= 55 &&
            lastGap <= 65 &&
            (activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement)
          ) {
            e.preventDefault();
            e.stopPropagation();
            const currentVal = activeEl.value || '';
            if (currentVal.endsWith(candidate)) {
              setReactInputValue(activeEl, currentVal.slice(0, currentVal.length - candidate.length));
            }
            clearBuffer();
            setLastScannedCode(candidate);
            setLastScannedAt(Date.now());
            onScanRef.current(candidate);
            return;
          }
        }

        clearBuffer();
        return;
      }

      // Printable single character
      if (e.key.length === 1) {
        const buf = bufferRef.current;
        const maxGap = inEditable ? 55 : unfocusedMaxGapMs;
        const prevTs = buf.timestamps.length > 0 ? buf.timestamps[buf.timestamps.length - 1] : 0;

        if (
          buf.timestamps.length === 0 ||
          now - prevTs > maxGap ||
          buf.targetEl !== activeEl
        ) {
          buf.chars = e.key;
          buf.timestamps = [now];
          buf.startedInEditable = inEditable;
          buf.startedInBarcodeInput = inDedicatedBarcode;
          buf.targetEl = activeEl;
        } else {
          buf.chars += e.key;
          buf.timestamps.push(now);
        }

        // Prevent Space inside a barcode from scrolling page or triggering POS Spacebar-checkout shortcut when unfocused
        if (!inEditable && e.key === ' ') {
          e.preventDefault();
        }

        scheduleBufferExpiry(maxGap + 80);
      } else {
        clearBuffer();
      }
    };

    window.addEventListener('keydown', handleKeyDownCapture, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, { capture: true });
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, [enabled, minLength, unfocusedMaxGapMs, interceptHardwareBurstInInputs]);

  return {
    isScannerArmed: enabled,
    lastScannedCode,
    lastScannedAt
  };
}
