import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, KeyRound, Plus, Trash2 } from 'lucide-react';
import type { ClientApiToken, RegistrySettings } from '../types';
import { apiFetch, formatDateTime } from '../utils/format';

interface IntegrationViewProps {
  serverUrl: string;
  adminToken: string | null;
  settings: RegistrySettings;
  onRequireAuth: () => void;
  onSettingsUpdated: () => void;
}

type SafeToken = Omit<ClientApiToken, 'tokenHash'>;

export const IntegrationView: React.FC<IntegrationViewProps> = ({
  serverUrl,
  adminToken,
  settings,
  onRequireAuth,
  onSettingsUpdated,
}) => {
  const [lang, setLang] = useState<'node' | 'python' | 'curl'>('node');
  const [copiedCode, setCopiedCode] = useState(false);

  const [tokens, setTokens] = useState<SafeToken[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTokens = async () => {
    if (!adminToken) return;
    setLoadingTokens(true);
    try {
      const data = await apiFetch<{ tokens: SafeToken[] }>('/api/tokens', { token: adminToken });
      setTokens(data.tokens);
    } catch {
      // ignore if session expired
    } finally {
      setLoadingTokens(false);
    }
  };

  useEffect(() => {
    loadTokens();
  }, [adminToken]);

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setError(null);
    try {
      const data = await apiFetch<{ rawToken: string; token: SafeToken }>('/api/tokens', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ label: newLabel }),
      });
      setRevealedToken(data.rawToken);
      setNewLabel('');
      setTokens((prev) => [data.token, ...prev]);
      onSettingsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création.');
    }
  };

  const handleDeleteToken = async (id: string) => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    try {
      await apiFetch(`/api/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        token: adminToken,
      });
      setTokens((prev) => prev.filter((t) => t.id !== id));
      onSettingsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la révocation.');
    }
  };

  const handleTogglePrivateAccess = async () => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        token: adminToken,
        body: JSON.stringify({ requireClientToken: !settings.requireClientToken }),
      });
      onSettingsUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du changement de politique.');
    }
  };

  const snippets: Record<'node' | 'python' | 'curl', string> = {
    node: `// Intégration directe dans Planducteur/savapp (utilise adm-zip déjà présent dans package.json)
import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const SERVER_URL = '${serverUrl}';
const ROOT_DIR = process.cwd();

async function syncSavappUpdatesAndModules() {
  // 1. Lire la version actuelle depuis install/savio-manifest.json
  const appManifest = JSON.parse(
    await fs.readFile(path.join(ROOT_DIR, 'install', 'savio-manifest.json'), 'utf8')
  );

  // 2. Scanner les modules déjà installés dans /modules/<technicalName>/manifest.json
  const installed = {};
  const modulesDir = path.join(ROOT_DIR, 'modules');
  for (const dir of await fs.readdir(modulesDir, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    try {
      const m = JSON.parse(await fs.readFile(path.join(modulesDir, dir.name, 'manifest.json'), 'utf8'));
      if (m.technicalName && m.version) installed[m.technicalName] = m.version;
    } catch {}
  }

  // 3. Vérifier les mises à jour SAV.IO
  const checkRes = await fetch(
    \`\${SERVER_URL}/api/updates/check?appId=savio&currentVersion=\${appManifest.version}&channel=stable\`
  );
  const updateInfo = await checkRes.json();

  if (updateInfo.updateAvailable) {
    const rel = updateInfo.latestRelease;
    const pkgBuf = Buffer.from(await (await fetch(rel.downloadUrl)).arrayBuffer());
    if (crypto.createHash('sha256').update(pkgBuf).digest('hex') !== rel.sha256) {
      throw new Error('SHA-256 invalide pour la mise à jour SAV.IO');
    }
    const unpackDir = path.join(ROOT_DIR, 'var', 'unpack', 'project');
    await fs.mkdir(unpackDir, { recursive: true });
    await fs.writeFile(path.join(unpackDir, rel.fileName), pkgBuf);
  }

  // 4. Télécharger et décompresser automatiquement les modules manquants dans /modules/
  const required = {
    ...Object.fromEntries((appManifest.coreModules || []).map((m) => [m, '*'])),
    ...(updateInfo.latestRelease?.requiredModules ?? {}),
  };
  const plan = await (
    await fetch(\`\${SERVER_URL}/api/modules/resolve\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modules: required, installed }),
    })
  ).json();

  for (const mod of plan.resolved.filter((m) => m.action !== 'up_to_date')) {
    const buf = Buffer.from(await (await fetch(mod.downloadUrl)).arrayBuffer());
    if (crypto.createHash('sha256').update(buf).digest('hex') !== mod.sha256) {
      throw new Error(\`SHA-256 invalide pour \${mod.name}\`);
    }
    const zip = new AdmZip(buf);
    zip.extractAllTo(modulesDir, true); // Crée /modules/<technicalName>/manifest.json + .js
    console.log(\`Module SAV.IO installé : \${mod.name}@\${mod.version}\`);
  }
}

syncSavappUpdatesAndModules().catch(console.error);`,
    python: `import hashlib
import os
import urllib.request
import zipfile
import io
import json

SERVER_URL = "${serverUrl}"
CURRENT_VERSION = "2.7.0"

def fetch_json(url, payload=None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read().decode("utf-8"))

check = fetch_json(f"{SERVER_URL}/api/updates/check?appId=savio&currentVersion={CURRENT_VERSION}&channel=stable")
required = check.get("latestRelease", {}).get("requiredModules", {}) if check.get("latestRelease") else {}

plan = fetch_json(f"{SERVER_URL}/api/modules/resolve", {"modules": required, "installed": {"savio_escpos": "1.8.0"}})
os.makedirs("modules", exist_ok=True)
for item in plan["resolved"]:
    if item["action"] == "up_to_date":
        continue
    raw = urllib.request.urlopen(item["downloadUrl"]).read()
    assert hashlib.sha256(raw).hexdigest() == item["sha256"]
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        zf.extractall("modules")
    print(f"Module SAV.IO installé: {item['name']}@{item['version']}")`,
    curl: `# 1. Vérifier la dernière mise à jour SAV.IO (depuis v2.7.0)
curl -s "${serverUrl}/api/updates/check?appId=savio&currentVersion=2.7.0&channel=stable"

# 2. Résoudre les modules manquants pour SAV.IO
curl -s -X POST "${serverUrl}/api/modules/resolve" \\
  -H "Content-Type: application/json" \\
  -d '{"modules":{"savio_tiime":"^2.5.0","savio_sms":"^1.5.3"},"installed":{"savio_escpos":"1.8.0","savio_sms":"1.5.0"}}'

# 3. Télécharger le client prêt à l'emploi pour Planducteur/savapp
curl -L -o savio-updater.mjs "${serverUrl}/api/sdk/savio-updater.mjs"`,
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(snippets[lang]);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyKey = async () => {
    if (!revealedToken) return;
    try {
      await navigator.clipboard.writeText(revealedToken);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      {/* Auto-Updater Client SDK Code */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Client d’auto-mise à jour à intégrer dans Savio
            </h2>
            <p className="text-xs text-slate-500">
              Copiez ou téléchargez ce client dans votre projet Savio pour vérifier ses mises à jour et télécharger automatiquement ses modules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'node', label: 'Node.js / TS' },
                  { id: 'python', label: 'Python' },
                  { id: 'curl', label: 'cURL' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLang(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    lang === item.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <a
              href="/api/sdk/savio-updater.mjs"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              savio-updater.mjs
            </a>

            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCode ? 'Copié' : 'Copier le code'}
            </button>
          </div>
        </div>

        <pre className="overflow-x-auto bg-slate-950 p-6 font-mono text-xs leading-relaxed text-slate-100">
          <code>{snippets[lang]}</code>
        </pre>
      </div>

      {/* API Security & Client Tokens */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Sécurité &amp; clés API clientes</h2>
            <p className="mt-1 text-xs text-slate-500">
              Restreignez les téléchargements aux applications autorisées ou générez des jetons dédiés par environnement.
            </p>
          </div>

          <button
            type="button"
            onClick={handleTogglePrivateAccess}
            className={`rounded-md border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              settings.requireClientToken
                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {settings.requireClientToken
              ? 'Accès privé actif (clé requise)'
              : 'Activer la protection par clé API'}
          </button>
        </div>

        {!adminToken ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-200 bg-slate-50 px-5 py-4">
            <div className="flex items-center gap-3 text-sm text-slate-700">
              <KeyRound className="h-4 w-4 text-slate-500" />
              <span>Connectez-vous en tant qu’administrateur pour créer ou révoquer des clés API clientes.</span>
            </div>
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              Déverrouiller l’administration
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <form onSubmit={handleCreateToken} className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                required
                placeholder="Nom du client (ex: App Desktop Production)"
                className="min-w-[260px] flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Générer une clé client
              </button>
            </form>

            {revealedToken && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-emerald-900">
                    Nouvelle clé générée (copiez-la maintenant, elle ne sera plus affichée)
                  </div>
                  <div className="mt-1 truncate font-mono text-xs text-emerald-800">{revealedToken}</div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyKey}
                  className="inline-flex items-center gap-1.5 rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                >
                  {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey ? 'Copié' : 'Copier'}
                </button>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            {loadingTokens ? (
              <div className="h-20 animate-pulse rounded bg-slate-100" />
            ) : tokens.length === 0 ? (
              <p className="text-xs text-slate-500">Aucune clé client enregistrée pour l’instant.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Libellé</th>
                      <th className="px-4 py-2.5">Préfixe</th>
                      <th className="px-4 py-2.5">Créée le</th>
                      <th className="px-4 py-2.5">Dernière utilisation</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {tokens.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{t.label}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{t.prefix}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                          {formatDateTime(t.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 tabular-nums">
                          {t.lastUsedAt ? formatDateTime(t.lastUsedAt) : 'Jamais'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteToken(t.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Révoquer
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
