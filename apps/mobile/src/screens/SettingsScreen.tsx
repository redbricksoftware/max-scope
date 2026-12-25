import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import {
  DEFAULT_MODELS,
  FALLBACK_MODELS,
  createAIProvider,
  isRecommendedModel,
  type AIModelOption,
  type AgeLevel,
  type AppSettingsView,
  type BYOKProviderKind,
  type Specimen,
  type WorkspaceInfo
} from '@max-scope/core';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FileText,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2
} from 'lucide-react-native';
import { PinLockModal } from '../components/PinLockModal';
import type { MobileConfigStore } from '../storage/mobile-config-store';
import type { MobileStorageProvider, WorkspaceSummary } from '../storage/mobile-storage';
import { theme } from '../theme';
import {
  OPENAI_MICROSCOPE_TIP,
  PROVIDER_LIST,
  formatActiveProviderBanner,
  formatSettingsError,
  getProviderMeta,
  getStorageSummaryStats,
  groupModelsForPicker,
  sanitizePinInput,
  shouldGateSettingsAccess,
  validateNewPinPair,
  validatePinEntry
} from './settings-logic';

export type SettingsTab = 'ai' | 'storage' | 'security';

export interface SettingsScreenProps {
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  settings: AppSettingsView;
  specimens: Specimen[];
  isPinUnlocked: boolean;
  onPinUnlockedChanged: (unlocked: boolean) => void;
  onSettingsUpdated: (next: AppSettingsView) => void;
  onRequestLeaveSettings?: () => void;
  initialTab?: SettingsTab;
  notice?: string | null;
}

const AGE_LEVELS: ReadonlyArray<{ value: AgeLevel; label: string }> = [
  { value: '6-9', label: 'Ages 6–9' },
  { value: '10-13', label: 'Ages 10–13' },
  { value: '14+', label: 'Ages 14+' }
];

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'ai', label: 'AI Provider' },
  { id: 'storage', label: 'Storage' },
  { id: 'security', label: 'Parent Lock' }
];

function getInitialSelectedProvider(settings: AppSettingsView): BYOKProviderKind {
  if (settings.apiKeys[settings.activeProvider]?.configured) {
    return settings.activeProvider;
  }
  const firstConfigured = PROVIDER_LIST.find((p) => settings.apiKeys[p.id]?.configured);
  return firstConfigured ? firstConfigured.id : PROVIDER_LIST[0].id;
}

function buildExportSummaryText(summary: WorkspaceSummary): string {
  const lines = [
    `Max-Scope Workspace Summary (${summary.workspaceName})`,
    `Exported: ${summary.exportedAt}`,
    `Specimens: ${summary.specimenCount} (${summary.photoCount} photos, ${summary.videoCount} videos, ${summary.aiIdentifiedCount} AI identified)`,
    `Quests: ${summary.completedQuestCount} / ${summary.questCount} complete (${summary.completedStepCount} steps done)`,
    '',
    'Saved Specimens (spoiler-safe):'
  ];
  if (summary.specimens.length === 0) {
    lines.push('- None yet');
  } else {
    for (const item of summary.specimens) {
      const label = item.revealed ? item.displayTitle : 'Mystery Specimen';
      const note = item.notes.trim() ? ` — ${item.notes.trim()}` : '';
      lines.push(`- [${item.type}] ${label}${note}`);
    }
  }
  return lines.join('\n');
}

/**
 * 3-tab mobile Settings screen mirroring desktop:
 * - AI Provider (3-step flow, active banner, curated top-6 picker, Refresh, Test Connection)
 * - Storage (local workspace path, specimen breakdown, spoiler-safe summary export)
 * - Parent Lock (enable, change, disable, and forgot-PIN reset that clears API keys)
 */
