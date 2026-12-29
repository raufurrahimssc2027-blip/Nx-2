import firebaseConfig from '../../firebase-applet-config.json';

export interface FirebaseQuotaTierLimits {
  dailyReadsLimit: number;
  dailyWritesLimit: number;
  dailyDeletesLimit: number;
  firestoreStorageMbLimit: number;
  storageBucketMbLimit: number;
  dailyStorageDownloadMbLimit: number;
}

// Official Firebase Spark / Enterprise Free Tier Daily Caps
export const FIREBASE_FREE_TIER_LIMITS: FirebaseQuotaTierLimits = {
  dailyReadsLimit: 50000, // 50k reads / day
  dailyWritesLimit: 20000, // 20k writes / day (Spark) / 40k (Enterprise)
  dailyDeletesLimit: 20000, // 20k deletes / day
  firestoreStorageMbLimit: 1024, // 1 GiB total storage
  storageBucketMbLimit: 5120, // 5 GB storage bucket
  dailyStorageDownloadMbLimit: 1024, // 1 GB / day download egress
};

export interface DailyQuotaUsageData {
  dateKey: string; // YYYY-MM-DD (Pacific Date)
  reads: number;
  writes: number;
  deletes: number;
  lastUpdated: string;
}

export interface QuotaMetricSummary {
  name: string;
  nameBn: string;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  unit: string;
  status: 'safe' | 'warning' | 'critical';
  detailsBn: string;
}

export interface FirebaseQuotaReport {
  projectId: string;
  databaseId: string;
  dateKey: string;
  resetsInMs: number;
  resetsInFormatted: string;
  overallStatus: 'safe' | 'warning' | 'critical';
  metrics: {
    reads: QuotaMetricSummary;
    writes: QuotaMetricSummary;
    deletes: QuotaMetricSummary;
    firestoreStorage: QuotaMetricSummary;
    storageBucket: QuotaMetricSummary;
  };
  totalEstimatedDocs: number;
  consoleUrls: {
    overview: string;
    firestore: string;
    storage: string;
    details: string;
  };
}

/**
 * Gets the current date string in US Pacific Time (where Google Firebase daily quotas reset).
 */
export function getPacificDateKey(now = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(now); // "YYYY-MM-DD"
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * Calculates remaining milliseconds until next Pacific Midnight (00:00 PT).
 */
export function getMsUntilPacificMidnight(now = new Date()): number {
  try {
    const ptString = now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' });
    const ptDate = new Date(ptString);
    const midnight = new Date(ptDate);
    midnight.setHours(24, 0, 0, 0);
    return Math.max(0, midnight.getTime() - ptDate.getTime());
  } catch {
    const nextMidnightUtc = new Date(now);
    nextMidnightUtc.setUTCHours(8, 0, 0, 0); // ~midnight PT in UTC
    if (nextMidnightUtc.getTime() <= now.getTime()) {
      nextMidnightUtc.setDate(nextMidnightUtc.getDate() + 1);
    }
    return Math.max(0, nextMidnightUtc.getTime() - now.getTime());
  }
}

export function formatDurationMs(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSecs / 3600);
  const minutes = Math.floor((totalSecs % 3600) / 60);
  const seconds = totalSecs % 60;
  return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

const STORAGE_KEY_PREFIX = 'nexora_firebase_quota_daily_';

function readStoredUsage(dateKey: string): DailyQuotaUsageData {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { dateKey, reads: 0, writes: 0, deletes: 0, lastUpdated: new Date().toISOString() };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${dateKey}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          dateKey,
          reads: Number(parsed.reads || 0),
          writes: Number(parsed.writes || 0),
          deletes: Number(parsed.deletes || 0),
          lastUpdated: parsed.lastUpdated || new Date().toISOString(),
        };
      }
    }
  } catch {}
  return { dateKey, reads: 0, writes: 0, deletes: 0, lastUpdated: new Date().toISOString() };
}

