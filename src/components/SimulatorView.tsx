import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Play, ShieldCheck } from 'lucide-react';
import type {
  ModuleRecord,
  ModuleResolveResponse,
  ReleaseChannel,
  TargetPlatform,
  UpdateCheckResponse,
} from '../types';
import { apiFetch, formatBytes, shortHash } from '../utils/format';

interface SimulatorViewProps {
  appIds: string[];
  modules: ModuleRecord[];
  requireClientToken: boolean;
  onSyncCompleted: () => void;
}

interface TraceStep {
  step: string;
  detail: string;
  durationMs: number;
  status: 'ok' | 'info' | 'error';
}

async function computeBrowserSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuf = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const SimulatorView: React.FC<SimulatorViewProps> = ({
  appIds,
  modules,
  requireClientToken,
  onSyncCompleted,
}) => {
  const [appId, setAppId] = useState(appIds[0] || 'savio');
  const [currentVersion, setCurrentVersion] = useState('2.7.0');
  const [channel, setChannel] = useState<ReleaseChannel>('stable');
  const [platform, setPlatform] = useState<TargetPlatform>('universal');
  const [clientToken, setClientToken] = useState('');
  const [installedModules, setInstalledModules] = useState<Record<string, string>>({
    savio_escpos: '1.8.0',
    savio_webauthn: '3.0.0',
    savio_sms: '1.5.0',
  });
  const [extraModules, setExtraModules] = useState<Record<string, string>>({});

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResponse | null>(null);
  const [resolveResult, setResolveResult] = useState<ModuleResolveResponse | null>(null);
  const [verifiedHashes, setVerifiedHashes] = useState<Record<string, { ok: boolean; actual: string }>>({});
  const [trace, setTrace] = useState<TraceStep[]>([]);

  const availableAppIds = useMemo(() => {
    return appIds.length > 0 ? appIds : ['savio'];
  }, [appIds]);

  const toggleInstalled = (name: string, defaultVer: string) => {
    setInstalledModules((prev) => {
      const next = { ...prev };
      if (next[name]) {
        delete next[name];
      } else {
        next[name] = defaultVer;
      }
      return next;
    });
  };

  const toggleExtraModule = (name: string) => {
    setExtraModules((prev) => {
      const next = { ...prev };
      if (next[name]) {
        delete next[name];
      } else {
        next[name] = '*';
      }
      return next;
    });
  };

  const runSimulation = async () => {
    setRunning(true);
    setError(null);
    setVerifiedHashes({});
    const steps: TraceStep[] = [];

    try {
      const headers: Record<string, string> = {};
      if (clientToken.trim()) {
        headers['X-API-Key'] = clientToken.trim();
      }

      const t0 = performance.now();
      const checkRes = await apiFetch<UpdateCheckResponse>(
        `/api/updates/check?appId=${encodeURIComponent(appId)}&currentVersion=${encodeURIComponent(
          currentVersion
        )}&channel=${encodeURIComponent(channel)}&platform=${encodeURIComponent(platform)}`,
        { headers }
      );
      const t1 = performance.now();

      setUpdateResult(checkRes);
      steps.push({
        step: 'GET /api/updates/check',
        detail: checkRes.updateAvailable && checkRes.latestRelease
          ? `Mise à jour détectée : ${currentVersion} -> v${checkRes.latestRelease.version} (${checkRes.latestRelease.mandatory ? 'obligatoire' : 'optionnelle'})`
          : `Application à jour sur le canal ${channel}`,
        durationMs: Math.round(t1 - t0),
        status: 'ok',
      });

      const requestedModules: Record<string, string> = {
        ...(checkRes.latestRelease?.requiredModules ?? {}),
        ...extraModules,
      };

      const t2 = performance.now();
      const modRes = await apiFetch<ModuleResolveResponse>('/api/modules/resolve', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          modules: requestedModules,
          installed: installedModules,
        }),
      });
      const t3 = performance.now();

      setResolveResult(modRes);
      steps.push({
        step: 'POST /api/modules/resolve',
        detail: `${modRes.resolved.length} module(s) dans le graphe · ${modRes.downloadCount} archive(s) à télécharger (${formatBytes(
          modRes.totalDownloadBytes
        )})`,
        durationMs: Math.round(t3 - t2),
        status: modRes.unresolved.length > 0 ? 'error' : 'ok',
      });

      // Automatically verify SHA-256 for modules marked download/upgrade
      const toFetch = modRes.resolved.filter((m) => m.action !== 'up_to_date');
      const hashes: Record<string, { ok: boolean; actual: string }> = {};
      for (const item of toFetch) {
        const dlStart = performance.now();
        const dlRes = await fetch(
          `/api/modules/${encodeURIComponent(item.name)}/${encodeURIComponent(item.version)}/download`,
          { headers }
        );
        if (!dlRes.ok) {
          throw new Error(`Échec du téléchargement de ${item.name}@${item.version}`);
        }
        const buf = await dlRes.arrayBuffer();
        const actualHash = await computeBrowserSha256(buf);
        const ok = actualHash === item.sha256;
        hashes[`${item.name}@${item.version}`] = { ok, actual: actualHash };
        const dlEnd = performance.now();
        steps.push({
          step: `GET /api/modules/${item.name}/${item.version}/download`,
          detail: ok
            ? `Archive .zip téléchargée (${formatBytes(buf.byteLength)}) et vérifiée SHA-256`
            : `Incohérence SHA-256 détectée sur ${item.name}`,
          durationMs: Math.round(dlEnd - dlStart),
          status: ok ? 'ok' : 'error',
        });
      }

      setVerifiedHashes(hashes);
      setTrace(steps);
      onSyncCompleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la simulation.';
      setError(msg);
      steps.push({
        step: 'Interruption client',
        detail: msg,
        durationMs: 0,
        status: 'error',
      });
      setTrace(steps);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
      {/* Client State Configuration */}
      <div className="space-y-5 rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">État simulé de l’application cliente</h2>
          <p className="mt-1 text-xs text-slate-500">
            Configurez la version et les modules déjà présents sur le poste client, puis exécutez le cycle réel contre le serveur.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Application</label>
            <select
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-600"
            >
              {availableAppIds.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Version installée</label>
            <input
              type="text"
              value={currentVersion}
              onChange={(e) => setCurrentVersion(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Canal</label>
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
            >
              <option value="stable">stable</option>
              <option value="staging">staging</option>
              <option value="beta">beta</option>
              <option value="canary">canary</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Plateforme</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as TargetPlatform)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
            >
              <option value="universal">universal</option>
              <option value="win32">win32</option>
              <option value="darwin">darwin</option>
              <option value="linux">linux</option>
            </select>
          </div>
        </div>

        {requireClientToken && (
          <div>
            <label className="mb-1 block text-xs font-medium text-amber-700">
              Clé API client requise (mode privé actif)
            </label>
            <input
              type="text"
              value={clientToken}
              onChange={(e) => setClientToken(e.target.value)}
              placeholder="mod_live_..."
              className="w-full rounded-md border border-amber-300 bg-amber-50/40 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-600"
            />
          </div>
        )}

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-700">
            Modules déjà présents localement sur le client
          </span>
          <div className="max-h-40 divide-y divide-slate-200 overflow-y-auto rounded-md border border-slate-200">
            {modules.map((m) => {
              const oldestVer = m.versions[m.versions.length - 1]?.version ?? m.latestVersion;
              const isInstalled = Boolean(installedModules[m.name]);
              return (
                <div key={m.name} className="flex items-center justify-between gap-2 px-3 py-2">
                  <label className="flex items-center gap-2 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={isInstalled}
                      onChange={() => toggleInstalled(m.name, oldestVer)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span className="font-mono">{m.name}</span>
                  </label>
                  {isInstalled && (
                    <input
                      type="text"
                      value={installedModules[m.name]}
                      onChange={(e) =>
                        setInstalledModules((prev) => ({ ...prev, [m.name]: e.target.value }))
                      }
                      className="w-20 rounded border border-slate-300 px-2 py-0.5 font-mono text-xs"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-700">
            Modules additionnels demandés à la demande (optionnel)
          </span>
          <div className="flex flex-wrap gap-2">
            {modules.map((m) => {
              const selected = Boolean(extraModules[m.name]);
              return (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => toggleExtraModule(m.name)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {m.name}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={runSimulation}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          <Play className="h-3.5 w-3.5" />
          {running ? 'Synchronisation et vérification SHA-256…' : 'Exécuter la synchronisation client'}
        </button>

        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      {/* Live Execution Results */}
      <div className="space-y-6 lg:col-span-7">
        {/* HTTP Trace */}
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="text-base font-semibold text-slate-900">Trace d’exécution réseau &amp; intégrité</h2>
            <p className="text-xs text-slate-500">
              Chaque étape exécute un appel HTTP réel et contrôle les empreintes SHA-256 dans votre navigateur.
            </p>
          </div>

          {trace.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              Cliquez sur « Exécuter la synchronisation client » pour lancer le contrôle de mise à jour et le téléchargement automatique des modules.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {trace.map((item, idx) => (
                <div key={idx} className="flex items-start justify-between gap-4 px-6 py-3.5">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-slate-900">{item.step}</div>
                    <div
                      className={`mt-0.5 text-xs ${
                        item.status === 'error' ? 'text-red-700' : 'text-slate-600'
                      }`}
                    >
                      {item.detail}
                    </div>
                  </div>
                  <div className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {item.durationMs} ms
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Update Check Manifest Result */}
        {updateResult && (
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-500">Résultat mise à jour applicative</div>
                <div className="mt-1 text-base font-semibold text-slate-900">
                  {updateResult.updateAvailable && updateResult.latestRelease
                    ? `Nouvelle version disponible : v${updateResult.latestRelease.version}`
                    : `Aucune mise à jour requise (v${updateResult.currentVersion})`}
                </div>
              </div>
              {updateResult.updateAvailable && updateResult.latestRelease && (
                <a
                  href={`/api/updates/download/${encodeURIComponent(updateResult.latestRelease.id)}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Télécharger l’archive (.zip)
                </a>
              )}
            </div>
            {updateResult.latestRelease && (
              <div className="mt-3 text-xs text-slate-600">
                <p>{updateResult.latestRelease.releaseNotes}</p>
                <div className="mt-2 font-mono text-slate-500">
                  SHA-256 : {updateResult.latestRelease.sha256} · {formatBytes(updateResult.latestRelease.sizeBytes)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Resolved Module Graph */}
        {resolveResult && (
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Plan de téléchargement des modules ({resolveResult.resolved.length})
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {resolveResult.downloadCount} paquet(s) à télécharger · Total {formatBytes(resolveResult.totalDownloadBytes)}
                </p>
              </div>
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            </div>

            <div className="divide-y divide-slate-200">
              {resolveResult.resolved.map((item) => {
                const verification = verifiedHashes[`${item.name}@${item.version}`];
                const actionLabel =
                  item.action === 'download'
                    ? 'Téléchargé'
                    : item.action === 'upgrade'
                    ? `Mis à jour (${item.installedVersion} -> ${item.version})`
                    : `Déjà à jour (${item.version})`;

                return (
                  <div key={item.name} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5">
                    <div>
                      <div className="flex items-center gap-2 font-mono text-xs font-semibold text-slate-900">
                        <span>{item.name}@{item.version}</span>
                        {verification?.ok && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span
                          className={
                            item.action === 'up_to_date'
                              ? 'text-slate-600'
                              : item.action === 'upgrade'
                              ? 'font-medium text-amber-700'
                              : 'font-medium text-blue-700'
                          }
                        >
                          {actionLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Requis par : {item.requestedBy.join(', ')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono" title={item.sha256}>
                          {shortHash(item.sha256)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs text-slate-600 tabular-nums">
                        {formatBytes(item.sizeBytes)}
                      </span>
                      <a
                        href={`/api/modules/${encodeURIComponent(item.name)}/${encodeURIComponent(item.version)}/download`}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3 w-3" />
                        .zip
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