export function SettingsScreen({
  storage,
  configStore,
  settings,
  specimens,
  isPinUnlocked,
  onPinUnlockedChanged,
  onSettingsUpdated,
  onRequestLeaveSettings,
  initialTab = 'ai',
  notice
}: SettingsScreenProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [selectedProvider, setSelectedProvider] = useState<BYOKProviderKind>(() =>
    getInitialSelectedProvider(settings)
  );
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<BYOKProviderKind, string>>({
    anthropic: '',
    gemini: '',
    openai: ''
  });
  const [modelDrafts, setModelDrafts] = useState<Record<BYOKProviderKind, string>>({
    anthropic: settings.models.anthropic,
    gemini: settings.models.gemini,
    openai: settings.models.openai
  });
  const [modelOptions, setModelOptions] = useState<Record<BYOKProviderKind, AIModelOption[]>>({
    anthropic: [...FALLBACK_MODELS.anthropic],
    gemini: [...FALLBACK_MODELS.gemini],
    openai: [...FALLBACK_MODELS.openai]
  });
  const [modelSources, setModelSources] = useState<Record<BYOKProviderKind, 'live' | 'fallback'>>({
    anthropic: 'fallback',
    gemini: 'fallback',
    openai: 'fallback'
  });
  const [modelErrors, setModelErrors] = useState<Partial<Record<BYOKProviderKind, string>>>({});
  const [loadingModelsFor, setLoadingModelsFor] = useState<BYOKProviderKind | null>(null);
  const [aiStatus, setAiStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Storage tab state.
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceInfo | null>(null);
  const [exportedSummary, setExportedSummary] = useState<WorkspaceSummary | null>(null);
  const [storageStatus, setStorageStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  // Parent Lock tab state.
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [currentPinForChange, setCurrentPinForChange] = useState('');
  const [currentPinForDisable, setCurrentPinForDisable] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [securityStatus, setSecurityStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const mountedRef = useRef(true);
  const fetchedLiveRef = useRef<Set<BYOKProviderKind>>(new Set());
  const modelFetchSeqRef = useRef(0);

  // Fail-closed: require both prop state and live configStore unlocked flag.
  const isLocked = shouldGateSettingsAccess(settings, isPinUnlocked && configStore.isPinUnlocked());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      modelFetchSeqRef.current += 1;
    };
  }, []);

  // Clear transient secrets whenever Settings locks.
  useEffect(() => {
    if (isLocked) {
      setApiKeyDrafts({ anthropic: '', gemini: '', openai: '' });
      setNewPin('');
      setConfirmPin('');
      setCurrentPinForChange('');
      setCurrentPinForDisable('');
      setShowResetConfirm(false);
    }
  }, [isLocked]);

  // Keep model drafts aligned when settings change externally.
  useEffect(() => {
    setModelDrafts({
      anthropic: settings.models.anthropic,
      gemini: settings.models.gemini,
      openai: settings.models.openai
    });
  }, [settings.models.anthropic, settings.models.gemini, settings.models.openai]);

  // Refresh workspace info when Storage tab opens.
  useEffect(() => {
    if (isLocked || activeTab !== 'storage') {
      return;
    }
    let cancelled = false;
    void storage
      .getWorkspaceInfo()
      .then((info) => {
        if (!cancelled && mountedRef.current) {
          setWorkspaceInfo(info);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeTab, isLocked, specimens.length, storage]);

  const fetchModelsForProvider = useCallback(
    async (provider: BYOKProviderKind, draftApiKey?: string) => {
      const seq = (modelFetchSeqRef.current += 1);
      setLoadingModelsFor(provider);
      setModelErrors((prev) => {
        const next = { ...prev };
        delete next[provider];
        return next;
      });
      try {
        const key =
          draftApiKey && draftApiKey.trim().length > 0
            ? draftApiKey.trim()
            : await configStore.getDecryptedApiKey(provider);
        if (!key) {
          if (seq === modelFetchSeqRef.current && mountedRef.current) {
            setModelOptions((prev) => ({
              ...prev,
              [provider]: [...FALLBACK_MODELS[provider]]
            }));
            setModelSources((prev) => ({ ...prev, [provider]: 'fallback' }));
            setModelErrors((prev) => ({
              ...prev,
              [provider]: `Add a ${getProviderMeta(provider).name} API key to load live models.`
            }));
          }
          return;
        }

        const ai = createAIProvider(
          provider,
          key,
          settings.models[provider] || DEFAULT_MODELS[provider]
        );
        const rawModels = await ai.listModels();
        if (seq !== modelFetchSeqRef.current || !mountedRef.current) {
          return;
        }
        const grouped = groupModelsForPicker(provider, rawModels);
        const curated = [...grouped.recommended, ...grouped.other];
        setModelOptions((prev) => ({
          ...prev,
          [provider]: curated.length > 0 ? curated : [...FALLBACK_MODELS[provider]]
        }));
        setModelSources((prev) => ({
          ...prev,
          [provider]: curated.length > 0 ? 'live' : 'fallback'
        }));
        if (curated.length > 0) {
          fetchedLiveRef.current.add(provider);
        }
      } catch (err) {
        if (seq !== modelFetchSeqRef.current || !mountedRef.current) {
          return;
        }
        setModelSources((prev) => ({ ...prev, [provider]: 'fallback' }));
        setModelErrors((prev) => ({
          ...prev,
          [provider]: formatSettingsError(err, 'Could not fetch live models.')
        }));
      } finally {
        if (seq === modelFetchSeqRef.current && mountedRef.current) {
          setLoadingModelsFor((prev) => (prev === provider ? null : prev));
        }
      }
    },
    [configStore, settings.models]
  );

  // Auto-fetch live models once per session for a configured provider.
  useEffect(() => {
    if (isLocked || activeTab !== 'ai') {
      return;
    }
    if (!settings.apiKeys[selectedProvider]?.configured) {
      return;
    }
    if (fetchedLiveRef.current.has(selectedProvider)) {
      return;
    }
    fetchedLiveRef.current.add(selectedProvider);
    void fetchModelsForProvider(selectedProvider);
  }, [activeTab, fetchModelsForProvider, isLocked, selectedProvider, settings.apiKeys]);

  const storageStats = useMemo(() => getStorageSummaryStats(specimens), [specimens]);

  const handleUnlock = useCallback(
    async (pin: string): Promise<boolean> => {
      const ok = await configStore.verifyPin(pin);
      if (ok && mountedRef.current) {
        onPinUnlockedChanged(true);
      }
      return ok;
    },
    [configStore, onPinUnlockedChanged]
  );

  const handleResetPinAndClearKeys = useCallback(async () => {
    await configStore.resetPinAndClearKeys();
    const updated = await configStore.getSettingsView();
    if (!mountedRef.current) {
      return;
    }
    onSettingsUpdated(updated);
    onPinUnlockedChanged(false);
    setApiKeyDrafts({ anthropic: '', gemini: '', openai: '' });
    fetchedLiveRef.current.clear();
    setModelOptions({
      anthropic: [...FALLBACK_MODELS.anthropic],
      gemini: [...FALLBACK_MODELS.gemini],
      openai: [...FALLBACK_MODELS.openai]
    });
    setModelSources({
      anthropic: 'fallback',
      gemini: 'fallback',
      openai: 'fallback'
    });
    setAiStatus(null);
    setShowResetConfirm(false);
    setActiveTab('security');
    setSecurityStatus({
      kind: 'success',
      message: 'PIN removed and all saved API keys have been cleared.'
    });
  }, [configStore, onPinUnlockedChanged, onSettingsUpdated]);

  const handleSelectProvider = async (provider: BYOKProviderKind) => {
    const previous = selectedProvider;
    setSelectedProvider(provider);
    setAiStatus(null);
    if (provider === settings.activeProvider || !settings.apiKeys[provider].configured) {
      return;
    }
    setBusyAction('provider');
    try {
      const updated = await configStore.updateSettings({ activeProvider: provider });
      if (mountedRef.current) {
        onSettingsUpdated(updated);
      }
    } catch (err) {
      if (mountedRef.current) {
        setSelectedProvider(previous);
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not switch active AI provider.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleSaveApiKey = async () => {
    const meta = getProviderMeta(selectedProvider);
    const trimmed = apiKeyDrafts[selectedProvider].trim();
    if (!trimmed) {
      setAiStatus({
        kind: 'error',
        message: `Enter your ${meta.name} API key before saving.`
      });
      return;
    }
    setBusyAction('saveKey');
    setAiStatus(null);
    try {
      const updated = await configStore.saveApiKey(selectedProvider, trimmed);
      if (!mountedRef.current) {
        return;
      }
      fetchedLiveRef.current.add(selectedProvider);
      onSettingsUpdated(updated);
      setApiKeyDrafts((prev) => ({ ...prev, [selectedProvider]: '' }));
      setAiStatus({
        kind: 'success',
        message: `${meta.name} API key saved securely.`
      });
      await fetchModelsForProvider(selectedProvider);
    } catch (err) {
      if (mountedRef.current) {
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Failed to save API key.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleClearApiKey = async () => {
    const meta = getProviderMeta(selectedProvider);
    setBusyAction('clearKey');
    setAiStatus(null);
    try {
      const updated = await configStore.clearApiKey(selectedProvider);
      if (!mountedRef.current) {
        return;
      }
      onSettingsUpdated(updated);
      setApiKeyDrafts((prev) => ({ ...prev, [selectedProvider]: '' }));
      fetchedLiveRef.current.delete(selectedProvider);
      setModelOptions((prev) => ({
        ...prev,
        [selectedProvider]: [...FALLBACK_MODELS[selectedProvider]]
      }));
      setModelSources((prev) => ({ ...prev, [selectedProvider]: 'fallback' }));
      setModelErrors((prev) => {
        const next = { ...prev };
        delete next[selectedProvider];
        return next;
      });
      setAiStatus({
        kind: 'success',
        message: `${meta.name} API key cleared.`
      });
    } catch (err) {
      if (mountedRef.current) {
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Failed to clear API key.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleTestConnection = async () => {
    const meta = getProviderMeta(selectedProvider);
    setBusyAction('test');
    setAiStatus(null);
    try {
      const draft = apiKeyDrafts[selectedProvider].trim();
      const apiKey = draft.length > 0 ? draft : await configStore.getDecryptedApiKey(selectedProvider);
      if (!apiKey) {
        setAiStatus({
          kind: 'error',
          message: `Add a ${meta.name} API key before testing the connection.`
        });
        return;
      }
      const model = modelDrafts[selectedProvider].trim() || DEFAULT_MODELS[selectedProvider];
      const ai = createAIProvider(selectedProvider, apiKey, model);
      const result = await ai.testConnection();
      if (!mountedRef.current) {
        return;
      }
      if (result.ok) {
        setAiStatus({
          kind: 'success',
          message: `${meta.name} connection succeeded!`
        });
      } else {
        setAiStatus({
          kind: 'error',
          message: result.error || 'Connection test failed.'
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Connection test failed.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleSelectModel = async (nextModel: string) => {
    const trimmed = nextModel.trim() || DEFAULT_MODELS[selectedProvider];
    setModelDrafts((prev) => ({ ...prev, [selectedProvider]: trimmed }));
    setBusyAction('model');
    setAiStatus(null);
    try {
      const updated = await configStore.updateSettings({
        models: { [selectedProvider]: trimmed }
      });
      if (mountedRef.current) {
        onSettingsUpdated(updated);
        setAiStatus({
          kind: 'success',
          message: `Model updated to ${trimmed}.`
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setModelDrafts((prev) => ({
          ...prev,
          [selectedProvider]: settings.models[selectedProvider]
        }));
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not save model selection.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleSelectAgeLevel = async (ageLevel: AgeLevel) => {
    if (ageLevel === settings.ageLevel) {
      return;
    }
    setBusyAction('age');
    try {
      const updated = await configStore.updateSettings({ ageLevel });
      if (mountedRef.current) {
        onSettingsUpdated(updated);
      }
    } catch (err) {
      if (mountedRef.current) {
        setAiStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not update age level.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleExportSummary = async () => {
    setBusyAction('export');
    setStorageStatus(null);
    try {
      const summary = await storage.exportWorkspaceSummary();
      if (!mountedRef.current) {
        return;
      }
      setExportedSummary(summary);
      setStorageStatus({
        kind: 'success',
        message: 'Generated spoiler-safe workspace summary.'
      });
    } catch (err) {
      if (mountedRef.current) {
        setStorageStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not export workspace summary.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleShareSummary = async () => {
    if (!exportedSummary) {
      return;
    }
    try {
      await Share.share({
        title: `Max-Scope Summary (${exportedSummary.workspaceName})`,
        message: buildExportSummaryText(exportedSummary)
      });
    } catch (err) {
      if (mountedRef.current) {
        setStorageStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not share workspace summary.')
        });
      }
    }
  };

  const applyNewPin = async (pin: string) => {
    const updated = await configStore.setPin(pin);
    onSettingsUpdated(updated);

    let unlocked = false;
    if (AppState.currentState === 'active' && mountedRef.current) {
      try {
        unlocked = await configStore.verifyPin(pin);
        if (AppState.currentState !== 'active' || !mountedRef.current) {
          configStore.lockPin();
          unlocked = false;
        }
      } catch {
        configStore.lockPin();
        unlocked = false;
      }
    } else {
      configStore.lockPin();
    }

    onPinUnlockedChanged(unlocked);
  };

  const handleEnablePin = async () => {
    setSecurityStatus(null);
    const check = validateNewPinPair(newPin, confirmPin);
    if (!check.valid) {
      setSecurityStatus({ kind: 'error', message: check.error ?? 'Invalid PIN.' });
      return;
    }
    setBusyAction('enablePin');
    try {
      await applyNewPin(newPin);
      if (!mountedRef.current) {
        return;
      }
      setNewPin('');
      setConfirmPin('');
      setSecurityStatus({
        kind: 'success',
        message: 'Parent/Teacher PIN lock enabled.'
      });
    } catch (err) {
      if (mountedRef.current) {
        setSecurityStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not enable PIN lock.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleChangePin = async () => {
    setSecurityStatus(null);
    const currentCheck = validatePinEntry(currentPinForChange);
    if (!currentCheck.valid) {
      setSecurityStatus({
        kind: 'error',
        message: 'Enter your current 4-digit PIN first.'
      });
      return;
    }
    const newCheck = validateNewPinPair(newPin, confirmPin);
    if (!newCheck.valid) {
      setSecurityStatus({ kind: 'error', message: newCheck.error ?? 'Invalid new PIN.' });
      return;
    }
    setBusyAction('changePin');
    try {
      const verified = await configStore.verifyPin(currentPinForChange);
      if (!verified) {
        if (mountedRef.current) {
          setSecurityStatus({ kind: 'error', message: 'Current PIN is incorrect.' });
        }
        return;
      }
      await applyNewPin(newPin);
      if (!mountedRef.current) {
        return;
      }
      setCurrentPinForChange('');
      setNewPin('');
      setConfirmPin('');
      setSecurityStatus({
        kind: 'success',
        message: 'Parent/Teacher PIN updated.'
      });
    } catch (err) {
      if (mountedRef.current) {
        setSecurityStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not update PIN.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleDisablePin = async () => {
    setSecurityStatus(null);
    const check = validatePinEntry(currentPinForDisable);
    if (!check.valid) {
      setSecurityStatus({
        kind: 'error',
        message: 'Enter your current 4-digit PIN to disable the lock.'
      });
      return;
    }
    setBusyAction('disablePin');
    try {
      const updated = await configStore.disablePin(currentPinForDisable);
      if (!mountedRef.current) {
        return;
      }
      onSettingsUpdated(updated);
      onPinUnlockedChanged(false);
      setCurrentPinForDisable('');
      setSecurityStatus({
        kind: 'success',
        message: 'Parent/Teacher PIN lock disabled.'
      });
    } catch (err) {
      if (mountedRef.current) {
        setSecurityStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Could not disable PIN lock.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const handleResetInsideSecurityTab = async () => {
    setBusyAction('resetPin');
    setSecurityStatus(null);
    try {
      await handleResetPinAndClearKeys();
    } catch (err) {
      if (mountedRef.current) {
        setSecurityStatus({
          kind: 'error',
          message: formatSettingsError(err, 'Failed to reset PIN and clear saved keys.')
        });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  if (isLocked) {
    return (
      <View style={styles.lockedPlaceholder}>
        <Lock size={30} color="#B45309" />
        <Text style={styles.lockedPlaceholderTitle}>Settings Locked</Text>
        <Text style={styles.lockedPlaceholderBody}>
          Enter your Parent/Teacher PIN to manage AI keys, storage, and safety lock settings.
        </Text>
        <PinLockModal
          visible
          notice={notice}
          onUnlock={handleUnlock}
          onResetPinAndClearKeys={handleResetPinAndClearKeys}
          onClose={onRequestLeaveSettings}
        />
      </View>
    );
  }

  const activeProviderMeta = getProviderMeta(selectedProvider);
  const activeKeyStatus = settings.apiKeys[selectedProvider];
  const activeKeyDraft = apiKeyDrafts[selectedProvider];
  const currentModel = modelDrafts[selectedProvider].trim() || settings.models[selectedProvider];
  const bannerText = formatActiveProviderBanner(settings, selectedProvider, currentModel);
  const groupedModels = groupModelsForPicker(
    selectedProvider,
    modelOptions[selectedProvider] ?? [...FALLBACK_MODELS[selectedProvider]]
  );
  const hasCurrentInGrouped =
    groupedModels.recommended.some((m) => m.id === currentModel) ||
    groupedModels.other.some((m) => m.id === currentModel);
  const selectedIsRecommended = isRecommendedModel(selectedProvider, currentModel);

  const renderModelOptionCard = (option: AIModelOption, recommended: boolean) => {
    const selected = option.id === currentModel;
    return (
      <TouchableOpacity
        key={option.id}
        style={[styles.modelCard, selected && styles.modelCardSelected]}
        onPress={() => void handleSelectModel(option.id)}
        disabled={busyAction !== null}
        accessibilityRole="button"
        accessibilityState={{ selected }}
      >
        <View style={styles.modelCardCopy}>
          <Text style={styles.modelCardLabel}>
            {recommended ? '★ ' : ''}
            {option.label}
          </Text>
          <Text style={styles.modelCardId}>{option.id}</Text>
        </View>
        {selected ? (
          <View style={styles.selectedPill}>
            <Text style={styles.selectedPillText}>Active</Text>
          </View>
        ) : null}
      </TouchableOpacity>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerIcon}>
          <ShieldCheck size={22} color={theme.colors.teal} />
        </View>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle}>Settings</Text>
          <Text style={styles.headerSubtitle}>
            AI providers, local storage, and Parent/Teacher PIN lock
          </Text>
        </View>
      </View>

      {/* 3 Section Tabs */}
      <View style={styles.tabBar} accessibilityRole="tablist">
        {SETTINGS_TABS.map(({ id, label }) => {
          const selected = activeTab === id;
          return (
            <TouchableOpacity
              key={id}
              style={[styles.tabButton, selected && styles.tabButtonActive]}
              onPress={() => setActiveTab(id)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
            >
              {id === 'ai' ? (
                <KeyRound
                  size={15}
                  color={selected ? theme.colors.teal : theme.colors.textSecondary}
                />
              ) : id === 'storage' ? (
                <HardDrive
                  size={15}
                  color={selected ? theme.colors.teal : theme.colors.textSecondary}
                />
              ) : (
                <ShieldCheck
                  size={15}
                  color={selected ? theme.colors.teal : theme.colors.textSecondary}
                />
              )}
              <Text style={[styles.tabLabel, selected && styles.tabLabelActive]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {notice ? (
          <View style={styles.noticeBanner}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {/* TAB 1: AI Provider */}
        {activeTab === 'ai' ? (
          <View style={styles.sectionStack}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionHeaderCopy}>
                <Text style={styles.sectionTitle}>AI Discovery Provider</Text>
                <Text style={styles.sectionSubtitle}>
                  Bring your own API key. Live capture works 100% offline with zero keys.
                </Text>
              </View>
              <View style={styles.byokPill}>
                <Text style={styles.byokPillText}>BYOK</Text>
              </View>
            </View>

            {/* Unmistakable Active Summary Strip */}
            <View
              style={[
                styles.summaryStrip,
                activeKeyStatus.configured ? styles.summaryStripReady : styles.summaryStripWarn
              ]}
            >
              {activeKeyStatus.configured ? (
                <CheckCircle2 size={18} color={theme.colors.success} />
              ) : (
                <KeyRound size={18} color="#B45309" />
              )}
              <Text
                style={[
                  styles.summaryStripText,
                  activeKeyStatus.configured
                    ? styles.summaryStripTextReady
                    : styles.summaryStripTextWarn
                ]}
              >
                {bannerText}
              </Text>
              {activeKeyStatus.configured ? (
                <View style={styles.readyBadge}>
                  <Text style={styles.readyBadgeText}>Ready</Text>
                </View>
              ) : null}
            </View>

            {/* Step 1: Pick a provider */}
            <View style={styles.stepCard}>
              <View style={styles.stepHeader}>
                <View style={styles.stepBadgeDone}>
                  <CheckCircle2 size={14} color="#065F46" />
                </View>
                <View style={styles.stepHeaderCopy}>
                  <Text style={styles.stepTitle}>1. Pick a provider</Text>
                  <Text style={styles.stepSubtitle}>
                    Choose which AI service analyzes microscope photos.
                  </Text>
                </View>
              </View>

              <View style={styles.providerGrid}>
                {PROVIDER_LIST.map((provider) => {
                  const selected = selectedProvider === provider.id;
                  const configured = settings.apiKeys[provider.id].configured;
                  return (
                    <TouchableOpacity
                      key={provider.id}
                      style={[
                        styles.providerCard,
                        selected && styles.providerCardSelected,
                        busyAction !== null && styles.disabled
                      ]}
                      onPress={() => void handleSelectProvider(provider.id)}
                      disabled={busyAction !== null}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <View style={styles.providerTopRow}>
                        <Text style={styles.providerName}>{provider.name}</Text>
                        {selected ? (
                          <View style={styles.selectedPill}>
                            <Text style={styles.selectedPillText}>Selected</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.providerSubtitle}>{provider.subtitle}</Text>
                      <View style={styles.providerKeyRow}>
                        <View
                          style={[
                            styles.statusDot,
                            configured ? styles.statusDotReady : styles.statusDotIdle
                          ]}
                        />
                        <Text
                          style={[
                            styles.providerKeyLabel,
                            configured ? styles.providerKeyLabelReady : styles.providerKeyLabelIdle
                          ]}
                        >
                          {configured ? 'Key saved' : 'No key'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}

                <View style={styles.providerCardDisabled} accessibilityState={{ disabled: true }}>
                  <View style={styles.inlineRow}>
                    <Sparkles size={13} color={theme.colors.textMuted} />
                    <Text style={styles.providerDisabledTitle}>Max-Scope Cloud</Text>
                  </View>
                  <Text style={styles.providerDisabledSub}>Coming Soon</Text>
                </View>
              </View>
            </View>

            {/* Step 2: API Key */}
            <View style={styles.stepCardMuted}>
              <View style={styles.stepHeader}>
                <View
                  style={activeKeyStatus.configured ? styles.stepBadgeDone : styles.stepBadgeIdle}
                >
                  {activeKeyStatus.configured ? (
                    <CheckCircle2 size={14} color="#065F46" />
                  ) : (
                    <Text style={styles.stepBadgeNumber}>2</Text>
                  )}
                </View>
                <View style={styles.stepHeaderCopy}>
                  <Text style={styles.stepTitle}>2. {activeProviderMeta.name} API key</Text>
                  <Text style={styles.stepSubtitle}>
                    Encrypted in iOS Keychain / Android Keystore. Never stored in plaintext.
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.keyStatusBadge,
                  activeKeyStatus.configured ? styles.keyStatusSaved : styles.keyStatusNeeded
                ]}
              >
                <Text
                  style={[
                    styles.keyStatusText,
                    activeKeyStatus.configured
                      ? styles.keyStatusTextSaved
                      : styles.keyStatusTextNeeded
                  ]}
                >
                  {activeKeyStatus.configured
                    ? activeKeyStatus.last4
                      ? `Saved securely (••••${activeKeyStatus.last4})`
                      : 'Saved securely'
                    : 'Key needed'}
                </Text>
              </View>

              <TextInput
                style={styles.textInput}
                value={activeKeyDraft}
                onChangeText={(value) =>
                  setApiKeyDrafts((prev) => ({ ...prev, [selectedProvider]: value }))
                }
                placeholder={
                  activeKeyStatus.configured
                    ? 'Enter a new key to replace saved key'
                    : activeProviderMeta.placeholder
                }
                placeholderTextColor={theme.colors.textMuted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={`${activeProviderMeta.name} API Key`}
              />

              <View style={styles.actionButtonsRow}>
                <TouchableOpacity
                  style={[styles.primaryButton, busyAction !== null && styles.disabled]}
                  onPress={() => void handleSaveApiKey()}
                  disabled={busyAction !== null}
                  accessibilityRole="button"
                >
                  {busyAction === 'saveKey' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : null}
                  <Text style={styles.primaryButtonText}>Save Key</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.secondaryButton, busyAction !== null && styles.disabled]}
                  onPress={() => void handleTestConnection()}
                  disabled={busyAction !== null}
                  accessibilityRole="button"
                >
                  {busyAction === 'test' ? (
                    <ActivityIndicator size="small" color={theme.colors.slate} />
                  ) : null}
                  <Text style={styles.secondaryButtonText}>
                    {busyAction === 'test' ? 'Testing...' : 'Test Connection'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.dangerOutlineButton,
                    (!activeKeyStatus.configured || busyAction !== null) && styles.disabled
                  ]}
                  onPress={() => void handleClearApiKey()}
                  disabled={!activeKeyStatus.configured || busyAction !== null}
                  accessibilityRole="button"
                >
                  <Trash2 size={14} color={theme.colors.danger} />
                  <Text style={styles.dangerOutlineText}>Clear Key</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Step 3: Choose Model */}
            <View style={styles.stepCardMuted}>
              <View style={styles.stepHeader}>
                <View
                  style={
                    modelSources[selectedProvider] === 'live'
                      ? styles.stepBadgeDone
                      : styles.stepBadgeIdle
                  }
                >
                  {modelSources[selectedProvider] === 'live' ? (
                    <CheckCircle2 size={14} color="#065F46" />
                  ) : (
                    <Text style={styles.stepBadgeNumber}>3</Text>
                  )}
                </View>
                <View style={styles.stepHeaderCopy}>
                  <Text style={styles.stepTitle}>3. Choose model</Text>
                  <Text style={styles.stepSubtitle}>
                    Curated top 6 vision models for {activeProviderMeta.name}.
                  </Text>
                </View>
                <TouchableOpacity
                  style={[
                    styles.refreshButton,
                    (loadingModelsFor === selectedProvider || busyAction !== null) &&
                      styles.disabled
                  ]}
                  onPress={() => void fetchModelsForProvider(selectedProvider, activeKeyDraft)}
                  disabled={loadingModelsFor === selectedProvider || busyAction !== null}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh models"
                >
                  {loadingModelsFor === selectedProvider ? (
                    <ActivityIndicator size="small" color={theme.colors.slate} />
                  ) : (
                    <RefreshCw size={14} color={theme.colors.slate} />
                  )}
                  <Text style={styles.refreshButtonText}>Refresh</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.modelMetaRow}>
                {selectedIsRecommended ? (
                  <View style={styles.recommendedPill}>
                    <Text style={styles.recommendedPillText}>
                      ★ Recommended for microscope slides
                    </Text>
                  </View>
                ) : null}
                <Text style={styles.defaultModelText}>
                  Default: {DEFAULT_MODELS[selectedProvider]}
                </Text>
              </View>

              {!hasCurrentInGrouped ? (
                <View style={styles.modelGroup}>
                  <Text style={styles.modelGroupLabel}>Current Saved Model</Text>
                  {renderModelOptionCard(
                    { id: currentModel, label: `${currentModel} (Saved)` },
                    selectedIsRecommended
                  )}
                </View>
              ) : null}

              {groupedModels.recommended.length > 0 ? (
                <View style={styles.modelGroup}>
                  <Text style={styles.modelGroupLabel}>Recommended for Microscope</Text>
                  {groupedModels.recommended.map((option) => renderModelOptionCard(option, true))}
                </View>
              ) : null}

              {groupedModels.other.length > 0 ? (
                <View style={styles.modelGroup}>
                  <Text style={styles.modelGroupLabel}>Other Models</Text>
                  {groupedModels.other.map((option) => renderModelOptionCard(option, false))}
                </View>
              ) : null}

              <Text style={styles.modelSourceNote}>
                {loadingModelsFor === selectedProvider
                  ? `Fetching live models from ${activeProviderMeta.name}...`
                  : modelErrors[selectedProvider]
                    ? `Using suggested models (${modelErrors[selectedProvider]})`
                    : modelSources[selectedProvider] === 'live'
                      ? `Showing ${groupedModels.recommended.length + groupedModels.other.length} top models from ${activeProviderMeta.name}.`
                      : activeKeyStatus.configured || activeKeyDraft.trim().length > 0
                        ? 'Showing suggested models — tap Refresh to query the provider.'
                        : `${activeProviderMeta.name} requires an API key to list live models. Showing suggested defaults.`}
              </Text>

              {selectedProvider === 'openai' && groupedModels.recommended.length === 0 ? (
                <View style={styles.tipBanner}>
                  <Text style={styles.tipText}>{OPENAI_MICROSCOPE_TIP}</Text>
                </View>
              ) : null}

              {aiStatus ? (
                <View
                  style={[
                    styles.statusBanner,
                    aiStatus.kind === 'success' ? styles.statusSuccess : styles.statusError
                  ]}
                >
                  <Text
                    style={
                      aiStatus.kind === 'success'
                        ? styles.statusSuccessText
                        : styles.statusErrorText
                    }
                  >
                    {aiStatus.message}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Explorer Age Level */}
            <View style={styles.stepCard}>
              <Text style={styles.stepTitle}>Explanation Age Level</Text>
              <Text style={styles.stepSubtitle}>
                Tunes AI Discovery vocabulary and curiosity prompts.
              </Text>
              <View style={styles.ageRow}>
                {AGE_LEVELS.map(({ value, label }) => {
                  const selected = settings.ageLevel === value;
                  return (
                    <TouchableOpacity
                      key={value}
                      style={[styles.ageChip, selected && styles.ageChipSelected]}
                      onPress={() => void handleSelectAgeLevel(value)}
                      disabled={busyAction !== null}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.ageChipText, selected && styles.ageChipTextSelected]}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}

        {/* TAB 2: Storage */}
        {activeTab === 'storage' ? (
          <View style={styles.sectionStack}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionHeaderCopy}>
                <Text style={styles.sectionTitle}>Local Device Storage</Text>
                <Text style={styles.sectionSubtitle}>
                  Photos, videos, notes, and Quests stay 100% offline on this device.
                </Text>
              </View>
              <View style={styles.localPill}>
                <Text style={styles.localPillText}>Active</Text>
              </View>
            </View>

            <View style={styles.stepCard}>
              <View style={styles.workspaceRow}>
                <View style={styles.folderIcon}>
                  <FolderOpen size={20} color="#B45309" />
                </View>
                <View style={styles.workspaceCopy}>
                  <Text style={styles.workspaceName}>
                    {workspaceInfo?.folderName ?? settings.workspaceName}
                  </Text>
                  <Text style={styles.workspacePath} selectable>
                    {workspaceInfo?.folderPath ?? settings.workspacePath}
                  </Text>
                </View>
              </View>

              <View style={styles.statsGrid}>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>
                    {workspaceInfo?.specimenCount ?? storageStats.total}
                  </Text>
                  <Text style={styles.statLabel}>Specimens</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>{storageStats.photos}</Text>
                  <Text style={styles.statLabel}>Photos</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>{storageStats.videos}</Text>
                  <Text style={styles.statLabel}>Videos</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>{storageStats.aiIdentified}</Text>
                  <Text style={styles.statLabel}>AI Analyzed</Text>
                </View>
              </View>

              <View style={styles.actionButtonsRow}>
                <TouchableOpacity
                  style={[styles.primaryButton, busyAction !== null && styles.disabled]}
                  onPress={() => void handleExportSummary()}
                  disabled={busyAction !== null}
                  accessibilityRole="button"
                >
                  {busyAction === 'export' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <FileText size={16} color="#FFFFFF" />
                  )}
                  <Text style={styles.primaryButtonText}>Export Summary</Text>
                </TouchableOpacity>

                {exportedSummary ? (
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => void handleShareSummary()}
                    accessibilityRole="button"
                  >
                    <Text style={styles.secondaryButtonText}>Share Summary</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {exportedSummary ? (
              <View style={styles.stepCardMuted}>
                <Text style={styles.stepTitle}>Spoiler-Safe Workspace Summary</Text>
                <Text style={styles.summaryPre} selectable>
                  {buildExportSummaryText(exportedSummary)}
                </Text>
              </View>
            ) : null}

            <View style={styles.cloudStubCard} accessibilityState={{ disabled: true }}>
              <View style={styles.inlineRow}>
                <Cloud size={18} color={theme.colors.textMuted} />
                <Text style={styles.cloudStubTitle}>Max-Scope Cloud Sync (Coming Soon)</Text>
              </View>
              <View style={styles.disabledPill}>
                <Text style={styles.disabledPillText}>Disabled</Text>
              </View>
            </View>

            {storageStatus ? (
              <View
                style={[
                  styles.statusBanner,
                  storageStatus.kind === 'success' ? styles.statusSuccess : styles.statusError
                ]}
              >
                <Text
                  style={
                    storageStatus.kind === 'success'
                      ? styles.statusSuccessText
                      : styles.statusErrorText
                  }
                >
                  {storageStatus.message}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* TAB 3: Parent Lock */}
        {activeTab === 'security' ? (
          <View style={styles.sectionStack}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionHeaderCopy}>
                <Text style={styles.sectionTitle}>Parent / Teacher Lock</Text>
                <Text style={styles.sectionSubtitle}>
                  Protect API keys, model choices, and storage tools with a salted 4-digit PIN.
                </Text>
              </View>
              <View style={settings.pinEnabled ? styles.pinOnPill : styles.byokPill}>
                <Text style={settings.pinEnabled ? styles.pinOnPillText : styles.byokPillText}>
                  {settings.pinEnabled ? 'PIN Enabled' : 'Unlocked'}
                </Text>
              </View>
            </View>

            {settings.pinEnabled ? (
              <>
                <View style={styles.autoLockNote}>
                  <Lock size={16} color="#92400E" />
                  <Text style={styles.autoLockNoteText}>
                    Settings re-lock automatically whenever you leave Settings or switch away from
                    Max-Scope.
                  </Text>
                </View>

                {/* Change PIN */}
                <View style={styles.stepCard}>
                  <Text style={styles.stepTitle}>Change PIN</Text>
                  <TextInput
                    style={styles.pinInput}
                    value={currentPinForChange}
                    onChangeText={(value) => setCurrentPinForChange(sanitizePinInput(value))}
                    placeholder="Current 4-digit PIN"
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                    accessibilityLabel="Current 4-digit PIN"
                  />
                  <TextInput
                    style={styles.pinInput}
                    value={newPin}
                    onChangeText={(value) => setNewPin(sanitizePinInput(value))}
                    placeholder="New 4-digit PIN"
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                    accessibilityLabel="New 4-digit PIN"
                  />
                  <TextInput
                    style={styles.pinInput}
                    value={confirmPin}
                    onChangeText={(value) => setConfirmPin(sanitizePinInput(value))}
                    placeholder="Confirm new 4-digit PIN"
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                    accessibilityLabel="Confirm new 4-digit PIN"
                  />
                  <TouchableOpacity
                    style={[styles.indigoButton, busyAction !== null && styles.disabled]}
                    onPress={() => void handleChangePin()}
                    disabled={busyAction !== null}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryButtonText}>Update PIN</Text>
                  </TouchableOpacity>
                </View>

                {/* Disable PIN */}
                <View style={styles.stepCardMuted}>
                  <Text style={styles.stepTitle}>Disable PIN Lock</Text>
                  <Text style={styles.stepSubtitle}>
                    Enter your current 4-digit PIN to remove the Settings lock.
                  </Text>
                  <TextInput
                    style={styles.pinInput}
                    value={currentPinForDisable}
                    onChangeText={(value) => setCurrentPinForDisable(sanitizePinInput(value))}
                    placeholder="Current 4-digit PIN"
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                    accessibilityLabel="PIN to disable lock"
                  />
                  <TouchableOpacity
                    style={[styles.secondaryButton, busyAction !== null && styles.disabled]}
                    onPress={() => void handleDisablePin()}
                    disabled={busyAction !== null}
                    accessibilityRole="button"
                  >
                    <Text style={styles.secondaryButtonText}>Disable PIN Lock</Text>
                  </TouchableOpacity>
                </View>

                {/* Reset PIN & Clear API Keys */}
                <View style={styles.stepCardMuted}>
                  <Text style={styles.stepTitle}>Forgot PIN / Emergency Reset</Text>
                  {!showResetConfirm ? (
                    <TouchableOpacity
                      style={styles.dangerOutlineButton}
                      onPress={() => setShowResetConfirm(true)}
                      disabled={busyAction !== null}
                      accessibilityRole="button"
                    >
                      <AlertTriangle size={15} color={theme.colors.danger} />
                      <Text style={styles.dangerOutlineText}>
                        Reset PIN &amp; Clear Saved API Keys
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <View style={styles.resetWarningBox}>
                      <Text style={styles.resetWarningTitle}>
                        This will permanently clear all saved API keys.
                      </Text>
                      <Text style={styles.resetWarningBody}>
                        Your photos, videos, notes, and Science Quests remain safe locally.
                      </Text>
                      <View style={styles.actionButtonsRow}>
                        <TouchableOpacity
                          style={styles.secondaryButton}
                          onPress={() => setShowResetConfirm(false)}
                          disabled={busyAction !== null}
                          accessibilityRole="button"
                        >
                          <Text style={styles.secondaryButtonText}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.dangerButton, busyAction !== null && styles.disabled]}
                          onPress={() => void handleResetInsideSecurityTab()}
                          disabled={busyAction !== null}
                          accessibilityRole="button"
                        >
                          <Text style={styles.primaryButtonText}>Confirm Reset</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              </>
            ) : (
              <View style={styles.stepCard}>
                <Text style={styles.stepTitle}>Enable 4-Digit PIN Lock</Text>
                <Text style={styles.stepSubtitle}>
                  Your PIN is hashed locally with a random salt before saving.
                </Text>
                <TextInput
                  style={styles.pinInput}
                  value={newPin}
                  onChangeText={(value) => setNewPin(sanitizePinInput(value))}
                  placeholder="New 4-digit PIN"
                  placeholderTextColor={theme.colors.textMuted}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                  accessibilityLabel="New 4-digit PIN"
                />
                <TextInput
                  style={styles.pinInput}
                  value={confirmPin}
                  onChangeText={(value) => setConfirmPin(sanitizePinInput(value))}
                  placeholder="Confirm 4-digit PIN"
                  placeholderTextColor={theme.colors.textMuted}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                  accessibilityLabel="Confirm 4-digit PIN"
                />
                <TouchableOpacity
                  style={[styles.indigoButton, busyAction !== null && styles.disabled]}
                  onPress={() => void handleEnablePin()}
                  disabled={busyAction !== null}
                  accessibilityRole="button"
                >
                  {busyAction === 'enablePin' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : null}
                  <Text style={styles.primaryButtonText}>Enable PIN Lock</Text>
                </TouchableOpacity>
              </View>
            )}

            {securityStatus ? (
              <View
                style={[
                  styles.statusBanner,
                  securityStatus.kind === 'success' ? styles.statusSuccess : styles.statusError
                ]}
              >
                <Text
                  style={
                    securityStatus.kind === 'success'
                      ? styles.statusSuccessText
                      : styles.statusErrorText
                  }
                >
                  {securityStatus.message}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  lockedPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.lg,
    gap: 10,
    backgroundColor: theme.colors.background
  },
  lockedPlaceholderTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.slate
  },
  lockedPlaceholderBody: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border
  },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.tealLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTextWrap: {
    flex: 1
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: theme.colors.slate
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.textMuted
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceMuted,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingHorizontal: 8
  },
  tabButton: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    paddingHorizontal: 6
  },
  tabButtonActive: {
    borderBottomColor: theme.colors.teal
  },
  tabLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary
  },
  tabLabelActive: {
    color: theme.colors.tealDark
  },
  scroll: {
    flex: 1
  },
  scrollContent: {
    padding: theme.spacing.md,
    paddingBottom: theme.spacing.xl,
    gap: 12
  },
  noticeBanner: {
    backgroundColor: theme.colors.indigoLight,
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: theme.radii.md,
    padding: 12
  },
  noticeText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.indigo
  },
  sectionStack: {
    gap: 14
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10
  },
  sectionHeaderCopy: {
    flex: 1,
    gap: 2
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.slate
  },
  sectionSubtitle: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    lineHeight: 18
  },
  byokPill: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  byokPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  localPill: {
    backgroundColor: theme.colors.tealLight,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  localPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.tealDark
  },
  pinOnPill: {
    backgroundColor: theme.colors.amberLight,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  pinOnPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E'
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  summaryStripReady: {
    backgroundColor: theme.colors.successLight,
    borderColor: '#BBF7D0'
  },
  summaryStripWarn: {
    backgroundColor: theme.colors.amberLight,
    borderColor: '#FDE68A'
  },
  summaryStripText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700'
  },
  summaryStripTextReady: {
    color: '#14532D'
  },
  summaryStripTextWarn: {
    color: '#92400E'
  },
  readyBadge: {
    backgroundColor: '#FFFFFF',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  readyBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.success,
    textTransform: 'uppercase'
  },
  stepCard: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: 12
  },
  stepCardMuted: {
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: 12
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  stepHeaderCopy: {
    flex: 1,
    gap: 2
  },
  stepBadgeDone: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepBadgeIdle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepBadgeNumber: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.slate
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.slate
  },
  stepSubtitle: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    lineHeight: 17
  },
  providerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8
  },
  providerCard: {
    width: '48%',
    flexGrow: 1,
    minHeight: 84,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    padding: 12,
    gap: 4
  },
  providerCardSelected: {
    borderColor: theme.colors.teal,
    backgroundColor: '#F0FDFA',
    borderWidth: 2
  },
  providerCardDisabled: {
    width: '48%',
    flexGrow: 1,
    minHeight: 84,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.md,
    padding: 12,
    justifyContent: 'center',
    gap: 4,
    opacity: 0.75
  },
  providerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6
  },
  providerName: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.colors.slate
  },
  providerSubtitle: {
    fontSize: 12,
    color: theme.colors.textMuted
  },
  providerKeyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  statusDotReady: {
    backgroundColor: theme.colors.success
  },
  statusDotIdle: {
    backgroundColor: '#CBD5E1'
  },
  providerKeyLabel: {
    fontSize: 11,
    fontWeight: '600'
  },
  providerKeyLabelReady: {
    color: '#15803D'
  },
  providerKeyLabelIdle: {
    color: theme.colors.textMuted
  },
  providerDisabledTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.textMuted
  },
  providerDisabledSub: {
    fontSize: 11,
    color: theme.colors.textMuted
  },
  selectedPill: {
    backgroundColor: theme.colors.teal,
    borderRadius: theme.radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 2
  },
  selectedPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  keyStatusBadge: {
    alignSelf: 'flex-start',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  keyStatusSaved: {
    backgroundColor: '#D1FAE5'
  },
  keyStatusNeeded: {
    backgroundColor: theme.colors.amberLight
  },
  keyStatusText: {
    fontSize: 12,
    fontWeight: '700'
  },
  keyStatusTextSaved: {
    color: '#065F46'
  },
  keyStatusTextNeeded: {
    color: '#92400E'
  },
  textInput: {
    minHeight: 46,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    fontSize: 14,
    color: theme.colors.slate
  },
  pinInput: {
    minHeight: 46,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 3,
    textAlign: 'center',
    color: theme.colors.slate
  },
  actionButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8
  },
  primaryButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.teal,
    borderRadius: theme.radii.md,
    paddingHorizontal: 16
  },
  primaryButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  indigoButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.indigo,
    borderRadius: theme.radii.md,
    paddingHorizontal: 16
  },
  secondaryButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: 14
  },
  secondaryButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.slate
  },
  dangerOutlineButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: theme.radii.md,
    paddingHorizontal: 14
  },
  dangerOutlineText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.danger
  },
  dangerButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: theme.colors.danger,
    borderRadius: theme.radii.md,
    paddingHorizontal: 16
  },
  disabled: {
    opacity: 0.5
  },
  refreshButton: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: 10
  },
  refreshButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.slate
  },
  modelMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8
  },
  recommendedPill: {
    backgroundColor: '#D1FAE5',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4
  },
  recommendedPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46'
  },
  defaultModelText: {
    fontSize: 11,
    color: theme.colors.textMuted
  },
  modelGroup: {
    gap: 8
  },
  modelGroupLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    color: theme.colors.textMuted
  },
  modelCard: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  modelCardSelected: {
    borderColor: theme.colors.teal,
    backgroundColor: '#F0FDFA',
    borderWidth: 2
  },
  modelCardCopy: {
    flex: 1,
    gap: 2
  },
  modelCardLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.slate
  },
  modelCardId: {
    fontSize: 11,
    color: theme.colors.textMuted
  },
  modelSourceNote: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    lineHeight: 17
  },
  tipBanner: {
    backgroundColor: theme.colors.indigoLight,
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  tipText: {
    fontSize: 12,
    fontWeight: '500',
    color: theme.colors.indigo,
    lineHeight: 17
  },
  ageRow: {
    flexDirection: 'row',
    gap: 8
  },
  ageChip: {
    flex: 1,
    minHeight: 42,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center'
  },
  ageChipSelected: {
    backgroundColor: theme.colors.tealLight,
    borderColor: theme.colors.teal
  },
  ageChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary
  },
  ageChipTextSelected: {
    color: theme.colors.tealDark
  },
  workspaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  folderIcon: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  workspaceCopy: {
    flex: 1,
    gap: 2
  },
  workspaceName: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.slate
  },
  workspacePath: {
    fontSize: 12,
    color: theme.colors.textMuted
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8
  },
  statBox: {
    flex: 1,
    minWidth: 72,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    padding: 10,
    alignItems: 'center',
    gap: 2
  },
  statValue: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.slate
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: theme.colors.textMuted
  },
  summaryPre: {
    fontSize: 12,
    color: theme.colors.slate,
    lineHeight: 18
  },
  cloudStubCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: theme.radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    opacity: 0.75
  },
  cloudStubTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textMuted
  },
  disabledPill: {
    backgroundColor: '#E2E8F0',
    borderRadius: theme.radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 3
  },
  disabledPillText: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    color: theme.colors.textSecondary
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  autoLockNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.amberLight,
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: 12
  },
  autoLockNoteText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
    color: '#92400E',
    lineHeight: 17
  },
  resetWarningBox: {
    backgroundColor: theme.colors.dangerLight,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: theme.radii.md,
    padding: 12,
    gap: 8
  },
  resetWarningTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#991B1B'
  },
  resetWarningBody: {
    fontSize: 12,
    color: '#7F1D1D',
    lineHeight: 17
  },
  statusBanner: {
    borderRadius: theme.radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  statusSuccess: {
    backgroundColor: theme.colors.successLight
  },
  statusError: {
    backgroundColor: theme.colors.dangerLight
  },
  statusSuccessText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#14532D'
  },
  statusErrorText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#991B1B'
  }
});
