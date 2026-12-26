import { useEffect, useRef } from 'react';
import { cleanBarcode } from '@shared/pharmacy';

/** A scanner types a whole code in one go; between two keys of a person there is more time. */
const MAX_GAP_MS = 50;
const MIN_LENGTH = 6;

/**
 * Calls `onScan` with each code read by a barcode scanner, wherever the cursor is. A scanner works
 * like a keyboard, so what it typed into a field, such as a quantity, is taken out again.
 * Null: scans are left alone, because another form is open.
 */
export function useScanner(onScan: ((code: string) => void) | null): void {
  const latest = useRef(onScan);
  useEffect(() => {
    latest.current = onScan;
  });
  useEffect(() => {
    let typed = '';
    let last = 0;
    let field: HTMLInputElement | HTMLTextAreaElement | null = null;
    let before = '';

    function onKey(e: KeyboardEvent): void {
      // Capital letters come with a Shift of their own, the marks inside a square code with Ctrl.
      if (!latest.current || e.key === 'Shift' || e.key === 'Control') return;
      const quick = e.timeStamp - last < MAX_GAP_MS;
      last = e.timeStamp;
      if ((e.key === 'Enter' || e.key === 'Tab') && quick && typed.length >= MIN_LENGTH) {
        // Neither presses the button the cursor is on, nor saves the form.
        e.preventDefault();
        e.stopPropagation();
        const code = cleanBarcode(typed);
        typed = '';
        if (field) putBack(field, before);
        latest.current(code);
        return;
      }
      if (quick && typed && e.ctrlKey) {
        e.preventDefault();
        return;
      }
      if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) {
        typed = '';
        return;
      }
      if (!quick || !typed) {
        typed = '';
        const at = e.target;
        field = at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement ? at : null;
        before = field?.value ?? '';
      }
      typed += e.key;
    }
    // Before the fields get the key.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

function putBack(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const type = field instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
  // Past React's own setter, or it would not notice the change.
  Object.getOwnPropertyDescriptor(type.prototype, 'value')?.set?.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  // Closes the list a search field opened meanwhile.
  field.blur();
  field.focus();
}
