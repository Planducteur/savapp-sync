import React, { useState } from 'react';
import { Check, Copy, Play, RefreshCw } from 'lucide-react';
import type { ActivityEvent, ConnectedInstance, RegistrySettings } from '../types';
import { formatDateTime } from '../utils/format';

interface OverviewStats {
  appsCount: number;
  releasesCount: number;
  modulesCount: number;
  moduleVersionsCount: number;
  totalDownloads: number;
  activeTokensCount: number;
  connectedInstancesCount?: number;
}

interface OverviewViewProps {
  serverUrl: string;
  stats: OverviewStats | null;
  connectedInstances: ConnectedInstance[];
  events: ActivityEvent[];
  settings: RegistrySettings;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: 'updates' | 'modules' | 'simulator' | 'integration') => void;
}

const EVENT_LABELS: Record<ActivityEvent['type'], string> = {
  update_check: 'Vérification mise à jour',
  release_download: 'Téléchargement version',
  module_download: 'Téléchargement module',
  module_resolve: 'Résolution dépendances',
  publish_release: 'Publication version',
  publish_module: 'Publication module',
  client_connect: 'Connexion auto SAV.IO',
};

const INSTANCE_STATUS_LABELS: Record<ConnectedInstance['status'], string> = {
  up_to_date: 'À jour',
  update_available: 'Mise à jour disponible',
  modules_pending: 'Modules à synchroniser',
};

