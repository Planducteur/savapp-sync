import React, { useState } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { GitHubSyncResponse, ReleaseChannel } from '../types';
import { apiFetch } from '../utils/format';

interface GitHubSyncModalProps {
  open: boolean;
  adminToken: string | null;
  onClose: () => void;
  onSynced: () => void;
  onRequireAuth: () => void;
}

export const GitHubSyncModal: React.FC<GitHubSyncModalProps> = ({
  open,
  adminToken,
  onClose,
  onSynced,
  onRequireAuth,
}) => {
  const [owner, setOwner] = useState('Planducteur');
  const [repo, setRepo] = useState('savapp');
  const [ref, setRef] = useState('main');
  const [channel, setChannel] = useState<ReleaseChannel>('staging');
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GitHubSyncResponse | null>(null);

  if (!open) return null;

  const handleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) {
      onRequireAuth();
      return;
    }
    setSyncing(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiFetch<GitHubSyncResponse>('/api/sync/github', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ owner, repo, ref, channel }),
      });
      setResult(res);
      onSynced();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de synchronisation GitHub.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <GitBranch className="h-4 w-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Importer une publication depuis GitHub
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSync} className="space-y-4 p-6">
          <p className="text-xs text-slate-600">
            Récupère automatiquement <span className="font-mono">install/savio-manifest.json</span> et tous les dossiers de <span className="font-mono">/modules/</span> depuis votre dépôt GitHub pour créer les archives .zip signées (recommandé : canal <span className="font-mono">staging</span> pour tester avant promotion).
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Compte / Organisation</label>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Dépôt</label>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Branche ou tag</label>
              <input
                type="text"
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Canal cible</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="staging">staging (test avant prod)</option>
                <option value="beta">beta</option>
                <option value="canary">canary</option>
                <option value="stable">stable (production)</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-1.5 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <div className="font-semibold">
                Synchronisation réussie ({result.repo}@{result.ref} · v{result.detectedAppVersion})
              </div>
              <div>
                Modules importés : {result.importedModules.length > 0 ? result.importedModules.join(', ') : 'aucun nouveau'}
              </div>
              <div>
                Déjà à jour : {result.skippedModules.length} · Release : {result.importedRelease || 'déjà présente'}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Fermer
            </button>
            <button
              type="submit"
              disabled={syncing}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {syncing ? 'Importation depuis GitHub…' : 'Synchroniser depuis GitHub'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
