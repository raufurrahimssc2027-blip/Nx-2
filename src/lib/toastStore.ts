export interface ToastState {
  id: string;
  text: string;
  type: 'success' | 'info' | 'error' | 'warning';
}

type ToastListener = () => void;

let currentToast: ToastState | null = null;
let dismissTimer: number | null = null;
const listeners = new Set<ToastListener>();

function notifyListeners() {
  listeners.forEach((listener) => listener());
}

export function subscribeToast(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToastSnapshot(): ToastState | null {
  return currentToast;
}

export function emitToast(
  text: string,
  type: 'success' | 'info' | 'error' | 'warning' = 'info'
): void {
  const id = Math.random().toString(36).substring(7);
  currentToast = { id, text, type };
  notifyListeners();

  if (dismissTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(dismissTimer);
  }

  if (typeof window !== 'undefined') {
    dismissTimer = window.setTimeout(() => {
      dismissTimer = null;
      if (currentToast?.id === id) {
        currentToast = null;
        notifyListeners();
      }
    }, 3800);
  }
}
