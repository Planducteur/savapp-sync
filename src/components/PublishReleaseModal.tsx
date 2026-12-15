import React, { useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { ModuleRecord, ReleaseChannel, TargetPlatform } from '../types';
import { apiFetch, readFileAsBase64 } from '../utils/format';

interface PublishReleaseModalProps {
  open: boolean;
  adminToken: string | null;
  availableModules: ModuleRecord[];
  onClose: () => void;
  onPublished: () => void;
  onRequireAuth: () => void;
}

export const PublishReleaseModal: React.FC<PublishReleaseModalProps> = ({
  open,
  adminToken,
  availableModules,
  onClose,
  onPublished,
  onRequireAuth,
}) => {
  const [appId, setAppId] = useState('savio');
  const [version, setVersion] = useState('2.8.0');
  const [channel, setChannel] = useState<ReleaseChannel>('stable');
  const [platform, setPlatform] = useState<TargetPlatform>('universal');
  const [mandatory, setMandatory] = useState(false);
  const [releaseNotes, setReleaseNotes] = useState('');
  const [selectedModules, setSelectedModules] = useState<Record<string, string>>({
    savio_escpos: '^1.8.0',
    savio_webauthn: '^3.0.0',
    savio_comptabilite: '^1.0.0',
    savio_sms: '^1.5.3',
  });
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const toggleModule = (mod: ModuleRecord) => {
    setSelectedModules((prev) => {
      const next = { ...prev };
      if (next[mod.name]) {
        delete next[mod.name];
      } else {
        next[mod.name] = `^${mod.latestVersion}`;
      }
      return next;
    });
  };

  const updateModuleRange = (name: string, range: string) => {
    setSelectedModules((prev) => ({ ...prev, [name]: range }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) {
      onRequireAuth();
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      let archiveBase64 = '';
      if (archiveFile) {
        archiveBase64 = await readFileAsBase64(archiveFile);
      }

      await apiFetch('/api/updates/publish', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          appId,
          version,
          channel,
          platform,
          mandatory,
          releaseNotes,
          requiredModules: selectedModules,
          archiveBase64,
        }),
      });

      setArchiveFile(null);
      setReleaseNotes('');
      onPublished();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la publication.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Publier une mise à jour</h2>
            <p className="text-xs text-slate-500">
              Générez un bundle signé ou importez votre archive applicative (.zip).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Identifiant application</label>
              <input
                type="text"
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                required
                placeholder="mon-app"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Version (SemVer)</label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                required
                placeholder="1.3.0"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Canal de diffusion</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as ReleaseChannel)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
              >
                <option value="staging">staging (test avant production)</option>
                <option value="stable">stable (production)</option>
                <option value="beta">beta</option>
                <option value="canary">canary</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Plateforme cible</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as TargetPlatform)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
              >
                <option value="universal">universal (tous OS)</option>
                <option value="win32">win32 (Windows)</option>
                <option value="darwin">darwin (macOS)</option>
                <option value="linux">linux</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">Notes de version</label>
            <textarea
              rows={3}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder="Correctifs, nouvelles fonctionnalités et changements importants…"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
            />
          </div>

          <div className="flex items-center gap-2.5">
            <input
              id="release-mandatory"
              type="checkbox"
              checked={mandatory}
              onChange={(e) => setMandatory(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <label htmlFor="release-mandatory" className="text-sm text-slate-700">
              Mise à jour obligatoire (force l’installation automatique au démarrage)
            </label>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                Modules requis par cette version
              </span>
              <span className="text-xs text-slate-500">
                Téléchargés automatiquement par le client
              </span>
            </div>
            <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
              {availableModules.map((mod) => {
                const isSelected = Boolean(selectedModules[mod.name]);
                return (
                  <div key={mod.name} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <label className="flex items-center gap-2.5 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleModule(mod)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                      <span className="font-mono text-xs font-medium">{mod.name}</span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500">v{mod.latestVersion}</span>
                    </label>
                    {isSelected && (
                      <input
                        type="text"
                        value={selectedModules[mod.name]}
                        onChange={(e) => updateModuleRange(mod.name, e.target.value)}
                        className="w-28 rounded border border-slate-300 px-2 py-1 font-mono text-xs text-slate-800"
                        placeholder="^1.0.0"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Archive binaire (.zip) — optionnel
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-3 transition-colors hover:border-blue-500 hover:bg-blue-50/30">
              <div className="flex items-center gap-2.5 text-xs text-slate-600">
                <Upload className="h-4 w-4 text-slate-500" />
                <span>
                  {archiveFile
                    ? `${archiveFile.name} (${(archiveFile.size / 1024).toFixed(1)} Ko)`
                    : 'Importer un fichier .zip ou laisser vide pour empaqueter automatiquement'}
                </span>
              </div>
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => setArchiveFile(e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {submitting ? 'Publication…' : 'Publier la version'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
