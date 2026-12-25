import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Compass, Microscope } from 'lucide-react';
import type {
  ActiveQuestStepRef,
  AgeLevel,
  AppSettingsView,
  QuestWithProgress,
  Specimen,
  WorkspaceInfo
} from '@shared/types';
import { LiveScopeView } from './components/LiveScopeView';
import { SettingsModal, type SettingsSection } from './components/SettingsModal';
import { TopNav, type AppTab } from './components/TopNav';

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('live');
  const [activeQuestStep, setActiveQuestStep] = useState<ActiveQuestStepRef | null>(null);
  const [selectedSpecimenId, setSelectedSpecimenId] = useState<string | null>(null);

  const [settings, setSettings] = useState<AppSettingsView | null>(null);
  const [specimens, setSpecimens] = useState<Specimen[]>([]);
  const [quests, setQuests] = useState<QuestWithProgress[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('ai');
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);

  const reloadWorkspaceData = useCallback(async () => {
    const [nextSpecimens, nextQuests] = await Promise.all([
      window.maxScope.listSpecimens(),
      window.maxScope.listQuests()
    ]);
    setSpecimens(nextSpecimens);
    setQuests(nextQuests);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      try {
        const [initialSettings, initialSpecimens, initialQuests] = await Promise.all([
          window.maxScope.getSettings(),
          window.maxScope.listSpecimens(),
          window.maxScope.listQuests()
        ]);
        if (cancelled) {
          return;
        }
        setSettings(initialSettings);
        setSpecimens(initialSpecimens);
        setQuests(initialQuests);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load Max-Scope workspace data.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAgeLevelChange = async (ageLevel: AgeLevel) => {
    if (!settings || settings.ageLevel === ageLevel) {
      return;
    }
    try {
      const updated = await window.maxScope.updateSettings({ ageLevel });
      setSettings(updated);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not update discovery depth.');
    }
  };

  const openSettings = (section: SettingsSection = 'ai', notice: string | null = null) => {
    setSettingsSection(section);
    setSettingsNotice(notice);
    setSettingsOpen(true);
  };

  const handleCloseSettings = () => {
    setSettingsOpen(false);
    setSettingsNotice(null);
  };

  const handleWorkspaceChanged = async (_info: WorkspaceInfo) => {
    setSelectedSpecimenId(null);
    setActiveQuestStep(null);
    await reloadWorkspaceData();
  };

  const handleSpecimenCreated = useCallback((specimen: Specimen) => {
    setSpecimens((prev) => [specimen, ...prev.filter((item) => item.id !== specimen.id)]);
  }, []);

  const handleSpecimenUpdated = useCallback((updated: Specimen) => {
    setSpecimens((prev) => {
      const exists = prev.some((item) => item.id === updated.id);
      if (!exists) {
        return [updated, ...prev];
      }
      return prev.map((item) => (item.id === updated.id ? updated : item));
    });
  }, []);

  const handleQuestVerified = useCallback(
    (updatedQuest: QuestWithProgress, _specimen: Specimen) => {
      setQuests((prev) =>
        prev.map((quest) => (quest.id === updatedQuest.id ? updatedQuest : quest))
      );
      void reloadWorkspaceData();
    },
    [reloadWorkspaceData]
  );

  const handleOpenSpecimenInNotebook = useCallback((specimenId: string) => {
    setSelectedSpecimenId(specimenId);
    setActiveTab('notebook');
  }, []);

  const handleChooseFolderFromNav = async () => {
    if (!settings) {
      return;
    }
    if (settings.pinEnabled) {
      openSettings('storage', 'Enter your Parent/Teacher PIN to switch workspace folders.');
      return;
    }
    try {
      const info = await window.maxScope.chooseWorkspaceFolder();
      if (!info) {
        return;
      }
      const updatedSettings = await window.maxScope.getSettings();
      setSettings(updatedSettings);
      await handleWorkspaceChanged(info);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not switch workspace folder.');
    }
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-lab-bg text-slate-600">
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-lab-teal to-lab-indigo text-white shadow-sm">
            <Microscope className="h-6 w-6 animate-pulse" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold">Opening Max-Scope Discovery Lab...</p>
        </div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="flex h-full items-center justify-center bg-lab-bg p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-bold text-slate-900">Unable to load Max-Scope</h1>
          <p className="mt-2 text-sm text-slate-600">
            {loadError ?? 'Workspace settings could not be initialized.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-lab-bg text-slate-900">
      <TopNav
        activeTab={activeTab}
        onTabChange={setActiveTab}
        ageLevel={settings.ageLevel}
        onAgeLevelChange={handleAgeLevelChange}
        workspaceName={settings.workspaceName}
        pinEnabled={settings.pinEnabled}
        onChooseFolder={handleChooseFolderFromNav}
        onOpenSettings={() => openSettings('ai')}
      />

      {loadError && (
        <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            className="font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <main
        className={`min-h-0 flex-1 ${
          activeTab === 'live' ? 'overflow-hidden p-3' : 'overflow-auto p-4'
        }`}
      >
        {activeTab === 'live' && (
          <LiveScopeView
            settings={settings}
            specimens={specimens}
            activeQuestStep={activeQuestStep}
            onClearActiveQuestStep={() => setActiveQuestStep(null)}
            onOpenSettings={() => openSettings('ai')}
            onSpecimenCreated={handleSpecimenCreated}
            onSpecimenUpdated={handleSpecimenUpdated}
            onQuestVerified={handleQuestVerified}
            onOpenSpecimenInNotebook={handleOpenSpecimenInNotebook}
          />
        )}

        {activeTab === 'notebook' && (
          <section className="mx-auto max-w-5xl rounded-2xl border border-lab-border bg-lab-surface p-8 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-lab-indigo">
              <BookOpen className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Field Notebook</h1>
            <p className="mt-1 text-sm text-slate-600">
              {specimens.length} specimen{specimens.length === 1 ? '' : 's'} in{' '}
              <span className="font-semibold">{settings.workspaceName}</span>
              {selectedSpecimenId ? ` · Selected: ${selectedSpecimenId}` : ''}
            </p>
          </section>
        )}

        {activeTab === 'quests' && (
          <section className="mx-auto max-w-5xl rounded-2xl border border-lab-border bg-lab-surface p-8 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-lab-amber">
              <Compass className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">Science Quests</h1>
            <p className="mt-1 text-sm text-slate-600">
              {quests.length} quest pack{quests.length === 1 ? '' : 's'} loaded and ready for
              discovery.
            </p>
          </section>
        )}
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={handleCloseSettings}
        onSettingsUpdated={setSettings}
        onWorkspaceChanged={handleWorkspaceChanged}
        initialSection={settingsSection}
        notice={settingsNotice}
      />
    </div>
  );
}
