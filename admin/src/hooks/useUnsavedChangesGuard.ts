import { useEffect, useRef } from "react";
import { useBlocker } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useConfirm } from "../components/ConfirmDialog";

/**
 * Call from every form with `isDirty` (true while it has edits that are not saved yet).
 * - Leaving the page (a link, the back button) asks "Leave without saving?" first; the browser's
 *   own warning covers closing or reloading the tab.
 * - If the session ends meanwhile, the form stays open and the admin is asked to sign in again
 *   (see SessionExpiredDialog) instead of being sent to the sign-in page.
 * Use inside the signed-in shell (it needs the confirm dialog and a data router).
 */
export function useUnsavedChangesGuard(isDirty: boolean): void {
  const { registerDirty, status } = useAuth();
  const confirm = useConfirm();
  // Once the admin is signed out (for example "Log out without saving") nothing is left to protect.
  const blocker = useBlocker(isDirty && status === "admin");
  const blockerRef = useRef(blocker);
  useEffect(() => {
    blockerRef.current = blocker;
  });

  useEffect(() => {
    if (!isDirty) return;
    return registerDirty();
  }, [isDirty, registerDirty]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const blocked = blocker.state === "blocked";
  useEffect(() => {
    if (!blocked) return;
    let current = true;
    void confirm({
      title: "Leave without saving?",
      body: "Your changes will be lost.",
      confirmLabel: "Leave without saving",
      cancelLabel: "Keep editing",
      destructive: true,
    }).then((leave) => {
      if (!current) return;
      const pending = blockerRef.current;
      if (pending.state !== "blocked") return;
      if (leave) pending.proceed();
      else pending.reset();
    });
    return () => {
      current = false;
    };
  }, [blocked, confirm]);
}
