import React, { useCallback, useEffect, useState } from 'react';
import { auth } from '../../lib/firebase';
import { buildApiUrl } from '../../lib/apiConfig';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Youtube,
} from 'lucide-react';

interface BotOverviewResponse {
  ok: boolean;
  callerRole: 'super_admin' | 'admin';
  bot: {
    username: string;
    mode: string;
    online: boolean;
    pid: number;
    hostname: string;
    lastHeartbeatAt: string;
    heartbeatAgeSeconds: number | null;
    lastUpdateOffset: number;
    processedUpdatesCount: number;
    lastError: string | null;
    botApiReady: boolean;
    webhookReady: boolean;
    authorizationReady: boolean;
    superAdminId: number | null;
    configuredAdminCount: number;
    persistedAdminCount: number;
  };
  firebase: {
    projectId: string;
    databaseId: string;
    initialized: boolean;
    credentialSource: string;
  };
  youtube: {
    oauthConfigured: boolean;
    connected: boolean;
    source: string;
    channelId: string | null;
    channelTitle: string | null;
    redirectUri: string;
    updatedAt: string | null;
  };
  uploads: {
    activeQueuedCount: number;
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
    maxQueueCapacity: number;
    maxConcurrentUploads: number;
    chunkSizeBytes: number;
    maxVideoSizeBytes: number;
    availableDiskBytes: number;
  };
  controls: {
    botPaused: boolean;
    uploadsPaused: boolean;
    maintenanceMessage?: string;
    updatedAt: string;
  };
  settings: {
    defaultPrivacyStatus: 'unlisted' | 'private' | 'public';
    uploadNotificationsEnabled: boolean;
    auditNotificationsEnabled: boolean;
    maxQueueCapacity: number;
    enableCourseFeature: boolean;
    enableQuizFeature: boolean;
    enableStudentFeature: boolean;
    enableUploadFeature: boolean;
  };
}

interface UploadJobItem {
  id: string;
  courseTitle: string;
  chapterTitle: string;
  lectureTitle: string;
  privacyStatus: string;
  status: string;
  fileSizeBytes: number;
  receivedBytes: number;
  uploadedBytes: number;
  youtubeUrl?: string | null;
  lastError?: string | null;
  uploadPageUrl?: string | null;
  createdAt: string;
}

interface TelegramAdminItem {
  telegramUserId: number;
  role: string;
  active: boolean;
  label?: string;
  addedByTelegramUserId: number;
  updatedAt: string;
}

