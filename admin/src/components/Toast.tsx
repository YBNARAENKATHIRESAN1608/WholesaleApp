import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { Icon, type IconName } from "./Icon";

export type ToastKind = "success" | "info" | "warning" | "error";

interface ToastData {
  id: number;
  kind: ToastKind;
  text: string;
}

export interface ToastApi {
  success: (text: string) => void;
  info: (text: string) => void;
  warning: (text: string) => void;
  error: (text: string) => void;
}

const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 5000;

const KIND_ICON: Record<ToastKind, IconName> = {
  success: "check",
  info: "info",
  warning: "warning",
  error: "alert",
};

const ToastContext = createContext<ToastApi | null>(null);

function ToastView({ toast, onDismiss }: { toast: ToastData; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  const autoDismiss = toast.kind === "success" || toast.kind === "info";
  const remaining = useRef(AUTO_DISMISS_MS);

  // Success and info leave after 5 s of being visible; hover or focus pauses the clock.
  useEffect(() => {
    if (!autoDismiss || paused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [autoDismiss, paused, onDismiss, toast.id]);

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }

  return (
    <div
      className={`toast toast-${toast.kind}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
    >
      <Icon name={KIND_ICON[toast.kind]} />
      <p className="toast-text">{toast.text}</p>
      <button
        type="button"
        className="toast-close"
        aria-label="Close message"
        onClick={() => onDismiss(toast.id)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/**
 * Two always-mounted live regions: success and info are polite (role=status), warning and error
 * are assertive (role=alert). At most 3 toasts are shown; the rest wait in the queue.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, text: string) => {
    setToasts((prev) => [...prev, { id: nextId.current++, kind, text }]);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (text) => push("success", text),
      info: (text) => push("info", text),
      warning: (text) => push("warning", text),
      error: (text) => push("error", text),
    }),
    [push],
  );

  const visible = toasts.slice(0, MAX_VISIBLE);
  const polite = visible.filter((t) => t.kind === "success" || t.kind === "info");
  const assertive = visible.filter((t) => t.kind === "warning" || t.kind === "error");

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack">
        <div className="toast-region" role="status" aria-atomic="false">
          {polite.map((toast) => (
            <ToastView key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
        <div className="toast-region" role="alert" aria-atomic="false">
          {assertive.map((toast) => (
            <ToastView key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used inside <ToastProvider>");
  return value;
}
