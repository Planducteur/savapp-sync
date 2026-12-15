export type ReleaseChannel = 'stable' | 'beta' | 'canary' | 'staging';
export type TargetPlatform = 'universal' | 'win32' | 'darwin' | 'linux';

export interface AppRelease {
  id: string;
  appId: string;
  version: string;
  channel: ReleaseChannel;
  platform: TargetPlatform;
  mandatory: boolean;
  yanked: boolean;
  releaseNotes: string;
  requiredModules: Record<string, string>;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  downloads: number;
  publishedAt: string;
}

export interface ModuleVersion {
  version: string;
  description: string;
  entryPoint: string;
  dependencies: Record<string, string>;
  minAppVersion: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  downloads: number;
  publishedAt: string;
  isPaid?: boolean;
  priceCents?: number;
  price?: number;
  currency?: string;
  checkoutUrl?: string;
}

export interface ModuleRecord {
  id?: string;
  name: string;
  displayName: string;
  category: string;
  author: string;
  isCore?: boolean;
  hooks?: string[];
  isPaid?: boolean;
  priceCents?: number;
  price?: number;
  currency?: string;
  checkoutUrl?: string;
  latestVersion: string;
  versions: ModuleVersion[];
  totalDownloads: number;
  updatedAt: string;
}

export interface ModuleLicenseRecord {
  id: string;
  moduleName: string;
  label: string;
  prefix: string;
  licenseHash: string;
  customerEmail?: string;
  revoked: boolean;
  createdAt: string;
  lastVerifiedAt: string | null;
}

export interface ClientApiToken {
  id: string;
  label: string;
  prefix: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ActivityEvent {
  id: string;
  type:
    | 'update_check'
    | 'release_download'
    | 'module_download'
    | 'module_resolve'
    | 'publish_release'
    | 'publish_module'
    | 'client_connect';
  target: string;
  detail: string;
  timestamp: string;
}

export interface ConnectedInstance {
  id: string;
  instanceName: string;
  appId: string;
  currentVersion: string;
  channel: ReleaseChannel;
  platform: TargetPlatform;
  installedModulesCount: number;
  installedModules: Record<string, string>;
  status: 'up_to_date' | 'update_available' | 'modules_pending';
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface RegistrySettings {
  requireClientToken: boolean;
}

export interface RegistryDatabase {
  releases: AppRelease[];
  modules: ModuleRecord[];
  tokens: ClientApiToken[];
  licenses?: ModuleLicenseRecord[];
  events: ActivityEvent[];
  connectedInstances?: ConnectedInstance[];
  settings: RegistrySettings;
}

export interface UpdateCheckResponse {
  appId: string;
  currentVersion: string;
  channel: ReleaseChannel;
  platform: TargetPlatform;
  updateAvailable: boolean;
  latestRelease: (AppRelease & { downloadUrl: string }) | null;
  checkedAt: string;
}

export interface ResolvedModuleItem {
  name: string;
  version: string;
  action: 'download' | 'upgrade' | 'up_to_date';
  installedVersion: string | null;
  sha256: string;
  sizeBytes: number;
  entryPoint: string;
  dependencies: Record<string, string>;
  downloadUrl: string;
  requestedBy: string[];
}

export interface ModuleResolveResponse {
  resolved: ResolvedModuleItem[];
  downloadCount: number;
  totalDownloadBytes: number;
  unresolved: Array<{ name: string; range: string; reason: string }>;
  resolvedAt: string;
}

export interface AuthStatusResponse {
  isClaimed: boolean;
  envPasscodeActive: boolean;
  authenticated: boolean;
  requireClientToken: boolean;
}

export interface ZipEntryPreview {
  path: string;
  sizeBytes: number;
  isText: boolean;
  content: string;
}

export interface ZipInspectionResponse {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  entries: ZipEntryPreview[];
}

export interface GitHubSyncResponse {
  repo: string;
  ref: string;
  channel: ReleaseChannel;
  detectedAppVersion: string;
  importedModules: string[];
  skippedModules: string[];
  importedRelease: string | null;
}

