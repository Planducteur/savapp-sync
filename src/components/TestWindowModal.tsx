import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCode2, FolderArchive, Play, Terminal, X } from 'lucide-react';
import type { AppRelease, ModuleRecord, ReleaseChannel, ZipInspectionResponse } from '../types';
import { apiFetch, formatBytes } from '../utils/format';

export type TestTarget =
  | { kind: 'release'; release: AppRelease }
  | { kind: 'module'; module: ModuleRecord; version: string }
  | { kind: 'general' };

interface TestWindowModalProps {
  open: boolean;
  target: TestTarget;
  releases: AppRelease[];
  modules: ModuleRecord[];
  onTested?: () => void;
  onClose: () => void;
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const TestWindowModal: React.FC<TestWindowModalProps> = ({
  open,
  target,
  releases,
  modules,
  onTested,
  onClose,
}) => {
  const [tab, setTab] = useState<'api' | 'zip'>('api');

  // API Tester state
  const [testMode, setTestMode] = useState<'connect' | 'check' | 'manifest' | 'resolve' | 'download'>('connect');
  const [instanceId, setInstanceId] = useState('savio-atelier-prod');
  const [appId, setAppId] = useState('savio');
  const [currentVersion, setCurrentVersion] = useState('2.7.0');
  const [channel, setChannel] = useState<ReleaseChannel>('stable');
  const [apiKey, setApiKey] = useState('');
  const [selectedReleaseId, setSelectedReleaseId] = useState('');
  const [selectedModuleKey, setSelectedModuleKey] = useState('');

  const [apiRunning, setApiRunning] = useState(false);
  const [apiResult, setApiResult] = useState<{
    status: number;
    durationMs: number;
    headers: Record<string, string>;
    body: string;
    ok: boolean;
  } | null>(null);

  // ZIP Inspector state
  const [inspectType, setInspectType] = useState<'release' | 'module'>('release');
  const [inspectReleaseId, setInspectReleaseId] = useState('');
  const [inspectModuleKey, setInspectModuleKey] = useState('');
  const [zipLoading, setZipLoading] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipData, setZipData] = useState<ZipInspectionResponse | null>(null);
  const [activeEntryPath, setActiveEntryPath] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setApiResult(null);
    setZipError(null);

