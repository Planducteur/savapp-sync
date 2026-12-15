import React, { useState } from 'react';
import { Upload, X } from 'lucide-react';
import type { ModuleRecord } from '../types';
import { apiFetch, readFileAsBase64 } from '../utils/format';

interface PublishModuleModalProps {
  open: boolean;
  adminToken: string | null;
  availableModules: ModuleRecord[];
  onClose: () => void;
  onPublished: () => void;
  onRequireAuth: () => void;
}

export const PublishModuleModal: React.FC<PublishModuleModalProps> = ({
  open,
  adminToken,
  availableModules,
  onClose,
  onPublished,
  onRequireAuth,
}) => {
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [category, setCategory] = useState('accounting');
  const [entryPoint, setEntryPoint] = useState('savio_custom.js');
  const [minAppVersion, setMinAppVersion] = useState('2.7.0');
  const [description, setDescription] = useState('');
  const [isPaid, setIsPaid] = useState(false);
  const [priceEur, setPriceEur] = useState('29.00');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [dependencies, setDependencies] = useState<Record<string, string>>({});
  const [code, setCode] = useState(
    'export function install(registerHook) {\n  return registerHook("actionTicketStatusChanged");\n}\n'
  );
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const toggleDependency = (mod: ModuleRecord) => {
    setDependencies((prev) => {
      const next = { ...prev };
      if (next[mod.name]) {
        delete next[mod.name];
      } else {
        next[mod.name] = `^${mod.latestVersion}`;
      }
      return next;
    });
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

      const parsedPrice = isPaid ? Math.max(0, Number(priceEur.replace(',', '.')) || 0) : 0;
      await apiFetch('/api/modules/publish', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          name,
          displayName: displayName || name,
          version,
          category,
          entryPoint,
          minAppVersion,
          description,
          isPaid,
          price: parsedPrice,
          priceCents: Math.round(parsedPrice * 100),
          currency: 'EUR',
          checkoutUrl: isPaid && checkoutUrl.trim() ? checkoutUrl.trim() : undefined,
          dependencies,
          code,
          archiveBase64,
        }),
      });

      setName('');
      setDisplayName('');
      setDescription('');
      setIsPaid(false);
      setCheckoutUrl('');
      setArchiveFile(null);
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
            <h2 className="text-base font-semibold text-slate-900">Publier un module</h2>
            <p className="text-xs text-slate-500">
              Empaquetez un module (.zip) avec ses dépendances et son empreinte SHA-256.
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

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Nom technique (slug)</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="ex: analytics-bridge"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Nom affiché</label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="ex: Analytics Bridge"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Version</label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                required
                placeholder="1.0.0"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Catégorie</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
              >
                <option value="accounting">accounting</option>
                <option value="hardware">hardware</option>
                <option value="security">security</option>
                <option value="compliance">compliance</option>
                <option value="notification">notification</option>
                <option value="custom">custom</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Point d’entrée</label>
              <input
                type="text"
                value={entryPoint}
                onChange={(e) => setEntryPoint(e.target.value)}
                placeholder="index.js"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-700">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Rôle du module dans l’application…"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700">App min.</label>
              <input
                type="text"
                value={minAppVersion}
                onChange={(e) => setMinAppVersion(e.target.value)}
                placeholder="2.7.0"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={isPaid}
                onChange={(e) => setIsPaid(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
              />
              Module payant protégé par clé de licence (Boutique SAV.IO)
            </label>
            {isPaid && (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">Prix (EUR)</label>
                  <input
                    type="text"
                    value={priceEur}
                    onChange={(e) => setPriceEur(e.target.value)}
                    placeholder="29.00"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    URL de paiement Stripe / Checkout (optionnel)
                  </label>
                  <input
                    type="url"
                    value={checkoutUrl}
                    onChange={(e) => setCheckoutUrl(e.target.value)}
                    placeholder="https://buy.stripe.com/..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700">Dépendances transitives</span>
            <div className="max-h-36 divide-y divide-slate-200 overflow-y-auto rounded-md border border-slate-200">
              {availableModules
                .filter((m) => m.name !== name.trim().toLowerCase())
                .map((mod) => {
                  const active = Boolean(dependencies[mod.name]);
                  return (
                    <div key={mod.name} className="flex items-center justify-between gap-3 px-3 py-2">
                      <label className="flex items-center gap-2 text-xs text-slate-800">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={() => toggleDependency(mod)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span className="font-mono font-medium">{mod.name}</span>
                      </label>
                      {active && (
                        <input
                          type="text"
                          value={dependencies[mod.name]}
                          onChange={(e) =>
                            setDependencies((prev) => ({ ...prev, [mod.name]: e.target.value }))
                          }
                          className="w-24 rounded border border-slate-300 px-2 py-0.5 font-mono text-xs"
                        />
                      )}
                    </div>
                  );
                })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Code du module ({entryPoint || 'index.js'}) — ignoré si archive .zip importée
            </label>
            <textarea
              rows={5}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Ou importer une archive .zip prête
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-2.5 hover:border-blue-500">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Upload className="h-4 w-4 text-slate-500" />
                <span>
                  {archiveFile
                    ? `${archiveFile.name} (${(archiveFile.size / 1024).toFixed(1)} Ko)`
                    : 'Sélectionner un fichier .zip local'}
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
              {submitting ? 'Empaquetage…' : 'Publier le module'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
