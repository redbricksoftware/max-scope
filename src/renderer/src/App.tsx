import { useCallback, useEffect, useState } from 'react';
import { Microscope } from 'lucide-react';
import { detectDeviceLocale, t as translateKey } from '@shared/i18n';
import type {
  ActiveQuestStepRef,
  AgeLevel,
  AppSettingsView,
  QuestWithProgress,
  Specimen,
  WorkspaceInfo
} from '@shared/types';
import { I18nProvider } from './i18n/I18nContext';
import { FieldNotebookView } from './components/FieldNotebookView';
import { LiveScopeView } from './components/LiveScopeView';
import { ScienceQuestsView } from './components/ScienceQuestsView';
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
  const [isRecording, setIsRecording] = useState(false);

  const activeLocale = settings?.language ?? detectDeviceLocale();

  const reloadWorkspaceData = useCallback(async () => {
    const [nextSpecimens, nextQuests] = await Promise.all([
      window.maxScope.listSpecimens(),
      window.maxScope.listQuests()
    ]);
    setSpecimens(nextSpecimens);
    setQuests(nextQuests);
  }, []);

  const loadInitial = useCallback(async (isCancelled: () => boolean = () => false) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [initialSettings, initialSpecimens, initialQuests] = await Promise.all([
        window.maxScope.getSettings(),
        window.maxScope.listSpecimens(),
        window.maxScope.listQuests()
      ]);
      if (isCancelled()) {
        return;
      }
      setSettings(initialSettings);
      setSpecimens(initialSpecimens);
      setQuests(initialQuests);
    } catch (err) {
      if (!isCancelled()) {
        setLoadError(
          err instanceof Error
            ? err.message
            : translateKey(detectDeviceLocale(), 'app.loadErrorFallback')
        );
      }
    } finally {
      if (!isCancelled()) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadInitial(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadInitial]);

  const handleTabChange = useCallback(
    (nextTab: AppTab) => {
      if (nextTab === activeTab) {
        return;
      }
      if (isRecording && nextTab !== 'live') {
        const confirmed = window.confirm(
          translateKey(activeLocale, 'app.recordingLeaveConfirm')
        );
        if (!confirmed) {
          return;
        }
      }
      setActiveTab(nextTab);
    },
    [activeLocale, activeTab, isRecording]
  );

  const handleAgeLevelChange = async (ageLevel: AgeLevel) => {
    if (!settings || settings.ageLevel === ageLevel) {
      return;
    }
    try {
      const updated = await window.maxScope.updateSettings({ ageLevel });
      setSettings(updated);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : translateKey(activeLocale, 'app.updateDepthError')
      );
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

  const handleSpecimenDeleted = useCallback(
    (specimenId: string) => {
      setSpecimens((prev) => prev.filter((item) => item.id !== specimenId));
      setSelectedSpecimenId((prev) => (prev === specimenId ? null : prev));
      // Refresh quests too since deleting a specimen unlinks its quest step reference.
      void window.maxScope
        .listQuests()
        .then((nextQuests) => setQuests(nextQuests))
        .catch(() => undefined);
    },
    []
  );

  const handleActivateQuestStep = useCallback((step: ActiveQuestStepRef) => {
    setActiveQuestStep(step);
    setActiveTab('live');
  }, []);

  const handleQuestUpdated = useCallback((updatedQuest: QuestWithProgress) => {
    setQuests((prev) =>
      prev.map((quest) => (quest.id === updatedQuest.id ? updatedQuest : quest))
    );
  }, []);

  const handleQuestsChanged = useCallback(async () => {
    const nextQuests = await window.maxScope.listQuests();
    setQuests(nextQuests);
    setActiveQuestStep((prev) => {
      if (!prev) {
        return null;
      }
      const matchedQuest = nextQuests.find((quest) => quest.id === prev.questId);
      const matchedStep = matchedQuest?.steps.find((step) => step.id === prev.stepId);
      if (!matchedQuest || !matchedStep) {
        return null;
      }
      return {
        questId: matchedQuest.id,
        questTitle: matchedQuest.title,
        stepId: matchedStep.id,
        stepPrompt: matchedStep.prompt
      };
    });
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
      setLoadError(
        err instanceof Error ? err.message : translateKey(activeLocale, 'app.switchWorkspaceError')
      );
    }
  };

  if (loading) {
    return (
      <I18nProvider locale={activeLocale}>
        <div className="flex h-full items-center justify-center bg-lab-bg text-slate-600">
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-lab-teal to-lab-indigo text-white shadow-sm">
              <Microscope className="h-6 w-6 animate-pulse" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold">
              {translateKey(activeLocale, 'app.openingDesktop')}
            </p>
          </div>
        </div>
      </I18nProvider>
    );
  }

  if (!settings) {
    return (
      <I18nProvider locale={activeLocale}>
        <div className="flex h-full items-center justify-center bg-lab-bg p-6">
          <div className="max-w-md rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm">
            <h1 className="text-lg font-bold text-slate-900">
              {translateKey(activeLocale, 'app.loadErrorTitle')}
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {loadError ?? translateKey(activeLocale, 'app.loadErrorFallback')}
            </p>
            <button
              type="button"
              onClick={() => void loadInitial()}
              className="mt-4 inline-flex items-center justify-center rounded-xl bg-lab-teal px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-teal-700"
            >
              {translateKey(activeLocale, 'common.retry')}
            </button>
          </div>
        </div>
      </I18nProvider>
    );
  }

  return (
    <I18nProvider locale={settings.language}>
      <div className="flex h-full flex-col bg-lab-bg text-slate-900">
        <TopNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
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
              {translateKey(settings.language, 'common.dismiss')}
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
              onRecordingChange={setIsRecording}
            />
          )}

          {activeTab === 'notebook' && (
            <FieldNotebookView
              specimens={specimens}
              selectedSpecimenId={selectedSpecimenId}
              ageLevel={settings.ageLevel}
              hasApiKey={Boolean(settings.apiKeys[settings.activeProvider]?.configured)}
              activeQuestStep={activeQuestStep}
              onSelectSpecimen={setSelectedSpecimenId}
              onOpenSettings={() => openSettings('ai')}
              onOpenLiveScope={() => setActiveTab('live')}
              onSpecimenUpdated={handleSpecimenUpdated}
              onSpecimenDeleted={handleSpecimenDeleted}
              onQuestVerified={handleQuestVerified}
            />
          )}

          {activeTab === 'quests' && (
            <ScienceQuestsView
              quests={quests}
              specimens={specimens}
              ageLevel={settings.ageLevel}
              onActivateQuestStep={handleActivateQuestStep}
              onQuestsChanged={handleQuestsChanged}
              onQuestUpdated={handleQuestUpdated}
              onOpenSpecimenInNotebook={handleOpenSpecimenInNotebook}
            />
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
    </I18nProvider>
  );
}
