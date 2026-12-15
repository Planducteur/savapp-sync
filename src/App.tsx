import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Code2,
  Lock,
  LogOut,
  Menu,
  Package,
  Play,
  Plus,
  RefreshCw,
  Terminal,
  Unlock,
  X,
} from 'lucide-react';
import { AdminAuthModal } from './components/AdminAuthModal';
import { GitHubSyncModal } from './components/GitHubSyncModal';
import { IntegrationView } from './components/IntegrationView';
import { ModulesView } from './components/ModulesView';
import { OverviewView } from './components/OverviewView';
import { PublishModuleModal } from './components/PublishModuleModal';
import { PublishReleaseModal } from './components/PublishReleaseModal';
import { SimulatorView } from './components/SimulatorView';
import { TestWindowModal, type TestTarget } from './components/TestWindowModal';
import { UpdatesView } from './components/UpdatesView';
import type {
  ActivityEvent,
  AppRelease,
  AuthStatusResponse,
  ConnectedInstance,
  ModuleRecord,
  RegistrySettings,
} from './types';
import { apiFetch } from './utils/format';

type NavTab = 'overview' | 'updates' | 'modules' | 'simulator' | 'integration';

interface OverviewResponse {
  serverUrl: string;
  stats: {
    appsCount: number;
    releasesCount: number;
    modulesCount: number;
    moduleVersionsCount: number;
    totalDownloads: number;
    activeTokensCount: number;
    connectedInstancesCount?: number;
  };
  appIds: string[];
  connectedInstances?: ConnectedInstance[];
  events: ActivityEvent[];
  settings: RegistrySettings;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Vue d’ensemble', icon: Activity },
  { id: 'updates', label: 'Mises à jour', icon: RefreshCw },
  { id: 'modules', label: 'Serveur de modules', icon: Package },
  { id: 'simulator', label: 'Simulateur client', icon: Play },
  { id: 'integration', label: 'Intégration & clés', icon: Code2 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse>({
    isClaimed: false,
    envPasscodeActive: false,
    authenticated: false,
    requireClientToken: false,
  });

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [releases, setReleases] = useState<AppRelease[]>([]);
  const [modules, setModules] = useState<ModuleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [publishReleaseOpen, setPublishReleaseOpen] = useState(false);
  const [publishModuleOpen, setPublishModuleOpen] = useState(false);
  const [githubSyncOpen, setGithubSyncOpen] = useState(false);
  const [testWindowOpen, setTestWindowOpen] = useState(false);
  const [testTarget, setTestTarget] = useState<TestTarget>({ kind: 'general' });

  const fetchAllData = useCallback(async (tokenOverride?: string | null) => {
    setLoading(true);
    setLoadError(null);
    const activeToken = tokenOverride !== undefined ? tokenOverride : adminToken;
    try {
      const [authRes, overviewRes, updatesRes, modulesRes] = await Promise.all([
        apiFetch<AuthStatusResponse>('/api/auth/status', { token: activeToken }),
        apiFetch<OverviewResponse>('/api/overview'),
        apiFetch<{ releases: AppRelease[] }>('/api/updates'),
        apiFetch<{ modules: ModuleRecord[] }>('/api/modules'),
      ]);
      setAuthStatus(authRes);
      if (!authRes.authenticated && activeToken) {
        setAdminToken(null);
      }
      setOverview(overviewRes);
      setReleases(updatesRes.releases);
      setModules(modulesRes.modules);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossible de joindre le serveur.');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  const handleAuthSuccess = (token: string) => {
    setAdminToken(token);
    setAuthModalOpen(false);
    fetchAllData(token);
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAdminToken(null);
    fetchAllData(null);
  };

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? '';
  const serverUrl = overview?.serverUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const settings = overview?.settings ?? { requireClientToken: authStatus.requireClientToken };

  const handlePrimaryAction = () => {
    if (activeTab === 'modules') {
      if (!adminToken) {
        setAuthModalOpen(true);
        return;
      }
      setPublishModuleOpen(true);
    } else {
      if (!adminToken) {
        setAuthModalOpen(true);
        return;
      }
      setPublishReleaseOpen(true);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-6">
          <button
            type="button"
            onClick={() => {
              setActiveTab('overview');
              setMobileMenuOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            ModuSync
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Fermer le menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-4" aria-label="Navigation principale">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="pt-3 mt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setTestTarget({ kind: 'general' });
                setTestWindowOpen(true);
                setMobileMenuOpen(false);
              }}
              className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
            >
              <Terminal className="h-4 w-4 shrink-0 text-blue-600" />
              <span>Fenêtre de test</span>
            </button>
          </div>
        </nav>

        {/* Admin Session Footer in Sidebar */}
        <div className="border-t border-slate-200 p-4">
          {adminToken ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                <Unlock className="h-3.5 w-3.5 shrink-0" />
                <span>Session administrateur active</span>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Verrouiller
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              <Lock className="h-3.5 w-3.5 text-slate-500" />
              {!authStatus.isClaimed && !authStatus.envPasscodeActive
                ? 'Définir mot de passe admin'
                : 'Connexion administrateur'}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Breadcrumbs left + 1 Primary Action right */}
        <header className="flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Ouvrir le menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-sm whitespace-nowrap truncate">
              <span className="text-slate-500">ModuSync</span>
              <span className="text-slate-300">/</span>
              <h1 className="font-display font-semibold text-slate-900 truncate">{activeNavLabel}</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={handlePrimaryAction}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            {activeTab === 'modules' ? 'Publier un module' : 'Publier une version'}
          </button>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-6">
          {loadError && (
            <div className="mb-6 flex items-center justify-between gap-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => fetchAllData()}
                className="rounded border border-red-300 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
              >
                Réessayer
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              serverUrl={serverUrl}
              stats={overview?.stats ?? null}
              connectedInstances={overview?.connectedInstances ?? []}
              events={overview?.events ?? []}
              settings={settings}
              loading={loading}
              onRefresh={() => fetchAllData()}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'updates' && (
            <UpdatesView
              releases={releases}
              loading={loading}
              adminToken={adminToken}
              onOpenPublish={() => {
                if (!adminToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setPublishReleaseOpen(true);
              }}
              onOpenGitHubSync={() => {
                if (!adminToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setGithubSyncOpen(true);
              }}
              onOpenTest={(release) => {
                setTestTarget(release ? { kind: 'release', release } : { kind: 'general' });
                setTestWindowOpen(true);
              }}
              onRefresh={() => fetchAllData()}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeTab === 'modules' && (
            <ModulesView
              modules={modules}
              loading={loading}
              adminToken={adminToken}
              onOpenPublish={() => {
                if (!adminToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setPublishModuleOpen(true);
              }}
              onOpenGitHubSync={() => {
                if (!adminToken) {
                  setAuthModalOpen(true);
                  return;
                }
                setGithubSyncOpen(true);
              }}
              onOpenTest={(mod, version) => {
                setTestTarget({ kind: 'module', module: mod, version });
                setTestWindowOpen(true);
              }}
              onRefresh={() => fetchAllData()}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeTab === 'simulator' && (
            <SimulatorView
              appIds={overview?.appIds ?? ['savio']}
              modules={modules}
              requireClientToken={settings.requireClientToken}
              onSyncCompleted={() => fetchAllData()}
            />
          )}

          {activeTab === 'integration' && (
            <IntegrationView
              serverUrl={serverUrl}
              adminToken={adminToken}
              settings={settings}
              modules={modules}
              onRequireAuth={() => setAuthModalOpen(true)}
              onSettingsUpdated={() => fetchAllData()}
            />
          )}
        </main>
      </div>

      <AdminAuthModal
        open={authModalOpen}
        authStatus={authStatus}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      <PublishReleaseModal
        open={publishReleaseOpen}
        adminToken={adminToken}
        availableModules={modules}
        onClose={() => setPublishReleaseOpen(false)}
        onPublished={() => fetchAllData()}
        onRequireAuth={() => {
          setPublishReleaseOpen(false);
          setAuthModalOpen(true);
        }}
      />

      <PublishModuleModal
        open={publishModuleOpen}
        adminToken={adminToken}
        availableModules={modules}
        onClose={() => setPublishModuleOpen(false)}
        onPublished={() => fetchAllData()}
        onRequireAuth={() => {
          setPublishModuleOpen(false);
          setAuthModalOpen(true);
        }}
      />

      <GitHubSyncModal
        open={githubSyncOpen}
        adminToken={adminToken}
        onClose={() => setGithubSyncOpen(false)}
        onSynced={() => fetchAllData()}
        onRequireAuth={() => {
          setGithubSyncOpen(false);
          setAuthModalOpen(true);
        }}
      />

      <TestWindowModal
        open={testWindowOpen}
        target={testTarget}
        releases={releases}
        modules={modules}
        onTested={() => fetchAllData()}
        onClose={() => setTestWindowOpen(false)}
      />
    </div>
  );
}
