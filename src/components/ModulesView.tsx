import React, { useMemo, useState } from 'react';
import { Download, GitBranch, Package, Plus, Search, Terminal, Trash2 } from 'lucide-react';
import type { ModuleRecord } from '../types';
import { apiFetch, formatBytes, formatDateTime, shortHash } from '../utils/format';

interface ModulesViewProps {
  modules: ModuleRecord[];
  loading: boolean;
  adminToken: string | null;
  onOpenPublish: () => void;
  onOpenGitHubSync: () => void;
  onOpenTest: (mod: ModuleRecord, version: string) => void;
  onRefresh: () => void;
  onRequireAuth: () => void;
}

export const ModulesView: React.FC<ModulesViewProps> = ({
  modules,
  loading,
  adminToken,
  onOpenPublish,
  onOpenGitHubSync,
  onOpenTest,
  onRefresh,
  onRequireAuth,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Tous');
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [busyVersion, setBusyVersion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>(['Tous']);
    modules.forEach((m) => set.add(m.category));
    return Array.from(set);
  }, [modules]);

  const filtered = useMemo(() => {
    return modules.filter((m) => {
      if (category !== 'Tous' && m.category !== category) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${m.name} ${m.displayName} ${m.category} ${m.versions[0]?.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [modules, category, search]);

  const activeModule = useMemo(() => {
    if (selectedName) {
      const found = filtered.find((m) => m.name === selectedName);
      if (found) return found;
    }
    return filtered[0] ?? null;
  }, [filtered, selectedName]);

  const handleDeleteVersion = async (name: string, version: string) => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setError(null);
    setBusyVersion(`${name}@${version}`);
    try {
      await apiFetch(`/api/modules/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
        method: 'DELETE',
        token: adminToken,
      });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setBusyVersion(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un module…"
              className="w-60 rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenGitHubSync}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <GitBranch className="h-3.5 w-3.5 text-slate-500" />
            Importer GitHub
          </button>
          <button
            type="button"
            onClick={onOpenPublish}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Publier un module
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading && modules.length === 0 ? (
        <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white" />
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
          <Package className="mx-auto h-7 w-7 text-slate-400" />
          <div className="mt-2 text-sm font-medium text-slate-900">Aucun module trouvé</div>
          <p className="mt-1 text-xs text-slate-500">
            Ajoutez un nouveau module au registre pour le rendre disponible au téléchargement automatique.
          </p>
          <button
            type="button"
            onClick={onOpenPublish}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Publier un module
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Catalog List */}
          <div className="rounded-lg border border-slate-200 bg-white lg:col-span-5">
            <div className="border-b border-slate-200 px-5 py-3 text-xs font-medium text-slate-500">
              Catalogue ({filtered.length} module{filtered.length > 1 ? 's' : ''})
            </div>
            <div className="divide-y divide-slate-200">
              {filtered.map((mod) => {
                const isActive = activeModule?.name === mod.name;
                return (
                  <button
                    key={mod.name}
                    type="button"
                    onClick={() => setSelectedName(mod.name)}
                    className={`w-full px-5 py-3.5 text-left transition-colors ${
                      isActive ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm font-semibold ${isActive ? 'text-blue-700' : 'text-slate-900'}`}>
                        {mod.displayName}
                      </span>
                      <span className="font-mono text-xs font-medium text-slate-700 tabular-nums">
                        v{mod.latestVersion}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono">{mod.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{mod.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={mod.isPaid || (mod.priceCents ?? 0) > 0 ? 'font-medium text-amber-700 tabular-nums' : 'text-emerald-700'}>
                        {mod.isPaid || (mod.priceCents ?? 0) > 0
                          ? `${((mod.priceCents ?? 0) / 100).toFixed(2)} ${mod.currency || 'EUR'}`
                          : 'Gratuit'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{mod.totalDownloads} téléch.</span>
                    </div>
                    {mod.versions[0]?.description && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                        {mod.versions[0].description}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Module Detail & Versions Inspector */}
          {activeModule && (
            <div className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">{activeModule.displayName}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono text-slate-700">{activeModule.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeModule.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeModule.author}</span>
                    <span aria-hidden="true">·</span>
                    <span className={activeModule.isPaid || (activeModule.priceCents ?? 0) > 0 ? 'font-medium text-amber-700 tabular-nums' : 'text-emerald-700'}>
                      {activeModule.isPaid || (activeModule.priceCents ?? 0) > 0
                        ? `Licence ${((activeModule.priceCents ?? 0) / 100).toFixed(2)} ${activeModule.currency || 'EUR'}`
                        : 'Gratuit'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{activeModule.versions.length} version(s)</span>
                  </div>
                </div>
                <a
                  href={`/api/modules/${encodeURIComponent(activeModule.name)}/${encodeURIComponent(activeModule.latestVersion)}/download`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Télécharger v{activeModule.latestVersion} (.zip)
                </a>
              </div>

              <div className="divide-y divide-slate-200">
                {activeModule.versions.map((ver) => {
                  const deps = Object.entries(ver.dependencies);
                  const key = `${activeModule.name}@${ver.version}`;
                  return (
                    <div key={ver.version} className="px-6 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            v{ver.version}
                          </span>
                          {ver.version === activeModule.latestVersion && (
                            <span className="text-xs font-medium text-blue-700">Dernière version</span>
                          )}
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {formatDateTime(ver.publishedAt)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenTest(activeModule, ver.version)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            title="Inspecter l'archive .zip et tester la résolution"
                          >
                            <Terminal className="h-3 w-3" />
                            Tester .zip
                          </button>
                          <a
                            href={`/api/modules/${encodeURIComponent(activeModule.name)}/${encodeURIComponent(ver.version)}/download`}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Download className="h-3 w-3" />
                            .zip
                          </a>
                          <button
                            type="button"
                            disabled={busyVersion === key}
                            onClick={() => handleDeleteVersion(activeModule.name, ver.version)}
                            className="rounded border border-slate-200 p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-50"
                            title="Supprimer cette version"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="mt-2 text-xs text-slate-600">{ver.description}</p>

                      <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-slate-500 sm:grid-cols-3">
                        <div>
                          Point d’entrée : <span className="font-mono text-slate-800">{ver.entryPoint}</span>
                        </div>
                        <div className="tabular-nums">
                          Taille : <span className="font-mono text-slate-800">{formatBytes(ver.sizeBytes)}</span>
                        </div>
                        <div className="tabular-nums">
                          Téléchargements : <span className="font-mono text-slate-800">{ver.downloads}</span>
                        </div>
                      </div>

                      <div className="mt-2 font-mono text-xs text-slate-500" title={ver.sha256}>
                        SHA-256 : {shortHash(ver.sha256)}
                      </div>

                      <div className="mt-2.5 text-xs text-slate-600">
                        <span className="font-medium text-slate-700">Dépendances : </span>
                        {deps.length === 0 ? (
                          <span className="text-slate-400">Aucune dépendance externe</span>
                        ) : (
                          <span className="font-mono text-slate-800">
                            {deps.map(([dName, dRange]) => `${dName}@${dRange}`).join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
