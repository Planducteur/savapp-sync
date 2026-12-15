import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import semver from 'semver';
import {
  appendEvent,
  createClientTokenRecord,
  createModuleLicenseRecord,
  createModuleZipBuffer,
  createReleaseZipBuffer,
  findLatestRelease,
  loadOrSeedRegistry,
  MODULES_DIR,
  normalizeSavioCategory,
  readAuthStore,
  recordConnectedInstance,
  RELEASES_DIR,
  resolveConfinedPath,
  resolveModuleDependencies,
  SAFE_NAME_RE,
  SAFE_RELEASE_ID_RE,
  saveRegistry,
  sha256Buffer,
  verifyEnvPasscode,
  verifyModuleLicense,
  verifyScryptPassword,
  writeAuthStore,
} from './server/store.ts';
import type {
  AppRelease,
  ModuleRecord,
  ModuleVersion,
  RegistryDatabase,
  ReleaseChannel,
  TargetPlatform,
} from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const VALID_CHANNELS = new Set<ReleaseChannel>(['stable', 'beta', 'canary', 'staging']);
const VALID_PLATFORMS = new Set<TargetPlatform>(['universal', 'win32', 'darwin', 'linux']);
const SAFE_GITHUB_SEG_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

function signAdminSession(): string {
  const payload = Buffer.from(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminSession(token: string | undefined): boolean {
  if (!token || !token.includes('.')) {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return false;
  }
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function extractBearer(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
    return apiKeyHeader.trim();
  }
  return undefined;
}

function getBaseUrl(req: Request): string {
  const rawHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || '';
  const isLoopback = /^localhost(?::|$)|^127\.0\.0\.1(?::|$)|^0\.0\.0\.0(?::|$)/i.test(rawHost);
  if (rawHost && !isLoopback) {
    const rawProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const proto = rawProto || (rawHost.includes('.run.app') ? 'https' : req.protocol);
    return `${proto}://${rawHost}`;
  }
  if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol;
  return `${proto}://${rawHost || `localhost:${PORT}`}`;
}

function detectSavioInstanceFromRequest(req: Request): { id: string; name: string } | null {
  const instanceHeader = req.headers['x-savio-instance'];
  const rawInstanceId =
    (typeof req.query.instanceId === 'string' ? req.query.instanceId.trim() : '') ||
    (typeof instanceHeader === 'string' ? instanceHeader.trim() : '');
  if (rawInstanceId && /^[a-zA-Z0-9_.:-]{2,80}$/.test(rawInstanceId)) {
    const qName = typeof req.query.instanceName === 'string' ? req.query.instanceName.trim().slice(0, 80) : '';
    return { id: rawInstanceId, name: qName || rawInstanceId };
  }
  const ua = String(req.headers['user-agent'] || '');
  if (/SAVIO-Enterprise-Sync/i.test(ua)) {
    const originHost = (() => {
      const origin = String(req.headers.origin || req.headers.referer || '');
      try {
        return origin ? new URL(origin).hostname : '';
      } catch {
        return '';
      }
    })();
    const fingerprint = originHost || String(req.ip || 'savio');
    const shortHash = crypto.createHash('sha1').update(fingerprint).digest('hex').slice(0, 8);
    return {
      id: `savapp-${shortHash}`,
      name: originHost ? `SAV.IO (${originHost})` : `SAV.IO Enterprise (${shortHash})`,
    };
  }
  return null;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // Autoriser les connexions cross-origin des instances SAV.IO sur les routes client publiques / API clé
  app.use(
    ['/api/health', '/api/updates', '/api/modules', '/api/savio', '/api/clients', '/api/sdk'],
    (req: Request, res: Response, next: NextFunction): void => {
      if (req.method === 'GET' || req.method === 'POST' || req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-API-Key, X-License-Key, X-SAVIO-Instance, X-SAVIO-Version'
        );
        res.setHeader('Access-Control-Expose-Headers', 'X-Checksum-SHA256, ETag, Content-Disposition');
      }
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
    }
  );

  const db: RegistryDatabase = await loadOrSeedRegistry();

  const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearer(req);
    if (!verifyAdminSession(token)) {
      res.status(401).json({ error: 'Authentification administrateur requise.' });
      return;
    }
    next();
  };

  const requireClientAccessIfEnabled = (req: Request, res: Response, next: NextFunction): void => {
    if (!db.settings.requireClientToken) {
      next();
      return;
    }
    const token = extractBearer(req);
    if (verifyAdminSession(token)) {
      next();
      return;
    }
    if (token) {
      const candidateHash = crypto.createHash('sha256').update(token).digest('hex');
      const matched = db.tokens.find((t) => {
        const a = Buffer.from(t.tokenHash);
        const b = Buffer.from(candidateHash);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      });
      if (matched) {
        matched.lastUsedAt = new Date().toISOString();
        saveRegistry(db);
        next();
        return;
      }
    }
    res.status(401).json({ error: 'Clé API client valide requise (Authorization: Bearer ou X-API-Key).' });
  };

  // --- Health & Auth ---
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'modusync-registry', timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (req, res) => {
    const envPasscodeActive = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const stored = readAuthStore();
    const isClaimed = envPasscodeActive || stored !== null;
    const token = extractBearer(req);
    res.json({
      isClaimed,
      envPasscodeActive,
      authenticated: verifyAdminSession(token),
      requireClientToken: db.settings.requireClientToken,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.status(409).json({ error: 'Le mot de passe administrateur est déjà défini via les secrets serveur.' });
      return;
    }
    if (readAuthStore() !== null) {
      res.status(409).json({ error: 'Le compte administrateur a déjà été initialisé.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8) {
      res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
      return;
    }
    writeAuthStore(password);
    const token = signAdminSession();
    res.status(201).json({ token, authenticated: true });
  });

  app.post('/api/auth/login', (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Mot de passe requis.' });
      return;
    }
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      if (!verifyEnvPasscode(password, envPasscode)) {
        res.status(401).json({ error: 'Mot de passe administrateur invalide.' });
        return;
      }
      res.json({ token: signAdminSession(), authenticated: true });
      return;
    }
    const stored = readAuthStore();
    if (!stored) {
      res.status(412).json({ error: 'Aucun mot de passe administrateur configuré. Initialisez-le d’abord.' });
      return;
    }
    if (!verifyScryptPassword(password, stored)) {
      res.status(401).json({ error: 'Mot de passe administrateur invalide.' });
      return;
    }
    res.json({ token: signAdminSession(), authenticated: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ authenticated: false });
  });

  // --- Overview & Dashboard ---
  app.get('/api/overview', (req, res) => {
    const appIds = Array.from(new Set(db.releases.map((r) => r.appId)));
    const totalReleaseDownloads = db.releases.reduce((acc, r) => acc + r.downloads, 0);
    const totalModuleDownloads = db.modules.reduce((acc, m) => acc + m.totalDownloads, 0);
    const totalVersionsCount = db.modules.reduce((acc, m) => acc + m.versions.length, 0);
    const connectedInstances = db.connectedInstances ?? [];
    res.json({
      serverUrl: getBaseUrl(req),
      stats: {
        appsCount: appIds.length,
        releasesCount: db.releases.length,
        modulesCount: db.modules.length,
        moduleVersionsCount: totalVersionsCount,
        totalDownloads: totalReleaseDownloads + totalModuleDownloads,
        activeTokensCount: db.tokens.length,
        connectedInstancesCount: connectedInstances.length,
      },
      appIds,
      connectedInstances: connectedInstances.slice(0, 20),
      events: db.events.slice(0, 20),
      settings: db.settings,
    });
  });

  // --- Auto-Update Server Routes ---
  app.get('/api/updates', (req, res) => {
    const appId = typeof req.query.appId === 'string' ? req.query.appId.trim() : '';
    const channel = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
    const platform = typeof req.query.platform === 'string' ? req.query.platform.trim() : '';

    const filtered = db.releases.filter((r) => {
      if (appId && r.appId !== appId) return false;
      if (channel && r.channel !== channel) return false;
      if (platform && r.platform !== platform) return false;
      return true;
    });

    filtered.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    res.json({ releases: filtered });
  });

  app.get('/api/updates/check', requireClientAccessIfEnabled, (req, res) => {
    const appId = typeof req.query.appId === 'string' ? req.query.appId.trim() : '';
    const currentVersion = typeof req.query.currentVersion === 'string' ? req.query.currentVersion.trim() : '0.0.0';
    const channelRaw = (typeof req.query.channel === 'string' ? req.query.channel.trim() : 'stable') as ReleaseChannel;
    const platformRaw = (typeof req.query.platform === 'string' ? req.query.platform.trim() : 'universal') as TargetPlatform;

    if (!appId || !SAFE_NAME_RE.test(appId)) {
      res.status(400).json({ error: 'Paramètre appId invalide ou manquant.' });
      return;
    }
    if (!semver.valid(currentVersion)) {
      res.status(400).json({ error: 'Paramètre currentVersion doit être une version SemVer valide (ex: 1.0.0).' });
      return;
    }
    const channel: ReleaseChannel = VALID_CHANNELS.has(channelRaw) ? channelRaw : 'stable';
    const platform: TargetPlatform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : 'universal';

    const latest = findLatestRelease(db, appId, channel, platform);
    const updateAvailable = latest !== null && semver.gt(latest.version, currentVersion);
    const baseUrl = getBaseUrl(req);

    const detectedInst = detectSavioInstanceFromRequest(req);
    if (detectedInst) {
      recordConnectedInstance(db, {
        id: detectedInst.id,
        instanceName: detectedInst.name,
        appId,
        currentVersion,
        channel,
        platform,
        installedModulesCount: 0,
        installedModules: {},
        status: updateAvailable ? 'update_available' : 'up_to_date',
      });
    }

    appendEvent(db, {
      type: 'update_check',
      target: `${appId} (${currentVersion})`,
      detail: updateAvailable
        ? `Mise à jour disponible -> v${latest!.version} (${channel}/${platform})`
        : `À jour sur le canal ${channel}`,
    });
    saveRegistry(db);

    res.json({
      appId,
      currentVersion,
      channel,
      platform,
      updateAvailable,
      latestRelease: latest
        ? {
            ...latest,
            downloadUrl: `${baseUrl}/api/updates/download/${encodeURIComponent(latest.id)}`,
          }
        : null,
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/updates/manifest/:appId/:channel', requireClientAccessIfEnabled, (req, res) => {
    const appId = req.params.appId?.trim() || '';
    const channelRaw = (req.params.channel?.trim() || 'stable') as ReleaseChannel;
    const platformRaw = (typeof req.query.platform === 'string' ? req.query.platform.trim() : 'universal') as TargetPlatform;

    if (!SAFE_NAME_RE.test(appId) || !VALID_CHANNELS.has(channelRaw)) {
      res.status(400).json({ error: 'Identifiant appId ou canal invalide.' });
      return;
    }
    const platform: TargetPlatform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : 'universal';
    const latest = findLatestRelease(db, appId, channelRaw, platform);
    if (!latest) {
      res.status(404).json({ error: 'Aucune version disponible pour ce canal.' });
      return;
    }
    const baseUrl = getBaseUrl(req);
    res.json({
      appId: latest.appId,
      version: latest.version,
      channel: latest.channel,
      platform: latest.platform,
      mandatory: latest.mandatory,
      releaseNotes: latest.releaseNotes,
      requiredModules: latest.requiredModules,
      sha256: latest.sha256,
      sizeBytes: latest.sizeBytes,
      publishedAt: latest.publishedAt,
      downloadUrl: `${baseUrl}/api/updates/download/${encodeURIComponent(latest.id)}`,
    });
  });

  app.get('/api/updates/download/:releaseId', requireClientAccessIfEnabled, (req, res) => {
    const releaseId = req.params.releaseId?.trim() || '';
    if (!SAFE_RELEASE_ID_RE.test(releaseId)) {
      res.status(400).json({ error: 'Identifiant de version invalide.' });
      return;
    }
    const release = db.releases.find((r) => r.id === releaseId);
    if (!release) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }
    if (release.yanked) {
      res.status(410).json({ error: 'Cette version a été retirée (yanked) par l’administrateur.' });
      return;
    }

    let filePath: string;
    try {
      filePath = resolveConfinedPath(RELEASES_DIR, release.fileName);
    } catch {
      res.status(400).json({ error: 'Chemin de fichier invalide.' });
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Fichier binaire introuvable sur le disque.' });
      return;
    }

    release.downloads += 1;
    appendEvent(db, {
      type: 'release_download',
      target: `${release.appId} v${release.version}`,
      detail: `Téléchargement bundle (${release.platform}) · ${(release.sizeBytes / 1024).toFixed(1)} Ko`,
    });
    saveRegistry(db);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${release.fileName}"`);
    res.setHeader('X-Checksum-SHA256', release.sha256);
    res.setHeader('ETag', `"${release.sha256}"`);
    res.sendFile(filePath);
  });

  app.post('/api/updates/publish', requireAdmin, async (req, res) => {
    try {
      const appId = typeof req.body?.appId === 'string' ? req.body.appId.trim().toLowerCase() : '';
      const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
      const channel = (typeof req.body?.channel === 'string' ? req.body.channel.trim() : 'stable') as ReleaseChannel;
      const platform = (typeof req.body?.platform === 'string' ? req.body.platform.trim() : 'universal') as TargetPlatform;
      const mandatory = Boolean(req.body?.mandatory);
      const releaseNotes = typeof req.body?.releaseNotes === 'string' ? req.body.releaseNotes.trim() : '';
      const requiredModulesRaw =
        req.body?.requiredModules && typeof req.body.requiredModules === 'object' ? req.body.requiredModules : {};
      const archiveBase64 = typeof req.body?.archiveBase64 === 'string' ? req.body.archiveBase64.trim() : '';

      if (!SAFE_NAME_RE.test(appId)) {
        res.status(400).json({ error: 'Identifiant appId invalide (lettres minuscules, chiffres, tirets).' });
        return;
      }
      if (!semver.valid(version)) {
        res.status(400).json({ error: 'Version SemVer invalide (ex: 1.4.0).' });
        return;
      }
      if (!VALID_CHANNELS.has(channel) || !VALID_PLATFORMS.has(platform)) {
        res.status(400).json({ error: 'Canal ou plateforme invalide.' });
        return;
      }

      const duplicate = db.releases.find(
        (r) => r.appId === appId && r.version === version && r.channel === channel && r.platform === platform
      );
      if (duplicate) {
        res.status(409).json({ error: 'Cette version existe déjà pour ce canal et cette plateforme.' });
        return;
      }

      const requiredModules: Record<string, string> = {};
      for (const [k, v] of Object.entries(requiredModulesRaw)) {
        if (SAFE_NAME_RE.test(k) && typeof v === 'string' && v.trim()) {
          requiredModules[k] = v.trim();
        }
      }

      const releaseId = `${appId}-${version.replace(/[^a-zA-Z0-9]/g, '-')}-${channel}-${platform}`;
      const fileName = `${appId}-${version}-${platform}.zip`;

      let zipBuf: Buffer;
      if (archiveBase64) {
        const cleaned = archiveBase64.replace(/^data:[^;]+;base64,/, '');
        zipBuf = Buffer.from(cleaned, 'base64');
        if (zipBuf.length === 0) {
          res.status(400).json({ error: 'Archive fournie vide ou invalide.' });
          return;
        }
      } else {
        zipBuf = await createReleaseZipBuffer({
          appId,
          version,
          channel,
          platform,
          releaseNotes: releaseNotes || `Mise à jour ${appId} v${version}`,
          requiredModules,
        });
      }

      const dest = resolveConfinedPath(RELEASES_DIR, fileName);
      fs.writeFileSync(dest, zipBuf);

      const newRelease: AppRelease = {
        id: releaseId,
        appId,
        version,
        channel,
        platform,
        mandatory,
        yanked: false,
        releaseNotes: releaseNotes || `Publication automatique v${version}`,
        requiredModules,
        fileName,
        sizeBytes: zipBuf.length,
        sha256: sha256Buffer(zipBuf),
        downloads: 0,
        publishedAt: new Date().toISOString(),
      };

      db.releases.unshift(newRelease);
      appendEvent(db, {
        type: 'publish_release',
        target: `${appId} v${version}`,
        detail: `Canal ${channel} (${platform}) · ${Object.keys(requiredModules).length} module(s) requis`,
      });
      saveRegistry(db);

      res.status(201).json({ release: newRelease });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur lors de la publication.' });
    }
  });

  app.patch('/api/updates/:releaseId', requireAdmin, (req, res) => {
    const releaseId = req.params.releaseId?.trim() || '';
    if (!SAFE_RELEASE_ID_RE.test(releaseId)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const release = db.releases.find((r) => r.id === releaseId);
    if (!release) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }
    if (typeof req.body?.mandatory === 'boolean') {
      release.mandatory = req.body.mandatory;
    }
    if (typeof req.body?.yanked === 'boolean') {
      release.yanked = req.body.yanked;
    }
    if (typeof req.body?.channel === 'string' && VALID_CHANNELS.has(req.body.channel as ReleaseChannel)) {
      const nextChannel = req.body.channel as ReleaseChannel;
      const conflict = db.releases.find(
        (r) =>
          r.id !== release.id &&
          r.appId === release.appId &&
          r.version === release.version &&
          r.channel === nextChannel &&
          r.platform === release.platform
      );
      if (conflict) {
        res.status(409).json({ error: `Une version ${release.version} existe déjà sur le canal ${nextChannel}.` });
        return;
      }
      const prevChannel = release.channel;
      release.channel = nextChannel;
      if (prevChannel !== nextChannel) {
        appendEvent(db, {
          type: 'publish_release',
          target: `${release.appId} v${release.version}`,
          detail: `Promotion de canal : ${prevChannel} -> ${nextChannel}`,
        });
      }
    }
    saveRegistry(db);
    res.json({ release });
  });

  app.delete('/api/updates/:releaseId', requireAdmin, (req, res) => {
    const releaseId = req.params.releaseId?.trim() || '';
    if (!SAFE_RELEASE_ID_RE.test(releaseId)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const idx = db.releases.findIndex((r) => r.id === releaseId);
    if (idx === -1) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }
    const [removed] = db.releases.splice(idx, 1);
    try {
      const filePath = resolveConfinedPath(RELEASES_DIR, removed.fileName);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore missing file on cleanup
    }
    saveRegistry(db);
    res.json({ deleted: removed.id });
  });

  // --- Module Registry & Auto-Download Routes ---
  app.get('/api/modules', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const modules = db.modules.filter((m) => {
      if (category && category !== 'Tous' && m.category !== category) return false;
      if (query) {
        const hay = `${m.name} ${m.displayName} ${m.category} ${m.versions[0]?.description || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    res.json({ modules });
  });

  app.get('/api/modules/:name', (req, res) => {
    const name = req.params.name?.trim() || '';
    if (!SAFE_NAME_RE.test(name)) {
      res.status(400).json({ error: 'Nom de module invalide.' });
      return;
    }
    const mod = db.modules.find((m) => m.name === name);
    if (!mod) {
      res.status(404).json({ error: 'Module introuvable.' });
      return;
    }
    res.json({ module: mod });
  });

  app.get('/api/modules/:name/:version/download', requireClientAccessIfEnabled, (req, res) => {
    const name = req.params.name?.trim() || '';
    const version = req.params.version?.trim() || '';
    if (!SAFE_NAME_RE.test(name)) {
      res.status(400).json({ error: 'Nom de module invalide.' });
      return;
    }
    const mod = db.modules.find((m) => m.name === name);
    if (!mod) {
      res.status(404).json({ error: 'Module introuvable.' });
      return;
    }
    const targetVersion = version === 'latest' ? mod.latestVersion : version;
    const verObj = mod.versions.find((v) => v.version === targetVersion);
    if (!verObj) {
      res.status(404).json({ error: `Version ${targetVersion} introuvable pour le module ${name}.` });
      return;
    }

    const isPaidModule = Boolean(
      mod.isPaid || verObj.isPaid || (mod.priceCents ?? 0) > 0 || (verObj.priceCents ?? 0) > 0
    );
    if (isPaidModule && !verifyAdminSession(extractBearer(req))) {
      const licHeader = req.headers['x-license-key'];
      const candidateLic =
        (typeof req.query.licenseKey === 'string' ? req.query.licenseKey.trim() : '') ||
        (typeof licHeader === 'string' ? licHeader.trim() : '');
      const verified = verifyModuleLicense(db, mod.name, candidateLic);
      if (!verified) {
        res.status(402).json({
          error: `Licence valide requise pour télécharger le module payant ${mod.name}.`,
        });
        return;
      }
    }

    let filePath: string;
    try {
      filePath = resolveConfinedPath(MODULES_DIR, verObj.fileName);
    } catch {
      res.status(400).json({ error: 'Chemin de fichier invalide.' });
      return;
    }
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Archive du module introuvable sur le disque.' });
      return;
    }

    verObj.downloads += 1;
    mod.totalDownloads += 1;
    appendEvent(db, {
      type: 'module_download',
      target: `${mod.name}@${verObj.version}`,
      detail: `Téléchargement module · ${(verObj.sizeBytes / 1024).toFixed(1)} Ko`,
    });
    saveRegistry(db);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${verObj.fileName}"`);
    res.setHeader('X-Checksum-SHA256', verObj.sha256);
    res.setHeader('ETag', `"${verObj.sha256}"`);
    res.sendFile(filePath);
  });

  app.post('/api/modules/resolve', requireClientAccessIfEnabled, (req, res) => {
    const requestedRaw = req.body?.modules;
    const installedRaw = req.body?.installed && typeof req.body.installed === 'object' ? req.body.installed : {};

    const requested: Record<string, string> = {};
    if (Array.isArray(requestedRaw)) {
      for (const item of requestedRaw) {
        if (typeof item === 'string' && item.trim()) {
          const atIdx = item.lastIndexOf('@');
          if (atIdx > 0) {
            const name = item.slice(0, atIdx).trim();
            const range = item.slice(atIdx + 1).trim();
            if (SAFE_NAME_RE.test(name)) {
              requested[name] = range || '*';
            }
          } else if (SAFE_NAME_RE.test(item.trim())) {
            requested[item.trim()] = '*';
          }
        }
      }
    } else if (requestedRaw && typeof requestedRaw === 'object') {
      for (const [k, v] of Object.entries(requestedRaw)) {
        if (SAFE_NAME_RE.test(k) && typeof v === 'string') {
          requested[k] = v.trim() || '*';
        }
      }
    }

    const installed: Record<string, string> = {};
    for (const [k, v] of Object.entries(installedRaw)) {
      if (SAFE_NAME_RE.test(k) && typeof v === 'string') {
        installed[k] = v.trim();
      }
    }

    const resolution = resolveModuleDependencies(db, requested, installed, getBaseUrl(req));
    const detectedInst = detectSavioInstanceFromRequest(req);
    if (detectedInst) {
      recordConnectedInstance(db, {
        id: detectedInst.id,
        instanceName: detectedInst.name,
        appId: 'savio',
        currentVersion: '2.7.0',
        channel: 'stable',
        platform: 'universal',
        installedModulesCount: Object.keys(installed).length,
        installedModules: installed,
        status: resolution.downloadCount > 0 ? 'modules_pending' : 'up_to_date',
      });
    }
    appendEvent(db, {
      type: 'module_resolve',
      target: `${Object.keys(requested).length} module(s) demandé(s)`,
      detail: `${resolution.resolved.length} résolu(s), ${resolution.downloadCount} à télécharger`,
    });
    saveRegistry(db);

    res.json(resolution);
  });

  app.post('/api/modules/verify-license', requireClientAccessIfEnabled, (req, res) => {
    const rawName = typeof req.body?.moduleName === 'string'
      ? req.body.moduleName.trim().toLowerCase()
      : typeof req.body?.name === 'string'
      ? req.body.name.trim().toLowerCase()
      : '';
    const licHeader = req.headers['x-license-key'];
    const rawKey =
      (typeof req.body?.licenseKey === 'string' ? req.body.licenseKey.trim() : '') ||
      (typeof licHeader === 'string' ? licHeader.trim() : '');

    if (!rawName || !SAFE_NAME_RE.test(rawName)) {
      res.status(400).json({ error: 'Nom de module invalide.' });
      return;
    }
    if (!rawKey) {
      res.status(400).json({ error: 'Clé de licence manquante.' });
      return;
    }
    const matched = verifyModuleLicense(db, rawName, rawKey);
    if (!matched) {
      res.status(403).json({ valid: false, error: 'Clé de licence invalide, expirée ou révoquée.' });
      return;
    }
    saveRegistry(db);
    res.json({
      valid: true,
      unlocked: true,
      moduleName: rawName,
      label: matched.label,
      verifiedAt: matched.lastVerifiedAt,
    });
  });

  app.post('/api/modules/checkout', requireClientAccessIfEnabled, (req, res) => {
    const rawName = typeof req.body?.name === 'string'
      ? req.body.name.trim().toLowerCase()
      : typeof req.body?.moduleName === 'string'
      ? req.body.moduleName.trim().toLowerCase()
      : '';
    if (!rawName || !SAFE_NAME_RE.test(rawName)) {
      res.status(400).json({ error: 'Nom de module invalide.' });
      return;
    }
    const mod = db.modules.find((m) => m.name === rawName);
    if (!mod) {
      res.status(404).json({ error: 'Module introuvable.' });
      return;
    }
    const priceCents = Number(mod.priceCents || 0);
    const currency = String(mod.currency || 'EUR').toUpperCase();
    const isPaid = Boolean(mod.isPaid || priceCents > 0);
    if (!isPaid) {
      res.json({
        unlocked: true,
        priceCents: 0,
        currency,
        message: 'Ce module est gratuit et ne nécessite pas de clé de licence.',
      });
      return;
    }
    if (mod.checkoutUrl && /^https:\/\//i.test(mod.checkoutUrl)) {
      res.json({
        checkoutUrl: mod.checkoutUrl,
        priceCents,
        currency,
        message: 'Lien de paiement prêt.',
      });
      return;
    }
    res.status(402).json({
      error: 'Module payant : générez une clé de licence depuis ModuSync (Intégration & clés) ou configurez une URL de paiement.',
      priceCents,
      currency,
    });
  });

  app.post('/api/modules/publish', requireAdmin, async (req, res) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().toLowerCase() : '';
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : name;
      const category = normalizeSavioCategory(
        typeof req.body?.category === 'string' ? req.body.category.trim() : 'custom'
      );
      const author = typeof req.body?.author === 'string' ? req.body.author.trim() : 'Équipe Dev';
      const version = typeof req.body?.version === 'string' ? req.body.version.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const entryPoint = typeof req.body?.entryPoint === 'string' && req.body.entryPoint.trim() ? req.body.entryPoint.trim() : `${name}.js`;
      const minAppVersion = typeof req.body?.minAppVersion === 'string' && semver.valid(req.body.minAppVersion.trim())
        ? req.body.minAppVersion.trim()
        : '2.7.0';
      const depsRaw = req.body?.dependencies && typeof req.body.dependencies === 'object' ? req.body.dependencies : {};
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      const archiveBase64 = typeof req.body?.archiveBase64 === 'string' ? req.body.archiveBase64.trim() : '';
      const rawPriceEur = typeof req.body?.price === 'number' ? req.body.price : Number(req.body?.price || 0);
      const rawPriceCents =
        typeof req.body?.priceCents === 'number' && req.body.priceCents >= 0
          ? Math.round(req.body.priceCents)
          : Number.isFinite(rawPriceEur) && rawPriceEur > 0
          ? Math.round(rawPriceEur * 100)
          : 0;
      const isPaid = Boolean(req.body?.isPaid || rawPriceCents > 0);
      const currency =
        typeof req.body?.currency === 'string' && req.body.currency.trim()
          ? req.body.currency.trim().toUpperCase().slice(0, 6)
          : 'EUR';
      const checkoutUrl =
        typeof req.body?.checkoutUrl === 'string' && /^https:\/\//i.test(req.body.checkoutUrl.trim())
          ? req.body.checkoutUrl.trim()
          : undefined;

      if (!SAFE_NAME_RE.test(name)) {
        res.status(400).json({ error: 'Nom de module invalide (minuscules, chiffres, tirets).' });
        return;
      }
      if (!semver.valid(version)) {
        res.status(400).json({ error: 'Version SemVer invalide (ex: 1.0.0).' });
        return;
      }

      const dependencies: Record<string, string> = {};
      for (const [depName, depRange] of Object.entries(depsRaw)) {
        if (SAFE_NAME_RE.test(depName) && depName !== name && typeof depRange === 'string' && depRange.trim()) {
          dependencies[depName] = depRange.trim();
        }
      }

      const existingMod = db.modules.find((m) => m.name === name);
      if (existingMod && existingMod.versions.some((v) => v.version === version)) {
        res.status(409).json({ error: `La version ${version} du module ${name} existe déjà.` });
        return;
      }

      const fileName = `${name}-${version}.zip`;
      let zipBuf: Buffer;
      if (archiveBase64) {
        const cleaned = archiveBase64.replace(/^data:[^;]+;base64,/, '');
        zipBuf = Buffer.from(cleaned, 'base64');
        if (zipBuf.length === 0) {
          res.status(400).json({ error: 'Archive fournie vide ou invalide.' });
          return;
        }
      } else {
        const files: Record<string, string> = code.trim()
          ? {
              [entryPoint]: code,
              'README.md': `# Module SAV.IO : ${displayName} (${version})\n\n${description}\n`,
            }
          : {};
        zipBuf = await createModuleZipBuffer({
          name,
          displayName,
          category,
          author,
          version,
          description: description || `Module ${displayName}`,
          entryPoint,
          dependencies,
          minAppVersion,
          files: Object.keys(files).length > 0 ? files : undefined,
        });
      }

      const dest = resolveConfinedPath(MODULES_DIR, fileName);
      fs.writeFileSync(dest, zipBuf);

      const newVer: ModuleVersion = {
        version,
        description: description || `Module ${displayName} v${version}`,
        entryPoint,
        dependencies,
        minAppVersion,
        fileName,
        sizeBytes: zipBuf.length,
        sha256: sha256Buffer(zipBuf),
        downloads: 0,
        publishedAt: new Date().toISOString(),
        isPaid,
        priceCents: rawPriceCents,
        price: rawPriceCents / 100,
        currency,
        ...(checkoutUrl ? { checkoutUrl } : {}),
      };

      let targetMod: ModuleRecord;
      if (existingMod) {
        existingMod.versions.push(newVer);
        existingMod.versions.sort((a, b) => semver.rcompare(a.version, b.version));
        existingMod.latestVersion = existingMod.versions[0].version;
        existingMod.updatedAt = newVer.publishedAt;
        if (displayName) existingMod.displayName = displayName;
        if (category) existingMod.category = category;
        if (req.body?.isPaid !== undefined || rawPriceCents > 0) {
          existingMod.isPaid = isPaid;
          existingMod.priceCents = rawPriceCents;
          existingMod.price = rawPriceCents / 100;
          existingMod.currency = currency;
        }
        if (checkoutUrl) existingMod.checkoutUrl = checkoutUrl;
        targetMod = existingMod;
      } else {
        targetMod = {
          id: `mod_${name.replace(/^savio_/, '')}`,
          name,
          displayName: displayName || name,
          category: category || 'custom',
          author: author || 'Équipe Dev',
          isCore: false,
          isPaid,
          priceCents: rawPriceCents,
          price: rawPriceCents / 100,
          currency,
          ...(checkoutUrl ? { checkoutUrl } : {}),
          latestVersion: version,
          versions: [newVer],
          totalDownloads: 0,
          updatedAt: newVer.publishedAt,
        };
        db.modules.unshift(targetMod);
      }

      appendEvent(db, {
        type: 'publish_module',
        target: `${name}@${version}`,
        detail: `${Object.keys(dependencies).length} dépendance(s) · ${(zipBuf.length / 1024).toFixed(1)} Ko`,
      });
      saveRegistry(db);

      res.status(201).json({ module: targetMod, publishedVersion: newVer });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur lors de la publication du module.' });
    }
  });

  app.delete('/api/modules/:name/:version', requireAdmin, (req, res) => {
    const name = req.params.name?.trim() || '';
    const version = req.params.version?.trim() || '';
    if (!SAFE_NAME_RE.test(name)) {
      res.status(400).json({ error: 'Nom de module invalide.' });
      return;
    }
    const modIdx = db.modules.findIndex((m) => m.name === name);
    if (modIdx === -1) {
      res.status(404).json({ error: 'Module introuvable.' });
      return;
    }
    const mod = db.modules[modIdx];
    const verIdx = mod.versions.findIndex((v) => v.version === version);
    if (verIdx === -1) {
      res.status(404).json({ error: 'Version introuvable.' });
      return;
    }
    const [removedVer] = mod.versions.splice(verIdx, 1);
    try {
      const filePath = resolveConfinedPath(MODULES_DIR, removedVer.fileName);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore cleanup errors
    }

    if (mod.versions.length === 0) {
      db.modules.splice(modIdx, 1);
    } else {
      mod.versions.sort((a, b) => semver.rcompare(a.version, b.version));
      mod.latestVersion = mod.versions[0].version;
    }
    saveRegistry(db);
    res.json({ deleted: `${name}@${version}` });
  });

  // --- Client API Tokens & Settings ---
  app.get('/api/tokens', requireAdmin, (_req, res) => {
    const safeTokens = db.tokens.map((t) => ({
      id: t.id,
      label: t.label,
      prefix: t.prefix,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
    }));
    res.json({ tokens: safeTokens, settings: db.settings });
  });

  app.post('/api/tokens', requireAdmin, (req, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    if (!label || label.length > 60) {
      res.status(400).json({ error: 'Libellé de clé requis (1 à 60 caractères).' });
      return;
    }
    const { rawToken, record } = createClientTokenRecord(label);
    db.tokens.unshift(record);
    saveRegistry(db);
    res.status(201).json({
      rawToken,
      token: {
        id: record.id,
        label: record.label,
        prefix: record.prefix,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
      },
    });
  });

  app.delete('/api/tokens/:id', requireAdmin, (req, res) => {
    const id = req.params.id?.trim() || '';
    const idx = db.tokens.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Clé introuvable.' });
      return;
    }
    db.tokens.splice(idx, 1);
    saveRegistry(db);
    res.json({ deleted: id });
  });

  app.patch('/api/settings', requireAdmin, (req, res) => {
    if (typeof req.body?.requireClientToken === 'boolean') {
      db.settings.requireClientToken = req.body.requireClientToken;
      saveRegistry(db);
    }
    res.json({ settings: db.settings });
  });

  // --- Paid Module Licenses Management (Admin) ---
  app.get('/api/licenses', requireAdmin, (_req, res) => {
    const safeLicenses = (db.licenses ?? []).map((l) => ({
      id: l.id,
      moduleName: l.moduleName,
      label: l.label,
      prefix: l.prefix,
      customerEmail: l.customerEmail,
      revoked: l.revoked,
      createdAt: l.createdAt,
      lastVerifiedAt: l.lastVerifiedAt,
    }));
    res.json({ licenses: safeLicenses });
  });

  app.post('/api/licenses', requireAdmin, (req, res) => {
    const moduleName = typeof req.body?.moduleName === 'string' ? req.body.moduleName.trim().toLowerCase() : '';
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
    const customerEmail = typeof req.body?.customerEmail === 'string' ? req.body.customerEmail.trim() : '';

    if (moduleName !== '*' && !SAFE_NAME_RE.test(moduleName)) {
      res.status(400).json({ error: 'Nom de module invalide (ou * pour licence globale).' });
      return;
    }
    if (!label || label.length > 80) {
      res.status(400).json({ error: 'Libellé client requis (1 à 80 caractères).' });
      return;
    }
    if (!db.licenses) db.licenses = [];
    const { rawLicenseKey, record } = createModuleLicenseRecord({
      moduleName,
      label,
      customerEmail: customerEmail || undefined,
    });
    db.licenses.unshift(record);
    saveRegistry(db);
    res.status(201).json({
      rawLicenseKey,
      license: {
        id: record.id,
        moduleName: record.moduleName,
        label: record.label,
        prefix: record.prefix,
        customerEmail: record.customerEmail,
        revoked: record.revoked,
        createdAt: record.createdAt,
        lastVerifiedAt: record.lastVerifiedAt,
      },
    });
  });

  app.delete('/api/licenses/:id', requireAdmin, (req, res) => {
    const id = req.params.id?.trim() || '';
    const licenses = db.licenses ?? [];
    const idx = licenses.findIndex((l) => l.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Licence introuvable.' });
      return;
    }
    licenses.splice(idx, 1);
    db.licenses = licenses;
    saveRegistry(db);
    res.json({ deleted: id });
  });

  // --- Inspect ZIP Package Contents (for Test Window) ---
  app.get('/api/inspect/zip', async (req, res) => {
    try {
      const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
      let filePath = '';
      let fileName = '';
      let sha256 = '';

      if (type === 'release') {
        const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
        if (!SAFE_RELEASE_ID_RE.test(id)) {
          res.status(400).json({ error: 'Identifiant de version invalide.' });
          return;
        }
        const rel = db.releases.find((r) => r.id === id);
        if (!rel) {
          res.status(404).json({ error: 'Version introuvable.' });
          return;
        }
        filePath = resolveConfinedPath(RELEASES_DIR, rel.fileName);
        fileName = rel.fileName;
        sha256 = rel.sha256;
      } else if (type === 'module') {
        const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
        const version = typeof req.query.version === 'string' ? req.query.version.trim() : '';
        if (!SAFE_NAME_RE.test(name)) {
          res.status(400).json({ error: 'Nom de module invalide.' });
          return;
        }
        const mod = db.modules.find((m) => m.name === name);
        const verObj = mod?.versions.find((v) => v.version === (version || mod.latestVersion));
        if (!mod || !verObj) {
          res.status(404).json({ error: 'Version de module introuvable.' });
          return;
        }
        filePath = resolveConfinedPath(MODULES_DIR, verObj.fileName);
        fileName = verObj.fileName;
        sha256 = verObj.sha256;
      } else {
        res.status(400).json({ error: 'Paramètre type doit valoir release ou module.' });
        return;
      }

      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Archive introuvable sur le disque.' });
        return;
      }

      const buf = fs.readFileSync(filePath);
      const zip = await JSZip.loadAsync(buf);
      const textExtRe = /\.(json|js|mjs|ts|md|txt|yml|yaml|xml|css|html|php)$/i;
      const entries: Array<{ path: string; sizeBytes: number; isText: boolean; content: string }> = [];

      for (const [entryName, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const isText = textExtRe.test(entryName);
        const rawBytes = await entry.async('nodebuffer');
        let content = '';
        if (isText) {
          content = rawBytes.subarray(0, 32 * 1024).toString('utf8');
        } else {
          content = `[Contenu binaire · ${rawBytes.length} octets]`;
        }
        entries.push({
          path: entryName,
          sizeBytes: rawBytes.length,
          isText,
          content,
        });
      }

      entries.sort((a, b) => a.path.localeCompare(b.path));
      res.json({
        fileName,
        sizeBytes: buf.length,
        sha256,
        entries,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Impossible d’inspecter le ZIP.' });
    }
  });

  // --- Sync / Import Releases & Modules directly from GitHub (allowlisted github.com / raw.githubusercontent.com) ---
  app.post('/api/sync/github', requireAdmin, async (req, res) => {
    try {
      const owner = typeof req.body?.owner === 'string' && req.body.owner.trim() ? req.body.owner.trim() : 'Planducteur';
      const repo = typeof req.body?.repo === 'string' && req.body.repo.trim() ? req.body.repo.trim() : 'savapp';
      const ref = typeof req.body?.ref === 'string' && req.body.ref.trim() ? req.body.ref.trim() : 'main';
      const channelRaw = (typeof req.body?.channel === 'string' ? req.body.channel.trim() : 'staging') as ReleaseChannel;
      const channel: ReleaseChannel = VALID_CHANNELS.has(channelRaw) ? channelRaw : 'staging';

      if (!SAFE_GITHUB_SEG_RE.test(owner) || !SAFE_GITHUB_SEG_RE.test(repo) || !SAFE_GITHUB_SEG_RE.test(ref)) {
        res.status(400).json({ error: 'Nom de dépôt, propriétaire ou branche GitHub invalide.' });
        return;
      }

      const ghHeaders = { 'User-Agent': 'ModuSync-GitHub-Importer' };
      const manifestUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo
      )}/${encodeURIComponent(ref)}/install/savio-manifest.json`;

      const manifestRes = await fetch(manifestUrl, { headers: ghHeaders });
      if (!manifestRes.ok) {
        res.status(404).json({
          error: `Fichier install/savio-manifest.json introuvable sur ${owner}/${repo}@${ref} (HTTP ${manifestRes.status}).`,
        });
        return;
      }
      const appManifest = (await manifestRes.json()) as {
        version?: string;
        description?: string;
        coreModules?: string[];
      };
      const detectedVersion = semver.valid(appManifest.version || '') ? String(appManifest.version) : '2.7.0';

      const modulesListUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo
      )}/contents/modules?ref=${encodeURIComponent(ref)}`;
      const modulesDirRes = await fetch(modulesListUrl, { headers: ghHeaders });
      if (!modulesDirRes.ok) {
        res.status(404).json({ error: `Dossier /modules introuvable sur ${owner}/${repo}@${ref}.` });
        return;
      }
      const dirEntries = (await modulesDirRes.json()) as Array<{ name: string; type: string }>;

      const importedModules: string[] = [];
      const skippedModules: string[] = [];
      const requiredModulesForRelease: Record<string, string> = {};

      for (const dirEntry of dirEntries) {
        if (dirEntry.type !== 'dir' || !SAFE_NAME_RE.test(dirEntry.name)) continue;
        const techName = dirEntry.name;

        const modFilesRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
            repo
          )}/contents/modules/${encodeURIComponent(techName)}?ref=${encodeURIComponent(ref)}`,
          { headers: ghHeaders }
        );
        if (!modFilesRes.ok) continue;
        const modFilesList = (await modFilesRes.json()) as Array<{ name: string; type: string; download_url?: string }>;

        const manifestMeta = modFilesList.find((f) => f.name === 'manifest.json' && f.download_url);
        if (!manifestMeta?.download_url) continue;

        const rawModManifest = await (
          await fetch(`https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(
            repo
          )}/${encodeURIComponent(ref)}/modules/${encodeURIComponent(techName)}/manifest.json`, { headers: ghHeaders })
        ).json() as {
          id?: string;
          name?: string;
          version?: string;
          description?: string;
          author?: string;
          category?: string;
          isCore?: boolean;
          hooks?: string[];
          config?: Record<string, unknown>;
        };

        const modVersion = semver.valid(rawModManifest.version || '') ? String(rawModManifest.version) : '1.0.0';
        requiredModulesForRelease[techName] = `^${modVersion}`;

        const existingMod = db.modules.find((m) => m.name === techName);
        if (existingMod && existingMod.versions.some((v) => v.version === modVersion)) {
          skippedModules.push(`${techName}@${modVersion}`);
          continue;
        }

        const filesContent: Record<string, string> = {};
        for (const f of modFilesList) {
          if (f.type !== 'file' || f.name === 'manifest.json' || f.name === 'hooks.json') continue;
          const fileUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(
            repo
          )}/${encodeURIComponent(ref)}/modules/${encodeURIComponent(techName)}/${encodeURIComponent(f.name)}`;
          const fRes = await fetch(fileUrl, { headers: ghHeaders });
          if (fRes.ok) {
            filesContent[f.name] = await fRes.text();
          }
        }

        const entryPoint = Object.keys(filesContent).find((k) => k.endsWith('.js')) || `${techName}.js`;
        const fileName = `${techName}-${modVersion}.zip`;
        const normalizedModCat = normalizeSavioCategory(rawModManifest.category);
        const zipBuf = await createModuleZipBuffer({
          id: rawModManifest.id,
          name: techName,
          displayName: rawModManifest.name || techName,
          category: normalizedModCat,
          author: rawModManifest.author || owner,
          isCore: Boolean(rawModManifest.isCore),
          hooks: Array.isArray(rawModManifest.hooks) ? rawModManifest.hooks : [],
          config: rawModManifest.config || {},
          version: modVersion,
          description: rawModManifest.description || `Importé depuis ${owner}/${repo}`,
          entryPoint,
          dependencies: {},
          minAppVersion: detectedVersion,
          files: Object.keys(filesContent).length > 0 ? filesContent : undefined,
        });

        fs.writeFileSync(resolveConfinedPath(MODULES_DIR, fileName), zipBuf);
        const newVer: ModuleVersion = {
          version: modVersion,
          description: rawModManifest.description || `Importé depuis ${owner}/${repo}`,
          entryPoint,
          dependencies: {},
          minAppVersion: detectedVersion,
          fileName,
          sizeBytes: zipBuf.length,
          sha256: sha256Buffer(zipBuf),
          downloads: 0,
          publishedAt: new Date().toISOString(),
        };

        if (existingMod) {
          existingMod.versions.push(newVer);
          existingMod.versions.sort((a, b) => semver.rcompare(a.version, b.version));
          existingMod.latestVersion = existingMod.versions[0].version;
          existingMod.updatedAt = newVer.publishedAt;
        } else {
          db.modules.unshift({
            name: techName,
            displayName: rawModManifest.name || techName,
            category: normalizedModCat,
            author: rawModManifest.author || owner,
            latestVersion: modVersion,
            versions: [newVer],
            totalDownloads: 0,
            updatedAt: newVer.publishedAt,
          });
        }
        importedModules.push(`${techName}@${modVersion}`);
      }

      let importedRelease: string | null = null;
      const existingRelease = db.releases.find(
        (r) => r.appId === 'savio' && r.version === detectedVersion && r.channel === channel && r.platform === 'universal'
      );
      if (!existingRelease) {
        const releaseId = `savio-${detectedVersion.replace(/[^a-zA-Z0-9]/g, '-')}-${channel}-universal`;
        const fileName = `savio-${detectedVersion}-universal.zip`;
        const releaseNotes =
          appManifest.description || `Synchronisé depuis GitHub ${owner}/${repo} (branche ${ref}).`;
        const zipBuf = await createReleaseZipBuffer({
          appId: 'savio',
          version: detectedVersion,
          channel,
          platform: 'universal',
          releaseNotes,
          requiredModules: requiredModulesForRelease,
        });
        fs.writeFileSync(resolveConfinedPath(RELEASES_DIR, fileName), zipBuf);
        db.releases.unshift({
          id: releaseId,
          appId: 'savio',
          version: detectedVersion,
          channel,
          platform: 'universal',
          mandatory: false,
          yanked: false,
          releaseNotes,
          requiredModules: requiredModulesForRelease,
          fileName,
          sizeBytes: zipBuf.length,
          sha256: sha256Buffer(zipBuf),
          downloads: 0,
          publishedAt: new Date().toISOString(),
        });
        importedRelease = `savio v${detectedVersion} (${channel})`;
      }

      appendEvent(db, {
        type: 'publish_release',
        target: `GitHub ${owner}/${repo}@${ref}`,
        detail: `${importedModules.length} module(s) importé(s), ${skippedModules.length} déjà présent(s)${
          importedRelease ? ` · Release ${importedRelease}` : ''
        }`,
      });
      saveRegistry(db);

      res.json({
        repo: `${owner}/${repo}`,
        ref,
        channel,
        detectedAppVersion: detectedVersion,
        importedModules,
        skippedModules,
        importedRelease,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur de synchronisation GitHub.' });
    }
  });

  // --- SAV.IO Automatic Discovery & 1-Call Auto-Connect Handshake ---
  app.get('/api/savio/bootstrap-info', (req, res) => {
    const baseUrl = getBaseUrl(req);
    const latestStable = findLatestRelease(db, 'savio', 'stable', 'universal');
    res.json({
      service: 'modusync-registry',
      appId: 'savio',
      serverUrl: baseUrl,
      requireClientToken: db.settings.requireClientToken,
      latestStableVersion: latestStable?.version || null,
      modulesAvailable: db.modules.length,
      endpoints: {
        connect: `${baseUrl}/api/savio/connect`,
        checkUpdate: `${baseUrl}/api/updates/check`,
        resolveModules: `${baseUrl}/api/modules/resolve`,
        updaterSdk: `${baseUrl}/api/sdk/savio-updater.mjs`,
      },
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/savio/instances', (_req, res) => {
    res.json({ instances: db.connectedInstances ?? [] });
  });

  const handleSavioAutoConnect = (req: Request, res: Response): void => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const headerInst = typeof req.headers['x-savio-instance'] === 'string' ? req.headers['x-savio-instance'].trim() : '';
    const headerVer = typeof req.headers['x-savio-version'] === 'string' ? req.headers['x-savio-version'].trim() : '';

    const appIdRaw = typeof body.appId === 'string' && body.appId.trim() ? body.appId.trim() : 'savio';
    const appId = SAFE_NAME_RE.test(appIdRaw) ? appIdRaw : 'savio';

    const currentVersionRaw =
      (typeof body.currentVersion === 'string' && body.currentVersion.trim()) || headerVer || '2.7.0';
    if (!semver.valid(currentVersionRaw)) {
      res.status(400).json({ error: 'currentVersion doit être une version SemVer valide (ex: 2.7.0).' });
      return;
    }

    const channelRaw = (typeof body.channel === 'string' ? body.channel.trim() : 'stable') as ReleaseChannel;
    const channel: ReleaseChannel = VALID_CHANNELS.has(channelRaw) ? channelRaw : 'stable';

    const platformRaw = (typeof body.platform === 'string' ? body.platform.trim() : 'universal') as TargetPlatform;
    const platform: TargetPlatform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : 'universal';

    const rawId =
      (typeof body.instanceId === 'string' && body.instanceId.trim()) ||
      headerInst ||
      `savio-${crypto.createHash('sha1').update(String(req.ip || 'client')).digest('hex').slice(0, 8)}`;
    const instanceId = rawId.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 80);

    const instanceName =
      typeof body.instanceName === 'string' && body.instanceName.trim()
        ? body.instanceName.trim().slice(0, 80)
        : instanceId;

    const installedRaw =
      body.installedModules && typeof body.installedModules === 'object' ? body.installedModules : {};
    const installedModules: Record<string, string> = {};
    for (const [k, v] of Object.entries(installedRaw)) {
      if (SAFE_NAME_RE.test(k) && typeof v === 'string' && v.trim()) {
        installedModules[k] = v.trim();
      }
    }

    const latest = findLatestRelease(db, appId, channel, platform);
    const updateAvailable = latest !== null && semver.gt(latest.version, currentVersionRaw);
    const baseUrl = getBaseUrl(req);

    const requestedRaw =
      body.requestedModules && typeof body.requestedModules === 'object' ? body.requestedModules : {};
    const requestedModules: Record<string, string> = {
      ...(latest?.requiredModules || {}),
    };
    for (const [k, v] of Object.entries(requestedRaw)) {
      if (SAFE_NAME_RE.test(k) && typeof v === 'string' && v.trim()) {
        requestedModules[k] = v.trim();
      }
    }

    const modulesPlan = resolveModuleDependencies(db, requestedModules, installedModules, baseUrl);
    const status: 'up_to_date' | 'update_available' | 'modules_pending' = updateAvailable
      ? 'update_available'
      : modulesPlan.downloadCount > 0
      ? 'modules_pending'
      : 'up_to_date';

    const instanceRecord = recordConnectedInstance(db, {
      id: instanceId,
      instanceName,
      appId,
      currentVersion: currentVersionRaw,
      channel,
      platform,
      installedModulesCount: Object.keys(installedModules).length,
      installedModules,
      status,
    });

    appendEvent(db, {
      type: 'client_connect',
      target: `${instanceName} (${appId} v${currentVersionRaw})`,
      detail: updateAvailable
        ? `Connexion auto · MAJ v${latest!.version} disponible · ${modulesPlan.downloadCount} module(s) à synchroniser`
        : `Connexion auto · À jour (${channel}) · ${modulesPlan.downloadCount} module(s) à télécharger`,
    });
    saveRegistry(db);

    res.json({
      connected: true,
      serverUrl: baseUrl,
      instance: instanceRecord,
      appId,
      currentVersion: currentVersionRaw,
      channel,
      platform,
      updateAvailable,
      latestRelease: latest
        ? {
            ...latest,
            downloadUrl: `${baseUrl}/api/updates/download/${encodeURIComponent(latest.id)}`,
          }
        : null,
      modulesPlan: {
        ...modulesPlan,
        resolved: modulesPlan.resolved.map((item) => ({
          ...item,
          installPath: `/modules/${item.name}`,
        })),
      },
      connectedAt: instanceRecord.lastSeenAt,
    });
  };

  app.post('/api/savio/connect', requireClientAccessIfEnabled, handleSavioAutoConnect);
  app.post('/api/clients/connect', requireClientAccessIfEnabled, handleSavioAutoConnect);

  app.get('/api/sdk/savio-updater.mjs', (req, res) => {
    const serverUrl = getBaseUrl(req);
    const script = `// Client de connexion automatique, auto-mise à jour et synchronisation de modules pour SAV.IO (Planducteur/savapp)
// Utilise adm-zip (déjà installé dans savapp) et respecte l'arborescence /modules/ et /var/unpack/.
import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

async function readLocalSavioState(rootDir) {
  let currentVersion = '2.7.0';
  let coreModules = [];
  let instanceName = process.env.SAVIO_INSTANCE_NAME || os.hostname();
  try {
    const manifestPath = path.join(rootDir, 'install', 'savio-manifest.json');
    const raw = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (raw.version) currentVersion = raw.version;
    if (raw.name) instanceName = process.env.SAVIO_INSTANCE_NAME || \`\${raw.name} (\${os.hostname()})\`;
    if (Array.isArray(raw.coreModules)) coreModules = raw.coreModules;
  } catch {
    // Fallback si install/savio-manifest.json est absent
  }

  const installedModules = {};
  const modulesDir = path.join(rootDir, 'modules');
  try {
    const entries = await fs.readdir(modulesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const modManifest = JSON.parse(
          await fs.readFile(path.join(modulesDir, entry.name, 'manifest.json'), 'utf8')
        );
        const techName = modManifest.technicalName || entry.name;
        if (techName && modManifest.version) {
          installedModules[techName] = modManifest.version;
        }
      } catch {
        // Ignorer dossiers sans manifest.json valide
      }
    }
  } catch {
    // Le dossier /modules sera créé au besoin
  }

  return { currentVersion, instanceName, coreModules, installedModules };
}

function safeExtractZipToDir(zipBuffer, targetDir) {
  const zip = new AdmZip(zipBuffer);
  const resolvedBase = path.resolve(targetDir);
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const cleanRel = entry.entryName.replace(/\\\\/g, '/').replace(/^\\/+/, '');
    if (cleanRel.includes('..') || cleanRel.includes('\\0')) {
      throw new Error(\`Chemin suspect rejeté dans le ZIP : \${entry.entryName}\`);
    }
    const dest = path.resolve(resolvedBase, cleanRel);
    if (!dest.startsWith(resolvedBase + path.sep)) {
      throw new Error(\`Extraction hors répertoire refusée : \${entry.entryName}\`);
    }
    zip.extractEntryTo(entry, path.dirname(dest), false, true);
  }
}

export async function connectAndSyncSavio({
  serverUrl = process.env.MODUSYNC_URL || '${serverUrl}',
  rootDir = process.cwd(),
  appId = 'savio',
  channel = process.env.SAVIO_UPDATE_CHANNEL || 'stable',
  platform = process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux' ? process.platform : 'universal',
  instanceId = process.env.SAVIO_INSTANCE_ID || os.hostname(),
  extraModules = {},
  autoExtractModules = true,
  apiKey = process.env.SAVIO_UPDATE_API_KEY || '',
} = {}) {
  const headers = {
    'Content-Type': 'application/json',
    'X-SAVIO-Instance': instanceId,
  };
  if (apiKey) headers['X-API-Key'] = apiKey;

  const { currentVersion, instanceName, coreModules, installedModules } = await readLocalSavioState(rootDir);

  const requestedModules = {
    ...Object.fromEntries(coreModules.map((m) => [m, '*'])),
    ...extraModules,
  };

  // Connexion automatique en 1 seule requête : enregistrement + check MAJ + résolution modules
  const connectRes = await fetch(\`\${serverUrl.replace(/\\/+$/, '')}/api/savio/connect\`, {
    method: 'POST',
    headers,
    redirect: 'error',
    body: JSON.stringify({
      instanceId,
      instanceName,
      appId,
      currentVersion,
      channel,
      platform,
      installedModules,
      requestedModules,
    }),
  });
  if (!connectRes.ok) throw new Error(\`Échec connexion auto ModuSync (\${connectRes.status})\`);
  const syncData = await connectRes.json();

  let downloadedUpdate = null;
  if (syncData.updateAvailable && syncData.latestRelease) {
    const rel = syncData.latestRelease;
    const pkgRes = await fetch(rel.downloadUrl, { headers, redirect: 'error' });
    if (!pkgRes.ok) throw new Error(\`Échec téléchargement mise à jour (\${pkgRes.status})\`);
    const buf = Buffer.from(await pkgRes.arrayBuffer());
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (hash !== rel.sha256) throw new Error('Empreinte SHA-256 invalide pour la mise à jour SAV.IO');
    const unpackProjectDir = path.join(rootDir, 'var', 'unpack', 'project');
    await fs.mkdir(unpackProjectDir, { recursive: true });
    const dest = path.join(unpackProjectDir, rel.fileName);
    await fs.writeFile(dest, buf);
    downloadedUpdate = { version: rel.version, file: dest, mandatory: rel.mandatory, sha256: hash };
  }

  const unpackModulesDir = path.join(rootDir, 'var', 'unpack', 'modules');
  const modulesDir = path.join(rootDir, 'modules');
  await fs.mkdir(unpackModulesDir, { recursive: true });
  await fs.mkdir(modulesDir, { recursive: true });

  const downloadedModules = [];
  for (const mod of syncData.modulesPlan?.resolved || []) {
    if (mod.action === 'up_to_date') continue;
    const modRes = await fetch(mod.downloadUrl, { headers, redirect: 'error' });
    if (!modRes.ok) throw new Error(\`Échec téléchargement module \${mod.name} (\${modRes.status})\`);
    const buf = Buffer.from(await modRes.arrayBuffer());
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (hash !== mod.sha256) throw new Error(\`SHA-256 invalide pour le module \${mod.name}\`);
    const zipDest = path.join(unpackModulesDir, \`\${mod.name}-\${mod.version}.zip\`);
    await fs.writeFile(zipDest, buf);
    if (autoExtractModules) {
      safeExtractZipToDir(buf, modulesDir);
    }
    downloadedModules.push({ name: mod.name, version: mod.version, zipFile: zipDest, extractedTo: path.join(modulesDir, mod.name), sha256: hash });
  }

  return { currentVersion, syncData, downloadedUpdate, downloadedModules };
}

export const syncSavio = connectAndSyncSavio;

if (import.meta.url === \`file://\${process.argv[1]}\`) {
  connectAndSyncSavio()
    .then((result) => console.log('Connexion & synchronisation SAV.IO terminées :', JSON.stringify(result, null, 2)))
    .catch((err) => {
      console.error('Erreur SAV.IO Auto-Updater :', err);
      process.exit(1);
    });
}
`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="savio-updater.mjs"');
    res.send(script);
  });

  // --- Vite Middleware / Static Production Assets ---
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ModuSync Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ModuSync Server:', err);
  process.exit(1);
});
