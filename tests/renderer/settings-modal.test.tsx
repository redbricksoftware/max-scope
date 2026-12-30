import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaxScopeAPI } from '@shared/ipc';
import { DEFAULT_MODELS, FALLBACK_MODELS, type AppSettingsView } from '@shared/types';
import { SettingsModal } from '@renderer/components/SettingsModal';
import { TopNav } from '@renderer/components/TopNav';

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    workspacePath: '/Users/kid/Documents/Max-Scope',
    workspaceName: 'Max-Scope',
    ageLevel: '6-9',
    language: 'en',
    activeProvider: 'anthropic',
    models: { ...DEFAULT_MODELS },
    apiKeys: {
      anthropic: { configured: false },
      gemini: { configured: false },
      openai: { configured: false }
    },
    pinEnabled: false,
    safeStorageAvailable: true,
    ...overrides
  };
}

function createMockApi(): {
  api: MaxScopeAPI;
  mocks: Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;
} {
  const mocks = {
    getSettings: vi.fn().mockResolvedValue(makeSettings()),
    updateSettings: vi.fn().mockResolvedValue(makeSettings()),
    saveApiKey: vi.fn().mockResolvedValue(makeSettings()),
    clearApiKey: vi.fn().mockResolvedValue(makeSettings()),
    verifyPin: vi.fn().mockResolvedValue(true),
    lockSettings: vi.fn().mockResolvedValue(undefined),
    enablePin: vi.fn().mockResolvedValue(makeSettings({ pinEnabled: true })),
    disablePin: vi.fn().mockResolvedValue(makeSettings({ pinEnabled: false })),
    resetPinAndClearKeys: vi.fn().mockResolvedValue(makeSettings({ pinEnabled: false })),
    getWorkspaceInfo: vi.fn().mockResolvedValue({
      folderPath: '/Users/kid/Documents/Max-Scope',
      folderName: 'Max-Scope',
      mediaDir: '/Users/kid/Documents/Max-Scope/media',
      dataFilePath: '/Users/kid/Documents/Max-Scope/max-scope-data.json',
      specimenCount: 0
    }),
    chooseWorkspaceFolder: vi.fn().mockResolvedValue(null),
    requestCameraPermission: vi.fn().mockResolvedValue(true),
    showItemInFolder: vi.fn().mockResolvedValue(undefined),
    savePhoto: vi.fn(),
    saveVideo: vi.fn(),
    listSpecimens: vi.fn().mockResolvedValue([]),
    getSpecimen: vi.fn().mockResolvedValue(null),
    updateSpecimen: vi.fn(),
    deleteSpecimen: vi.fn().mockResolvedValue(undefined),
    identifySpecimen: vi.fn(),
    followUpChat: vi.fn(),
    verifyQuestStep: vi.fn(),
    testConnection: vi.fn().mockResolvedValue({ ok: true }),
    listModels: vi.fn().mockResolvedValue({
      models: [...FALLBACK_MODELS.anthropic],
      source: 'fallback'
    }),
    listQuests: vi.fn().mockResolvedValue([]),
    saveCustomQuest: vi.fn(),
    deleteCustomQuest: vi.fn().mockResolvedValue(undefined),
    setQuestStepCompletion: vi.fn()
  } satisfies Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;

  return { api: mocks as unknown as MaxScopeAPI, mocks };
}

