import { useEffect } from "react";
import { useAuth } from "../auth/AuthProvider";

/**
 * Call from every form with `isDirty` (true while it has edits that are not saved yet).
 * While dirty, an expired session keeps the form open and asks the admin to sign in again
 * (see SessionExpiredDialog) instead of sending them to the sign-in page.
 */
export function useUnsavedChangesGuard(isDirty: boolean): void {
  const { registerDirty } = useAuth();

  useEffect(() => {
    if (!isDirty) return;
    return registerDirty();
  }, [isDirty, registerDirty]);
}
