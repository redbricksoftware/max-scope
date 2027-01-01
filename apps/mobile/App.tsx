import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type AppStateStatus
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  detectDeviceLocale,
  getLocaleInfo,
  t as translateKey,
  type ActiveQuestStepRef,
  type AppSettingsView,
  type QuestWithProgress,
  type Specimen
} from '@max-scope/core';
import { BookOpen, Compass, Microscope, Settings } from 'lucide-react-native';
import { I18nProvider, useI18n } from './src/i18n/I18nContext';
import {
  createExpoCameraAdapter,
  createFilePreferencesAdapter
} from './src/camera/expo-camera-adapter';
import { CameraSourceManager, type PlatformInfo } from './src/camera/source-manager';
import { FieldNotebookScreen } from './src/screens/FieldNotebookScreen';
import { LiveScopeScreen, type LiveScopeScreenHandle } from './src/screens/LiveScopeScreen';
import { QuestsScreen } from './src/screens/QuestsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { formatSettingsError } from './src/screens/settings-logic';
import {
  createExpoCryptoAdapter,
  createExpoFileSystemAdapter,
  createExpoSecureStoreAdapter,
  joinUri
} from './src/storage/adapters';
import { MobileConfigStore } from './src/storage/mobile-config-store';
import { MobileStorageProvider } from './src/storage/mobile-storage';
import { theme } from './src/theme';

type AppTab = 'live' | 'notebook' | 'quests' | 'settings';

const NAV_TABS: ReadonlyArray<{
  id: AppTab;
  labelKey: 'nav.live' | 'nav.notebookShort' | 'nav.questsShort' | 'nav.settings';
}> = [
  { id: 'live', labelKey: 'nav.live' },
  { id: 'notebook', labelKey: 'nav.notebookShort' },
  { id: 'quests', labelKey: 'nav.questsShort' },
  { id: 'settings', labelKey: 'nav.settings' }
];

function detectPlatformInfo(): PlatformInfo {
  if (Platform.OS === 'ios') {
    const rawVersion = Platform.Version;
    const osVersion =
      typeof rawVersion === 'string'
        ? Number.parseFloat(rawVersion)
        : typeof rawVersion === 'number'
          ? rawVersion
          : undefined;
    return {
      platform: 'ios',
      isTablet: Boolean((Platform as { isPad?: boolean }).isPad),
      ...(osVersion !== undefined && Number.isFinite(osVersion) ? { osVersion } : {})
    };
  }
  if (Platform.OS === 'android') {
    const osVersion = typeof Platform.Version === 'number' ? Platform.Version : undefined;
    return {
      platform: 'android',
      isTablet: false,
      ...(osVersion !== undefined && Number.isFinite(osVersion) ? { osVersion } : {})
    };
  }
  return { platform: 'web', isTablet: false };
}

function getMobileRootDir(): string {
  const base = FileSystem.documentDirectory ?? 'file:///max-scope-fallback/';
  return `${joinUri(base, 'max-scope')}/`;
}

function upsertSpecimen(list: Specimen[], incoming: Specimen): Specimen[] {
  const existingIndex = list.findIndex((item) => item.id === incoming.id);
  if (existingIndex === -1) {
    return [incoming, ...list];
  }
  const next = [...list];
  next[existingIndex] = incoming;
  return next;
}

function upsertQuest(list: QuestWithProgress[], incoming: QuestWithProgress): QuestWithProgress[] {
  const existingIndex = list.findIndex((item) => item.id === incoming.id);
  if (existingIndex === -1) {
    return [...list, incoming];
  }
  const next = [...list];
  next[existingIndex] = incoming;
  return next;
}

