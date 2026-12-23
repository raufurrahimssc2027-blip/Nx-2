import express from 'express';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from './firebase-applet-config.json';
import { getAdminFirestorePrepared } from './server/firebaseAdmin';
import {
  createAdminAppUpdateRouter,
  createAndroidMinVersionMiddleware,
  createPublicAppUpdateRouter,
} from './server/routes/appUpdateRoutes';
import { createStudentSessionRouter } from './server/routes/studentSessionRoutes';
import { createNotificationRouter } from './server/notifications/notificationRoutes';
import { runStreakReminderSweep } from './server/notifications/streakSchedulerService';
import {
  handleGetAiSettings,
  handleSaveAiSettings,
  handleGetAiUsage,
  handleNexoraAiChatV2,
} from './server/ai/nexoraAiServer';
import { createCentralMcqAiRouter } from './server/mcqAi/aiMcqRoutes';
import { runStartupRecoveryAndBackfillIfPossible } from './server/mcqAi/autoMcqOrchestrator';
import { createSecureCourseAndQuizRouter } from './server/routes/secureCourseQuizRoutes';
import { createComboRouter } from './server/routes/comboRoutes';
import { createEbookRouter } from './server/routes/ebookRoutes';

dotenv.config();

let _serverDb: any = null;
function getServerDb() {
  if (!_serverDb) {
    const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    const customDbId =
      firebaseConfig.firestoreDatabaseId &&
      firebaseConfig.firestoreDatabaseId !== '(default)' &&
      firebaseConfig.firestoreDatabaseId.trim().length > 0
        ? firebaseConfig.firestoreDatabaseId
        : undefined;
    _serverDb = customDbId ? getFirestore(firebaseApp, customDbId) : getFirestore(firebaseApp);
  }
  return _serverDb;
}

const app = express();
app.set('trust proxy', 1);
const PORT = Math.max(1, Number(process.env.PORT) || 3000);

app.use(express.json({ limit: '50mb' }));

// CORS headers for Android WebView or multi-origin preview support
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Firebase-AppCheck, X-Admin-Panel-Token, X-Google-Drive-Token, X-Chunk-Start, X-File-Size, X-File-Name, X-File-Mime, X-Nexora-Platform, X-Nexora-Version-Code, X-Nexora-Version-Name'
  );
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Enforce minimum supported Android APK version on student backend API endpoints
app.use(
  ['/api/ai/chat', '/api/ai/usage', '/api/quiz', '/api/generate-quiz-from-slide', '/api/lectures'],
  createAndroidMinVersionMiddleware()
);

// Comprehensive Health check endpoints for Cloud Run, Kubernetes, and reverse proxy
app.get(['/health', '/_ah/health', '/healthz', '/api/health'], (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.head(['/', '/health', '/_ah/health', '/healthz', '/api/health'], (req, res) => {
  res.sendStatus(200);
});

// Legacy stub for /api/youtube-live-status
app.all('/api/youtube-live-status', (req, res) => {
  res.json({
    configured: true,
    statuses: {},
  });
});

// Real FCM Push Notification & Token Management Engine
app.use('/api/notifications', createNotificationRouter());

// Secured Video Duration, Lecture Duration Update & Quiz Endpoints
app.use('/api', createSecureCourseAndQuizRouter({ getClientDb: getServerDb }));

// Combo Course Management & Authoritative Enrollment Routes
app.use('/api', createComboRouter({ getClientDb: getServerDb }));

// E-Book Management, Google Drive Validation & Authenticated PDF Range Streaming
app.use('/api', createEbookRouter());

// Nexora AI Study Assistant Routes (Authenticated, Firestore ai_config/global + monotonic aiUsage)
app.get('/api/ai/settings', (req, res) => handleGetAiSettings(getServerDb(), req, res));
app.post('/api/ai/settings', (req, res) => handleSaveAiSettings(req, res));
app.get('/api/ai/usage', (req, res) => handleGetAiUsage(getServerDb(), req, res));
app.post('/api/ai/chat', (req, res) => handleNexoraAiChatV2(getServerDb(), req, res));

// Public cached student count endpoint (uses 1 read unit per 10 minutes across all visitors)
let _cachedStudentCount: { count: number; ts: number } | null = null;
const STUDENT_COUNT_SERVER_TTL_MS = 10 * 60 * 1000;
app.get('/api/public/student-count', async (_req, res) => {
  try {
    if (_cachedStudentCount && Date.now() - _cachedStudentCount.ts < STUDENT_COUNT_SERVER_TTL_MS) {
      return res.json({ ok: true, count: _cachedStudentCount.count });
    }
    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.json({ ok: false, count: null });
    }
    const aggSnap = await adminDb.collection('users').count().get();
    const count = Number(aggSnap.data()?.count || 0);
    if (count > 0) {
      _cachedStudentCount = { count, ts: Date.now() };
      return res.json({ ok: true, count });
    }
    return res.json({ ok: false, count: null });
  } catch (err: any) {
    return res.json({ ok: false, count: null, error: err?.message || 'count_unavailable' });
  }
});

// Android APK Update System (Public check/download & Admin management)
app.use('/api/app-update', createPublicAppUpdateRouter());
app.use('/api/admin/app-update', createAdminAppUpdateRouter());

// Student Device & Login Session Management (Super Admin only)
app.use('/api/admin/student-sessions', createStudentSessionRouter());

// Central MCQ Bank Gemini AI Generator & Job Queue (Verified Admin only)
app.use('/api/admin/central-mcq-ai', createCentralMcqAiRouter());

async function startServer() {
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (typeof __filename !== 'undefined' && __filename.endsWith('.cjs')) ||
    (typeof __dirname !== 'undefined' && (__dirname.endsWith('dist') || __dirname.includes('/dist')));

  // Vite middleware for development only
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // In production, serve static assets built by Vite in dist/
    const distPath = fs.existsSync(path.join(process.cwd(), 'dist', 'index.html'))
      ? path.join(process.cwd(), 'dist')
      : (typeof __dirname !== 'undefined' && fs.existsSync(path.join(__dirname, 'index.html'))
        ? __dirname
        : path.join(process.cwd(), 'dist'));

    console.log(`[Server] Serving production static assets from: ${distPath}`);
    app.use(express.static(distPath, { maxAge: '1d', index: false }));
    app.get('*', (req, res) => {
      const indexPath = path.join(distPath, 'index.html');
      res.sendFile(indexPath, (err) => {
        if (err && !res.headersSent) {
          console.error('[Server Error] Failed to serve index.html:', err);
          res.status(500).send('Application failed to load index.html');
        }
      });
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexora LMS Server running on http://0.0.0.0:${PORT} [mode: ${isProduction ? 'production' : 'development'}]`);
    void runStartupRecoveryAndBackfillIfPossible().catch(() => {});

    // Periodic Background Streak Check Runner (Every 30 minutes, with initial pass after 2 minutes)
    setTimeout(() => {
      runStreakReminderSweep().catch((err) => {
        console.warn('[StreakScheduler] Initial background check notice:', err?.message || err);
      });
    }, 2 * 60 * 1000);

    setInterval(() => {
      runStreakReminderSweep().catch((err) => {
        console.warn('[StreakScheduler] Periodic background check notice:', err?.message || err);
      });
    }, 30 * 60 * 1000);
  });
}

startServer();

