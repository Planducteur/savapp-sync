import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import semver from 'semver';
import type {
  ActivityEvent,
  AppRelease,
  ClientApiToken,
  ConnectedInstance,
  ModuleLicenseRecord,
  ModuleRecord,
  ModuleResolveResponse,
  ModuleVersion,
  RegistryDatabase,
  ReleaseChannel,
  ResolvedModuleItem,
  TargetPlatform,
} from '../src/types.ts';

const SAVIO_ALLOWED_CATEGORIES = new Set([
  'accounting',
  'hardware',
  'notification',
  'security',
  'compliance',
  'custom',
]);

export function normalizeSavioCategory(raw?: string): string {
  const val = String(raw || '').trim().toLowerCase();
  if (SAVIO_ALLOWED_CATEGORIES.has(val)) return val;
  if (val === 'plugin' || val === 'autre' || !val) return 'custom';
  if (val.includes('compta')) return 'accounting';
  if (val.includes('secu') || val.includes('auth')) return 'security';
  if (val.includes('notif') || val.includes('sms')) return 'notification';
  if (val.includes('hard') || val.includes('impr')) return 'hardware';
  return 'custom';
}

export const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
export const DATA_ROOT = IS_SERVERLESS
  ? path.resolve(os.tmpdir(), 'modusync-data')
  : path.resolve(process.cwd(), 'server-data');
export const RELEASES_DIR = path.resolve(DATA_ROOT, 'releases');
export const MODULES_DIR = path.resolve(DATA_ROOT, 'modules');
export const REGISTRY_FILE = path.resolve(DATA_ROOT, 'registry.json');
export const AUTH_FILE = path.resolve(DATA_ROOT, 'auth.json');

export const SAFE_NAME_RE = /^[a-z0-9][a-z0-9-_]{1,63}$/;
export const SAFE_RELEASE_ID_RE = /^[a-zA-Z0-9_-]{3,90}$/;

export interface AuthStoreData {
  salt: string;
  passwordHash: string;
  claimedAt: string;
}

export function ensureDirectories(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(RELEASES_DIR, { recursive: true });
  fs.mkdirSync(MODULES_DIR, { recursive: true });
}

