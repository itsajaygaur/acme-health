import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const dirtySources = new Set<symbol>();
const listeners = new Set<() => void>();
let dirty = false;
let leaveConfirmed = false;
let askToLeave: ((action: () => void) => void) | null = null;
let onPopState: ((event: PopStateEvent) => void) | null = null;

// Register before wouter so a blocked popstate cannot unmount the editor.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (event) => onPopState?.(event), true);
}

function emit() {
  dirty = dirtySources.size > 0;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useUnsavedChanges(isDirty: boolean) {
  const id = useRef(Symbol("unsaved-changes")).current;

  useEffect(() => {
    if (!isDirty) return;
    dirtySources.add(id);
    emit();
    return () => {
      dirtySources.delete(id);
      emit();
    };
  }, [isDirty, id]);

  return useCallback((action: () => void) => {
    dirtySources.delete(id);
    emit();
    action();
  }, [id]);
}

export function confirmLeave(action: () => void) {
  if (!dirty || leaveConfirmed || !askToLeave) {
    action();
  } else {
    askToLeave(action);
  }
}

export function cancelConfirmedLeave() {
  leaveConfirmed = false;
}

export function UnsavedChangesGuard() {
  const active = useSyncExternalStore(subscribe, () => dirty);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  useEffect(() => {
    askToLeave = (action) => setPendingLeave(() => action);
    return () => { askToLeave = null; };
  }, []);

  useEffect(() => {
    if (!active) return;

    const originalPush = history.pushState;
    const originalReplace = history.replaceState;
    let currentUrl = location.href;
    let currentState = history.state;

    const guard = (original: History["pushState"]): History["pushState"] =>
      function (this: History, ...args: Parameters<History["pushState"]>) {
        const url = args[2];
        if (leaveConfirmed || !dirty || url == null ||
            new URL(String(url), location.href).href === location.href) {
          original.apply(this, args);
          currentUrl = location.href;
          currentState = history.state;
        } else {
          setPendingLeave(() => () => original.apply(history, args));
        }
      };

    const guardedPush = guard(originalPush);
    const guardedReplace = guard(originalReplace);
    history.pushState = guardedPush;
    history.replaceState = guardedReplace;

    onPopState = (event) => {
      if (leaveConfirmed || !dirty) return;
      event.stopImmediatePropagation();
      const destinationUrl = location.href;
      const destinationState = event.state;
      originalPush.call(history, currentState, "", currentUrl);
      setPendingLeave(() => () => originalReplace.call(history, destinationState, "", destinationUrl));
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaveConfirmed || !dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      if (history.pushState === guardedPush) history.pushState = originalPush;
      if (history.replaceState === guardedReplace) history.replaceState = originalReplace;
      onPopState = null;
      window.removeEventListener("beforeunload", onBeforeUnload);
      leaveConfirmed = false;
      setPendingLeave(null);
    };
  }, [active]);

  return (
    <AlertDialog open={pendingLeave !== null} onOpenChange={(open) => {
      if (!open) setPendingLeave(null);
    }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved Changes</AlertDialogTitle>
          <AlertDialogDescription>
            You have made changes to this job that have not been saved. If you
            leave this page now, your changes will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Continue Editing</AlertDialogCancel>
          <AlertDialogAction onClick={() => {
            const leave = pendingLeave;
            setPendingLeave(null);
            leaveConfirmed = true;
            leave?.();
          }}>
            Leave Without Saving
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