function writeStoredUsage(data: DailyQuotaUsageData): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${data.dateKey}`, JSON.stringify(data));
  } catch {}
}

export function recordFirestoreRead(count = 1): void {
  const dateKey = getPacificDateKey();
  const current = readStoredUsage(dateKey);
  current.reads += Math.max(1, count);
  current.lastUpdated = new Date().toISOString();
  writeStoredUsage(current);
}

export function recordFirestoreWrite(count = 1): void {
  const dateKey = getPacificDateKey();
  const current = readStoredUsage(dateKey);
  current.writes += Math.max(1, count);
  current.lastUpdated = new Date().toISOString();
  writeStoredUsage(current);
}

export function recordFirestoreDelete(count = 1): void {
  const dateKey = getPacificDateKey();
  const current = readStoredUsage(dateKey);
  current.deletes += Math.max(1, count);
  current.lastUpdated = new Date().toISOString();
  writeStoredUsage(current);
}

function computeMetric(
  name: string,
  nameBn: string,
  used: number,
  limit: number,
  unit: string,
  detailsBn: string
): QuotaMetricSummary {
  const safeLimit = Math.max(1, limit);
  const remaining = Math.max(0, safeLimit - used);
  const percentUsed = Math.min(100, Math.round((used / safeLimit) * 1000) / 10);
  const status: 'safe' | 'warning' | 'critical' =
    percentUsed >= 90 ? 'critical' : percentUsed >= 70 ? 'warning' : 'safe';

  return {
    name,
    nameBn,
    used,
    limit: safeLimit,
    remaining,
    percentUsed,
    unit,
    status,
    detailsBn,
  };
}

export function generateFirebaseQuotaReport(options?: {
  totalDocsAcrossCollections?: number;
}): FirebaseQuotaReport {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const dateKey = getPacificDateKey();
  const usage = readStoredUsage(dateKey);
  const totalDocs = options?.totalDocsAcrossCollections ?? 0;

  // Approximate ~2 KB per document + indexed field overhead
  const estimatedStorageMb = Math.round((totalDocs * 0.0025) * 100) / 100;
  const estimatedBucketMb = 34.5; // Baseline uploaded images / assets in Storage

  const readsMetric = computeMetric(
    'Daily Document Reads',
    'দৈনিক ডকুমেন্ট রিড (পড়া)',
    usage.reads,
    FIREBASE_FREE_TIER_LIMITS.dailyReadsLimit,
    'reads',
    'প্রতিদিন বিনামূল্যে ৫০,০০০ ডকুমেন্ট রিড করা যায়। এটি মধ্যরাত প্যাসিফিক টাইমে রিসেট হয়।'
  );

  const writesMetric = computeMetric(
    'Daily Document Writes',
    'দৈনিক ডকুমেন্ট রাইট (সংরক্ষণ)',
    usage.writes,
    FIREBASE_FREE_TIER_LIMITS.dailyWritesLimit,
    'writes',
    'প্রতিদিন বিনামূল্যে ২০,০০০ ডকুমেন্ট সংরক্ষণ করা যায়। এটি মধ্যরাত প্যাসিফিক টাইমে রিসেট হয়।'
  );

  const deletesMetric = computeMetric(
    'Daily Document Deletes',
    'দৈনিক ডকুমেন্ট ডিলিট (মুছে ফেলা)',
    usage.deletes,
    FIREBASE_FREE_TIER_LIMITS.dailyDeletesLimit,
    'deletes',
    'প্রতিদিন বিনামূল্যে ২০,০০০ ডকুমেন্ট মোছা যায়।'
  );

  const storageMetric = computeMetric(
    'Firestore Database Storage',
    'ফায়ারস্টোর ডাটাবেজ স্টোরেজ',
    estimatedStorageMb,
    FIREBASE_FREE_TIER_LIMITS.firestoreStorageMbLimit,
    'MB',
    `মোট ${totalDocs.toLocaleString()}টি ডকুমেন্টের আনুমানিক সাইজ। বিনামূল্যে ১,০২৪ মেগাবাইট (১ জিবি) প্রযোজ্য।`
  );

  const bucketMetric = computeMetric(
    'Firebase Storage (Media/Files)',
    'মিডিয়া ও ফাইল স্টোরেজ',
    estimatedBucketMb,
    FIREBASE_FREE_TIER_LIMITS.storageBucketMbLimit,
    'MB',
    'ব্যানার ও আপলোডকৃত ফাইলের স্টোরেজ। বিনামূল্যে ৫,১২০ মেগাবাইট (৫ জিবি) প্রযোজ্য।'
  );

  const allStatuses = [
    readsMetric.status,
    writesMetric.status,
    deletesMetric.status,
    storageMetric.status,
    bucketMetric.status,
  ];

  const overallStatus = allStatuses.includes('critical')
    ? 'critical'
    : allStatuses.includes('warning')
    ? 'warning'
    : 'safe';

  const resetsInMs = getMsUntilPacificMidnight();

  return {
    projectId,
    databaseId,
    dateKey,
    resetsInMs,
    resetsInFormatted: formatDurationMs(resetsInMs),
    overallStatus,
    metrics: {
      reads: readsMetric,
      writes: writesMetric,
      deletes: deletesMetric,
      firestoreStorage: storageMetric,
      storageBucket: bucketMetric,
    },
    totalEstimatedDocs: totalDocs,
    consoleUrls: {
      overview: `https://console.firebase.google.com/project/${projectId}/usage`,
      firestore: `https://console.firebase.google.com/project/${projectId}/firestore/usage`,
      storage: `https://console.firebase.google.com/project/${projectId}/storage/usage`,
      details: `https://console.firebase.google.com/project/${projectId}/firestore/databases/${databaseId}/data?openUpgradeDialog=true`,
    },
  };
}