describe('SettingsModal', () => {
  let mocks: Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    const created = createMockApi();
    mocks = created.mocks;
    Object.defineProperty(window, 'maxScope', {
      value: created.api,
      writable: true,
      configurable: true
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows PIN prompt when pinEnabled is true and unlocks on correct PIN', async () => {
    const settings = makeSettings({ pinEnabled: true });
    mocks.verifyPin.mockImplementation(async (pin: string) => pin === '2468');

    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByLabelText('Enter 4-digit PIN')).toBeInTheDocument();
    expect(screen.queryByLabelText('Anthropic API Key')).not.toBeInTheDocument();

    // Wrong PIN stays locked
    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '1111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(mocks.verifyPin).toHaveBeenCalledWith('1111');
      expect(screen.getByText(/incorrect pin/i)).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Anthropic API Key')).not.toBeInTheDocument();

    // Correct PIN unlocks Settings
    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(mocks.verifyPin).toHaveBeenCalledWith('2468');
      expect(screen.getByLabelText('Anthropic API Key')).toBeInTheDocument();
    });

    // Closing and reopening clears unlocked PIN, calls lockSettings, and re-locks the modal
    rerender(
      <SettingsModal
        isOpen={false}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );
    expect(mocks.lockSettings).toHaveBeenCalledTimes(1);
    rerender(
      <SettingsModal
        isOpen={true}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByLabelText('Enter 4-digit PIN')).toBeInTheDocument();
    expect(screen.queryByLabelText('Anthropic API Key')).not.toBeInTheDocument();
  });

  it('asks confirmation before resetting forgotten PIN and clearing saved API keys', async () => {
    const lockedSettings = makeSettings({
      pinEnabled: true,
      apiKeys: {
        anthropic: { configured: true, last4: '6789' },
        gemini: { configured: false },
        openai: { configured: false }
      }
    });
    const resetSettings = makeSettings({ pinEnabled: false });
    mocks.resetPinAndClearKeys.mockResolvedValue(resetSettings);

    const onSettingsUpdated = vi.fn();

    render(
      <SettingsModal
        isOpen={true}
        settings={lockedSettings}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Reset PIN & Clear Saved API Keys/i })
    );

    expect(mocks.resetPinAndClearKeys).not.toHaveBeenCalled();
    expect(screen.getByText(/permanently clear all saved api keys/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirm Reset & Clear Keys/i }));

    await waitFor(() => {
      expect(mocks.resetPinAndClearKeys).toHaveBeenCalledTimes(1);
      expect(onSettingsUpdated).toHaveBeenCalledWith(resetSettings);
    });
  });

  it('shows Anthropic, Gemini, OpenAI, disabled cloud badges, and saves API key with masked last4', async () => {
    const initial = makeSettings();
    const afterSave = makeSettings({
      apiKeys: {
        anthropic: { configured: true, last4: '6789' },
        gemini: { configured: false },
        openai: { configured: false }
      }
    });
    mocks.saveApiKey.mockResolvedValue(afterSave);

    const onSettingsUpdated = vi.fn();
    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={initial}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );

    expect(screen.getByRole('button', { name: /Anthropic/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Google/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /OpenAI/i })).toBeInTheDocument();

    const cloudAiButton = screen.getByRole('button', { name: /Max-Scope Cloud \(Coming Soon\)/i });
    expect(cloudAiButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Anthropic API Key'), {
      target: { value: 'sk-ant-123456789' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));

    await waitFor(() => {
      expect(mocks.saveApiKey).toHaveBeenCalledWith({
        provider: 'anthropic',
        apiKey: 'sk-ant-123456789',
        pin: undefined
      });
      expect(onSettingsUpdated).toHaveBeenCalledWith(afterSave);
    });

    rerender(
      <SettingsModal
        isOpen={true}
        settings={afterSave}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );

    expect(screen.getByText('Saved securely (••••6789)')).toBeInTheDocument();
    expect(screen.getByLabelText('Anthropic API Key')).toHaveValue('');

    fireEvent.click(screen.getByRole('tab', { name: /Storage/i }));
    const cloudSyncBadge = screen.getByText(/Max-Scope Cloud Sync \(Coming Soon\)/i);
    expect(cloudSyncBadge).toBeInTheDocument();
    expect(cloudSyncBadge.closest('[aria-disabled="true"], button:disabled')).toBeTruthy();
  });

  it('shows Saved securely without mask when configured key has no last4', () => {
    const settings = makeSettings({
      apiKeys: {
        anthropic: { configured: true },
        gemini: { configured: false },
        openai: { configured: false }
      }
    });

    render(
      <SettingsModal
        isOpen={true}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByText('Saved securely')).toBeInTheDocument();
  });

  it('tests connection and clears key passing unlocked PIN when enabled', async () => {
    const lockedWithKey = makeSettings({
      pinEnabled: true,
      apiKeys: {
        anthropic: { configured: true, last4: '6789' },
        gemini: { configured: false },
        openai: { configured: false }
      }
    });
    const cleared = makeSettings({ pinEnabled: true });
    mocks.verifyPin.mockResolvedValue(true);
    mocks.testConnection.mockResolvedValue({ ok: true });
    mocks.clearApiKey.mockResolvedValue(cleared);

    const onSettingsUpdated = vi.fn();

    render(
      <SettingsModal
        isOpen={true}
        settings={lockedWithKey}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );

    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '4321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Test Connection' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => {
      expect(mocks.testConnection).toHaveBeenCalledWith({
        provider: 'anthropic',
        model: DEFAULT_MODELS.anthropic,
        apiKey: undefined,
        pin: '4321'
      });
      expect(screen.getByText(/connection succeeded/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear Key' }));

    await waitFor(() => {
      expect(mocks.clearApiKey).toHaveBeenCalledWith({
        provider: 'anthropic',
        pin: '4321'
      });
      expect(onSettingsUpdated).toHaveBeenCalledWith(cleared);
    });
  });

  it('shows inline error when Test Connection fails', async () => {
    mocks.testConnection.mockResolvedValue({
      ok: false,
      error: 'Invalid API key.'
    });

    render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => {
      expect(screen.getByText('Invalid API key.')).toBeInTheDocument();
    });
  });

  it('supports model override, folder switching, and PIN enable', async () => {
    const updatedModel = makeSettings({
      models: { ...DEFAULT_MODELS, anthropic: 'claude-sonnet-5-6' }
    });
    const enabledPin = makeSettings({ pinEnabled: true });
    mocks.updateSettings.mockResolvedValue(updatedModel);
    mocks.chooseWorkspaceFolder.mockResolvedValue({
      folderPath: '/Users/kid/Desktop/BioLab',
      folderName: 'BioLab',
      mediaDir: '/Users/kid/Desktop/BioLab/media',
      dataFilePath: '/Users/kid/Desktop/BioLab/max-scope-data.json',
      specimenCount: 3
    });
    mocks.getSettings.mockResolvedValue(
      makeSettings({ workspacePath: '/Users/kid/Desktop/BioLab', workspaceName: 'BioLab' })
    );
    mocks.enablePin.mockResolvedValue(enabledPin);

    const onSettingsUpdated = vi.fn();
    const onWorkspaceChanged = vi.fn();

    render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
        onWorkspaceChanged={onWorkspaceChanged}
      />
    );

    fireEvent.change(screen.getByLabelText('Anthropic Model'), {
      target: { value: 'claude-sonnet-5-6' }
    });

    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith(
        { models: { anthropic: 'claude-sonnet-5-6' } },
        undefined
      );
    });

    fireEvent.click(screen.getByRole('tab', { name: /Storage/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder' }));

    await waitFor(() => {
      expect(mocks.chooseWorkspaceFolder).toHaveBeenCalledWith(undefined);
      expect(onWorkspaceChanged).toHaveBeenCalledWith(
        expect.objectContaining({ folderName: 'BioLab' })
      );
    });

    fireEvent.click(screen.getByRole('tab', { name: /Parent\/Teacher Lock/i }));
    fireEvent.change(screen.getByLabelText('New 4-digit PIN'), { target: { value: '5678' } });
    fireEvent.change(screen.getByLabelText('Confirm 4-digit PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enable PIN Lock' }));

    await waitFor(() => {
      expect(mocks.enablePin).toHaveBeenCalledWith({ newPin: '5678' });
      expect(onSettingsUpdated).toHaveBeenCalledWith(enabledPin);
    });
  });

  it('matches stripped PinRequiredError across IPC and re-locks the modal', async () => {
    const settings = makeSettings({ pinEnabled: true });
    mocks.verifyPin.mockResolvedValue(true);
    const strippedError = new Error('Parent/Teacher PIN required.');
    strippedError.name = 'PinRequiredError';
    mocks.saveApiKey.mockRejectedValue(strippedError);

    render(
      <SettingsModal
        isOpen={true}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '9999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Anthropic API Key')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Anthropic API Key'), {
      target: { value: 'sk-ant-secret' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Enter 4-digit PIN')).toBeInTheDocument();
    });
  });

  it('does not lock out on unrelated errors containing "pin" as a substring', async () => {
    const settings = makeSettings({ pinEnabled: true });
    mocks.verifyPin.mockResolvedValue(true);
    mocks.testConnection.mockRejectedValue(new Error('Failed while pinging API endpoint'));

    render(
      <SettingsModal
        isOpen={true}
        settings={settings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '9999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Test Connection' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => {
      expect(screen.getByText('Failed while pinging API endpoint')).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Enter 4-digit PIN')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Anthropic API Key')).toBeInTheDocument();
  });

  it('calls lockSettings on Escape, backdrop click, and Close button', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={onClose}
        onSettingsUpdated={vi.fn()}
      />
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mocks.lockSettings).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <SettingsModal
        isOpen={false}
        settings={makeSettings()}
        onClose={onClose}
        onSettingsUpdated={vi.fn()}
      />
    );
    rerender(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={onClose}
        onSettingsUpdated={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
    expect(mocks.lockSettings).toHaveBeenCalledTimes(2);

    rerender(
      <SettingsModal
        isOpen={false}
        settings={makeSettings()}
        onClose={onClose}
        onSettingsUpdated={vi.fn()}
      />
    );
    rerender(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={onClose}
        onSettingsUpdated={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('dialog'));
    expect(mocks.lockSettings).toHaveBeenCalledTimes(3);
  });

  it('shows accurate safeStorage unavailable warning copy', () => {
    render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings({ safeStorageAvailable: false })}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByText(/API keys cannot be saved/i)).toBeInTheDocument();
    expect(screen.getByText(/offline microscope viewing/i)).toBeInTheDocument();
    expect(screen.queryByText(/local app protection/i)).not.toBeInTheDocument();
  });

  it('awaits async onWorkspaceChanged and surfaces reload failures in storageStatus', async () => {
    mocks.chooseWorkspaceFolder.mockResolvedValue({
      folderPath: '/Users/kid/Desktop/BioLab',
      folderName: 'BioLab',
      mediaDir: '/Users/kid/Desktop/BioLab/media',
      dataFilePath: '/Users/kid/Desktop/BioLab/max-scope-data.json',
      specimenCount: 0
    });
    const onWorkspaceChanged = vi.fn().mockRejectedValue(new Error('Reload failed'));

    render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
        onWorkspaceChanged={onWorkspaceChanged}
        initialSection="storage"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Choose Folder' }));

    await waitFor(() => {
      expect(screen.getByText('Reload failed')).toBeInTheDocument();
    });
    expect(screen.queryByText(/Switched workspace/i)).not.toBeInTheDocument();
  });

  it('switches between AI Provider, Storage, and Parent/Teacher Lock tabs cleanly', () => {
    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    const aiTab = screen.getByRole('tab', { name: /AI Provider/i });
    const storageTab = screen.getByRole('tab', { name: /Storage/i });
    const securityTab = screen.getByRole('tab', { name: /Parent\/Teacher Lock/i });

    expect(aiTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('AI Discovery Provider')).toBeInTheDocument();
    expect(screen.queryByText('Workspace Storage')).not.toBeInTheDocument();
    expect(screen.queryByText('Parent / Teacher Lock')).not.toBeInTheDocument();

    fireEvent.click(storageTab);
    expect(storageTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Workspace Storage')).toBeInTheDocument();
    expect(screen.queryByText('AI Discovery Provider')).not.toBeInTheDocument();

    fireEvent.click(securityTab);
    expect(securityTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Parent / Teacher Lock')).toBeInTheDocument();
    expect(screen.queryByText('Workspace Storage')).not.toBeInTheDocument();

    rerender(
      <SettingsModal
        isOpen={false}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
        initialSection="storage"
      />
    );
    rerender(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
        initialSection="storage"
      />
    );

    expect(screen.getByRole('tab', { name: /Storage/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Workspace Storage')).toBeInTheDocument();
  });

  it('renders 3-step AI flow, active summary banner, does not hijack active provider on unconfigured click, and activates on Save Key', async () => {
    const initial = makeSettings({
      activeProvider: 'gemini',
      apiKeys: {
        anthropic: { configured: true, last4: '1111' },
        gemini: { configured: true, last4: '2222' },
        openai: { configured: false }
      }
    });
    const afterOpenAISave = {
      ...initial,
      activeProvider: 'gemini' as const,
      apiKeys: {
        ...initial.apiKeys,
        openai: { configured: true, last4: '9999' }
      }
    };
    const afterOpenAIActivate = { ...afterOpenAISave, activeProvider: 'openai' as const };
    mocks.saveApiKey.mockResolvedValue(afterOpenAISave);
    mocks.updateSettings.mockResolvedValue(afterOpenAIActivate);

    const onSettingsUpdated = vi.fn();
    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={initial}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );

    expect(screen.getByText('1. Pick a provider')).toBeInTheDocument();
    expect(screen.getByText('2. Google API key')).toBeInTheDocument();
    expect(screen.getByText('3. Choose model')).toBeInTheDocument();
    expect(screen.getByText(/Using Google/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Google/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Selected')).toBeInTheDocument();

    // Clicking unconfigured OpenAI previews it WITHOUT overwriting active configured Google
    fireEvent.click(screen.getByRole('button', { name: /OpenAI/i }));
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(screen.getByLabelText('OpenAI API Key')).toBeInTheDocument();
    expect(screen.getByText('2. OpenAI API key')).toBeInTheDocument();
    expect(screen.getByText(/keep using/i)).toBeInTheDocument();

    // Saving a key for OpenAI immediately activates it
    fireEvent.change(screen.getByLabelText('OpenAI API Key'), {
      target: { value: 'sk-openai-new-9999' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    await waitFor(() => {
      expect(mocks.saveApiKey).toHaveBeenCalledWith({
        provider: 'openai',
        apiKey: 'sk-openai-new-9999',
        pin: undefined
      });
      expect(mocks.updateSettings).toHaveBeenCalledWith(
        { activeProvider: 'openai' },
        undefined
      );
      expect(onSettingsUpdated).toHaveBeenCalledWith(afterOpenAIActivate);
    });

    rerender(
      <SettingsModal
        isOpen={true}
        settings={afterOpenAIActivate}
        onClose={vi.fn()}
        onSettingsUpdated={onSettingsUpdated}
      />
    );
    expect(screen.getByText(/Using OpenAI/i)).toBeInTheDocument();
  });

  it('supports changing an existing PIN when unlocked', async () => {
    const locked = makeSettings({ pinEnabled: true });
    mocks.verifyPin.mockResolvedValue(true);
    mocks.enablePin.mockResolvedValue(locked);

    render(
      <SettingsModal
        isOpen={true}
        settings={locked}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
        initialSection="security"
      />
    );

    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Update PIN' })).toBeInTheDocument();
    });

    // Validation: mismatch rejected
    fireEvent.change(screen.getByLabelText('New 4-digit PIN'), { target: { value: '5678' } });
    fireEvent.change(screen.getByLabelText('Confirm 4-digit PIN'), { target: { value: '9999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    expect(screen.getByText(/PINs do not match/i)).toBeInTheDocument();
    expect(mocks.enablePin).not.toHaveBeenCalled();

    // Valid update sends currentPin and newPin
    fireEvent.change(screen.getByLabelText('Confirm 4-digit PIN'), { target: { value: '5678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update PIN' }));
    await waitFor(() => {
      expect(mocks.enablePin).toHaveBeenCalledWith({ newPin: '5678', currentPin: '1234' });
      expect(screen.getByText(/Parent\/Teacher PIN updated/i)).toBeInTheDocument();
    });
  });

  it('keeps selected provider card aligned with activeProvider when opening Settings', () => {
    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /Anthropic/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByLabelText('Anthropic API Key')).toBeInTheDocument();

    rerender(
      <SettingsModal
        isOpen={false}
        settings={makeSettings({
          activeProvider: 'gemini',
          apiKeys: {
            anthropic: { configured: false },
            gemini: { configured: true, last4: '2222' },
            openai: { configured: false }
          }
        })}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );
    rerender(
      <SettingsModal
        isOpen={true}
        settings={makeSettings({
          activeProvider: 'gemini',
          apiKeys: {
            anthropic: { configured: false },
            gemini: { configured: true, last4: '2222' },
            openai: { configured: false }
          }
        })}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /Google/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByLabelText('Google API Key')).toBeInTheDocument();
  });

  it('auto-fetches live models when a configured provider opens, after Save Key, and on Refresh', async () => {
    mocks.listModels.mockResolvedValue({
      models: [
        { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        { id: 'claude-opus-4-live', label: 'Claude Opus 4 Live' }
      ],
      source: 'live'
    });

    const configuredSettings = makeSettings({
      apiKeys: {
        anthropic: { configured: true, last4: '6789' },
        gemini: { configured: false },
        openai: { configured: false }
      }
    });

    const { rerender } = render(
      <SettingsModal
        isOpen={true}
        settings={configuredSettings}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(mocks.listModels).toHaveBeenCalledWith({
        provider: 'anthropic',
        apiKey: undefined,
        pin: undefined
      });
      expect(screen.getByRole('option', { name: /Claude Opus 4 Live/i })).toBeInTheDocument();
      expect(screen.getByText(/Showing 2 top models from Anthropic/i)).toBeInTheDocument();
    });

    // Closing & reopening with an unconfigured provider, then saving a key, fetches live models immediately.
    mocks.listModels.mockClear();
    rerender(
      <SettingsModal
        isOpen={false}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );
    mocks.saveApiKey.mockResolvedValue(configuredSettings);
    rerender(
      <SettingsModal
        isOpen={true}
        settings={makeSettings()}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );
    expect(mocks.listModels).not.toHaveBeenCalled();

    // Refresh with an unsaved key draft passes the draft key to listModels.
    fireEvent.change(screen.getByLabelText('Anthropic API Key'), {
      target: { value: 'sk-ant-draft-key' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh models' }));
    await waitFor(() => {
      expect(mocks.listModels).toHaveBeenCalledWith({
        provider: 'anthropic',
        apiKey: 'sk-ant-draft-key',
        pin: undefined
      });
    });

    mocks.listModels.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    await waitFor(() => {
      expect(mocks.saveApiKey).toHaveBeenCalled();
      expect(mocks.listModels).toHaveBeenCalledWith({
        provider: 'anthropic',
        apiKey: undefined,
        pin: undefined
      });
    });
    // Switching to OpenAI omits Recommended group and shows a helpful tip.
    fireEvent.click(screen.getByRole('button', { name: /OpenAI/i }));
    expect(screen.getByLabelText('OpenAI Model').querySelector('optgroup')).toBeNull();
    expect(
      screen.getByText(/Anthropic \(Opus \/ Sonnet\) and Google \(Gemini\) scored highest/i)
    ).toBeInTheDocument();
  });

  it('groups recommended and other models in the dropdown with a badge for Anthropic and Google', () => {
    render(
      <SettingsModal
        isOpen={true}
        settings={makeSettings({ activeProvider: 'anthropic' })}
        onClose={vi.fn()}
        onSettingsUpdated={vi.fn()}
      />
    );

    const anthropicSelect = screen.getByLabelText('Anthropic Model');
    expect(
      anthropicSelect.querySelector('optgroup[label="Recommended for Microscope"]')
    ).not.toBeNull();
    expect(anthropicSelect.querySelector('optgroup[label="Other Models"]')).not.toBeNull();
    expect(screen.getByText(/Recommended for microscope slides/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Google/i }));

    const geminiSelect = screen.getByLabelText('Google Model');
    expect(
      geminiSelect.querySelector('optgroup[label="Recommended for Microscope"]')
    ).not.toBeNull();
    expect(geminiSelect.querySelector('optgroup[label="Other Models"]')).not.toBeNull();
  });
});

describe('TopNav', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders tabs, age switcher, folder badge, and lock indicator on settings button', () => {
    const onTabChange = vi.fn();
    const onAgeLevelChange = vi.fn();
    const onChooseFolder = vi.fn();
    const onOpenSettings = vi.fn();

    render(
      <TopNav
        activeTab="live"
        onTabChange={onTabChange}
        ageLevel="6-9"
        onAgeLevelChange={onAgeLevelChange}
        workspaceName="Room-12-Lab"
        pinEnabled={true}
        onChooseFolder={onChooseFolder}
        onOpenSettings={onOpenSettings}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Field Notebook/i }));
    expect(onTabChange).toHaveBeenCalledWith('notebook');

    fireEvent.click(screen.getByRole('button', { name: /Science Quests/i }));
    expect(onTabChange).toHaveBeenCalledWith('quests');

    fireEvent.click(screen.getByRole('button', { name: /Investigator/i }));
    expect(onAgeLevelChange).toHaveBeenCalledWith('10-13');

    fireEvent.click(screen.getByRole('button', { name: /Room-12-Lab/i }));
    expect(onChooseFolder).toHaveBeenCalledTimes(1);

    const settingsBtn = screen.getByRole('button', { name: /Settings/i });
    expect(settingsBtn).toHaveAttribute('data-pin-locked', 'true');
    fireEvent.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