export function resolveConfinedPath(baseDir: string, filename: string): string {
  const safeBase = path.basename(filename);
  const resolved = path.resolve(baseDir, safeBase);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Chemin de fichier invalide');
  }
  return resolved;
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function createReleaseZipBuffer(params: {
  appId: string;
  version: string;
  channel: ReleaseChannel;
  platform: TargetPlatform;
  releaseNotes: string;
  requiredModules: Record<string, string>;
  extraFiles?: Record<string, string>;
}): Promise<Buffer> {
  const zip = new JSZip();
  const savioManifest = {
    name: 'SAV.IO Enterprise',
    slug: 'savio-prestashop-edition',
    appId: params.appId,
    version: params.version,
    channel: params.channel,
    platform: params.platform,
    architecture: 'prestashop-modular',
    description: params.releaseNotes,
    minNodeVersion: '>=20.0.0',
    entryPoint: 'server.ts',
    dbPrefix: 'sav_',
    compliance: ['NF525', 'BOFIP', 'RGPD', 'Factur-X EN16931'],
    coreModules: Object.keys(params.requiredModules),
    requiredModules: params.requiredModules,
    packagedAt: new Date().toISOString(),
  };
  zip.file('install/savio-manifest.json', JSON.stringify(savioManifest, null, 2));
  zip.file('CHANGELOG.md', `# ${params.appId} v${params.version}\n\n${params.releaseNotes}\n`);

  if (params.extraFiles) {
    for (const [filePath, content] of Object.entries(params.extraFiles)) {
      const cleanName = filePath.replace(/^\/+/, '').replace(/\.\./g, '');
      if (cleanName) {
        zip.file(cleanName, content);
      }
    }
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function createModuleZipBuffer(params: {
  name: string;
  displayName?: string;
  id?: string;
  category?: string;
  author?: string;
  isCore?: boolean;
  hooks?: string[];
  config?: Record<string, unknown>;
  version: string;
  description: string;
  entryPoint: string;
  dependencies: Record<string, string>;
  minAppVersion: string;
  files?: Record<string, string>;
}): Promise<Buffer> {
  const zip = new JSZip();
  const techName = params.name;
  const hooksList = params.hooks && params.hooks.length > 0 ? params.hooks : ['actionTicketStatusChanged'];
  const normalizedCategory = normalizeSavioCategory(params.category);
  const manifest = {
    id: params.id || `mod_${techName.replace(/^savio_/, '')}`,
    technicalName: techName,
    name: params.displayName || techName,
    version: params.version,
    description: params.description,
    author: params.author || 'SAV.IO Core Team',
    category: normalizedCategory,
    enabled: true,
    isCore: Boolean(params.isCore),
    hooks: hooksList,
    config: params.config || {},
    dependencies: params.dependencies,
    minAppVersion: params.minAppVersion,
    packagedAt: new Date().toISOString(),
  };

  const hooksJson: Record<string, { type: string; handler: string; message: string }> = {};
  for (const hookName of hooksList) {
    const pascal = hookName.charAt(0).toUpperCase() + hookName.slice(1);
    hooksJson[hookName] = {
      type: params.category || 'hook',
      handler: `hook${pascal}`,
      message: `Hook ${hookName} enregistré par ${techName}@${params.version}`,
    };
  }

  zip.file(`${techName}/manifest.json`, JSON.stringify(manifest, null, 2));
  zip.file(`${techName}/hooks.json`, JSON.stringify(hooksJson, null, 2));

  const entryFile = params.entryPoint || `${techName}.js`;
  const filesToWrite = params.files && Object.keys(params.files).length > 0
    ? params.files
    : {
        [entryFile]: `// Module SAV.IO ${techName} v${params.version}\nexport const moduleInfo = ${JSON.stringify(manifest, null, 2)};\nexport function install(registerHook) {\n  return ${JSON.stringify(hooksList)}.every((h) => registerHook(h));\n}\n`,
        'README.md': `# Module SAV.IO : ${manifest.name} (${params.version})\n\n${params.description}\n`,
      };

  for (const [filePath, content] of Object.entries(filesToWrite)) {
    const cleanName = filePath.replace(/^\/+/, '').replace(/\.\./g, '');
    if (cleanName) {
      const targetPath = cleanName.startsWith(`${techName}/`) ? cleanName : `${techName}/${cleanName}`;
      zip.file(targetPath, content);
    }
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export function readAuthStore(): AuthStoreData | null {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return null;
    }
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    return JSON.parse(raw) as AuthStoreData;
  } catch {
    return null;
  }
}

export function writeAuthStore(password: string): AuthStoreData {
  ensureDirectories();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
  const data: AuthStoreData = {
    salt,
    passwordHash,
    claimedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function verifyScryptPassword(password: string, store: AuthStoreData): boolean {
  const derived = crypto.scryptSync(password, store.salt, 64);
  const storedBuf = Buffer.from(store.passwordHash, 'hex');
  if (derived.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function verifyEnvPasscode(candidate: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function saveRegistry(db: RegistryDatabase): void {
  ensureDirectories();
  const tmpFile = `${REGISTRY_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, REGISTRY_FILE);
}

export function appendEvent(db: RegistryDatabase, event: Omit<ActivityEvent, 'id' | 'timestamp'>): void {
  db.events.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...event,
  });
  if (db.events.length > 60) {
    db.events = db.events.slice(0, 60);
  }
}

export async function loadOrSeedRegistry(): Promise<RegistryDatabase> {
  ensureDirectories();
  if (fs.existsSync(REGISTRY_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) as RegistryDatabase;
      return {
        releases: parsed.releases ?? [],
        modules: parsed.modules ?? [],
        tokens: parsed.tokens ?? [],
        licenses: parsed.licenses ?? [],
        events: parsed.events ?? [],
        connectedInstances: parsed.connectedInstances ?? [],
        settings: parsed.settings ?? { requireClientToken: false },
      };
    } catch {
      // Fallback to re-seed if file was corrupted
    }
  }

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();

  const seededModulesSpec: Array<{
    id: string;
    name: string;
    displayName: string;
    category: string;
    author: string;
    isCore: boolean;
    hooks: string[];
    config: Record<string, unknown>;
    versions: Array<{
      version: string;
      description: string;
      dependencies: Record<string, string>;
      minAppVersion: string;
      downloads: number;
      publishedAt: string;
    }>;
  }> = [
    {
      id: 'mod_escpos',
      name: 'savio_escpos',
      displayName: 'ESC/POS Thermal Print Engine',
      category: 'hardware',
      author: 'Hardware Plugins Lab',
      isCore: true,
      hooks: ['actionPrintReceipt', 'displayIntakeModal', 'actionPrintZReport'],
      config: { paperWidth: '80mm', density: 'high', autoCut: true, openDrawerOnCash: true },
      versions: [
        {
          version: '1.8.0',
          description: 'Spooler et pilote d’impression thermique pour reçus 80mm et 58mm avec QR code de suivi et code-barres Code128.',
          dependencies: {},
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(120),
        },
      ],
    },
    {
      id: 'mod_webauthn',
      name: 'savio_webauthn',
      displayName: 'FIDO2 / WebAuthn & Passkeys Security',
      category: 'security',
      author: 'SecOps Division',
      isCore: true,
      hooks: ['actionUserLogin', 'filterAuditLog'],
      config: { enforceForAdmins: false, allowTotpFallback: true, hstsEnabled: true },
      versions: [
        {
          version: '3.0.0',
          description: 'Authentification forte biométrique par empreinte / FaceID / clé physique de sécurité conforme NF525.',
          dependencies: {},
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(96),
        },
      ],
    },
    {
      id: 'mod_comptabilite',
      name: 'savio_comptabilite',
      displayName: 'Comptabilité & Dossier Expert-Comptable',
      category: 'accounting',
      author: 'SAV.IO Extensions',
      isCore: false,
      hooks: ['displayComptabiliteModule', 'actionInvoiceIssued', 'actionPosSaleCompleted', 'actionCloseZReport'],
      config: { tvaRegime: 'Réel Normal (CA3)', defaultChargeTva: 20, includePosInSalesJournal: true },
      versions: [
        {
          version: '1.0.0',
          description: 'Module comptable autonome : TVA par taux & CA3, journal des ventes, charges PCG, FEC DGFiP 18 colonnes et dossier ZIP expert-comptable.',
          dependencies: {},
          minAppVersion: '2.7.0',
          downloads: 0,
          publishedAt: hoursAgo(48),
        },
      ],
    },
    {
      id: 'mod_tiime',
      name: 'savio_tiime',
      displayName: 'Connecteur Tiime (Synchro Factures)',
      category: 'accounting',
      author: 'SAV.IO Core Team',
      isCore: false,
      hooks: ['actionInvoiceIssued', 'actionTicketClosed', 'displayDashboardAccounting'],
      config: { provider: 'tiime', autoSyncOnPayment: false, sandbox: false },
      versions: [
        {
          version: '2.5.0',
          description: 'Synchronisation différée ou automatique des factures normalisées (FAC-...) vers l’API Tiime.',
          dependencies: { savio_comptabilite: '^1.0.0' },
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(36),
        },
      ],
    },
    {
      id: 'mod_indy',
      name: 'savio_indy',
      displayName: 'Connecteur Indy (Comptabilité & TVA)',
      category: 'accounting',
      author: 'SAV.IO Core Team',
      isCore: false,
      hooks: ['actionInvoiceIssued', 'displayDashboardAccounting'],
      config: { provider: 'indy', autoSyncOnPayment: false, sandbox: false },
      versions: [
        {
          version: '1.4.0',
          description: 'Synchronisation post-facturation des factures Factur-X / impots.gouv.fr vers Indy.',
          dependencies: { savio_comptabilite: '^1.0.0' },
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(64),
        },
      ],
    },
    {
      id: 'mod_pennylane',
      name: 'savio_pennylane',
      displayName: 'Connecteur Pennylane (API & PDP Agréée)',
      category: 'accounting',
      author: 'SAV.IO Core Team',
      isCore: false,
      hooks: ['actionInvoiceIssued', 'displayDashboardAccounting'],
      config: { provider: 'pennylane', autoSyncOnPayment: false, sandbox: false },
      versions: [
        {
          version: '1.3.0',
          description: 'Envoi des factures normalisées Factur-X EN 16931 vers Pennylane et PDP agréée.',
          dependencies: { savio_comptabilite: '^1.0.0' },
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(72),
        },
      ],
    },
    {
      id: 'mod_accounting_other',
      name: 'savio_accounting_other',
      displayName: 'Autre Plateforme Comptable / PDP REST',
      category: 'accounting',
      author: 'SAV.IO Core Team',
      isCore: false,
      hooks: ['actionInvoiceIssued', 'displayDashboardAccounting'],
      config: { provider: 'custom', autoSyncOnPayment: false, sandbox: false },
      versions: [
        {
          version: '1.0.0',
          description: 'Connecteur universel Factur-X / Webhook JSON pour Qonto, Axonaut, Evoliz, Chorus Pro.',
          dependencies: {},
          minAppVersion: '2.7.0',
          downloads: 0,
          publishedAt: hoursAgo(50),
        },
      ],
    },
    {
      id: 'mod_qualirepar',
      name: 'savio_qualirepar',
      displayName: 'Bonus Réparation QualiRépar (ADEME)',
      category: 'compliance',
      author: 'Eco-Repair France',
      isCore: false,
      hooks: ['filterTicketTotal', 'displayDevisSummary'],
      config: { defaultConsolesBonus: 25, defaultSmartphonesBonus: 25, defaultLaptopsBonus: 50 },
      versions: [
        {
          version: '1.2.0',
          description: 'Déduction du bonus réparation éco-responsable financé par les éco-organismes (Ecosystem / Ecologic).',
          dependencies: {},
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(40),
        },
      ],
    },
    {
      id: 'mod_sms',
      name: 'savio_sms',
      displayName: 'Passerelle SMS Notification Client',
      category: 'notification',
      author: 'Telecom Integrations',
      isCore: false,
      hooks: ['actionTicketStatusChanged'],
      config: { senderName: '', smsOnReady: true, smsOnEstimate: true },
      versions: [
        {
          version: '1.5.0',
          description: 'Notification SMS lors des changements d’état du dossier SAV.',
          dependencies: {},
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(140),
        },
        {
          version: '1.5.3',
          description: 'Envoi automatique d’un SMS de notification (Diagnostic prêt, En attente accord, Matériel prêt).',
          dependencies: {},
          minAppVersion: '2.6.0',
          downloads: 0,
          publishedAt: hoursAgo(18),
        },
      ],
    },
  ];

  const modules: ModuleRecord[] = [];
  for (const spec of seededModulesSpec) {
    const builtVersions: ModuleVersion[] = [];
    for (const v of spec.versions) {
      const entryPoint = `${spec.name}.js`;
      const fileName = `${spec.name}-${v.version}.zip`;
      const zipBuf = await createModuleZipBuffer({
        id: spec.id,
        name: spec.name,
        displayName: spec.displayName,
        category: spec.category,
        author: spec.author,
        isCore: spec.isCore,
        hooks: spec.hooks,
        config: spec.config,
        version: v.version,
        description: v.description,
        entryPoint,
        dependencies: v.dependencies,
        minAppVersion: v.minAppVersion,
      });
      const dest = resolveConfinedPath(MODULES_DIR, fileName);
      fs.writeFileSync(dest, zipBuf);
      builtVersions.push({
        version: v.version,
        description: v.description,
        entryPoint,
        dependencies: v.dependencies,
        minAppVersion: v.minAppVersion,
        fileName,
        sizeBytes: zipBuf.length,
        sha256: sha256Buffer(zipBuf),
        downloads: v.downloads,
        publishedAt: v.publishedAt,
      });
    }
    builtVersions.sort((a, b) => semver.rcompare(a.version, b.version));
    const totalDownloads = builtVersions.reduce((acc, item) => acc + item.downloads, 0);
    modules.push({
      id: spec.id,
      name: spec.name,
      displayName: spec.displayName,
      category: spec.category,
      author: spec.author,
      isCore: spec.isCore,
      hooks: spec.hooks,
      isPaid: false,
      priceCents: 0,
      currency: 'EUR',
      latestVersion: builtVersions[0].version,
      versions: builtVersions,
      totalDownloads,
      updatedAt: builtVersions[0].publishedAt,
    });
  }

  const releasesSpec: Array<{
    id: string;
    appId: string;
    version: string;
    channel: ReleaseChannel;
    platform: TargetPlatform;
    mandatory: boolean;
    releaseNotes: string;
    requiredModules: Record<string, string>;
    downloads: number;
    publishedAt: string;
  }> = [
    {
      id: 'savio-2-6-0-stable-universal',
      appId: 'savio',
      version: '2.6.0',
      channel: 'stable',
      platform: 'universal',
      mandatory: false,
      releaseNotes: 'SAV.IO Enterprise 2.6.0 : socle PrestaShop-modular, impression ESC/POS et WebAuthn NF525.',
      requiredModules: {
        savio_escpos: '^1.8.0',
        savio_webauthn: '^3.0.0',
      },
      downloads: 0,
      publishedAt: hoursAgo(180),
    },
    {
      id: 'savio-2-7-0-stable-universal',
      appId: 'savio',
      version: '2.7.0',
      channel: 'stable',
      platform: 'universal',
      mandatory: false,
      releaseNotes: 'SAV.IO Enterprise 2.7.0 : conformité Factur-X EN16931, module comptable FEC DGFiP et connecteurs Tiime/Indy/Pennylane.',
      requiredModules: {
        savio_escpos: '^1.8.0',
        savio_webauthn: '^3.0.0',
        savio_comptabilite: '^1.0.0',
        savio_tiime: '^2.5.0',
        savio_qualirepar: '^1.2.0',
        savio_sms: '^1.5.3',
      },
      downloads: 0,
      publishedAt: hoursAgo(36),
    },
    {
      id: 'savio-2-7-1-stable-universal',
      appId: 'savio',
      version: '2.7.1',
      channel: 'stable',
      platform: 'universal',
      mandatory: true,
      releaseNotes: 'SAV.IO Enterprise 2.7.1 : correctif de synchronisation des modules et mise à jour passerelle SMS 1.5.3.',
      requiredModules: {
        savio_escpos: '^1.8.0',
        savio_webauthn: '^3.0.0',
        savio_comptabilite: '^1.0.0',
        savio_tiime: '^2.5.0',
        savio_qualirepar: '^1.2.0',
        savio_sms: '^1.5.3',
      },
      downloads: 0,
      publishedAt: hoursAgo(6),
    },
    {
      id: 'savio-2-8-0-beta-1-beta-universal',
      appId: 'savio',
      version: '2.8.0-beta.1',
      channel: 'beta',
      platform: 'universal',
      mandatory: false,
      releaseNotes: 'SAV.IO 2.8.0-beta.1 : téléchargement automatique des modules manquants et connecteur PDP universel.',
      requiredModules: {
        savio_escpos: '^1.8.0',
        savio_webauthn: '^3.0.0',
        savio_comptabilite: '^1.0.0',
        savio_accounting_other: '^1.0.0',
        savio_sms: '^1.5.3',
      },
      downloads: 0,
      publishedAt: hoursAgo(2),
    },
  ];

  const releases: AppRelease[] = [];
  for (const rel of releasesSpec) {
    const fileName = `${rel.appId}-${rel.version}-${rel.platform}.zip`;
    const zipBuf = await createReleaseZipBuffer({
      appId: rel.appId,
      version: rel.version,
      channel: rel.channel,
      platform: rel.platform,
      releaseNotes: rel.releaseNotes,
      requiredModules: rel.requiredModules,
    });
    const dest = resolveConfinedPath(RELEASES_DIR, fileName);
    fs.writeFileSync(dest, zipBuf);
    releases.push({
      id: rel.id,
      appId: rel.appId,
      version: rel.version,
      channel: rel.channel,
      platform: rel.platform,
      mandatory: rel.mandatory,
      yanked: false,
      releaseNotes: rel.releaseNotes,
      requiredModules: rel.requiredModules,
      fileName,
      sizeBytes: zipBuf.length,
      sha256: sha256Buffer(zipBuf),
      downloads: rel.downloads,
      publishedAt: rel.publishedAt,
    });
  }

  const db: RegistryDatabase = {
    releases,
    modules,
    tokens: [],
    licenses: [],
    events: [],
    connectedInstances: [],
    settings: {
      requireClientToken: false,
    },
  };

  saveRegistry(db);
  return db;
}

export function recordConnectedInstance(
  db: RegistryDatabase,
  info: Omit<ConnectedInstance, 'firstSeenAt' | 'lastSeenAt'>
): ConnectedInstance {
  if (!db.connectedInstances) {
    db.connectedInstances = [];
  }
  const now = new Date().toISOString();
  const idx = db.connectedInstances.findIndex((c) => c.id === info.id);
  if (idx >= 0) {
    const existing = db.connectedInstances[idx];
    const updated: ConnectedInstance = {
      ...info,
      firstSeenAt: existing.firstSeenAt,
      lastSeenAt: now,
    };
    db.connectedInstances.splice(idx, 1);
    db.connectedInstances.unshift(updated);
    return updated;
  }
  const created: ConnectedInstance = {
    ...info,
    firstSeenAt: now,
    lastSeenAt: now,
  };
  db.connectedInstances.unshift(created);
  if (db.connectedInstances.length > 50) {
    db.connectedInstances = db.connectedInstances.slice(0, 50);
  }
  return created;
}

export function resolveModuleDependencies(
  db: RegistryDatabase,
  requested: Record<string, string>,
  installed: Record<string, string>,
  baseUrl: string
): ModuleResolveResponse {
  const queue: Array<{ name: string; range: string; requestedBy: string }> = Object.entries(requested).map(
    ([name, range]) => ({ name, range: range || '*', requestedBy: 'client' })
  );

  const selected = new Map<string, { mod: ModuleRecord; ver: ModuleVersion; requestedBy: Set<string> }>();
  const unresolved: Array<{ name: string; range: string; reason: string }> = [];
  const visitedEdges = new Set<string>();

  while (queue.length > 0) {
    const next = queue.shift()!;
    const edgeKey = `${next.name}@${next.range}<-${next.requestedBy}`;
    if (visitedEdges.has(edgeKey)) {
      continue;
    }
    visitedEdges.add(edgeKey);

    const mod = db.modules.find((m) => m.name === next.name);
    if (!mod || mod.versions.length === 0) {
      unresolved.push({ name: next.name, range: next.range, reason: 'Module introuvable sur le serveur' });
      continue;
    }

    const availableVersions = mod.versions.map((v) => v.version);
    const matchedVersion = semver.maxSatisfying(availableVersions, next.range, { includePrerelease: true });
    if (!matchedVersion) {
      unresolved.push({
        name: next.name,
        range: next.range,
        reason: `Aucune version compatible trouvée pour la contrainte "${next.range}"`,
      });
      continue;
    }

    const existing = selected.get(next.name);
    if (existing) {
      existing.requestedBy.add(next.requestedBy);
      if (semver.satisfies(existing.ver.version, next.range, { includePrerelease: true })) {
        continue;
      }
      if (semver.gt(matchedVersion, existing.ver.version)) {
        const verObj = mod.versions.find((v) => v.version === matchedVersion)!;
        existing.ver = verObj;
      } else {
        continue;
      }
    } else {
      const verObj = mod.versions.find((v) => v.version === matchedVersion)!;
      selected.set(next.name, {
        mod,
        ver: verObj,
        requestedBy: new Set([next.requestedBy]),
      });
    }

    const chosen = selected.get(next.name)!.ver;
    for (const [depName, depRange] of Object.entries(chosen.dependencies)) {
      queue.push({
        name: depName,
        range: depRange,
        requestedBy: `${next.name}@${chosen.version}`,
      });
    }
  }

  const resolved: ResolvedModuleItem[] = [];
  let downloadCount = 0;
  let totalDownloadBytes = 0;

  for (const [name, entry] of selected.entries()) {
    const installedVer = installed[name] && semver.valid(installed[name]) ? installed[name] : null;
    let action: 'download' | 'upgrade' | 'up_to_date' = 'download';
    if (installedVer) {
      if (semver.eq(installedVer, entry.ver.version)) {
        action = 'up_to_date';
      } else if (semver.lt(installedVer, entry.ver.version)) {
        action = 'upgrade';
      } else {
        action = 'up_to_date';
      }
    }

    if (action !== 'up_to_date') {
      downloadCount += 1;
      totalDownloadBytes += entry.ver.sizeBytes;
    }

    resolved.push({
      name,
      version: entry.ver.version,
      action,
      installedVersion: installedVer,
      sha256: entry.ver.sha256,
      sizeBytes: entry.ver.sizeBytes,
      entryPoint: entry.ver.entryPoint,
      dependencies: entry.ver.dependencies,
      downloadUrl: `${baseUrl}/api/modules/${encodeURIComponent(name)}/${encodeURIComponent(entry.ver.version)}/download`,
      requestedBy: Array.from(entry.requestedBy),
    });
  }

  // Sort dependencies first (items with fewer dependencies before dependents)
  resolved.sort((a, b) => Object.keys(a.dependencies).length - Object.keys(b.dependencies).length);

  return {
    resolved,
    downloadCount,
    totalDownloadBytes,
    unresolved,
    resolvedAt: new Date().toISOString(),
  };
}

export function findLatestRelease(
  db: RegistryDatabase,
  appId: string,
  channel: ReleaseChannel,
  platform: TargetPlatform
): AppRelease | null {
  const candidates = db.releases.filter(
    (r) =>
      !r.yanked &&
      r.appId === appId &&
      r.channel === channel &&
      (r.platform === platform || r.platform === 'universal')
  );
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((a, b) => {
    const cmp = semver.rcompare(a.version, b.version);
    if (cmp !== 0) return cmp;
    if (a.platform === platform && b.platform === 'universal') return -1;
    if (b.platform === platform && a.platform === 'universal') return 1;
    return 0;
  });
  return candidates[0];
}

export function createClientTokenRecord(label: string): { rawToken: string; record: ClientApiToken } {
  const rawToken = `mod_live_${crypto.randomBytes(20).toString('hex')}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const record: ClientApiToken = {
    id: crypto.randomUUID(),
    label,
    prefix: rawToken.slice(0, 15) + '…',
    tokenHash,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  };
  return { rawToken, record };
}

export function createModuleLicenseRecord(params: {
  moduleName: string;
  label: string;
  customerEmail?: string;
}): { rawLicenseKey: string; record: ModuleLicenseRecord } {
  const rawLicenseKey = `SAVIO-LIC-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
  const licenseHash = crypto.createHash('sha256').update(rawLicenseKey).digest('hex');
  const record: ModuleLicenseRecord = {
    id: crypto.randomUUID(),
    moduleName: params.moduleName,
    label: params.label,
    prefix: rawLicenseKey.slice(0, 16) + '…',
    licenseHash,
    ...(params.customerEmail ? { customerEmail: params.customerEmail } : {}),
    revoked: false,
    createdAt: new Date().toISOString(),
    lastVerifiedAt: null,
  };
  return { rawLicenseKey, record };
}

export function verifyModuleLicense(
  db: RegistryDatabase,
  moduleName: string,
  candidateKey: string
): ModuleLicenseRecord | null {
  const trimmed = candidateKey.trim();
  if (!trimmed) return null;
  const candidateHash = crypto.createHash('sha256').update(trimmed).digest('hex');
  const candBuf = Buffer.from(candidateHash);
  const licenses = db.licenses ?? [];
  for (const lic of licenses) {
    if (lic.revoked) continue;
    if (lic.moduleName !== '*' && lic.moduleName !== moduleName) continue;
    const storedBuf = Buffer.from(lic.licenseHash);
    if (candBuf.length === storedBuf.length && crypto.timingSafeEqual(candBuf, storedBuf)) {
      lic.lastVerifiedAt = new Date().toISOString();
      return lic;
    }
  }
  return null;
}
