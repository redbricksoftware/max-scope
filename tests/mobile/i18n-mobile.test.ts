import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALE_CODES, t, type AppSettingsView, type Specimen } from '@max-scope/core';
import { CameraSourceManager, type NativeCameraAdapter } from '../../apps/mobile/src/camera/source-manager';
import {
  MAX_VIDEO_FILE_BYTES,
  buildAIAnalysisFromResponse,
  evaluateRecordingTabSwitch,
  resolveCameraPermissionRecovery,
  validateRecordedVideoSize
} from '../../apps/mobile/src/screens/live-scope-logic';
import {
  formatSpecimenTimestamp,
  getCardSubtitle,
  getCardTitle
} from '../../apps/mobile/src/screens/notebook-logic';
import {
  formatActiveProviderBanner,
  validateNewPinPair,
  validatePinEntry
} from '../../apps/mobile/src/screens/settings-logic';
import { buildSpecimenShareText } from '../../apps/mobile/src/storage/share';

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-1',
    type: 'photo',
    fileName: 'photo-1.jpg',
    mimeType: 'image/jpeg',
    width: 640,
    height: 480,
    title: '',
    notes: 'Sparkly edges',
    tags: [],
    createdAt: '2026-05-01T14:30:00.000Z',
    updatedAt: '2026-05-01T14:30:00.000Z',
    chatHistory: [],
    ...overrides
  };
}

function makeSettings(language: AppSettingsView['language']): AppSettingsView {
  return {
    workspacePath: '/tmp/ws',
    workspaceName: 'ws',
    activeProvider: 'anthropic',
    models: {
      anthropic: 'claude-sonnet-4-20250514',
      gemini: 'gemini-2.5-flash',
      openai: 'gpt-4o'
    },
    apiKeys: {
      anthropic: { configured: true, last4: '1234' },
      gemini: { configured: false },
      openai: { configured: false }
    },
    ageLevel: '10-13',
    language,
    pinEnabled: false,
    safeStorageAvailable: true
  };
}