    if (target.kind === 'release') {
      setAppId(target.release.appId);
      setChannel(target.release.channel);
      setSelectedReleaseId(target.release.id);
      setInspectType('release');
      setInspectReleaseId(target.release.id);
      setTestMode('check');
      setTab('zip');
    } else if (target.kind === 'module') {
      const key = `${target.module.name}@${target.version}`;
      setSelectedModuleKey(key);
      setInspectType('module');
      setInspectModuleKey(key);
      setTestMode('resolve');
      setTab('zip');
    } else {
      setSelectedReleaseId(releases[0]?.id ?? '');
      setInspectReleaseId(releases[0]?.id ?? '');
      const firstMod = modules[0];
      const firstKey = firstMod ? `${firstMod.name}@${firstMod.latestVersion}` : '';
      setSelectedModuleKey(firstKey);
      setInspectModuleKey(firstKey);
      setTab('api');
    }
  }, [open, target, releases, modules]);

  useEffect(() => {
    if (!open || tab !== 'zip') return;
    const loadZip = async () => {
      let query = '';
      if (inspectType === 'release' && inspectReleaseId) {
        query = `type=release&id=${encodeURIComponent(inspectReleaseId)}`;
      } else if (inspectType === 'module' && inspectModuleKey) {
        const [name, version] = inspectModuleKey.split('@');
        query = `type=module&name=${encodeURIComponent(name)}&version=${encodeURIComponent(version)}`;
      }
      if (!query) return;
      setZipLoading(true);
      setZipError(null);
      try {
        const data = await apiFetch<ZipInspectionResponse>(`/api/inspect/zip?${query}`);
        setZipData(data);
        setActiveEntryPath(data.entries[0]?.path ?? null);
      } catch (err) {
        setZipError(err instanceof Error ? err.message : 'Erreur lecture archive.');
        setZipData(null);
      } finally {
        setZipLoading(false);
      }
    };
    loadZip();
  }, [open, tab, inspectType, inspectReleaseId, inspectModuleKey]);

  if (!open) return null;

  const runApiTest = async () => {
    setApiRunning(true);
    setApiResult(null);
    const headers: Record<string, string> = {};
    if (apiKey.trim()) headers['X-API-Key'] = apiKey.trim();

    const t0 = performance.now();
    try {
      let res: Response;
      if (testMode === 'connect') {
        res = await fetch('/api/savio/connect', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instanceId: instanceId.trim() || 'savio-atelier-prod',
            instanceName: instanceId.trim() || 'SAV.IO Atelier',
            appId,
            currentVersion,
            channel,
            platform: 'universal',
            installedModules: {
              savio_escpos: '1.8.0',
              savio_sms: '1.5.0',
            },
          }),
        });
      } else if (testMode === 'check') {
        res = await fetch(
          `/api/updates/check?appId=${encodeURIComponent(appId)}&currentVersion=${encodeURIComponent(
            currentVersion
          )}&channel=${encodeURIComponent(channel)}&instanceId=${encodeURIComponent(instanceId.trim() || 'savio-test')}`,
          { headers }
        );
      } else if (testMode === 'manifest') {
        res = await fetch(
          `/api/updates/manifest/${encodeURIComponent(appId)}/${encodeURIComponent(channel)}`,
          { headers }
        );
      } else if (testMode === 'resolve') {
        const [modName, modVer] = selectedModuleKey.split('@');
        res = await fetch('/api/modules/resolve', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            modules: modName ? { [modName]: `^${modVer}` } : { savio_sms: '^1.5.3' },
            installed: {},
          }),
        });
      } else {
        const downloadUrl =
          inspectType === 'module' && selectedModuleKey
            ? `/api/modules/${encodeURIComponent(selectedModuleKey.split('@')[0])}/${encodeURIComponent(
                selectedModuleKey.split('@')[1]
              )}/download`
            : `/api/updates/download/${encodeURIComponent(selectedReleaseId || releases[0]?.id || '')}`;
        res = await fetch(downloadUrl, { headers });
        const t1 = performance.now();
        const resHeaders: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          if (['content-type', 'content-disposition', 'x-checksum-sha256', 'etag', 'content-length'].includes(k.toLowerCase())) {
            resHeaders[k] = v;
          }
        });
        if (!res.ok) {
          const errText = await res.text();
          setApiResult({
            status: res.status,
            durationMs: Math.round(t1 - t0),
            headers: resHeaders,
            body: errText,
            ok: false,
          });
          return;
        }
        const buf = await res.arrayBuffer();
        const computed = await sha256Hex(buf);
        const expected = res.headers.get('x-checksum-sha256') || '';
        setApiResult({
          status: res.status,
          durationMs: Math.round(t1 - t0),
          headers: resHeaders,
          body: JSON.stringify(
            {
              downloadVerified: Boolean(expected && computed === expected),
              bytesReceived: buf.byteLength,
              serverSha256: expected,
              clientComputedSha256: computed,
            },
            null,
            2
          ),
          ok: res.ok && (!expected || computed === expected),
        });
        return;
      }

      const t1 = performance.now();
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (['content-type', 'x-checksum-sha256', 'etag'].includes(k.toLowerCase())) {
          resHeaders[k] = v;
        }
      });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // plain text
      }
      setApiResult({
        status: res.status,
        durationMs: Math.round(t1 - t0),
        headers: resHeaders,
        body: formatted,
        ok: res.ok,
      });
      if (res.ok && onTested) {
        onTested();
      }
    } catch (err) {
      setApiResult({
        status: 0,
        durationMs: 0,
        headers: {},
        body: err instanceof Error ? err.message : 'Erreur réseau',
        ok: false,
      });
    } finally {
      setApiRunning(false);
    }
  };

  const activeEntry = zipData?.entries.find((e) => e.path === activeEntryPath) ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
        {/* Top Window Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <Terminal className="h-4 w-4 text-blue-600" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Fenêtre de test en direct (API &amp; Inspecteur .zip)
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
              <button
                type="button"
                onClick={() => setTab('api')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'api' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Testeur HTTP &amp; SHA-256
              </button>
              <button
                type="button"
                onClick={() => setTab('zip')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === 'zip' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Inspecteur d’archive .zip
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
              aria-label="Fermer la fenêtre de test"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {tab === 'api' ? (
          <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
            {/* Request Controls */}
            <div className="w-full space-y-4 overflow-y-auto border-b border-slate-200 p-5 lg:w-80 lg:border-b-0 lg:border-r">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">Scénario à tester</label>
                <select
                  value={testMode}
                  onChange={(e) => setTestMode(e.target.value as typeof testMode)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
                >
                  <option value="connect">POST /api/savio/connect (Connexion auto)</option>
                  <option value="check">GET /api/updates/check</option>
                  <option value="manifest">GET /api/updates/manifest/:app/:channel</option>
                  <option value="resolve">POST /api/modules/resolve</option>
                  <option value="download">GET Télécharger .zip + Vérifier SHA-256</option>
                </select>
              </div>

              {(testMode === 'connect' || testMode === 'check' || testMode === 'manifest') && (
                <>
                  {(testMode === 'connect' || testMode === 'check') && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">ID d’instance SAV.IO</label>
                      <input
                        type="text"
                        value={instanceId}
                        onChange={(e) => setInstanceId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Application (appId)</label>
                    <input
                      type="text"
                      value={appId}
                      onChange={(e) => setAppId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                  {(testMode === 'connect' || testMode === 'check') && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Version client actuelle</label>
                      <input
                        type="text"
                        value={currentVersion}
                        onChange={(e) => setCurrentVersion(e.target.value)}
                        className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Canal cible</label>
                    <select
                      value={channel}
                      onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="stable">stable</option>
                      <option value="staging">staging</option>
                      <option value="beta">beta</option>
                      <option value="canary">canary</option>
                    </select>
                  </div>
                </>
              )}

              {(testMode === 'resolve' || testMode === 'download') && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Paquet cible</label>
                  {testMode === 'download' && (
                    <div className="mb-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setInspectType('release')}
                        className={`flex-1 rounded border py-1 text-xs font-medium ${
                          inspectType === 'release'
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        Mise à jour
                      </button>
                      <button
                        type="button"
                        onClick={() => setInspectType('module')}
                        className={`flex-1 rounded border py-1 text-xs font-medium ${
                          inspectType === 'module'
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        Module
                      </button>
                    </div>
                  )}

                  {testMode === 'download' && inspectType === 'release' ? (
                    <select
                      value={selectedReleaseId}
                      onChange={(e) => setSelectedReleaseId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      {releases.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.appId} v{r.version} ({r.channel})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      value={selectedModuleKey}
                      onChange={(e) => setSelectedModuleKey(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    >
                      {modules.flatMap((m) =>
                        m.versions.map((v) => {
                          const key = `${m.name}@${v.version}`;
                          return (
                            <option key={key} value={key}>
                              {key}
                            </option>
                          );
                        })
                      )}
                    </select>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Clé API client (si mode privé actif)
                </label>
                <input
                  type="text"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="mod_live_... (optionnel)"
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                />
              </div>

              <button
                type="button"
                disabled={apiRunning}
                onClick={runApiTest}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" />
                {apiRunning ? 'Requête en cours…' : 'Lancer le test HTTP'}
              </button>
            </div>

            {/* Raw HTTP Response Console */}
            <div className="flex flex-1 flex-col overflow-hidden bg-slate-950 text-slate-100">
              <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3 text-xs">
                <span className="font-medium text-slate-300">Réponse du serveur en direct</span>
                {apiResult && (
                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    <span className={apiResult.ok ? 'text-emerald-400' : 'text-red-400'}>
                      HTTP {apiResult.status}
                    </span>
                    <span className="text-slate-400">{apiResult.durationMs} ms</span>
                  </div>
                )}
              </div>

              {!apiResult ? (
                <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-slate-400">
                  Cliquez sur « Lancer le test HTTP » pour inspecter la réponse brute, les en-têtes SHA-256 et le téléchargement binaire.
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  {Object.keys(apiResult.headers).length > 0 && (
                    <div className="rounded border border-slate-800 bg-slate-900/70 p-3 font-mono text-[11px] text-slate-300">
                      {Object.entries(apiResult.headers).map(([k, v]) => (
                        <div key={k} className="truncate">
                          <span className="text-slate-500">{k}:</span> {v}
                        </div>
                      ))}
                    </div>
                  )}
                  <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-100">
                    {apiResult.body}
                  </pre>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Archive Selector */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setInspectType('release')}
                    className={`rounded-md px-3 py-1 text-xs font-medium ${
                      inspectType === 'release' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Archive mise à jour
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectType('module')}
                    className={`rounded-md px-3 py-1 text-xs font-medium ${
                      inspectType === 'module' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Archive module
                  </button>
                </div>

                {inspectType === 'release' ? (
                  <select
                    value={inspectReleaseId}
                    onChange={(e) => setInspectReleaseId(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                  >
                    {releases.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.fileName} ({r.channel})
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    value={inspectModuleKey}
                    onChange={(e) => setInspectModuleKey(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                  >
                    {modules.flatMap((m) =>
                      m.versions.map((v) => {
                        const key = `${m.name}@${v.version}`;
                        return (
                          <option key={key} value={key}>
                            {v.fileName}
                          </option>
                        );
                      })
                    )}
                  </select>
                )}
              </div>

              {zipData && (
                <div className="flex items-center gap-2 font-mono text-xs text-slate-600">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{formatBytes(zipData.sizeBytes)}</span>
                  <span className="text-slate-300">·</span>
                  <span title={zipData.sha256}>SHA256: {zipData.sha256.slice(0, 14)}…</span>
                </div>
              )}
            </div>

            {zipLoading ? (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                Lecture du contenu de l’archive .zip…
              </div>
            ) : zipError ? (
              <div className="p-6 text-xs text-red-700">{zipError}</div>
            ) : zipData ? (
              <div className="flex flex-1 overflow-hidden">
                {/* Entries tree */}
                <div className="w-72 shrink-0 divide-y divide-slate-200 overflow-y-auto border-r border-slate-200 bg-slate-50">
                  <div className="flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-500">
                    <FolderArchive className="h-3.5 w-3.5" />
                    <span>{zipData.entries.length} fichier(s) dans le ZIP</span>
                  </div>
                  {zipData.entries.map((entry) => {
                    const active = entry.path === activeEntryPath;
                    return (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => setActiveEntryPath(entry.path)}
                        className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left font-mono text-xs transition-colors ${
                          active ? 'bg-blue-50 font-semibold text-blue-700' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2 truncate">
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{entry.path}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                          {formatBytes(entry.sizeBytes)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* File content */}
                <div className="flex-1 overflow-auto bg-slate-950 p-5">
                  {activeEntry ? (
                    <pre className="font-mono text-xs leading-relaxed text-slate-100">
                      <code>{activeEntry.content}</code>
                    </pre>
                  ) : (
                    <div className="text-xs text-slate-400">Sélectionnez un fichier dans l’archive.</div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