function AppShell({
  onLocaleChange
}: {
  onLocaleChange: (locale: AppSettingsView['language']) => void;
}) {
  const { locale, isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const platform = useMemo(() => detectPlatformInfo(), []);

  const services = useMemo(() => {
    const rootDir = getMobileRootDir();
    const fsAdapter = createExpoFileSystemAdapter();
    const secureStoreAdapter = createExpoSecureStoreAdapter();
    const cryptoAdapter = createExpoCryptoAdapter();
    const storage = new MobileStorageProvider(rootDir, fsAdapter);
    const configStore = new MobileConfigStore(
      fsAdapter,
      secureStoreAdapter,
      cryptoAdapter,
      rootDir,
      Date.now,
      detectDeviceLocale()
    );
    const cameraManager = new CameraSourceManager({
      adapter: createExpoCameraAdapter(),
      preferences: createFilePreferencesAdapter(fsAdapter, rootDir),
      platform
    });
    return { storage, configStore, cameraManager };
  }, [platform]);

  const { storage, configStore, cameraManager } = services;

  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('live');
  const [settings, setSettings] = useState<AppSettingsView | null>(null);
  const [specimens, setSpecimens] = useState<Specimen[]>([]);
  const [quests, setQuests] = useState<QuestWithProgress[]>([]);
  const [selectedSpecimenId, setSelectedSpecimenId] = useState<string | null>(null);
  const [activeQuestStep, setActiveQuestStep] = useState<ActiveQuestStepRef | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(() => configStore.isPinUnlocked());
  const [isLiveRecording, setIsLiveRecording] = useState(false);

  const liveScopeRef = useRef<LiveScopeScreenHandle | null>(null);
  const activeTabRef = useRef<AppTab>(activeTab);
  const previousNonSettingsTabRef = useRef<AppTab>('live');
  const tabSwitchInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  activeTabRef.current = activeTab;
  if (activeTab !== 'settings') {
    previousNonSettingsTabRef.current = activeTab;
  }

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setInitError(null);
    try {
      const [loadedSettings, loadedSpecimens, loadedQuests] = await Promise.all([
        configStore.getSettingsView(),
        storage.listSpecimens(),
        storage.listQuests()
      ]);
      if (!mountedRef.current) {
        return;
      }
      setSettings(loadedSettings);
      cameraManager.setLocale(loadedSettings.language);
      onLocaleChange(loadedSettings.language);
      setSpecimens(loadedSpecimens);
      setQuests(loadedQuests);
      setPinUnlocked(configStore.isPinUnlocked());
    } catch (err) {
      if (mountedRef.current) {
        setInitError(
          formatSettingsError(err, translateKey(locale, 'app.storageInitError'))
        );
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [cameraManager, configStore, storage, onLocaleChange, locale]);

  useEffect(() => {
    mountedRef.current = true;
    void bootstrap();
    return () => {
      mountedRef.current = false;
      cameraManager.dispose();
    };
  }, [bootstrap, cameraManager]);

  // Fail-closed PIN lock whenever the app transitions away from active foreground.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active') {
        configStore.lockPin();
        setPinUnlocked(false);
      }
    });
    return () => {
      subscription.remove();
    };
  }, [configStore]);

  const reloadQuests = useCallback(async () => {
    try {
      const updatedQuests = await storage.listQuests();
      if (mountedRef.current) {
        setQuests(updatedQuests);
      }
    } catch {
      // Retain last known quests list if reloading fails transiently.
    }
  }, [storage]);

  const lockPinSession = useCallback(() => {
    configStore.lockPin();
    setPinUnlocked(false);
  }, [configStore]);

  const switchTab = useCallback(
    async (nextTab: AppTab): Promise<boolean> => {
      const currentTab = activeTabRef.current;
      if (nextTab === currentTab || tabSwitchInFlightRef.current) {
        return nextTab === currentTab;
      }

      tabSwitchInFlightRef.current = true;
      try {
        if (currentTab === 'live' && liveScopeRef.current?.isRecording()) {
          const canLeave = await liveScopeRef.current.confirmLeaveIfRecording();
          if (!canLeave) {
            return false;
          }
          setIsLiveRecording(false);
        }

        if (currentTab === 'settings' && nextTab !== 'settings') {
          lockPinSession();
        }

        if (mountedRef.current) {
          setActiveTab(nextTab);
        }
        return true;
      } finally {
        tabSwitchInFlightRef.current = false;
      }
    },
    [lockPinSession]
  );

  const handleSpecimenCreated = useCallback((specimen: Specimen) => {
    setSpecimens((prev) => upsertSpecimen(prev, specimen));
  }, []);

  const handleSpecimenUpdated = useCallback((specimen: Specimen) => {
    setSpecimens((prev) => upsertSpecimen(prev, specimen));
  }, []);

  const handleSpecimenDeleted = useCallback(
    (specimenId: string) => {
      setSpecimens((prev) => prev.filter((item) => item.id !== specimenId));
      setSelectedSpecimenId((current) => (current === specimenId ? null : current));
      void reloadQuests();
    },
    [reloadQuests]
  );

  const handleQuestUpdated = useCallback((quest: QuestWithProgress) => {
    setQuests((prev) => upsertQuest(prev, quest));
  }, []);

  const handleQuestVerified = useCallback(
    (quest: QuestWithProgress, specimen?: Specimen) => {
      handleQuestUpdated(quest);
      if (specimen) {
        handleSpecimenUpdated(specimen);
      }
    },
    [handleQuestUpdated, handleSpecimenUpdated]
  );

  const handleOpenSpecimenInNotebook = useCallback(
    (specimenId: string) => {
      void switchTab('notebook').then((switched) => {
        if (switched && mountedRef.current) {
          setSelectedSpecimenId(specimenId);
        }
      });
    },
    [switchTab]
  );

  const handleActivateQuestStep = useCallback(
    (step: ActiveQuestStepRef) => {
      void switchTab('live').then((switched) => {
        if (switched && mountedRef.current) {
          setActiveQuestStep(step);
        }
      });
    },
    [switchTab]
  );

  const handleOpenSettings = useCallback(() => {
    void switchTab('settings');
  }, [switchTab]);

  const handleLeaveSettings = useCallback(() => {
    const fallbackTab =
      previousNonSettingsTabRef.current !== 'settings'
        ? previousNonSettingsTabRef.current
        : 'live';
    void switchTab(fallbackTab);
  }, [switchTab]);

  const handlePinUnlockedChanged = useCallback(
    (unlocked: boolean) => {
      if (!unlocked) {
        configStore.lockPin();
      }
      setPinUnlocked(unlocked && configStore.isPinUnlocked());
    },
    [configStore]
  );

  const handleSettingsUpdated = useCallback(
    (next: AppSettingsView) => {
      setSettings(next);
      onLocaleChange(next.language);
      cameraManager.setLocale(next.language);
    },
    [cameraManager, onLocaleChange]
  );

  if (loading) {
    return (
      <SafeAreaView
        style={[styles.centerContainer, { direction: isRTL ? 'rtl' : 'ltr' }]}
        edges={['top', 'bottom', 'left', 'right']}
      >
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color={theme.colors.teal} />
        <Text style={styles.loadingText}>{t('app.openingMobile')}</Text>
      </SafeAreaView>
    );
  }

  if (initError || !settings) {
    return (
      <SafeAreaView
        style={[styles.centerContainer, { direction: isRTL ? 'rtl' : 'ltr' }]}
        edges={['top', 'bottom', 'left', 'right']}
      >
        <StatusBar style="dark" />
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>{t('app.loadErrorTitleMobile')}</Text>
          <Text style={styles.errorBody}>
            {initError ?? t('app.loadErrorFallbackMobile')}
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => void bootstrap()}
            accessibilityRole="button"
          >
            <Text style={styles.retryButtonText}>{t('common.retry')}</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.root, { direction: isRTL ? 'rtl' : 'ltr' }]}
      edges={['top', 'left', 'right']}
    >
      <StatusBar style="dark" />

      <View style={styles.screenContainer}>
        {activeTab === 'live' ? (
          <LiveScopeScreen
            ref={liveScopeRef}
            storage={storage}
            configStore={configStore}
            sourceManager={cameraManager}
            settings={settings}
            platform={platform}
            activeQuestStep={activeQuestStep}
            onClearActiveQuestStep={() => setActiveQuestStep(null)}
            onOpenSettings={handleOpenSettings}
            onSpecimenCreated={handleSpecimenCreated}
            onSpecimenUpdated={handleSpecimenUpdated}
            onQuestVerified={handleQuestVerified}
            onOpenSpecimenInNotebook={handleOpenSpecimenInNotebook}
            onRecordingChange={setIsLiveRecording}
          />
        ) : activeTab === 'notebook' ? (
          <FieldNotebookScreen
            specimens={specimens}
            selectedSpecimenId={selectedSpecimenId}
            storage={storage}
            configStore={configStore}
            settings={settings}
            activeQuestStep={activeQuestStep}
            onSelectSpecimen={setSelectedSpecimenId}
            onOpenSettings={handleOpenSettings}
            onSpecimenUpdated={handleSpecimenUpdated}
            onSpecimenDeleted={handleSpecimenDeleted}
            onQuestVerified={handleQuestVerified}
          />
        ) : activeTab === 'quests' ? (
          <QuestsScreen
            quests={quests}
            specimens={specimens}
            storage={storage}
            configStore={configStore}
            settings={settings}
            onActivateQuestStep={handleActivateQuestStep}
            onQuestsChanged={reloadQuests}
            onQuestUpdated={handleQuestUpdated}
            onOpenSpecimenInNotebook={handleOpenSpecimenInNotebook}
            onOpenSettings={handleOpenSettings}
          />
        ) : (
          <SettingsScreen
            storage={storage}
            configStore={configStore}
            settings={settings}
            specimens={specimens}
            isPinUnlocked={pinUnlocked}
            onPinUnlockedChanged={handlePinUnlockedChanged}
            onSettingsUpdated={handleSettingsUpdated}
            onRequestLeaveSettings={handleLeaveSettings}
          />
        )}
      </View>

      {/* Bottom Tab Navigation */}
      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, 8) }
        ]}
        accessibilityRole="tablist"
      >
        {NAV_TABS.map(({ id, labelKey }) => {
          const active = activeTab === id;
          const label = t(labelKey);
          const iconColor = active ? theme.colors.teal : theme.colors.textMuted;
          return (
            <TouchableOpacity
              key={id}
              style={styles.tabItem}
              onPress={() => void switchTab(id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={label}
            >
              <View style={styles.tabIconWrap}>
                {id === 'live' ? (
                  <Microscope size={22} color={iconColor} />
                ) : id === 'notebook' ? (
                  <BookOpen size={22} color={iconColor} />
                ) : id === 'quests' ? (
                  <Compass size={22} color={iconColor} />
                ) : (
                  <Settings size={22} color={iconColor} />
                )}
                {id === 'live' && isLiveRecording ? <View style={styles.recordingDot} /> : null}
              </View>
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  const [locale, setLocale] = useState<AppSettingsView['language']>(() =>
    getLocaleInfo(detectDeviceLocale()).code
  );
  return (
    <SafeAreaProvider>
      <I18nProvider locale={locale}>
        <AppShell onLocaleChange={setLocale} />
      </I18nProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  screenContainer: {
    flex: 1
  },
  centerContainer: {
    flex: 1,
    backgroundColor: theme.colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.lg,
    gap: 12
  },
  loadingText: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.colors.textSecondary
  },
  errorCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    gap: 10,
    alignItems: 'center'
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.slate
  },
  errorBody: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  retryButton: {
    marginTop: 4,
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.teal,
    alignItems: 'center',
    justifyContent: 'center'
  },
  retryButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: 8,
    paddingHorizontal: 6
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3
  },
  tabIconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center'
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.textMuted
  },
  tabLabelActive: {
    color: theme.colors.tealDark
  },
  recordingDot: {
    position: 'absolute',
    top: -2,
    right: -6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.danger
  }
});
