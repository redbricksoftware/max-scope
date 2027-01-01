import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { MaxScopeAPI } from '@shared/ipc';
import { STARTER_QUESTS } from '@shared/starter-quests';
import { DEFAULT_MODELS, FALLBACK_MODELS, type AppSettingsView, type QuestWithProgress } from '@shared/types';
import { App } from '@renderer/App';

vi.mock('@renderer/hooks/useCamera', () => ({
  useCamera: () => ({
    devices: [],
    selectedDeviceId: '',
    setSelectedDeviceId: vi.fn(),
    resolutionPreset: '1280x720',
    setResolutionPreset: vi.fn(),
    activeResolution: null,
    stream: null,
    status: 'no-camera',
    errorMessage: null,
    refreshDevices: vi.fn().mockResolvedValue(undefined),
    videoRef: { current: null }
  })
}));

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    workspacePath: '/tmp/Max-Scope',
    workspaceName: 'Max-Scope',
    ageLevel: '10-13',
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

function makeQuests(): QuestWithProgress[] {
  return STARTER_QUESTS.map((q) => ({
    ...q,
    progress: {},
    completedStepCount: 0,
    isComplete: false
  }));
}

describe('Renderer i18n and RTL switching', () => {
  let currentSettings: AppSettingsView;
  let updateSettingsMock: Mock<MaxScopeAPI['updateSettings']>;

  beforeEach(() => {
    currentSettings = makeSettings();
    updateSettingsMock = vi.fn<MaxScopeAPI['updateSettings']>(async (patch) => {
      currentSettings = {
        ...currentSettings,
        ...patch,
        models: { ...currentSettings.models, ...patch.models }
      };
      return currentSettings;
    });

    const api: Partial<MaxScopeAPI> = {
      getSettings: vi.fn().mockImplementation(async () => currentSettings),
      updateSettings: updateSettingsMock,
      listSpecimens: vi.fn().mockResolvedValue([]),
      listQuests: vi.fn().mockResolvedValue(makeQuests()),
      listModels: vi.fn().mockResolvedValue({
        models: [...FALLBACK_MODELS.anthropic],
        source: 'fallback'
      }),
      lockSettings: vi.fn().mockResolvedValue(undefined)
    };
    Object.defineProperty(window, 'maxScope', {
      value: api,
      configurable: true,
      writable: true
    });
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';
  });

  afterEach(() => {
    cleanup();
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = 'en';
  });

  it('switches to Spanish, Arabic (RTL), Urdu (RTL), and back to English (LTR) with localized nav and starter quests', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Live Scope' })).toBeInTheDocument();
    });
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');

    // Open Settings -> Language tab
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Language' }));

    // Switch to Spanish
    fireEvent.click(screen.getByRole('button', { name: /Español/i }));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ language: 'es' });
      expect(document.documentElement.lang).toBe('es');
      expect(document.documentElement.dir).toBe('ltr');
    });
    expect(screen.getByRole('tab', { name: 'Idioma' })).toBeInTheDocument();

    // Switch to Arabic (RTL)
    fireEvent.click(screen.getByRole('button', { name: /العربية/i }));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ language: 'ar' });
      expect(document.documentElement.lang).toBe('ar');
      expect(document.documentElement.dir).toBe('rtl');
    });

    // Switch to Urdu (RTL)
    fireEvent.click(screen.getByRole('button', { name: /اردو/i }));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ language: 'ur' });
      expect(document.documentElement.lang).toBe('ur');
      expect(document.documentElement.dir).toBe('rtl');
    });

    // Close settings and verify localized nav + starter quests in Urdu
    fireEvent.click(screen.getByRole('button', { name: 'ترتیبات بند کریں' }));
    fireEvent.click(screen.getByRole('button', { name: 'سائنس مہمات' }));
    await waitFor(() => {
      expect(screen.getByText('باورچی خانہ لیب')).toBeInTheDocument();
    });

    // Switch back to English
    fireEvent.click(screen.getByRole('button', { name: 'ترتیبات' }));
    fireEvent.click(screen.getByRole('tab', { name: 'زبان' }));
    fireEvent.click(screen.getByRole('button', { name: /English/i }));
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en');
      expect(document.documentElement.dir).toBe('ltr');
    });
  });
});
