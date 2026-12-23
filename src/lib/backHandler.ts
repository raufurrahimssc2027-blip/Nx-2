/**
 * Global hardware / system back button handler registry.
 * Enables modals, overlays, and full-screen viewers to intercept Android back button presses
 * before app-level navigation or app exit triggers.
 */

type BackHandler = () => boolean;

const backHandlers: BackHandler[] = [];

/**
 * Registers a high-priority hardware / system back button handler.
 * Handlers are executed in LIFO (Last In First Out) order.
 * Returning `true` indicates the event was handled and prevents propagation.
 */
export function pushBackHandler(handler: BackHandler): () => void {
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.lastIndexOf(handler);
    if (index !== -1) {
      backHandlers.splice(index, 1);
    }
  };
}

/**
 * Executes the topmost active back handler if any exists.
 * Returns `true` if a handler handled the back action.
 */
export function executeTopBackHandler(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i--) {
    const handler = backHandlers[i];
    try {
      if (handler()) {
        return true;
      }
    } catch (e) {
      console.warn('[BackHandler] Error executing handler:', e);
    }
  }
  return false;
}

/**
 * Checks whether any modal, overlay, or sub-view back handler is currently active.
 */
export function hasActiveBackHandlers(): boolean {
  return backHandlers.length > 0;
}

/**
 * Clears all registered back handlers.
 */
export function clearAllBackHandlers(): void {
  backHandlers.length = 0;
}

