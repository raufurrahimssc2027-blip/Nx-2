export type AppUpdateStatus = 'disabled' | 'active' | 'maintenance';
export type AppUpdateDecisionAction = 'none' | 'optional' | 'mandatory' | 'maintenance';

export interface AppUpdateConfigFields {
  latestVersionName: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  apkDriveUrl: string;
  tutorialVideoUrl?: string;
  updateTitle: string;
  updateDescription: string;
  changelog?: string;
  packageName?: string;
  apkFileName?: string;
  apkFileSizeBytes?: number;
  forceUpdate: boolean;
  optionalUpdate: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

export interface StoredAppUpdateDocument {
  versionCode?: number;
  versionName?: string;
  latestVersionCode?: number;
  latestVersionName?: string;
  packageName?: string;
  apkUrl?: string;
  updateTitle?: string;
  updateMessage?: string;
  changelog?: string;
  enabled?: boolean;
  forceUpdate?: boolean;
  tutorialYoutubeUrl?: string;
  apkFileName?: string;
  apkFileSizeBytes?: number;
  draft: AppUpdateConfigFields;
  published: AppUpdateConfigFields | null;
  isPublished: boolean;
  status: AppUpdateStatus;
  updatedAt: string;
  updatedBy: string;
  publishedAt: string | null;
  publishedBy: string | null;
}

export interface PublicAppUpdatePayload {
  versionCode?: number;
  versionName?: string;
  packageName?: string;
  apkUrl?: string;
  latestVersionName: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  apkDriveUrl: string;
  tutorialVideoUrl?: string;
  tutorialYoutubeUrl?: string;
  driveFileId: string | null;
  directDownloadUrl: string | null;
  proxyDownloadUrl: string | null;
  updateTitle: string;
  updateDescription: string;
  changelog?: string;
  forceUpdate: boolean;
  optionalUpdate: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  publishedAt: string | null;
}

export interface AppUpdateCheckResponse {
  ok: boolean;
  networkError?: boolean;
  quotaExceeded?: boolean;
  fromCache?: boolean;
  checkedAt?: string;
  platform: string;
  installedVersionCode: number;
  installedVersionName: string | null;
  action: AppUpdateDecisionAction;
  status: AppUpdateStatus;
  isPublished: boolean;
  update: PublicAppUpdatePayload | null;
  error?: string;
}

export interface AppUpdateLinkTestResult {
  ok: boolean;
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl: string;
  resolvedDownloadUrl: string | null;
  fileName: string | null;
  contentType: string | null;
  contentLength: number | null;
  isApkZipSignature: boolean;
  requiresConfirmationBypass: boolean;
  statusCode?: number;
  error?: string;
  errorCode?: string;
}

export type ApkDownloadStatus =
  | 'idle'
  | 'preparing'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ApkDownloadProgress {
  status: ApkDownloadStatus;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  filePath?: string;
  archiveVersionCode?: number;
  archiveVersionName?: string;
  message?: string;
  error?: string;
  errorCode?: string;
}

export interface InstalledAndroidVersion {
  isNativeAndroid: boolean;
  packageName: string;
  versionCode: number;
  versionName: string;
}
