import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Download, GitBranch, Plus, Search, ShieldAlert, Terminal, Trash2 } from 'lucide-react';
import type { AppRelease, ReleaseChannel } from '../types';
import { apiFetch, formatBytes, formatDateTime, shortHash } from '../utils/format';

interface UpdatesViewProps {
  releases: AppRelease[];
  loading: boolean;
  adminToken: string | null;
  onOpenPublish: () => void;
  onOpenGitHubSync: () => void;
  onOpenTest: (release?: AppRelease) => void;
  onRefresh: () => void;
  onRequireAuth: () => void;
}

export const UpdatesView: React.FC<UpdatesViewProps> = ({
  releases,
  loading,
  adminToken,
  onOpenPublish,
  onOpenGitHubSync,
  onOpenTest,
  onRefresh,
  onRequireAuth,
}) => {
  const [channelFilter, setChannelFilter] = useState<'all' | ReleaseChannel>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return releases.filter((r) => {
      if (channelFilter !== 'all' && r.channel !== channelFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${r.appId} ${r.version} ${r.platform} ${r.releaseNotes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [releases, channelFilter, search]);

  const handlePromoteToStable = async (release: AppRelease) => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setActionError(null);
    setBusyId(release.id);
    try {
      await apiFetch(`/api/updates/${encodeURIComponent(release.id)}`, {
        method: 'PATCH',
        token: adminToken,
        body: JSON.stringify({ channel: 'stable' }),
      });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la promotion.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (release: AppRelease, field: 'mandatory' | 'yanked') => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setActionError(null);
    setBusyId(release.id);
    try {
      await apiFetch(`/api/updates/${encodeURIComponent(release.id)}`, {
        method: 'PATCH',
        token: adminToken,
        body: JSON.stringify({ [field]: !release[field] }),
      });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (release: AppRelease) => {
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setActionError(null);
    setBusyId(release.id);
    try {
      await apiFetch(`/api/updates/${encodeURIComponent(release.id)}`, {
        method: 'DELETE',
        token: adminToken,
      });
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['all', 'stable', 'staging', 'beta', 'canary'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  channelFilter === ch
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {ch === 'all' ? 'Tous les canaux' : ch}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer par app, version ou note…"
              className="w-56 rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenTest()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Terminal className="h-3.5 w-3.5 text-slate-500" />
            Fenêtre de test
          </button>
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
            Publier une mise à jour
          </button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {actionError}
        </div>
      )}

      {/* Releases Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        {loading && releases.length === 0 ? (
          <div className="space-y-3 p-6">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="text-sm font-medium text-slate-900">Aucune version correspondante</div>
            <p className="mt-1 text-xs text-slate-500">
              Publiez une nouvelle version ou élargissez vos critères de recherche.
            </p>
            <button
              type="button"
              onClick={onOpenPublish}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Publier la première version
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Application &amp; Version</th>
                  <th className="px-5 py-3">Canal / OS</th>
                  <th className="px-5 py-3">Modules requis</th>
                  <th className="px-5 py-3">Intégrité &amp; Taille</th>
                  <th className="px-5 py-3 text-right">Téléchargements</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((rel) => {
                  const modEntries = Object.entries(rel.requiredModules);
                  return (
                    <tr key={rel.id} className="align-top hover:bg-slate-50/70">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-slate-900">
                          <span>{rel.appId}</span>
                          <span className="text-slate-400">/</span>
                          <span>v{rel.version}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs">
                          <span className={rel.yanked ? 'font-medium text-red-700' : 'font-medium text-emerald-700'}>
                            {rel.yanked ? 'Retirée' : 'Active'}
                          </span>
                          {rel.mandatory && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-medium text-amber-700">Obligatoire</span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-500 tabular-nums">{formatDateTime(rel.publishedAt)}</span>
                        </div>
                        {rel.releaseNotes && (
                          <p className="mt-1.5 max-w-md text-xs text-slate-600">{rel.releaseNotes}</p>
                        )}
                      </td>

                      <td className="px-5 py-3.5 text-xs text-slate-700 whitespace-nowrap">
                        <span className="font-medium text-slate-900">{rel.channel}</span>
                        <span className="mx-1.5 text-slate-300">/</span>
                        <span className="font-mono text-slate-600">{rel.platform}</span>
                      </td>

                      <td className="px-5 py-3.5 text-xs text-slate-600">
                        {modEntries.length === 0 ? (
                          <span className="text-slate-400">Aucun</span>
                        ) : (
                          <div className="space-y-0.5 font-mono">
                            {modEntries.map(([name, range]) => (
                              <div key={name} className="text-slate-700">
                                {name} <span className="text-slate-400">{range}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-5 py-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                        <div className="tabular-nums text-slate-900">{formatBytes(rel.sizeBytes)}</div>
                        <div className="mt-0.5 text-slate-500" title={rel.sha256}>
                          SHA256: {shortHash(rel.sha256)}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums">
                        {rel.downloads}
                      </td>

                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenTest(rel)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
                            title="Ouvrir la fenêtre de test et inspecter le .zip"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                            Tester
                          </button>
                          {rel.channel !== 'stable' && (
                            <button
                              type="button"
                              disabled={busyId === rel.id}
                              onClick={() => handlePromoteToStable(rel)}
                              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50"
                              title="Promouvoir vers le canal stable"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              Promouvoir
                            </button>
                          )}
                          <a
                            href={`/api/updates/download/${encodeURIComponent(rel.id)}`}
                            className={`inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 ${
                              rel.yanked ? 'pointer-events-none opacity-40' : ''
                            }`}
                            title="Télécharger l'archive .zip"
                          >
                            <Download className="h-3.5 w-3.5" />
                            .zip
                          </a>
                          <button
                            type="button"
                            disabled={busyId === rel.id}
                            onClick={() => handleToggle(rel, 'mandatory')}
                            className="rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
                            title="Basculer mise à jour obligatoire"
                          >
                            {rel.mandatory ? 'Optionnelle' : 'Obligatoire'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === rel.id}
                            onClick={() => handleToggle(rel, 'yanked')}
                            className="rounded border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
                            title={rel.yanked ? 'Réactiver cette version' : 'Retirer (yank) cette version'}
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === rel.id}
                            onClick={() => handleDelete(rel)}
                            className="rounded border border-slate-200 p-1.5 text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                            title="Supprimer définitivement"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