describe('Mobile i18n helpers', () => {
  it('localizes live scope helpers in non-English locales', () => {
    const tooLargeEs = validateRecordedVideoSize(MAX_VIDEO_FILE_BYTES + 1, 'es');
    expect(tooLargeEs.ok).toBe(false);
    if (!tooLargeEs.ok) {
      expect(tooLargeEs.message).toBe(t('es', 'live.videoTooLarge'));
    }

    const permAr = resolveCameraPermissionRecovery('denied', {
      canAskAgain: false,
      locale: 'ar'
    });
    expect(permAr.title).toBe(t('ar', 'live.cameraBlockedTitle'));
    expect(permAr.primaryLabel).toBe(t('ar', 'live.openSettings'));

    const switchFr = evaluateRecordingTabSwitch(true, 'fr');
    expect(switchFr.canSwitchImmediately).toBe(false);
    if (!switchFr.canSwitchImmediately) {
      expect(switchFr.title).toBe(t('fr', 'app.recordingLeaveTitle'));
      expect(switchFr.confirmLabel).toBe(t('fr', 'app.recordingStopAndSwitch'));
    }

    const analysis = buildAIAnalysisFromResponse({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      ageLevel: '6-9',
      response: {
        title: 'Hoja',
        identification: 'Hoja verde',
        confidence: 'high',
        summary: 'Se ven nervaduras.',
        coolFacts: ['A'],
        lookCloser: ['B'],
        looksBlurry: false
      },
      revealed: true,
      language: 'es'
    });
    expect(analysis.language).toBe('es');
  });

  it('localizes notebook titles, subtitles, timestamps, and share text', () => {
    const mystery = makeSpecimen({
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        ageLevel: '10-13',
        title: 'Salt Crystal',
        identification: 'Sodium Chloride',
        confidence: 'high',
        summary: 'Tiny cubic crystal.',
        coolFacts: [],
        lookCloserQuestions: [],
        looksBlurry: false,
        revealed: false,
        analyzedAt: '2026-05-01T14:30:00.000Z'
      }
    });

    expect(getCardTitle(mystery, 'es')).toBe(t('es', 'specimen.mystery'));
    expect(getCardSubtitle(mystery, 'es')).toBe(t('es', 'specimen.mysteryHint'));

    const shareZh = buildSpecimenShareText(mystery, 'zh');
    expect(shareZh).toContain(t('zh', 'specimen.mystery'));
    expect(shareZh).toContain(t('zh', 'notebook.shareMysteryPrompt'));
    expect(shareZh).not.toContain('Salt Crystal');

    const dateEn = formatSpecimenTimestamp('2026-05-01T14:30:00.000Z', 'en');
    const dateFr = formatSpecimenTimestamp('2026-05-01T14:30:00.000Z', 'fr');
    expect(dateEn).toBeTruthy();
    expect(dateFr).toBeTruthy();
  });

  it('localizes settings banners and PIN validation messages', () => {
    const bannerEs = formatActiveProviderBanner(
      makeSettings('es'),
      'anthropic',
      'claude-sonnet-4-20250514',
      'es'
    );
    expect(bannerEs).toBe(
      t('es', 'settings.usingProviderBanner', {
        provider: 'Anthropic',
        model: 'claude-sonnet-4-20250514'
      })
    );

    const badPinUr = validatePinEntry('12', 'ur');
    expect(badPinUr.valid).toBe(false);
    expect(badPinUr.error).toBe(t('ur', 'settings.pinMustBe4Digits'));

    const mismatchRu = validateNewPinPair('1234', '5678', 'ru');
    expect(mismatchRu.valid).toBe(false);
    expect(mismatchRu.error).toBe(t('ru', 'settings.pinsDoNotMatch'));
  });

  it('updates CameraSourceManager guidance and photo import name when setLocale is called', async () => {
    const adapter: NativeCameraAdapter = {
      listBuiltInCameras: vi.fn(async () => [
        { id: 'back', name: 'Back Camera', source: 'builtin-back', connected: true }
      ]),
      isUsbUvcSupported: vi.fn(async () => false),
      listUsbDevices: vi.fn(async () => []),
      requestCameraPermission: vi.fn(async () => true),
      requestUsbPermission: vi.fn(async () => false),
      startStream: vi.fn(async (dev) => ({ sourceId: dev.id, stop: async () => undefined }))
    };
    const store = new Map<string, string>();
    const manager = new CameraSourceManager({
      adapter,
      preferences: {
        getItem: async (k) => store.get(k) ?? null,
        setItem: async (k, v) => {
          store.set(k, v);
        }
      },
      platform: { platform: 'ios', isTablet: false, osVersion: 17 },
      locale: 'en'
    });

    await manager.refreshSources();
    expect(manager.getState().guidanceMessage).toBe(t('en', 'live.usbIphoneGuidance'));
    expect(manager.getState().sources.find((s) => s.id === 'photo-import')?.name).toBe(
      t('en', 'live.sourcePhotoImportName')
    );

    manager.setLocale('ar');
    expect(manager.getState().guidanceMessage).toBe(t('ar', 'live.usbIphoneGuidance'));
    expect(manager.getState().sources.find((s) => s.id === 'photo-import')?.name).toBe(
      t('ar', 'live.sourcePhotoImportName')
    );
  });

  it('configures Expo native permission prompt localizations for all 10 supported locales', () => {
    const mobileRoot = path.resolve(process.cwd(), 'apps/mobile');
    const appJson = JSON.parse(
      fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')
    ) as { expo: { locales?: Record<string, string>; ios?: { infoPlist?: Record<string, string> } } };

    expect(appJson.expo.locales).toBeDefined();
    const requiredKeys = [
      'NSCameraUsageDescription',
      'NSPhotoLibraryUsageDescription',
      'NSPhotoLibraryAddUsageDescription',
      'NSMicrophoneUsageDescription'
    ];

    for (const code of SUPPORTED_LOCALE_CODES) {
      const relPath = appJson.expo.locales?.[code];
      expect(relPath, `Missing expo.locales.${code}`).toBeTruthy();
      const fullPath = path.join(mobileRoot, relPath!);
      expect(fs.existsSync(fullPath), `Missing file ${fullPath}`).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, string>;
      for (const key of requiredKeys) {
        expect(typeof parsed[key], `${code}:${key}`).toBe('string');
        expect(parsed[key].trim().length, `${code}:${key} empty`).toBeGreaterThan(0);
      }
    }

    // Preserve English defaults in ios.infoPlist
    for (const key of requiredKeys) {
      expect(appJson.expo.ios?.infoPlist?.[key]?.trim().length).toBeGreaterThan(0);
    }
  });
});
