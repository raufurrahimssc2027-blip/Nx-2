export type AppUpdateStatus = 'disabled' | 'active' | 'maintenance';
export type AppUpdateDecisionAction = 'none' | 'optional' | 'mandatory' | 'maintenance';

export interface AppUpdateConfigFields {
  latestVersionName: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  apkDriveUrl: string;
  updateTitle: string;
  updateDescription: string;
  forceUpdate: boolean;
  optionalUpdate: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

export interface StoredAppUpdateDocument {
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
  latestVersionName: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  apkDriveUrl: string;
  driveFileId: string | null;
  directDownloadUrl: string | null;
  proxyDownloadUrl: string | null;
  updateTitle: string;
  updateDescription: string;
  forceUpdate: boolean;
  optionalUpdate: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  publishedAt: string | null;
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
