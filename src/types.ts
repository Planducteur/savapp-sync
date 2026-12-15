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
}

export interface ModuleRecord {
  name: string;
  displayName: string;
  category: string;
  author: string;
  latestVersion: string;
  versions: ModuleVersion[];
  totalDownloads: number;
  updatedAt: string;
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
  type: 'update_check' | 'release_download' | 'module_download' | 'module_resolve' | 'publish_release' | 'publish_module';
  target: string;
  detail: string;
  timestamp: string;
}

export interface RegistrySettings {
  requireClientToken: boolean;
}

export interface RegistryDatabase {
  releases: AppRelease[];
  modules: ModuleRecord[];
  tokens: ClientApiToken[];
  events: ActivityEvent[];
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

