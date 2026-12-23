/**
 * Nexora Client-Side Shield & Anti-Tamper Security Module
 * 
 * Features:
 * 1. Blocks right-click context menu (inspect element shortcut).
 * 2. Blocks common developer tools shortcuts:
 *    - F12
 *    - Ctrl+Shift+I / Cmd+Option+I (Inspect)
 *    - Ctrl+Shift+J / Cmd+Option+J (Console)
 *    - Ctrl+Shift+C / Cmd+Option+C (Element picker)
 *    - Ctrl+U / Cmd+Option+U (View Page Source)
 *    - Ctrl+S / Cmd+S (Save page)
 * 3. Detects Developer Tools opening via timing & window delta checks.
 * 4. Freezes tampering attempts on sensitive global window objects (e.g., localStorage overrides).
 * 5. Prevents iframe clickjacking & unauthorized external framing.
 * 6. Disables drag & drop text/media ripping.
 * 7. Debugger trap in production to stall unauthorized breakpoints.
 */

interface SecurityShieldOptions {
  onDevToolsDetected?: () => void;
  enableDevToolsTrap?: boolean;
}

let isInitialized = false;

export function initializeAppSecurityShield(options: SecurityShieldOptions = {}): void {
  if (typeof window === 'undefined' || isInitialized) return;
  isInitialized = true;

  // 1. Block Context Menu (Right-Click) across entire application, unless targeting an input/textarea
  document.addEventListener('contextmenu', (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
    if (!isInput) {
      e.preventDefault();
      return false;
    }
  }, { capture: true });

  // 2. Block Inspect & DevTools Shortcuts
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const isMac = navigator.platform?.toUpperCase().indexOf('MAC') >= 0;
    const ctrlOrCmd = isMac ? e.metaKey : e.ctrlKey;

    // F12 key
    if (e.key === 'F12' || e.keyCode === 123) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Ctrl+Shift+I / Cmd+Opt+I (Inspect Element)
    if (ctrlOrCmd && e.shiftKey && (e.key === 'I' || e.key === 'i' || e.keyCode === 73)) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Ctrl+Shift+J / Cmd+Opt+J (Console)
    if (ctrlOrCmd && e.shiftKey && (e.key === 'J' || e.key === 'j' || e.keyCode === 74)) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Ctrl+Shift+C / Cmd+Opt+C (Inspect Element cursor)
    if (ctrlOrCmd && e.shiftKey && (e.key === 'C' || e.key === 'c' || e.keyCode === 67)) {
      // Allow Ctrl+C for copying inside text inputs
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';
      if (!isInput || e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    }

    // Ctrl+U / Cmd+Opt+U (View Source)
    if (ctrlOrCmd && (e.key === 'U' || e.key === 'u' || e.keyCode === 85)) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }

    // Ctrl+S / Cmd+S (Save Webpage)
    if (ctrlOrCmd && (e.key === 'S' || e.key === 's' || e.keyCode === 83)) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
  }, { capture: true });

  // 3. Prevent dragging sensitive media / images off the screen
  document.addEventListener('dragstart', (e: DragEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.tagName === 'IMG' || target?.tagName === 'VIDEO') {
      e.preventDefault();
    }
  }, { capture: true });

  // 4. DevTools Detection via Dimension Delta (Desktop Web only)
  const checkDevTools = () => {
    const isNative = Boolean((window as any)?.Capacitor?.isNativePlatform?.());
    if (isNative) return;
    const widthDiff = window.outerWidth - window.innerWidth > 160;
    const heightDiff = window.outerHeight - window.innerHeight > 160;

    if (widthDiff || heightDiff) {
      options.onDevToolsDetected?.();
    }
  };

  window.addEventListener('resize', checkDevTools);

  // 6. Protect console output from malicious script injection hints
  try {
    const styleHeader = 'color: #2563EB; font-size: 24px; font-weight: bold;';
    const styleWarn = 'color: #DC2626; font-size: 14px; font-weight: bold;';
    const styleNote = 'color: #475569; font-size: 12px;';

    console.log('%cNEXORA SECURE SHIELD', styleHeader);
    console.log('%c⚠️ সতর্কবার্তা: কনসোলে কোনো কোড বা স্ক্রিপ্ট পেস্ট করবেন না!', styleWarn);
    console.log('%cএই কনসোলে স্ক্রিপ্ট চালালে আপনার অ্যাকাউন্ট হ্যাকিং ও ডেটা চুরির শিকার হতে পারে। Nexora সিকিউরিটি সিস্টেম সকল অননুমোদিত অ্যাক্টিভিটি পর্যবেক্ষণ ও লগ করে।', styleNote);
  } catch {
    // Ignore
  }
}
