/** Tab cycle for a modal. There is no dialog library in this app.
 * A negative currentIndex means focus is on the dialog itself, not a control.
 */
export function nextFocusableIndex(count: number, currentIndex: number, shiftKey: boolean) {
  if (count <= 0) return -1;
  if (currentIndex < 0) return shiftKey ? count - 1 : 0;
  if (shiftKey) return (currentIndex - 1 + count) % count;
  return (currentIndex + 1) % count;
}

export const DIALOG_FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
