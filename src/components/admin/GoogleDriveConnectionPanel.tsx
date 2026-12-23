import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import {
  connectGoogleDriveReadOnly,
  disconnectAdminDriveOAuth,
  disconnectGoogleDriveToken,
  fetchAdminDriveOAuthStatus,
  getGoogleDriveConnectionState,
  requestAdminDriveOAuthUrl,
  subscribeGoogleDriveConnectionState,
  verifyAdminDriveOAuthConnection,
} from '../../lib/ebookService';
import type { EbookDriveConnectionState, EbookDriveConnectionStatus } from '../../types';

interface GoogleDriveConnectionPanelProps {
  isBn?: boolean;
  onStatusChange?: (connected: boolean) => void;
  onNotify?: (message: string, type: 'success' | 'error' | 'info') => void;
}

const DEFAULT_DEV_CALLBACK =
  'https://ais-dev-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app/api/ebooks/drive-oauth/callback';
const DEFAULT_SHARED_CALLBACK =
  'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app/api/ebooks/drive-oauth/callback';

function getStateMeta(state: EbookDriveConnectionState) {
  switch (state) {
    case 'connected':
      return {
        label: 'Connected',
        labelBn: 'সংযুক্ত',
        badgeClasses: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
        containerClasses: 'bg-emerald-500/5 border-emerald-500/25',
        icon: ShieldCheck,
        iconColor: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'connecting':
      return {
        label: 'Connecting',
        labelBn: 'সংযুক্ত হচ্ছে...',
        badgeClasses: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
        containerClasses: 'bg-sky-500/5 border-sky-500/25',
        icon: Loader2,
        iconColor: 'text-sky-600 dark:text-sky-400 animate-spin',
      };
    case 'expired':
      return {
        label: 'Connection Expired',
        labelBn: 'সংযোগ মেয়াদোত্তীর্ণ',
        badgeClasses: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
        containerClasses: 'bg-amber-500/5 border-amber-500/25',
        icon: AlertTriangle,
        iconColor: 'text-amber-600 dark:text-amber-400',
      };
    case 'error':
      return {
        label: 'Connection Error',
        labelBn: 'সংযোগ ত্রুটি',
        badgeClasses: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
        containerClasses: 'bg-rose-500/5 border-rose-500/25',
        icon: ShieldAlert,
        iconColor: 'text-rose-600 dark:text-rose-400',
      };
    case 'not_connected':
    default:
      return {
        label: 'Not Connected',
        labelBn: 'সংযুক্ত নয়',
        badgeClasses: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
        containerClasses: 'bg-[var(--surface-secondary)]/40 border-[var(--border-color)]',
        icon: HardDrive,
        iconColor: 'text-[var(--text-secondary)]',
      };
  }
}

function formatVerifiedAt(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const GoogleDriveConnectionPanel: React.FC<GoogleDriveConnectionPanelProps> = ({
  isBn = false,
  onStatusChange,
  onNotify,
}) => {
  const [serverStatus, setServerStatus] = useState<EbookDriveConnectionStatus | null>(null);
  const [sessionConn, setSessionConn] = useState(() => getGoogleDriveConnectionState());
  const [uiStateOverride, setUiStateOverride] = useState<EbookDriveConnectionState | null>(null);
  const [inlineMessage, setInlineMessage] = useState<string | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(true);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const clearPopupPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const next = await fetchAdminDriveOAuthStatus();
      setServerStatus(next);
      setUiStateOverride(null);
      if (next.lastError && (next.state === 'error' || next.state === 'expired')) {
        setInlineMessage(next.lastError);
      }
      onStatusChange?.(next.state === 'connected' || getGoogleDriveConnectionState().connected);
    } catch (err: any) {
      setInlineMessage(err?.message || 'Could not reach Google Drive status endpoint.');
    } finally {
      setIsLoadingStatus(false);
    }
  }, [onStatusChange]);

  useEffect(() => {
    void loadStatus();
    const unsub = subscribeGoogleDriveConnectionState(() => {
      const nextSession = getGoogleDriveConnectionState();
      setSessionConn(nextSession);
      onStatusChange?.(nextSession.connected || serverStatus?.state === 'connected');
    });
    return () => {
      unsub();
      clearPopupPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen strictly to same-origin OAuth callback postMessage events from our popup window
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'NEXORA_DRIVE_OAUTH_SUCCESS') {
        clearPopupPolling();
        popupRef.current = null;
        setUiStateOverride(null);
        setInlineMessage(
          `Connected successfully${data.email ? ` to ${data.email}` : ''}. Persistent refresh token stored securely.`
        );
        onNotify?.(
          isBn
            ? `Google Drive সংযুক্ত হয়েছে${data.email ? `: ${data.email}` : ''}`
            : `Google Drive connected${data.email ? `: ${data.email}` : ''}`,
          'success'
        );
        void loadStatus();
      } else if (data.type === 'NEXORA_DRIVE_OAUTH_ERROR') {
        clearPopupPolling();
        popupRef.current = null;
        const msg = String(data.error || 'Google Drive authorization failed.');
        setUiStateOverride('error');
        setInlineMessage(msg);
        onNotify?.(msg, 'error');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [clearPopupPolling, isBn, loadStatus, onNotify]);

  const effectiveState: EbookDriveConnectionState = (() => {
    if (uiStateOverride) return uiStateOverride;
    if (serverStatus?.state === 'connected') return 'connected';
    if (sessionConn.connected) return 'connected';
    if (serverStatus?.state === 'expired') return 'expired';
    if (serverStatus?.state === 'error') return 'error';
    return 'not_connected';
  })();

  const effectiveEmail =
    (serverStatus?.state === 'connected' ? serverStatus.connectedEmail : null) ||
    sessionConn.email ||
    serverStatus?.connectedEmail ||
    null;

  const effectiveModeLabel = (() => {
    if (serverStatus?.state === 'connected') {
      if (serverStatus.source === 'oauth_persistent') return 'Server Persistent OAuth';
      if (serverStatus.source === 'env_refresh_token') return 'Server Env OAuth';
      if (serverStatus.source === 'service_account') return 'Service Account';
    }
    if (sessionConn.connected) return 'Admin Session OAuth';
    return null;
  })();

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      onNotify?.('Copied to clipboard.', 'info');
    } catch {
      onNotify?.('Unable to copy automatically. Please copy the URL manually.', 'error');
    }
  };

  const handleConnectOrReconnect = async () => {
    setInlineMessage(null);
    setUiStateOverride('connecting');

    // If persistent server OAuth credentials are configured, launch the official backend OAuth popup
    if (serverStatus?.oauthConfigured) {
      try {
        const started = await requestAdminDriveOAuthUrl();
        if (!started.ok) {
          const failed = started as { ok: false; error: string; missingEnvKeys: string[] };
          setUiStateOverride('error');
          setInlineMessage(failed.error);
          setShowSetupGuide(true);
          onNotify?.(failed.error, 'error');
          return;
        }

        const popup = window.open(
          started.authUrl,
          'nexora_google_drive_oauth',
          'width=540,height=680,menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes'
        );
        if (!popup) {
          setUiStateOverride('error');
          const msg = 'Popup window was blocked by the browser. Please allow popups and try again.';
          setInlineMessage(msg);
          onNotify?.(msg, 'error');
          return;
        }

        popupRef.current = popup;
        clearPopupPolling();
        pollTimerRef.current = window.setInterval(() => {
          if (!popupRef.current || popupRef.current.closed) {
            clearPopupPolling();
            popupRef.current = null;
            setUiStateOverride((prev) => (prev === 'connecting' ? null : prev));
          }
        }, 700);
      } catch (err: any) {
        const msg = err?.message || 'Failed to launch Google Drive authorization.';
        setUiStateOverride('error');
        setInlineMessage(msg);
        onNotify?.(msg, 'error');
      }
      return;
    }

    // Immediate zero-secret Admin Session OAuth fallback (Firebase GoogleAuthProvider drive.readonly)
    try {
      const res = await connectGoogleDriveReadOnly();
      setSessionConn(res);
      setUiStateOverride(null);
      setInlineMessage(
        `Admin session connected${res.email ? ` (${res.email})` : ''}. You can verify and preview private Drive files now. Add server OAuth secrets below for automatic background streaming to students.`
      );
      onStatusChange?.(true);
      onNotify?.(
        isBn
          ? `Google Drive সংযুক্ত হয়েছে: ${res.email || 'Authorized'}`
          : `Google Drive connected: ${res.email || 'Authorized'}`,
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Google Drive connection was cancelled.';
      setUiStateOverride(null);
      setInlineMessage(msg);
      onNotify?.(msg, 'error');
    }
  };

  const handleVerify = async () => {
    setIsVerifying(true);
    setInlineMessage(null);
    try {
      const res = await verifyAdminDriveOAuthConnection();
      setServerStatus(res.status);
      setUiStateOverride(null);
      setInlineMessage(res.message);
      onNotify?.(res.message, res.ok ? 'success' : 'error');
      onStatusChange?.(res.ok || getGoogleDriveConnectionState().connected);
    } catch (err: any) {
      const msg = err?.message || 'Verification failed.';
      setInlineMessage(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    setInlineMessage(null);
    try {
      disconnectGoogleDriveToken();
      setSessionConn({ connected: false, email: null });
      if (serverStatus?.source === 'oauth_persistent') {
        const nextStatus = await disconnectAdminDriveOAuth();
        setServerStatus(nextStatus);
      }
      setUiStateOverride(null);
      setInlineMessage('Google Drive disconnected and stored access revoked.');
      onStatusChange?.(false);
      onNotify?.(isBn ? 'Google Drive সংযোগ বিচ্ছিন্ন হয়েছে।' : 'Google Drive disconnected.', 'info');
    } catch (err: any) {
      const msg = err?.message || 'Failed to disconnect Google Drive.';
      setInlineMessage(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsDisconnecting(false);
    }
  };

  const meta = getStateMeta(effectiveState);
  const StateIcon = meta.icon;
  const devCallbackUrl = serverStatus?.devCallbackUrl || DEFAULT_DEV_CALLBACK;
  const sharedCallbackUrl = serverStatus?.sharedCallbackUrl || DEFAULT_SHARED_CALLBACK;
  const missingKeys = serverStatus?.missingEnvKeys || [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'TOKEN_ENCRYPTION_SECRET',
  ];

  const isBusy = effectiveState === 'connecting' || isVerifying || isDisconnecting;

  return (
    <div className={`p-4 sm:p-5 rounded-3xl border transition-colors ${meta.containerClasses}`}>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-center shrink-0">
            <StateIcon className={`w-5 h-5 ${meta.iconColor}`} />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-[var(--text-heading)]">
                {isBn ? 'Google Drive সংযোগ পরিচালনা' : 'Google Drive Connection'}
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${meta.badgeClasses}`}
              >
                {isBn ? meta.labelBn : meta.label}
              </span>
              {effectiveModeLabel && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[10px] font-semibold text-[var(--text-secondary)]">
                  {effectiveModeLabel}
                </span>
              )}
            </div>

            <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isLoadingStatus ? (
                <span>Checking server Google Drive status...</span>
              ) : effectiveState === 'connected' ? (
                <span>
                  Authorized account:{' '}
                  <strong className="text-[var(--text-heading)]">
                    {effectiveEmail || 'Google Account Connected'}
                  </strong>
                  {serverStatus?.lastVerifiedAt && (
                    <span className="ml-2 text-[11px]">
                      • Verified {formatVerifiedAt(serverStatus.lastVerifiedAt)}
                    </span>
                  )}
                </span>
              ) : serverStatus?.oauthConfigured ? (
                <span>
                  Connect a Google account with read-only Drive access to verify private PDFs and stream them securely to entitled students.
                </span>
              ) : (
                <span>
                  Server persistent OAuth secrets are not configured yet. You can still connect an Admin Drive session right now to verify and preview private PDFs, or expand the setup guide below.
                </span>
              )}
            </div>

            {inlineMessage && (
              <p
                className={`text-[11px] pt-0.5 font-medium ${
                  effectiveState === 'error'
                    ? 'text-rose-600 dark:text-rose-400'
                    : effectiveState === 'expired'
                    ? 'text-amber-600 dark:text-amber-400'
                    : effectiveState === 'connected'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {inlineMessage}
              </p>
            )}
          </div>
        </div>

        {/* 4 Required Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {effectiveState !== 'connected' ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleConnectOrReconnect()}
              className="px-3.5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm hover:opacity-95 transition-opacity cursor-pointer disabled:opacity-60"
            >
              {effectiveState === 'connecting' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              {effectiveState === 'expired' ? 'Reconnect' : 'Connect Google Drive'}
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleConnectOrReconnect()}
              className="px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleVerify()}
            className="px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isVerifying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            Verify Connection
          </button>

          {effectiveState === 'connected' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDisconnect()}
              className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/15 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isDisconnecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Unlink className="w-3.5 h-3.5" />
              )}
              Disconnect
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Manual Setup Guide when persistent server OAuth env keys are missing */}
      {!serverStatus?.oauthConfigured && !isLoadingStatus && (
        <div className="mt-3 pt-3 border-t border-[var(--border-color)]/70">
          <button
            type="button"
            onClick={() => setShowSetupGuide((prev) => !prev)}
            className="w-full flex items-center justify-between text-left text-[11px] font-bold text-amber-700 dark:text-amber-300 cursor-pointer hover:opacity-90"
          >
            <span>
              Server Persistent OAuth Setup Guide ({missingKeys.length} secret
              {missingKeys.length === 1 ? '' : 's'} required)
            </span>
            {showSetupGuide ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showSetupGuide && (
            <div className="mt-3 space-y-3 text-[11px] text-[var(--text-secondary)]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-1.5">
                  <div className="font-bold text-[var(--text-heading)]">1. Required Secrets (Server Env)</div>
                  <p>Add these values in AI Studio Secrets (never expose client-side):</p>
                  <ul className="space-y-1 font-mono text-[10px]">
                    {missingKeys.map((k) => (
                      <li key={k} className="px-2 py-1 rounded bg-[var(--surface-secondary)] text-[var(--text-heading)]">
                        {k}
                      </li>
                    ))}
                  </ul>
                  <p className="text-[10px] pt-1">
                    Enable <strong>Google Drive API</strong> inside Google Cloud Console for the same project.
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2">
                  <div className="font-bold text-[var(--text-heading)]">
                    2. Authorized Redirect URIs
                  </div>
                  <p>Paste both exact callback URLs into your OAuth 2.0 Web Client:</p>
                  {[
                    { key: 'dev', label: 'Dev Callback URL', url: devCallbackUrl },
                    { key: 'shared', label: 'Shared Callback URL', url: sharedCallbackUrl },
                  ].map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="text-[10px] font-semibold text-[var(--text-heading)]">{item.label}</div>
                      <div className="flex items-center gap-1.5">
                        <code className="flex-1 truncate px-2 py-1 rounded bg-[var(--surface-secondary)] text-[10px] text-[var(--text-primary)]">
                          {item.url}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.key, item.url)}
                          className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer shrink-0"
                          title={`Copy ${item.label}`}
                        >
                          {copiedKey === item.key ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
