import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FolderOpen,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X
} from 'lucide-react';
import { isRecommendedModel } from '@shared/model-catalog';
import {
  DEFAULT_MODELS,
  FALLBACK_MODELS,
  type AIModelOption,
  type AppSettingsView,
  type BYOKProviderKind,
  type WorkspaceInfo
} from '@shared/types';

export type SettingsSection = 'ai' | 'storage' | 'security';

export interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettingsView;
  onClose: () => void;
  onSettingsUpdated: (next: AppSettingsView) => void;
  onWorkspaceChanged?: (info: WorkspaceInfo) => void | Promise<void>;
  initialSection?: SettingsSection;
  notice?: string | null;
}

const PROVIDERS: Array<{
  id: BYOKProviderKind;
  name: string;
  subtitle: string;
  placeholder: string;
}> = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    subtitle: 'Claude',
    placeholder: 'sk-ant-...'
  },
  {
    id: 'gemini',
    name: 'Google',
    subtitle: 'Gemini',
    placeholder: 'AIza...'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    subtitle: 'GPT',
    placeholder: 'sk-...'
  }
];

function isPinError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  const message = 'message' in err ? String((err as { message: unknown }).message) : '';
  return (
    name === 'PinRequiredError' ||
    message.includes('PinRequiredError') ||
    /\bPIN\b/i.test(message)
  );
}

const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]+Error:\s*)?/;

function getErrorMessage(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error && err.message
      ? err.message
      : typeof err === 'string'
        ? err
        : '';
  const cleaned = raw.replace(IPC_ERROR_PREFIX, '').trim();
  return cleaned || fallback;
}

function sanitizePinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

function getInitialSelectedProvider(settings: AppSettingsView): BYOKProviderKind {
  if (settings.apiKeys[settings.activeProvider]?.configured) {
    return settings.activeProvider;
  }
  const firstConfigured = PROVIDERS.find((provider) => settings.apiKeys[provider.id]?.configured);
  return firstConfigured ? firstConfigured.id : PROVIDERS[0].id;
}

