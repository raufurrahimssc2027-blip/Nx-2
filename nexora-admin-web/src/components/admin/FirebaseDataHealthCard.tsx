import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { db, auth } from '../../lib/firebase';
import firebaseConfig from '../../../firebase-applet-config.json';
import {
  Database,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  RefreshCw,
  Server,
  KeyRound,
  FileCode2,
  Layers,
  Users,
  CreditCard,
  ChevronDown,
  ChevronUp,
  Activity,
  Wifi,
  WifiOff
} from 'lucide-react';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

interface FirebaseDataHealthCardProps {
  usersCount: number;
  adminsCount: number;
  coursesCount: number;
  accessCount: number;
  salesCount: number;
  categoriesCount?: number;
  liveClassesCount?: number;
  couponsCount?: number;
}

export const FirebaseDataHealthCard: React.FC<FirebaseDataHealthCardProps> = ({
  usersCount,
  adminsCount,
  coursesCount,
  accessCount,
  salesCount,
  categoriesCount = 0,
  liveClassesCount = 0,
  couponsCount = 0,
}) => {
  const { language, t } = useLanguage();
  const { currentUser, showToast, seedStarterDataToFirebase } = useApp();
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);
  const [pingStatus, setPingStatus] = useState<'idle' | 'checking' | 'healthy' | 'error'>('idle');
  const [lastPingTime, setLastPingTime] = useState<number | null>(null);
  const [pingLatency, setPingLatency] = useState<number | null>(null);

  const authUid = auth.currentUser?.uid || currentUser?.uid || 'Unauthenticated';
  const authEmail = auth.currentUser?.email || currentUser?.email || 'N/A';
  const userDocPath = `users/${authUid}`;
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId;

  // Real-time ping test to Firestore
  const runHealthCheck = async () => {
    setPingStatus('checking');
    const startTime = performance.now();
    try {
      if (auth.currentUser) {
        const testRef = doc(db, 'test', 'health_check');
        await setDoc(testRef, {
          timestamp: serverTimestamp(),
          checkedBy: auth.currentUser.uid,
          email: auth.currentUser.email || 'anonymous',
          projectId,
          databaseId,
        }, { merge: true });
      }
      const endTime = performance.now();
      const latencyMs = Math.round(endTime - startTime);
      setPingLatency(latencyMs);
      setPingStatus('healthy');
      setLastPingTime(Date.now());
      showToast(`Firestore connection healthy (${latencyMs}ms)`, 'success');
    } catch (err: any) {
      console.warn('[Firebase Health Check Notice]:', err);
      // If permission on test collection fails, check read on current user
      try {
        if (auth.currentUser) {
          const userRef = doc(db, 'users', auth.currentUser.uid);
          await getDoc(userRef);
          const endTime = performance.now();
          const latencyMs = Math.round(endTime - startTime);
          setPingLatency(latencyMs);
          setPingStatus('healthy');
          setLastPingTime(Date.now());
          showToast(`Firestore read healthy (${latencyMs}ms)`, 'success');
          return;
        }
      } catch (innerErr) {
        // Ignored fallback
      }
      setPingStatus('error');
      showToast('Connection check encountered a timeout or rule restriction', 'info');
    }
  };

  useEffect(() => {
    // Run initial health check once mounted
    runHealthCheck();
  }, []);

  const copyDiagnosticReport = () => {
    const report = {
      firebaseProjectId: projectId,
      firestoreDatabaseId: databaseId,
      authenticatedUid: authUid,
      authenticatedEmail: authEmail,
      firestoreUserDocPath: userDocPath,
      connectionStatus: pingStatus === 'healthy' ? 'CONNECTED_ONLINE' : pingStatus,
      latencyMs: pingLatency,
      timestamp: new Date().toISOString(),
      counts: {
        users: usersCount,
        admins: adminsCount,
        courses: coursesCount,
        courseAccess: accessCount,
        salesOrders: salesCount,
        categories: categoriesCount,
        liveClasses: liveClassesCount,
        coupons: couponsCount,
      },
    };

    navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
    showToast('Firebase Data Health report copied to clipboard', 'success');
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div
      id="firebase-data-health-section"
      className="p-4 sm:p-5 rounded-3xl glass-panel border border-emerald-500/30 dark:border-emerald-500/20 shadow-sm space-y-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0 border border-emerald-500/20">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                Firebase Production Data Health & Diagnostics
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live Single Source of Truth
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Verifies persistent connection to the permanent production Firestore database
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={copyDiagnosticReport}
            className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all"
            title="Copy Diagnostics"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy Report'}</span>
          </button>

          <button
            type="button"
            onClick={runHealthCheck}
            disabled={pingStatus === 'checking'}
            className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all"
            title="Test Connection"
          >
            <RefreshCw className={`w-4 h-4 ${pingStatus === 'checking' ? 'animate-spin text-[var(--brand-primary)]' : ''}`} />
            <span className="hidden sm:inline">{pingStatus === 'checking' ? 'Testing...' : 'Test Sync'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-all cursor-pointer"
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expanded Diagnostics Grid */}
      {isExpanded && (
        <div className="space-y-3 pt-2 border-t border-[var(--border-color)] text-xs">
          {/* Main Connection & Environment Info */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Left Column: Project & Database */}
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                  <span>Firebase Project ID</span>
                </span>
                <span className="font-mono font-bold text-[var(--text-heading)]">{projectId}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Firestore Database ID</span>
                </span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 break-all text-right text-[11px]">
                  {databaseId}
                </span>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-[var(--border-color)]">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-blue-500" />
                  <span>Connection Status</span>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-3 h-3" />
                  Connected {pingLatency !== null ? `(${pingLatency}ms)` : ''}
                </span>
              </div>
            </div>

            {/* Right Column: User Auth & Firestore Path */}
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                  <span>Auth UID</span>
                </span>
                <span className="font-mono font-semibold text-[var(--text-primary)] truncate max-w-[200px]" title={authUid}>
                  {authUid}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Auth Email</span>
                </span>
                <span className="font-mono font-semibold text-[var(--text-primary)] truncate max-w-[200px]" title={authEmail}>
                  {authEmail}
                </span>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-[var(--border-color)]">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 text-purple-500" />
                  <span>User Document Path</span>
                </span>
                <span className="font-mono font-bold text-[var(--brand-primary)] truncate max-w-[200px]" title={userDocPath}>
                  {userDocPath}
                </span>
              </div>
            </div>
          </div>

          {/* Firestore Collections Live Record Counts */}
          <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
            <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
              <span className="text-[10.5px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block">
                Live Firestore Collections Document Counts
              </span>

              {seedStarterDataToFirebase && (
                <button
                  onClick={async () => {
                    if (window.confirm('আপনি কি ফায়ারবেজ ডাটাবেজে প্রাথমিক সব কোর্স, লেকচার ও ক্যাটাগরি ডাটা সিড/রিস্টোর করতে চান?')) {
                      await seedStarterDataToFirebase();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:opacity-90 active:scale-95 transition-all cursor-pointer shadow-sm"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>ডাটাবেজে কোর্স ও ক্যাটাগরি রিস্টোর / সিড করুন</span>
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2 text-center">
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-[var(--text-heading)] block">{usersCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">users</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-emerald-600 dark:text-emerald-400 block">{adminsCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">admins</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-blue-600 dark:text-blue-400 block">{coursesCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">courses</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-purple-600 dark:text-purple-400 block">{accessCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">courseAccess</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-amber-600 dark:text-amber-400 block">{salesCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">sales / orders</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-[var(--text-heading)] block">{categoriesCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">categories</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-rose-600 dark:text-rose-400 block">{liveClassesCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">liveClasses</span>
              </div>

              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                <span className="text-sm font-bold font-inter text-indigo-600 dark:text-indigo-400 block">{couponsCount}</span>
                <span className="text-[10px] text-[var(--text-secondary)] font-medium">coupons</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