interface AuditLogItem {
  id: string;
  eventType: string;
  actorTelegramUserId: number | null;
  actorEmail?: string;
  outcome: string;
  details: string;
  createdAt: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown';
  if (bytes === 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const TelegramBotManagementTab: React.FC = () => {
  const [overview, setOverview] = useState<BotOverviewResponse | null>(null);
  const [jobs, setJobs] = useState<UploadJobItem[]>([]);
  const [adminsData, setAdminsData] = useState<{
    superAdminId: number | null;
    envAdminIds: number[];
    persistedAdmins: TelegramAdminItem[];
  } | null>(null);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [diagnosticsResult, setDiagnosticsResult] = useState<any>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'overview' | 'uploads' | 'admins' | 'settings' | 'logs'>('overview');

  const [newAdminId, setNewAdminId] = useState<string>('');
  const [newAdminLabel, setNewAdminLabel] = useState<string>('');

  const [settingsForm, setSettingsForm] = useState<BotOverviewResponse['settings']>({
    defaultPrivacyStatus: 'unlisted',
    uploadNotificationsEnabled: true,
    auditNotificationsEnabled: true,
    maxQueueCapacity: 15,
    enableCourseFeature: true,
    enableQuizFeature: true,
    enableStudentFeature: true,
    enableUploadFeature: true,
  });

  const apiFetch = useCallback(async (path: string, init?: RequestInit) => {
    const user = auth.currentUser;
    if (!user) throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি।');
    const token = await user.getIdToken();
    const res = await fetch(buildApiUrl(path), {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init?.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [ov, up, adm, act] = await Promise.all([
        apiFetch('/api/admin/bot/overview'),
        apiFetch('/api/admin/bot/uploads'),
        apiFetch('/api/admin/bot/admins'),
        apiFetch('/api/admin/bot/activity?limit=50'),
      ]);
      setOverview(ov);
      if (ov.settings) setSettingsForm(ov.settings);
      setJobs(Array.isArray(up.jobs) ? up.jobs : []);
      setAdminsData({
        superAdminId: adm.superAdminId ?? null,
        envAdminIds: Array.isArray(adm.envAdminIds) ? adm.envAdminIds : [],
        persistedAdmins: Array.isArray(adm.persistedAdmins) ? adm.persistedAdmins : [],
      });
      setLogs(Array.isArray(act.logs) ? act.logs : []);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Telegram Bot ডাটা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void refreshAll();
    const timer = window.setInterval(() => {
      void refreshAll();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const handleBotControl = async (action: string) => {
    setBusyAction(action);
    setNoticeMsg(null);
    try {
      await apiFetch('/api/admin/bot/control', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setNoticeMsg('বট কন্ট্রোল সফলভাবে আপডেট হয়েছে।');
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'কন্ট্রোল আপডেট ব্যর্থ হয়েছে।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunDiagnostics = async () => {
    setBusyAction('diagnostics');
    try {
      const res = await apiFetch('/api/admin/bot/diagnostics', { method: 'POST' });
      setDiagnosticsResult(res.diagnostics);
      setNoticeMsg('লাইভ ডায়াগনস্টিকস সম্পন্ন হয়েছে।');
    } catch (err: any) {
      setErrorMsg(err?.message || 'ডায়াগনস্টিকস চালানো যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleYouTubeConnect = async () => {
    setBusyAction('yt_connect');
    try {
      const res = await apiFetch('/api/admin/bot/youtube/auth-url');
      if (res.authUrl) {
        window.location.assign(res.authUrl);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'YouTube OAuth লিংক তৈরি করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleYouTubeDisconnect = async () => {
    setBusyAction('yt_disconnect');
    try {
      await apiFetch('/api/admin/bot/youtube/disconnect', { method: 'POST' });
      setNoticeMsg('YouTube OAuth সংযোগ বিচ্ছিন্ন করা হয়েছে।');
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'ডিসকানেক্ট ব্যর্থ হয়েছে।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadJobOp = async (jobId: string, op: 'pause' | 'resume' | 'retry' | 'cancel') => {
    setBusyAction(`job_${jobId}_${op}`);
    try {
      await apiFetch(`/api/admin/bot/uploads/${encodeURIComponent(jobId)}/${op}`, { method: 'POST' });
      setNoticeMsg(`আপলোড জব (${op}) আপডেট হয়েছে।`);
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'জব কন্ট্রোল ব্যর্থ হয়েছে।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminId.trim()) return;
    setBusyAction('add_admin');
    try {
      await apiFetch('/api/admin/bot/admins', {
        method: 'POST',
        body: JSON.stringify({
          telegramUserId: newAdminId.trim(),
          label: newAdminLabel.trim() || undefined,
        }),
      });
      setNewAdminId('');
      setNewAdminLabel('');
      setNoticeMsg('নতুন Telegram অ্যাডমিন সংরক্ষণ করা হয়েছে।');
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'অ্যাডমিন যোগ করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAdmin = async (telegramUserId: number, nextActive: boolean) => {
    setBusyAction(`toggle_${telegramUserId}`);
    try {
      await apiFetch(`/api/admin/bot/admins/${telegramUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: nextActive }),
      });
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'স্ট্যাটাস পরিবর্তন করা যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveAdmin = async (telegramUserId: number) => {
    setBusyAction(`remove_${telegramUserId}`);
    try {
      await apiFetch(`/api/admin/bot/admins/${telegramUserId}`, { method: 'DELETE' });
      setNoticeMsg(`Telegram অ্যাডমিন ${telegramUserId} মুছে ফেলা হয়েছে।`);
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'অ্যাডমিন সরানো যায়নি।');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save_settings');
    try {
      await apiFetch('/api/admin/bot/settings', {
        method: 'POST',
        body: JSON.stringify(settingsForm),
      });
      setNoticeMsg('Telegram Bot সেটিংস সংরক্ষণ করা হয়েছে।');
      await refreshAll();
    } catch (err: any) {
      setErrorMsg(err?.message || 'সেটিংস সেভ ব্যর্থ হয়েছে।');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="p-10 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col items-center justify-center gap-3 text-xs text-[var(--text-secondary)]">
        <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
        <span>Telegram Bot ম্যানেজমেন্ট ডাটা লোড হচ্ছে...</span>
      </div>
    );
  }

  const isSuperAdmin = overview?.callerRole === 'super_admin';

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {noticeMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-2xl glass-panel border border-[var(--border-color)]">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'overview', label: 'ওভারভিউ ও কন্ট্রোল' },
              { id: 'uploads', label: `ভিডিও আপলোড (${overview?.uploads.activeQueuedCount ?? 0}/15)` },
              { id: 'admins', label: 'Telegram অ্যাডমিনস' },
              { id: 'settings', label: 'বট ও আপলোড সেটিংস' },
              { id: 'logs', label: 'অ্যাক্টিভিটি লগ' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setSubTab(item.id)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                subTab === item.id
                  ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          onClick={() => void refreshAll()}
          className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] hover:opacity-80 text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busyAction ? 'animate-spin' : ''}`} />
          <span>রিফ্রেশ</span>
        </button>
      </div>

      {subTab === 'overview' && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>বট স্ট্যাটাস (@{overview.bot.username})</span>
                <Activity className="w-4 h-4 text-blue-500" />
              </div>
              <p className="text-base font-bold text-[var(--text-heading)] flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${overview.bot.online ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {overview.bot.online ? 'Online' : 'Offline / Standby'}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Mode: {overview.bot.mode.toUpperCase()} • {overview.controls.botPaused ? 'Paused' : 'Active'}
              </p>
            </div>

            <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>YouTube OAuth 2.0</span>
                <Youtube className="w-4 h-4 text-rose-500" />
              </div>
              <p className="text-base font-bold text-[var(--text-heading)]">
                {overview.youtube.connected ? 'সংযুক্ত (Connected)' : 'অসংযুক্ত'}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                {overview.youtube.channelTitle || (overview.youtube.oauthConfigured ? 'Ready to connect' : 'Client Secret Missing')}
              </p>
            </div>

            <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>স্মার্ট ভিডিও কিউ</span>
                <Film className="w-4 h-4 text-indigo-500" />
              </div>
              <p className="text-base font-bold text-[var(--text-heading)]">
                {overview.uploads.activeQueuedCount} / {overview.uploads.maxQueueCapacity} সক্রিয়
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Concurrency: 1 • Chunk: 8 MB • Max: 3 GB
              </p>
            </div>

            <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-1">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>হোস্ট স্টোরেজ (Termux)</span>
                <HardDrive className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="text-base font-bold text-[var(--text-heading)]">
                {formatBytes(overview.uploads.availableDiskBytes)} ফ্রি
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Completed: {overview.uploads.completedJobs} • Failed: {overview.uploads.failedJobs}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
              <h3 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-500" />
                <span>রিমোট বট ও কিউ কন্ট্রোল</span>
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleBotControl(overview.controls.botPaused ? 'resume_bot' : 'pause_bot')}
                  disabled={busyAction !== null}
                  className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:opacity-85 border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {overview.controls.botPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-amber-500" />}
                  <span>{overview.controls.botPaused ? 'Resume Bot Commands' : 'Pause Bot Commands'}</span>
                </button>

                <button
                  onClick={() => handleBotControl(overview.controls.uploadsPaused ? 'resume_uploads' : 'pause_uploads')}
                  disabled={busyAction !== null}
                  className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:opacity-85 border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {overview.controls.uploadsPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-amber-500" />}
                  <span>{overview.controls.uploadsPaused ? 'Resume Upload Queue' : 'Pause Upload Queue'}</span>
                </button>

                <button
                  onClick={() => handleBotControl('restart_queue')}
                  disabled={busyAction !== null}
                  className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:opacity-85 border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-blue-500" />
                  <span>Recover Interrupted Queue</span>
                </button>

                <button
                  onClick={handleRunDiagnostics}
                  disabled={busyAction !== null}
                  className="px-3.5 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Stethoscope className="w-3.5 h-3.5" />
                  <span>Run Live Diagnostics</span>
                </button>
              </div>

              {diagnosticsResult && (
                <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] space-y-1 text-[var(--text-primary)]">
                  <p className="font-bold">ডায়াগনস্টিকস রিপোর্ট ({new Date(diagnosticsResult.checkedAt).toLocaleTimeString()}):</p>
                  <p>• Firebase ({diagnosticsResult.firebase.projectId}): {diagnosticsResult.firebase.connected ? 'Connected' : 'Error'}</p>
                  <p>• Telegram getMe: {diagnosticsResult.telegram.getMe?.ok ? `@${diagnosticsResult.telegram.getMe.username}` : diagnosticsResult.telegram.getMe?.error}</p>
                  <p>• Webhook State: {diagnosticsResult.telegram.webhookInfo?.url || 'Inactive (Ready for Termux Long Polling)'}</p>
                  <p>• YouTube OAuth: {diagnosticsResult.youtube?.connected ? 'Connected' : 'Not connected'}</p>
                </div>
              )}
            </div>

            <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
              <h3 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <Youtube className="w-4 h-4 text-rose-500" />
                <span>YouTube চ্যানেল অথেনটিকেশন</span>
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                OAuth টোকেন শুধুমাত্র সার্ভার সাইডে AES-256-GCM এনক্রিপ্ট করে Firestore-এ সংরক্ষিত হয়।
              </p>
              <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs space-y-1">
                <p>স্ট্যাটাস: <span className="font-bold">{overview.youtube.connected ? 'Connected' : 'Not Connected'}</span></p>
                {overview.youtube.channelTitle && <p>চ্যানেল: <span className="font-semibold">{overview.youtube.channelTitle}</span></p>}
                <p className="text-[11px] text-[var(--text-secondary)] break-all">Redirect URI: {overview.youtube.redirectUri}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleYouTubeConnect}
                  disabled={!overview.youtube.oauthConfigured || busyAction !== null}
                  className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{overview.youtube.connected ? 'Reconnect YouTube Channel' : 'Connect YouTube Channel'}</span>
                </button>
                {isSuperAdmin && overview.youtube.connected && (
                  <button
                    onClick={handleYouTubeDisconnect}
                    disabled={busyAction !== null}
                    className="px-4 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-bold cursor-pointer"
                  >
                    Disconnect OAuth
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'uploads' && (
        <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-heading)]">স্মার্ট YouTube ভিডিও আপলোড কিউ</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              সর্বোচ্চ কিউ: ১৫ • একসাথে আপলোড: ১টি • চাংক সাইজ: ৮ MB • সর্বোচ্চ ভিডিও: ৩ GB
            </p>
          </div>

          {jobs.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)] py-8 text-center">
              এখনও কোনো ভিডিও আপলোড জব তৈরি করা হয়নি। Telegram বটে `/uploads` ব্যবহার করে নতুন জব শুরু করুন।
            </p>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const pct =
                  job.fileSizeBytes > 0
                    ? Math.min(100, Math.round((job.uploadedBytes / job.fileSizeBytes) * 100))
                    : 0;
                return (
                  <div
                    key={job.id}
                    className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[var(--text-heading)]">{job.lectureTitle}</p>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {job.courseTitle} • {job.chapterTitle} • {formatBytes(job.fileSizeBytes)}
                        </p>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-500/15 text-blue-500">
                        {job.status} ({pct}%)
                      </span>
                    </div>

                    <div className="h-2 rounded-full bg-slate-700/30 overflow-hidden">
                      <div className="h-full bg-blue-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>

                    {job.lastError && <p className="text-[11px] text-rose-500">{job.lastError}</p>}
                    {job.youtubeUrl && (
                      <p className="text-[11px] text-emerald-500 break-all">YouTube: {job.youtubeUrl}</p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {job.uploadPageUrl && (job.status === 'awaiting_file' || job.status === 'staging') && (
                        <button
                          onClick={() => {
                            navigator.clipboard?.writeText(job.uploadPageUrl || '');
                            setNoticeMsg('মোবাইল আপলোড লিংক কপি হয়েছে!');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-blue-500/15 text-blue-500 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy Mobile Upload Link</span>
                        </button>
                      )}
                      {(job.status === 'uploading' || job.status === 'queued') && (
                        <button
                          onClick={() => void handleUploadJobOp(job.id, 'pause')}
                          className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-500 text-[11px] font-semibold cursor-pointer"
                        >
                          Pause
                        </button>
                      )}
                      {(job.status === 'paused' || job.status === 'failed') && (
                        <button
                          onClick={() => void handleUploadJobOp(job.id, 'resume')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 text-[11px] font-semibold cursor-pointer"
                        >
                          Resume / Retry
                        </button>
                      )}
                      {job.status !== 'completed' && job.status !== 'cancelled' && (
                        <button
                          onClick={() => void handleUploadJobOp(job.id, 'cancel')}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-500 text-[11px] font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'admins' && adminsData && (
        <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>অনুমোদিত Telegram অ্যাডমিন তালিকা</span>
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              সুপার অ্যাডমিন Telegram ID: {adminsData.superAdminId ?? 'Not Configured'}
            </p>
          </div>

          {isSuperAdmin ? (
            <form onSubmit={handleAddAdmin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                inputMode="numeric"
                value={newAdminId}
                onChange={(e) => setNewAdminId(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Numeric Telegram User ID"
                className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                required
              />
              <input
                type="text"
                value={newAdminLabel}
                onChange={(e) => setNewAdminLabel(e.target.value)}
                placeholder="নাম / লেবেল (ঐচ্ছিক)"
                className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={busyAction !== null || !newAdminId.trim()}
                className="px-4 py-2.5 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                <span>নতুন অ্যাডমিন যোগ করুন</span>
              </button>
            </form>
          ) : (
            <p className="text-xs text-amber-500">
              শুধুমাত্র Super Admin (raufurrahimssc2027@gmail.com) Telegram অ্যাডমিন যোগ বা বাতিল করতে পারবেন।
            </p>
          )}

          <div className="space-y-2">
            {adminsData.persistedAdmins.map((adm) => (
              <div
                key={adm.telegramUserId}
                className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <p className="font-bold text-[var(--text-heading)]">
                    ID: {adm.telegramUserId} {adm.label ? `(${adm.label})` : ''}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Status: {adm.active ? 'Active' : 'Inactive'} • Updated: {new Date(adm.updatedAt).toLocaleString()}
                  </p>
                </div>
                {isSuperAdmin && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => void handleToggleAdmin(adm.telegramUserId, !adm.active)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold cursor-pointer"
                    >
                      {adm.active ? 'Deactivate' : 'Activate'}
                    </button>
                    <button
                      onClick={() => void handleRemoveAdmin(adm.telegramUserId)}
                      className="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <h3 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-500" />
            <span>বট ও YouTube আপলোড কনফিগারেশন</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="font-semibold text-[var(--text-primary)]">Default YouTube Video Privacy</span>
              <select
                value={settingsForm.defaultPrivacyStatus}
                onChange={(e) =>
                  setSettingsForm((s) => ({
                    ...s,
                    defaultPrivacyStatus: e.target.value as 'unlisted' | 'private' | 'public',
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
              >
                <option value="unlisted">Unlisted (Recommended for LMS)</option>
                <option value="private">Private</option>
                <option value="public">Public</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="font-semibold text-[var(--text-primary)]">Queue Capacity Limit (1 - 15 Max)</span>
              <input
                type="number"
                min={1}
                max={15}
                value={settingsForm.maxQueueCapacity}
                onChange={(e) =>
                  setSettingsForm((s) => ({
                    ...s,
                    maxQueueCapacity: Math.max(1, Math.min(15, Number(e.target.value) || 15)),
                  }))
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {(
              [
                ['uploadNotificationsEnabled', 'Telegram Upload Progress Notifications'],
                ['auditNotificationsEnabled', 'Audit Security Logging'],
                ['enableCourseFeature', 'Course & Content Creation via Bot'],
                ['enableQuizFeature', 'Quiz & MCQ Management via Bot'],
                ['enableStudentFeature', 'Student Access & Enrollment Control'],
                ['enableUploadFeature', 'Smart Video Upload System'],
              ] as const
            ).map(([field, label]) => (
              <label
                key={field}
                className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between cursor-pointer"
              >
                <span className="font-medium text-[var(--text-primary)]">{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settingsForm[field])}
                  onChange={(e) => setSettingsForm((s) => ({ ...s, [field]: e.target.checked }))}
                  className="w-4 h-4 accent-blue-600"
                />
              </label>
            ))}
          </div>

          <button
            type="submit"
            disabled={busyAction !== null}
            className="px-5 py-2.5 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>সেটিংস সেভ করুন</span>
          </button>
        </form>
      )}

      {subTab === 'logs' && (
        <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-heading)]">সাম্প্রতিক Telegram ও আপলোড অডিট লগ</h3>
          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {logs.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">কোনো লগ পাওয়া যায়নি।</p>
            ) : (
              logs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--text-heading)]">{log.eventType}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        log.outcome === 'success'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-rose-500/15 text-rose-500'
                      }`}
                    >
                      {log.outcome}
                    </span>
                  </div>
                  <p className="text-[var(--text-primary)]">{log.details}</p>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {new Date(log.createdAt).toLocaleString()} {log.actorEmail ? `• ${log.actorEmail}` : ''}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
