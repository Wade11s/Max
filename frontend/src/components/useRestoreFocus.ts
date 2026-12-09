import { useEffect, useState } from "react";

// Return focus to whatever had it when the dialog mounted, so closing a dialog
// lands the keyboard back on its trigger instead of the document body.
export function useRestoreFocus(): void {
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(
    () => () => {
      if (opener?.isConnected) {
        opener.focus();
      }
    },
    [opener],
  );
}