export function SettingsModal({
  isOpen,
  settings,
  onClose,
  onSettingsUpdated,
  onWorkspaceChanged,
  initialSection = 'ai',
  notice
}: SettingsModalProps) {
  const [unlockedPin, setUnlockedPin] = useState<string | null>(null);
  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);

  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resettingPin, setResettingPin] = useState(false);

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

  const [aiStatus, setAiStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null
  );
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
  const fetchedLiveRef = useRef<Set<BYOKProviderKind>>(new Set());
  const modelFetchSeqRef = useRef(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [storageStatus, setStorageStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [securityStatus, setSecurityStatus] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);

  const wasOpenRef = useRef(false);

  const lockIfOpen = useCallback(() => {
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      void window.maxScope.lockSettings?.();
    }
  }, []);

  const handleClose = useCallback(() => {
    lockIfOpen();
    onClose();
  }, [lockIfOpen, onClose]);

  // Always clear unlocked PIN, re-lock main process, and reset transient state when the modal closes.
  useEffect(() => {
    if (!isOpen) {
      lockIfOpen();
      setUnlockedPin(null);
      setPinEntry('');
      setPinError(null);
      setShowResetConfirm(false);
      setApiKeyDrafts({ anthropic: '', gemini: '', openai: '' });
      setAiStatus(null);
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
      setModelErrors({});
      setLoadingModelsFor(null);
      fetchedLiveRef.current.clear();
      modelFetchSeqRef.current += 1;
      setStorageStatus(null);
      setNewPin('');
      setConfirmPin('');
      setSecurityStatus(null);
      return;
    }

    wasOpenRef.current = true;
    setActiveSection(initialSection);
    setSelectedProvider(getInitialSelectedProvider(settings));
    setModelDrafts({
      anthropic: settings.models.anthropic,
      gemini: settings.models.gemini,
      openai: settings.models.openai
    });
  }, [isOpen, initialSection, lockIfOpen]);

  // Ensure main-process settings re-lock if the modal unmounts while open.
  useEffect(() => {
    return () => {
      lockIfOpen();
    };
  }, [lockIfOpen]);

  // Keep model inputs and selected provider in sync when settings update externally.
  useEffect(() => {
    setModelDrafts({
      anthropic: settings.models.anthropic,
      gemini: settings.models.gemini,
      openai: settings.models.openai
    });
  }, [settings.models.anthropic, settings.models.gemini, settings.models.openai]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setSelectedProvider(settings.activeProvider);
  }, [isOpen, settings.activeProvider]);

  // Escape closes the modal and clears PIN state via the effect above.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, handleClose]);

  const isLocked = settings.pinEnabled && unlockedPin === null;

  const fetchModelsForProvider = useCallback(
    async (provider: BYOKProviderKind, opts?: { apiKey?: string; pin?: string }) => {
      const seq = (modelFetchSeqRef.current += 1);
      setLoadingModelsFor(provider);
      setModelErrors((prev) => {
        const next = { ...prev };
        delete next[provider];
        return next;
      });
      try {
        const result = await window.maxScope.listModels({
          provider,
          apiKey: opts?.apiKey,
          pin: opts?.pin
        });
        if (seq !== modelFetchSeqRef.current) {
          return;
        }
        setModelOptions((prev) => ({
          ...prev,
          [provider]: result.models.length > 0 ? result.models : [...FALLBACK_MODELS[provider]]
        }));
        setModelSources((prev) => ({
          ...prev,
          [provider]: result.source
        }));
        if (result.source === 'live') {
          fetchedLiveRef.current.add(provider);
        }
        if (result.error) {
          setModelErrors((prev) => ({ ...prev, [provider]: result.error }));
        }
      } catch (err) {
        if (seq !== modelFetchSeqRef.current) {
          return;
        }
        if (settings.pinEnabled && isPinError(err)) {
          setUnlockedPin(null);
          setPinEntry('');
          setPinError(getErrorMessage(err, 'Parent/Teacher PIN required.'));
          return;
        }
        setModelErrors((prev) => ({
          ...prev,
          [provider]: getErrorMessage(err, 'Could not fetch models.')
        }));
      } finally {
        if (seq === modelFetchSeqRef.current) {
          setLoadingModelsFor((prev) => (prev === provider ? null : prev));
        }
      }
    },
    [settings.pinEnabled]
  );

  // Auto-fetch live models once per modal session when viewing a configured provider.
  useEffect(() => {
    if (!isOpen || isLocked || activeSection !== 'ai') {
      return;
    }
    if (!settings.apiKeys[selectedProvider].configured) {
      return;
    }
    if (fetchedLiveRef.current.has(selectedProvider)) {
      return;
    }
    fetchedLiveRef.current.add(selectedProvider);
    void fetchModelsForProvider(selectedProvider, {
      pin: settings.pinEnabled ? (unlockedPin ?? undefined) : undefined
    });
  }, [
    isOpen,
    isLocked,
    activeSection,
    selectedProvider,
    settings.apiKeys,
    settings.pinEnabled,
    unlockedPin,
    fetchModelsForProvider
  ]);

  if (!isOpen) {
    return null;
  }

  const currentPin = settings.pinEnabled ? (unlockedPin ?? undefined) : undefined;
  const activeProviderMeta = PROVIDERS.find((p) => p.id === selectedProvider) ?? PROVIDERS[0];
  const activeKeyStatus = settings.apiKeys[selectedProvider];
  const activeKeyDraft = apiKeyDrafts[selectedProvider];
  const activeModelDraft = modelDrafts[selectedProvider];

  const handlePossiblePinFailure = (err: unknown): boolean => {
    if (settings.pinEnabled && isPinError(err)) {
      setUnlockedPin(null);
      setPinEntry('');
      setPinError(getErrorMessage(err, 'Parent/Teacher PIN required.'));
      return true;
    }
    return false;
  };

  const handleUnlockSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPinError(null);

    if (!/^\d{4}$/.test(pinEntry)) {
      setPinError('Please enter your 4-digit PIN.');
      return;
    }

    setVerifyingPin(true);
    try {
      const ok = await window.maxScope.verifyPin(pinEntry);
      if (!ok) {
        setPinError('Incorrect PIN. Please try again.');
        setPinEntry('');
        return;
      }
      setUnlockedPin(pinEntry);
      setPinEntry('');
      setShowResetConfirm(false);
    } catch (err) {
      setPinError(getErrorMessage(err, 'Could not verify PIN.'));
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleConfirmResetPin = async () => {
    setResettingPin(true);
    setPinError(null);
    try {
      const updated = await window.maxScope.resetPinAndClearKeys();
      onSettingsUpdated(updated);
      setUnlockedPin(null);
      setPinEntry('');
      setShowResetConfirm(false);
      setApiKeyDrafts({ anthropic: '', gemini: '', openai: '' });
      setAiStatus(null);
      setActiveSection('security');
      setSecurityStatus({
        kind: 'success',
        message: 'PIN removed and all saved API keys have been cleared.'
      });
    } catch (err) {
      setPinError(getErrorMessage(err, 'Failed to reset PIN and clear saved keys.'));
    } finally {
      setResettingPin(false);
    }
  };

  const handleSelectProvider = async (provider: BYOKProviderKind) => {
    const previousProvider = settings.activeProvider;
    setSelectedProvider(provider);
    setAiStatus(null);

    if (provider === settings.activeProvider) {
      return;
    }

    setBusyAction('provider');
    try {
      const updated = await window.maxScope.updateSettings(
        { activeProvider: provider },
        currentPin
      );
      onSettingsUpdated(updated);
    } catch (err) {
      setSelectedProvider(previousProvider);
      if (!handlePossiblePinFailure(err)) {
        setAiStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Could not switch active AI provider.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveApiKey = async () => {
    const trimmed = activeKeyDraft.trim();
    if (!trimmed) {
      setAiStatus({
        kind: 'error',
        message: `Enter your ${activeProviderMeta.name} API key before saving.`
      });
      return;
    }

    setBusyAction('saveKey');
    setAiStatus(null);
    try {
      const updated = await window.maxScope.saveApiKey({
        provider: selectedProvider,
        apiKey: trimmed,
        pin: currentPin
      });
      onSettingsUpdated(updated);
      setApiKeyDrafts((prev) => ({ ...prev, [selectedProvider]: '' }));
      setAiStatus({
        kind: 'success',
        message: `${activeProviderMeta.name} API key saved securely.`
      });
      await fetchModelsForProvider(selectedProvider, { pin: currentPin });
    } catch (err) {
      if (!handlePossiblePinFailure(err)) {
        setAiStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Failed to save API key.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearApiKey = async () => {
    setBusyAction('clearKey');
    setAiStatus(null);
    try {
      const updated = await window.maxScope.clearApiKey({
        provider: selectedProvider,
        pin: currentPin
      });
      onSettingsUpdated(updated);
      setApiKeyDrafts((prev) => ({ ...prev, [selectedProvider]: '' }));
      fetchedLiveRef.current.delete(selectedProvider);
      setModelOptions((prev) => ({
        ...prev,
        [selectedProvider]: [...FALLBACK_MODELS[selectedProvider]]
      }));
      setModelSources((prev) => ({
        ...prev,
        [selectedProvider]: 'fallback'
      }));
      setModelErrors((prev) => {
        const next = { ...prev };
        delete next[selectedProvider];
        return next;
      });
      setAiStatus({
        kind: 'success',
        message: `${activeProviderMeta.name} API key cleared.`
      });
    } catch (err) {
      if (!handlePossiblePinFailure(err)) {
        setAiStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Failed to clear API key.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestConnection = async () => {
    setBusyAction('test');
    setAiStatus(null);
    try {
      const trimmedDraft = activeKeyDraft.trim();
      const result = await window.maxScope.testConnection({
        provider: selectedProvider,
        model: activeModelDraft.trim() || DEFAULT_MODELS[selectedProvider],
        apiKey: trimmedDraft.length > 0 ? trimmedDraft : undefined,
        pin: currentPin
      });
      if (result.ok) {
        setAiStatus({
          kind: 'success',
          message: `${activeProviderMeta.name} connection succeeded!`
        });
      } else {
        setAiStatus({
          kind: 'error',
          message: result.error || 'Connection test failed.'
        });
      }
    } catch (err) {
      if (!handlePossiblePinFailure(err)) {
        setAiStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Connection test failed.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectModel = async (nextModel: string) => {
    const trimmed = nextModel.trim() || DEFAULT_MODELS[selectedProvider];
    setModelDrafts((prev) => ({ ...prev, [selectedProvider]: trimmed }));
    setBusyAction('model');
    setAiStatus(null);
    try {
      const updated = await window.maxScope.updateSettings(
        { models: { [selectedProvider]: trimmed } },
        currentPin
      );
      onSettingsUpdated(updated);
      setAiStatus({
        kind: 'success',
        message: `Model updated to ${trimmed}.`
      });
    } catch (err) {
      setModelDrafts((prev) => ({
        ...prev,
        [selectedProvider]: settings.models[selectedProvider]
      }));
      if (!handlePossiblePinFailure(err)) {
        setAiStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Could not save model selection.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshModels = async () => {
    const trimmedDraft = activeKeyDraft.trim();
    await fetchModelsForProvider(selectedProvider, {
      apiKey: trimmedDraft.length > 0 ? trimmedDraft : undefined,
      pin: currentPin
    });
  };

  const handleChooseFolder = async () => {
    setBusyAction('folder');
    setStorageStatus(null);
    try {
      const info = await window.maxScope.chooseWorkspaceFolder(currentPin);
      if (!info) {
        return;
      }
      await onWorkspaceChanged?.(info);
      const updated = await window.maxScope.getSettings();
      onSettingsUpdated(updated);
      setStorageStatus({
        kind: 'success',
        message: `Switched workspace to "${info.folderName}".`
      });
    } catch (err) {
      if (!handlePossiblePinFailure(err)) {
        setStorageStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Could not change workspace folder.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnablePin = async (event: FormEvent) => {
    event.preventDefault();
    setSecurityStatus(null);

    if (!/^\d{4}$/.test(newPin)) {
      setSecurityStatus({ kind: 'error', message: 'PIN must be exactly 4 digits.' });
      return;
    }
    if (newPin !== confirmPin) {
      setSecurityStatus({ kind: 'error', message: 'PINs do not match.' });
      return;
    }

    setBusyAction('enablePin');
    try {
      const updated = await window.maxScope.enablePin({ newPin });
      setUnlockedPin(newPin);
      setNewPin('');
      setConfirmPin('');
      onSettingsUpdated(updated);
      setSecurityStatus({
        kind: 'success',
        message: 'Parent/Teacher PIN lock enabled.'
      });
    } catch (err) {
      setSecurityStatus({
        kind: 'error',
        message: getErrorMessage(err, 'Could not enable PIN lock.')
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisablePin = async () => {
    setBusyAction('disablePin');
    setSecurityStatus(null);
    try {
      const updated = await window.maxScope.disablePin(unlockedPin ?? '');
      setUnlockedPin(null);
      onSettingsUpdated(updated);
      setSecurityStatus({
        kind: 'success',
        message: 'Parent/Teacher PIN lock disabled.'
      });
    } catch (err) {
      if (!handlePossiblePinFailure(err)) {
        setSecurityStatus({
          kind: 'error',
          message: getErrorMessage(err, 'Could not disable PIN lock.')
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-lab-border bg-lab-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-lab-border px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-lab-teal">
              {isLocked ? (
                <Lock className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Settings</h2>
              <p className="text-xs text-slate-500">
                {isLocked
                  ? 'Protected by Parent/Teacher PIN'
                  : 'AI providers, local workspace storage, and safety lock'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        {isLocked ? (
          <div className="flex flex-col items-center px-8 py-10 text-center">
            {notice && (
              <div className="mb-5 w-full max-w-sm rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-800">
                {notice}
              </div>
            )}

            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <Lock className="h-7 w-7" aria-hidden="true" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Parent / Teacher Lock</h3>
            <p className="mt-1 max-w-sm text-sm text-slate-600">
              Enter your 4-digit PIN to manage AI API keys, model choices, or your workspace
              folder.
            </p>

            <form
              onSubmit={handleUnlockSubmit}
              className="mt-6 flex w-full max-w-xs flex-col gap-3"
            >
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinEntry}
                onChange={(event) => setPinEntry(sanitizePinInput(event.target.value))}
                placeholder="••••"
                aria-label="Enter 4-digit PIN"
                autoFocus
                className="w-full rounded-xl border border-lab-border bg-slate-50 px-4 py-3 text-center text-2xl font-bold tracking-[0.5em] text-slate-900 focus:border-lab-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20"
              />

              {pinError && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {pinError}
                </p>
              )}

              <button
                type="submit"
                disabled={verifyingPin}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-lab-teal px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-60"
              >
                <Unlock className="h-4 w-4" aria-hidden="true" />
                {verifyingPin ? 'Checking...' : 'Unlock'}
              </button>
            </form>

            {/* Forgot PIN section */}
            <div className="mt-8 w-full max-w-md border-t border-lab-border pt-6">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Forgot PIN?
              </p>
              {!showResetConfirm ? (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="mt-2 text-xs font-semibold text-red-600 underline-offset-2 hover:text-red-700 hover:underline"
                >
                  Reset PIN &amp; Clear Saved API Keys
                </button>
              ) : (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4 text-left">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                      aria-hidden="true"
                    />
                    <div className="text-xs text-red-800">
                      <p className="font-semibold">This will permanently clear all saved API keys.</p>
                      <p className="mt-1">
                        Your photos, videos, notes, and Science Quests stay safe in your local
                        workspace folder.
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowResetConfirm(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmResetPin}
                      disabled={resettingPin}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                    >
                      {resettingPin ? 'Resetting...' : 'Confirm Reset & Clear Keys'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Section tabs */}
            <div
              role="tablist"
              aria-label="Settings sections"
              className="flex items-center gap-1 border-b border-lab-border bg-slate-50 px-6 pt-2"
            >
              {(
                [
                  { id: 'ai', label: 'AI Provider', Icon: KeyRound },
                  { id: 'storage', label: 'Storage', Icon: HardDrive },
                  { id: 'security', label: 'Parent/Teacher Lock', Icon: ShieldCheck }
                ] as const
              ).map(({ id, label, Icon }) => {
                const selected = activeSection === id;
                return (
                  <button
                    key={id}
                    id={`settings-tab-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`settings-panel-${id}`}
                    onClick={() => setActiveSection(id)}
                    className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-lab-teal text-lab-teal'
                        : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              {notice && (
                <div className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-800">
                  {notice}
                </div>
              )}

              {/* AI Provider Section */}
              {activeSection === 'ai' && (
              <section
                id="settings-panel-ai"
                role="tabpanel"
                aria-labelledby="settings-tab-ai"
                className="space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">AI Discovery Provider</h3>
                    <p className="text-xs text-slate-500">
                      Bring your own API key. Live microscope capture works 100% offline with zero
                      keys.
                    </p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                    BYOK
                  </span>
                </div>

                {!settings.safeStorageAvailable && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      OS keychain/secure storage is unavailable on this system, so API keys cannot
                      be saved. Offline microscope viewing, capture, Field Notebook, and manual
                      Quests keep working normally.
                    </span>
                  </div>
                )}

                {/* Active summary banner */}
                {(() => {
                  const summaryModel = activeModelDraft || settings.models[selectedProvider];
                  if (activeKeyStatus.configured) {
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900">
                        <div className="flex items-center gap-2 font-semibold">
                          <CheckCircle2
                            className="h-4 w-4 shrink-0 text-emerald-600"
                            aria-hidden="true"
                          />
                          <span>
                            Using {activeProviderMeta.name} ·{' '}
                            <span className="font-mono">{summaryModel}</span>
                          </span>
                        </div>
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                          Ready
                        </span>
                      </div>
                    );
                  }
                  return (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                      <KeyRound className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                      <span>
                        Selected: <strong>{activeProviderMeta.name}</strong> — add an API key in
                        Step 2 to enable AI Discovery.
                      </span>
                    </div>
                  );
                })()}

                {/* Step 1: Pick a Provider */}
                <div className="space-y-3 rounded-2xl border border-lab-border bg-white p-4">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">1. Pick a provider</h4>
                      <p className="text-[11px] text-slate-500">
                        Choose which AI service Max-Scope should use for specimen discovery.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {PROVIDERS.map((provider) => {
                      const selected = selectedProvider === provider.id;
                      const configured = settings.apiKeys[provider.id].configured;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => handleSelectProvider(provider.id)}
                          disabled={busyAction === 'provider'}
                          aria-pressed={selected}
                          className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                            selected
                              ? 'border-lab-teal bg-teal-50/70 ring-1 ring-lab-teal'
                              : 'border-lab-border bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span className="text-xs font-bold text-slate-900">
                              {provider.name}
                            </span>
                            {selected && (
                              <span className="rounded-full bg-lab-teal px-1.5 py-0.5 text-[10px] font-bold text-white">
                                Selected
                              </span>
                            )}
                          </div>
                          <span className="mt-0.5 text-[11px] text-slate-500">
                            {provider.subtitle}
                          </span>
                          <span
                            className={`mt-2 inline-flex items-center gap-1 text-[10px] font-semibold ${
                              configured ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                configured ? 'bg-emerald-500' : 'bg-slate-300'
                              }`}
                            />
                            {configured ? 'Key saved' : 'No key'}
                          </span>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      disabled
                      aria-disabled="true"
                      className="flex cursor-not-allowed flex-col items-start rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-left opacity-70"
                    >
                      <div className="flex items-center gap-1 text-xs font-bold text-slate-500">
                        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Max-Scope Cloud (Coming Soon)</span>
                      </div>
                      <span className="mt-0.5 text-[11px] text-slate-400">Managed AI</span>
                    </button>
                  </div>
                </div>

                {/* Step 2: API Key */}
                <div className="space-y-3 rounded-2xl border border-lab-border bg-slate-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          activeKeyStatus.configured
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {activeKeyStatus.configured ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          '2'
                        )}
                      </span>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900">
                          2. {activeProviderMeta.name} API key
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Encrypted locally with your OS keychain. Never shared with kids&apos; view.
                        </p>
                      </div>
                    </div>
                    {activeKeyStatus.configured ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {activeKeyStatus.last4
                          ? `Saved securely (••••${activeKeyStatus.last4})`
                          : 'Saved securely'}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        Key needed
                      </span>
                    )}
                  </div>

                  {/* Masked Key Input */}
                  <div>
                    <label
                      htmlFor={`api-key-${selectedProvider}`}
                      className="sr-only"
                    >
                      {activeProviderMeta.name} API Key
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        id={`api-key-${selectedProvider}`}
                        type="password"
                        value={activeKeyDraft}
                        onChange={(event) =>
                          setApiKeyDrafts((prev) => ({
                            ...prev,
                            [selectedProvider]: event.target.value
                          }))
                        }
                        placeholder={
                          activeKeyStatus.configured
                            ? 'Enter a new key to replace saved key'
                            : activeProviderMeta.placeholder
                        }
                        aria-label={`${activeProviderMeta.name} API Key`}
                        autoComplete="off"
                        className="min-w-[200px] flex-1 rounded-xl border border-lab-border bg-white px-3 py-2 text-sm text-slate-900 focus:border-lab-teal focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                      />
                      <button
                        type="button"
                        onClick={handleSaveApiKey}
                        disabled={busyAction !== null}
                        className="rounded-xl bg-lab-teal px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                      >
                        Save Key
                      </button>
                      <button
                        type="button"
                        onClick={handleTestConnection}
                        disabled={busyAction !== null}
                        className="rounded-xl border border-lab-border bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        {busyAction === 'test' ? 'Testing...' : 'Test Connection'}
                      </button>
                      <button
                        type="button"
                        onClick={handleClearApiKey}
                        disabled={!activeKeyStatus.configured || busyAction !== null}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Clear Key
                      </button>
                    </div>
                  </div>
                </div>

                {/* Step 3: Choose Model */}
                {(() => {
                  const baseOptions = modelOptions[selectedProvider] ?? [
                    ...FALLBACK_MODELS[selectedProvider]
                  ];
                  const currentModel =
                    activeModelDraft || settings.models[selectedProvider];
                  const hasCurrent = baseOptions.some((opt) => opt.id === currentModel);
                  const renderedOptions = hasCurrent
                    ? baseOptions
                    : [{ id: currentModel, label: `${currentModel} (Saved)` }, ...baseOptions];
                  const recommendedOptions = renderedOptions.filter(
                    (opt) => opt.recommended || isRecommendedModel(selectedProvider, opt.id)
                  );
                  const otherOptions = renderedOptions.filter(
                    (opt) => !opt.recommended && !isRecommendedModel(selectedProvider, opt.id)
                  );
                  const selectedIsRecommended = isRecommendedModel(
                    selectedProvider,
                    currentModel
                  );
                  const formatOptionText = (option: AIModelOption, isRec: boolean) => {
                    if (isRec) {
                      return option.label === option.id
                        ? `★ ${option.id} (Recommended)`
                        : `★ ${option.label} (Recommended) — ${option.id}`;
                    }
                    return option.label === option.id
                      ? option.id
                      : `${option.label} — ${option.id}`;
                  };

                  return (
                <div className="space-y-3 rounded-2xl border border-lab-border bg-slate-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          modelSources[selectedProvider] === 'live'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {modelSources[selectedProvider] === 'live' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          '3'
                        )}
                      </span>
                      <div>
                        <h4 className="text-xs font-bold text-slate-900">3. Choose model</h4>
                        <p className="text-[11px] text-slate-500">
                          Pick which {activeProviderMeta.name} vision model analyzes microscope
                          photos.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {selectedIsRecommended && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          ★ Recommended for microscope slides
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400">
                        Default: {DEFAULT_MODELS[selectedProvider]}
                      </span>
                    </div>
                  </div>

                  {/* Model Selector */}
                  <div>
                    <label htmlFor={`model-${selectedProvider}`} className="sr-only">
                      {activeProviderMeta.name} Model
                    </label>
                    <div className="flex min-w-0 items-center gap-2">
                      <select
                        id={`model-${selectedProvider}`}
                        value={currentModel}
                        onChange={(event) => void handleSelectModel(event.target.value)}
                        disabled={busyAction !== null}
                        aria-label={`${activeProviderMeta.name} Model`}
                        className="min-w-0 w-full flex-1 truncate rounded-xl border border-lab-border bg-white px-3 py-2 text-xs text-slate-800 focus:border-lab-teal focus:outline-none focus:ring-2 focus:ring-teal-500/20 disabled:opacity-60"
                      >
                        {recommendedOptions.length > 0 && otherOptions.length > 0 ? (
                          <>
                            <optgroup label="Recommended for Microscope">
                              {recommendedOptions.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {formatOptionText(option, true)}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Other Models">
                              {otherOptions.map((option) => (
                                <option key={option.id} value={option.id}>
                                  {formatOptionText(option, false)}
                                </option>
                              ))}
                            </optgroup>
                          </>
                        ) : recommendedOptions.length > 0 ? (
                          <optgroup label="Recommended for Microscope">
                            {recommendedOptions.map((option) => (
                              <option key={option.id} value={option.id}>
                                {formatOptionText(option, true)}
                              </option>
                            ))}
                          </optgroup>
                        ) : (
                          renderedOptions.map((option) => (
                            <option key={option.id} value={option.id}>
                              {formatOptionText(option, false)}
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleRefreshModels()}
                        disabled={loadingModelsFor === selectedProvider || busyAction !== null}
                        aria-label="Refresh models"
                        title="Query provider for available models"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-lab-border bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            loadingModelsFor === selectedProvider ? 'animate-spin' : ''
                          }`}
                          aria-hidden="true"
                        />
                        <span>Refresh</span>
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {loadingModelsFor === selectedProvider
                        ? `Fetching live models from ${activeProviderMeta.name}...`
                        : modelErrors[selectedProvider]
                          ? `Using suggested models (${modelErrors[selectedProvider]})`
                          : modelSources[selectedProvider] === 'live'
                            ? `Showing ${modelOptions[selectedProvider].length} top models from ${activeProviderMeta.name}.`
                            : activeKeyStatus.configured || activeKeyDraft.trim().length > 0
                              ? 'Showing suggested models — click Refresh to query the provider.'
                              : `${activeProviderMeta.name} requires an API key to list models. Showing suggested defaults.`}
                    </p>
                    {recommendedOptions.length === 0 && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Tip: Anthropic (Opus / Sonnet) and Google (Gemini) scored highest on
                        microscope slides.
                      </p>
                    )}
                  </div>

                  {aiStatus && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs font-medium ${
                        aiStatus.kind === 'success'
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {aiStatus.message}
                    </div>
                  )}
                </div>
                  );
                })()}
              </section>
              )}

              {/* Storage Section */}
              {activeSection === 'storage' && (
              <section
                id="settings-panel-storage"
                role="tabpanel"
                aria-labelledby="settings-tab-storage"
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Workspace Storage</h3>
                    <p className="text-xs text-slate-500">
                      Photos, videos, notes, and Science Quests are stored locally inside this
                      folder.
                    </p>
                  </div>
                  <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800">
                    Local Folder (Active)
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-lab-border bg-slate-50/70 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                      <FolderOpen className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-900">
                        {settings.workspaceName}
                      </div>
                      <div className="truncate text-xs text-slate-500" title={settings.workspacePath}>
                        {settings.workspacePath}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleChooseFolder}
                    disabled={busyAction !== null}
                    className="shrink-0 rounded-xl border border-lab-border bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-lab-teal hover:text-lab-teal disabled:opacity-60"
                  >
                    Choose Folder
                  </button>
                </div>

                <div
                  aria-disabled="true"
                  className="flex items-center justify-between rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-slate-500 opacity-75"
                >
                  <div className="flex items-center gap-2.5">
                    <Cloud className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-semibold">
                      Max-Scope Cloud Sync (Coming Soon)
                    </span>
                  </div>
                  <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                    Disabled
                  </span>
                </div>

                {storageStatus && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs font-medium ${
                      storageStatus.kind === 'success'
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {storageStatus.message}
                  </div>
                )}
              </section>
              )}

              {/* Parent / Teacher Lock Section */}
              {activeSection === 'security' && (
              <section
                id="settings-panel-security"
                role="tabpanel"
                aria-labelledby="settings-tab-security"
                className="space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Parent / Teacher Lock</h3>
                    <p className="text-xs text-slate-500">
                      Protect API keys, model overrides, and workspace folder switching with a
                      4-digit PIN.
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      settings.pinEnabled
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {settings.pinEnabled ? 'PIN Lock Enabled' : 'Unlocked'}
                  </span>
                </div>

                {settings.pinEnabled ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                    <p className="text-xs text-amber-900">
                      Settings re-lock automatically whenever you close this window.
                    </p>
                    <button
                      type="button"
                      onClick={handleDisablePin}
                      disabled={busyAction !== null}
                      className="rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                    >
                      Disable PIN Lock
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={handleEnablePin}
                    className="grid grid-cols-1 gap-3 rounded-2xl border border-lab-border bg-slate-50/70 p-4 sm:grid-cols-3 sm:items-end"
                  >
                    <div>
                      <label
                        htmlFor="new-pin"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        New 4-digit PIN
                      </label>
                      <input
                        id="new-pin"
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        value={newPin}
                        onChange={(event) => setNewPin(sanitizePinInput(event.target.value))}
                        placeholder="••••"
                        aria-label="New 4-digit PIN"
                        className="w-full rounded-xl border border-lab-border bg-white px-3 py-2 text-center text-sm font-bold tracking-[0.3em] text-slate-900 focus:border-lab-teal focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="confirm-pin"
                        className="mb-1 block text-xs font-semibold text-slate-700"
                      >
                        Confirm 4-digit PIN
                      </label>
                      <input
                        id="confirm-pin"
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        value={confirmPin}
                        onChange={(event) => setConfirmPin(sanitizePinInput(event.target.value))}
                        placeholder="••••"
                        aria-label="Confirm 4-digit PIN"
                        className="w-full rounded-xl border border-lab-border bg-white px-3 py-2 text-center text-sm font-bold tracking-[0.3em] text-slate-900 focus:border-lab-teal focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="rounded-xl bg-lab-indigo px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      Enable PIN Lock
                    </button>
                  </form>
                )}

                {securityStatus && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs font-medium ${
                      securityStatus.kind === 'success'
                        ? 'bg-emerald-50 text-emerald-800'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {securityStatus.message}
                  </div>
                )}
              </section>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