const INSTANCE_STATUS_COLORS: Record<ConnectedInstance['status'], string> = {
  up_to_date: 'text-emerald-700',
  update_available: 'text-amber-700',
  modules_pending: 'text-blue-700',
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  serverUrl,
  stats,
  connectedInstances,
  events,
  settings,
  loading,
  onRefresh,
  onNavigate,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard permissions error
    }
  };

  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2 p-5">
              <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200" />
              <div className="h-7 w-16 animate-pulse rounded bg-slate-200" />
            </div>
          ))}
        </div>
        <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Applications distribuées</div>
          <div className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
            {stats?.appsCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="tabular-nums">{stats?.releasesCount ?? 0}</span> versions publiées
          </div>
        </div>

        <div className="p-5 sm:border-l sm:border-slate-200 lg:border-l-0">
          <div className="text-xs font-medium text-slate-500">Modules hébergés</div>
          <div className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
            {stats?.modulesCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="tabular-nums">{stats?.moduleVersionsCount ?? 0}</span> paquets SemVer
          </div>
        </div>

        <div className="p-5 sm:border-t sm:border-slate-200 lg:border-t-0">
          <div className="text-xs font-medium text-slate-500">Téléchargements servis</div>
          <div className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
            {stats?.totalDownloads ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">Mises à jour et modules cumulés</div>
        </div>

        <div className="p-5 sm:border-l sm:border-t sm:border-slate-200 lg:border-l-0 lg:border-t-0">
          <div className="text-xs font-medium text-slate-500">Politique d’accès client</div>
          <div className="mt-2 font-display text-lg font-semibold text-slate-900">
            {settings.requireClientToken ? 'Protégé par clé API' : 'Accès direct ouvert'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            <span className="tabular-nums">{stats?.activeTokensCount ?? 0}</span> clé(s) client active(s)
          </div>
        </div>
      </div>

      {/* Endpoint & Quick Actions Surface */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Points d’accès du serveur de distribution
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Votre application cliente interroge ces routes HTTP pour vérifier sa version et télécharger automatiquement les modules requis.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('simulator')}
              className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Tester le client auto-update
            </button>
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div className="min-w-0 truncate font-mono text-xs text-slate-800">{serverUrl}</div>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedUrl ? 'Copié' : 'Copier l’URL'}
            </button>
          </div>

          <div className="mt-5 divide-y divide-slate-200 border-t border-slate-200">
            <div className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center">
              <div className="font-mono text-xs font-medium text-slate-900">
                POST /api/savio/connect
              </div>
              <div className="text-xs text-slate-500">Connexion automatique au démarrage (MAJ + modules en 1 appel)</div>
            </div>
            <div className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center">
              <div className="font-mono text-xs font-medium text-slate-900">
                GET /api/updates/check?appId=savio&amp;currentVersion=2.7.0&amp;channel=stable
              </div>
              <div className="text-xs text-slate-500">Vérification et manifeste SHA-256</div>
            </div>
            <div className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center">
              <div className="font-mono text-xs font-medium text-slate-900">
                POST /api/modules/resolve
              </div>
              <div className="text-xs text-slate-500">Résolution transitive des modules manquants</div>
            </div>
            <div className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center">
              <div className="font-mono text-xs font-medium text-slate-900">
                GET /api/modules/:name/:version/download
              </div>
              <div className="text-xs text-slate-500">Téléchargement binaire .zip vérifié</div>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Workflow automatique</h2>
            <p className="mt-1 text-sm text-slate-600">
              Chaîne d’exécution côté client à chaque démarrage de votre application.
            </p>
            <ol className="mt-5 space-y-4 text-sm text-slate-700">
              <li>
                <div className="font-medium text-slate-900">01. Contrôle de version</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Compare la version locale au canal cible et récupère la liste des modules requis.
                </div>
              </li>
              <li>
                <div className="font-medium text-slate-900">02. Graphe de dépendances</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Calcule uniquement les modules absents ou obsolètes selon SemVer.
                </div>
              </li>
              <li>
                <div className="font-medium text-slate-900">03. Vérification &amp; extraction</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Valide l’empreinte SHA-256 de chaque archive .zip avant activation.
                </div>
              </li>
            </ol>
          </div>

          <div className="mt-6 flex items-center gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => onNavigate('updates')}
              className="flex-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Gérer les versions
            </button>
            <button
              type="button"
              onClick={() => onNavigate('integration')}
              className="flex-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Code client SDK
            </button>
          </div>
        </div>
      </div>

      {/* Connected SAV.IO Instances */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Instances SAV.IO connectées ({connectedInstances.length})
            </h2>
            <p className="text-xs text-slate-500">
              Applications savapp ayant effectué une connexion automatique sur <span className="font-mono">/api/savio/connect</span> ou <span className="font-mono">/api/updates/check</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Actualiser
          </button>
        </div>

        {connectedInstances.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500">
            Aucune instance savapp connectée pour le moment. Dès que votre application appelle <span className="font-mono">POST /api/savio/connect</span> (ou via la Fenêtre de test), elle apparaît ici automatiquement.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Instance</th>
                  <th className="px-6 py-3">Version</th>
                  <th className="px-6 py-3">Canal</th>
                  <th className="px-6 py-3">Modules détectés</th>
                  <th className="px-6 py-3">État</th>
                  <th className="px-6 py-3 text-right">Dernière connexion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {connectedInstances.map((inst) => (
                  <tr key={inst.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3">
                      <div className="text-xs font-semibold text-slate-900">{inst.instanceName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{inst.id}</div>
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                      {inst.appId} v{inst.currentVersion}
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {inst.channel}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {inst.installedModulesCount} module(s)
                    </td>
                    <td className={`px-6 py-3 text-xs font-medium whitespace-nowrap ${INSTANCE_STATUS_COLORS[inst.status]}`}>
                      {INSTANCE_STATUS_LABELS[inst.status]}
                    </td>
                    <td className="px-6 py-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(inst.lastSeenAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Server Activity Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Journal récent du serveur</h2>
            <p className="text-xs text-slate-500">
              Requêtes réelles reçues par les API de mise à jour et de téléchargement de modules.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Actualiser
          </button>
        </div>

        {events.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-slate-500">
            Aucune activité enregistrée pour le moment. Exécutez une simulation client pour observer les requêtes en direct.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Opération</th>
                  <th className="px-6 py-3">Cible</th>
                  <th className="px-6 py-3">Détail</th>
                  <th className="px-6 py-3 text-right">Horodatage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {events.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 text-xs font-medium text-slate-900 whitespace-nowrap">
                      {EVENT_LABELS[ev.type] ?? ev.type}
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">
                      {ev.target}
                    </td>
                    <td className="px-6 py-3 text-xs text-slate-600">{ev.detail}</td>
                    <td className="px-6 py-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(ev.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
