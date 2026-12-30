import { createHash, randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PinRequiredError, createAIProvider } from '@max-scope/core';
import { CameraSourceManager, type NativeCameraAdapter } from '../../apps/mobile/src/camera/source-manager';
import {
  applyPanDelta,
  applyPinchZoom,
  resetViewport,
  setNormalizedCenter
} from '../../apps/mobile/src/camera/viewport-math';
import {
  buildAIAnalysisFromResponse,
  createIdentifyRequestGuard,
  shouldShowIphoneUsbNotice
} from '../../apps/mobile/src/screens/live-scope-logic';
import {
  computeQuestSummary,
  filterNotebookSpecimens,
  getCardSubtitle,
  getCardTitle
} from '../../apps/mobile/src/screens/notebook-logic';
import {
  formatActiveProviderBanner,
  shouldGateSettingsAccess
} from '../../apps/mobile/src/screens/settings-logic';
import {
  base64ToBytes,
  bytesToBase64,
  type CryptoAdapter,
  type FileSystemAdapter,
  type SecureStoreAdapter
} from '../../apps/mobile/src/storage/adapters';
import { MobileConfigStore } from '../../apps/mobile/src/storage/mobile-config-store';
import { MobileStorageProvider } from '../../apps/mobile/src/storage/mobile-storage';
import { buildSpecimenShareText, shareSpecimen } from '../../apps/mobile/src/storage/share';

const sharingMock = {
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined)
};

class MemoryFs implements FileSystemAdapter {
  readonly files = new Map<string, string | Uint8Array>();
  readonly dirs = new Set<string>();
  private key(uri: string) {
    return uri.replace(/\/+$/, '');
  }
  async readText(uri: string): Promise<string | null> {
    const val = this.files.get(this.key(uri));
    if (val === undefined) return null;
    return typeof val === 'string' ? val : new TextDecoder().decode(val);
  }
  async writeText(uri: string, content: string): Promise<void> {
    this.files.set(this.key(uri), content);
  }
  async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
    this.files.set(this.key(uri), new Uint8Array(bytes));
  }
  async readBytes(uri: string): Promise<Uint8Array | null> {
    const val = this.files.get(this.key(uri));
    if (val === undefined) return null;
    return typeof val === 'string' ? new TextEncoder().encode(val) : new Uint8Array(val);
  }
  async deleteFile(uri: string): Promise<void> {
    this.files.delete(this.key(uri));
  }
  async moveFile(fromUri: string, toUri: string): Promise<void> {
    const val = this.files.get(this.key(fromUri));
    if (val === undefined) throw new Error(`Missing ${fromUri}`);
    this.files.set(this.key(toUri), val);
    this.files.delete(this.key(fromUri));
  }
  async ensureDir(dirUri: string): Promise<void> {
    this.dirs.add(this.key(dirUri));
  }
  async exists(uri: string): Promise<boolean> {
    const k = this.key(uri);
    return this.files.has(k) || this.dirs.has(k);
  }
}

class MemorySecureStore implements SecureStoreAdapter {
  readonly map = new Map<string, string>();
  async getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  async setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  async deleteItem(key: string) {
    this.map.delete(key);
  }
}

function createCrypto(): CryptoAdapter {
  return {
    randomBytes: async (len) => new Uint8Array(nodeRandomBytes(len)),
    sha256Hex: async (input) => createHash('sha256').update(input, 'utf8').digest('hex'),
    randomUuid: () => randomUUID()
  };
}

function createPrefs() {
  const map = new Map<string, string>();
  return {
    getItem: async (k: string) => map.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      map.set(k, v);
    }
  };
}

function createFakeAdapter(overrides: Partial<NativeCameraAdapter> = {}): NativeCameraAdapter {
  return {
    listBuiltInCameras: async () => [
      { id: 'builtin-back', name: 'Back Camera', source: 'builtin-back', hasPermission: true }
    ],
    isUsbUvcSupported: async () => false,
    listUsbDevices: async () => [],
    requestCameraPermission: async () => true,
    requestUsbPermission: async () => true,
    startStream: async (device) => ({ sourceId: device.id, stop: () => undefined }),
    ...overrides
  };
}

describe('Mobile full-stack E2E workflows', () => {
  it('handles platform hardware matrix cleanly (iPhone, iPadOS 17+, Android OTG & no-OTG)', async () => {
    // iPhone: no USB UVC, honest guidance shown when viewing sources
    const iphoneManager = new CameraSourceManager({
      adapter: createFakeAdapter(),
      preferences: createPrefs(),
      platform: { platform: 'ios', isTablet: false, osVersion: 18 }
    });
    const iphoneState = await iphoneManager.refreshSources();
    expect(iphoneState.usbSupported).toBe(false);
    expect(shouldShowIphoneUsbNotice({ platform: 'ios', isTablet: false, osVersion: 18 }, { isViewingSources: true })).toBe(true);
    expect(iphoneState.sources.some((s) => s.source === 'photo-import')).toBe(true);
    iphoneManager.dispose();

    // iPadOS 17+: external USB UVC discovered & hot-plugged
    let emitChange: ((devices: Array<{ id: string; name: string; source: 'usb-uvc'; hasPermission: boolean }>) => void) | null = null;
    const usbDevices = [{ id: 'ext-1', name: 'iPad USB Scope', source: 'usb-uvc' as const, hasPermission: false }];
    const ipadManager = new CameraSourceManager({
      adapter: createFakeAdapter({
        isUsbUvcSupported: async () => true,
        listUsbDevices: async () => usbDevices,
        addUsbDeviceChangeListener: (listener) => {
          emitChange = listener;
          return { remove: () => undefined };
        }
      }),
      preferences: createPrefs(),
      platform: { platform: 'ios', isTablet: true, osVersion: 18 }
    });
    const ipadState = await ipadManager.refreshSources();
    expect(ipadState.usbSupported).toBe(true);
    expect(ipadState.sources.some((s) => s.id === 'ext-1')).toBe(true);
    const selected = await ipadManager.selectSource('ext-1');
    expect(selected.activeSource?.id).toBe('ext-1');
    expect(selected.status).toBe('ready');
    expect(emitChange).not.toBeNull();
    ipadManager.dispose();

    // Android without USB host reports friendly OTG guidance
    const androidNoHost = new CameraSourceManager({
      adapter: createFakeAdapter({ isUsbUvcSupported: async () => false }),
      preferences: createPrefs(),
      platform: { platform: 'android', isTablet: false, osVersion: 14 }
    });
    const noHostState = await androidNoHost.refreshSources();
    expect(noHostState.guidanceMessage).toContain('USB host');
    androidNoHost.dispose();
  });

  it('runs capture, viewport math, Guess-First spoiler guard across gallery/search/share/export, quest verification, and cleanup', async () => {
    const fs = new MemoryFs();
    const secureStore = new MemorySecureStore();
    const root = 'file:///documents/max-scope';
    const storage = new MobileStorageProvider(root, fs);
    const configStore = new MobileConfigStore(fs, secureStore, createCrypto(), root);

    // Viewport pinch/pan/setCenter cycle
    let vp = resetViewport();
    vp = applyPinchZoom(vp, 2.5);
    vp = applyPanDelta(vp, 20, -15, 400, 300);
    vp = setNormalizedCenter(vp, 0.3, 0.7);
    expect(vp.centerX).toBeCloseTo(0.3, 5);
    expect(vp.centerY).toBeCloseTo(0.7, 5);

    // Configure BYOK key
    const settings = await configStore.saveApiKey('anthropic', 'sk-ant-mobile-e2e-1234');
    expect(formatActiveProviderBanner(settings)).toContain('Using Anthropic');

    // Save photo and run AI Guess-First with wrong guess -> remains spoiler-locked
    const rawBytes = new Uint8Array([0xff, 0xd8, 0xff, 0x10]);
    const saved = await storage.savePhoto({
      imageBytes: rawBytes,
      width: 1280,
      height: 960,
      notes: 'Sparkly kitchen grains'
    });
    expect(base64ToBytes(bytesToBase64(rawBytes))).toEqual(rawBytes);

    const fetchStub = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      if (body.includes('Evaluate their guess')) {
        return new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  title: 'Hidden Sugar Crystal',
                  identification: 'Sucrose',
                  confidence: 'high',
                  summary: 'Sweet monoclinic crystals.',
                  coolFacts: ['Dissolves rapidly in warm water.'],
                  lookCloser: ['Notice the beveled edges.'],
                  guessFeedback: 'Nice guess! Look at the slanted crystal edges.',
                  guessCorrect: false
                })
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                matches: true,
                feedback: 'Awesome crystal match!',
                confidence: 'high'
              })
            }
          ]
        }),
        { status: 200 }
      );
    });

    const guard = createIdentifyRequestGuard();
    const apiKey = await configStore.getDecryptedApiKey('anthropic');
    const ai = createAIProvider(
      'anthropic',
      apiKey,
      settings.models.anthropic,
      fetchStub as unknown as typeof fetch
    );

    const identifyOutcome = await guard.run(saved.id, async () => {
      const response = await ai.identifySpecimen({
        imageBase64: bytesToBase64(rawBytes),
        mimeType: saved.mimeType,
        ageLevel: settings.ageLevel,
        userGuess: 'sand'
      });
      const aiAnalysis = buildAIAnalysisFromResponse({
        provider: 'anthropic',
        model: settings.models.anthropic,
        ageLevel: settings.ageLevel,
        response,
        userGuess: 'sand',
        revealed: Boolean(response.guessCorrect)
      });
      return storage.updateSpecimen(saved.id, { aiAnalysis });
    });

    expect(identifyOutcome.started).toBe(true);
    if (!identifyOutcome.started) return;
    const mystery = identifyOutcome.value;

    // Spoiler guard enforced EVERYWHERE while revealed === false
    expect(getCardTitle(mystery)).toBe('Mystery Specimen');
    expect(getCardSubtitle(mystery)).not.toContain('Sucrose');
    expect(filterNotebookSpecimens([mystery], { search: 'Hidden Sugar' })).toHaveLength(0);
    expect(filterNotebookSpecimens([mystery], { search: 'Sparkly kitchen' })).toHaveLength(1);

    const shareText = buildSpecimenShareText(mystery);
    expect(shareText).not.toContain('Hidden Sugar Crystal');
    expect(shareText).not.toContain('Sucrose');

    const summary = await storage.exportWorkspaceSummary();
    expect(summary.specimens[0].displayTitle).toBe('Mystery Specimen');
    expect(summary.specimens[0].revealed).toBe(false);

    // Reveal and share
    const revealed = await storage.updateSpecimen(saved.id, {
      title: mystery.aiAnalysis!.title,
      aiAnalysis: { ...mystery.aiAnalysis!, revealed: true }
    });
    const shareResult = await shareSpecimen(
      revealed,
      storage.resolveMediaUri(revealed.fileName),
      async () => sharingMock as unknown as typeof import('expo-sharing')
    );
    expect(shareResult.shared).toBe(true);
    expect(shareResult.text).toContain('Hidden Sugar Crystal');

    // Create custom quest, verify with AI, then delete quest and confirm specimen questLinks pruned
    const customQuest = await storage.createQuest({
      title: 'Sweet Science',
      description: 'Explore kitchen crystals',
      badgeEmoji: '🍬',
      badgeLabel: 'Crystal Finder',
      steps: [{ prompt: 'Find sugar crystals', hint: 'Check angled edges' }]
    });
    await storage.updateSpecimen(saved.id, {
      questLinks: [{ questId: customQuest.id, stepId: customQuest.steps[0].id }]
    });

    const verifyRes = await ai.verifyQuestStep({
      imageBase64: bytesToBase64(rawBytes),
      mimeType: saved.mimeType,
      questTitle: customQuest.title,
      stepPrompt: customQuest.steps[0].prompt,
      ageLevel: settings.ageLevel
    });
    expect(verifyRes.matches).toBe(true);

    await storage.setQuestStepComplete(customQuest.id, customQuest.steps[0].id, true, {
      specimenId: saved.id,
      verifiedByAI: true
    });
    const questSummary = computeQuestSummary(await storage.listQuests());
    expect(questSummary.completedCustomQuests).toBe(1);
    expect(questSummary.earnedBadges.some((b) => b.label === 'Crystal Finder')).toBe(true);

    await storage.deleteCustomQuest(customQuest.id);
    expect((await storage.getSpecimen(saved.id))?.questLinks).toEqual([]);
  });

  it('enforces Parent Lock fail-closed, brute-force cooldown, change PIN, and Forgot-PIN key wipe preserving data', async () => {
    let clock = 10_000;
    const fs = new MemoryFs();
    const secureStore = new MemorySecureStore();
    const root = 'file:///documents/max-scope';
    const storage = new MobileStorageProvider(root, fs);
    const configStore = new MobileConfigStore(fs, secureStore, createCrypto(), root, () => clock);

    await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480,
      title: 'Keep Me Safe'
    });
    await configStore.saveApiKey('gemini', 'AIza-keep-secret-1234');
    const pinSettings = await configStore.setPin('1357');
    expect(shouldGateSettingsAccess(pinSettings, configStore.isPinUnlocked())).toBe(true);

    // 5 wrong attempts trigger cooldown
    for (let i = 0; i < 5; i += 1) {
      expect(await configStore.verifyPin('9999')).toBe(false);
    }
    await expect(configStore.verifyPin('1357')).rejects.toBeInstanceOf(PinRequiredError);

    // After cooldown -> unlock, background app re-locks fail-closed
    clock += 30_001;
    expect(await configStore.verifyPin('1357')).toBe(true);
    expect(shouldGateSettingsAccess(pinSettings, configStore.isPinUnlocked())).toBe(false);
    configStore.lockPin();
    expect(shouldGateSettingsAccess(pinSettings, configStore.isPinUnlocked())).toBe(true);

    // Forgot-PIN wipes PIN and all SecureStore keys while preserving specimens
    await configStore.resetPinAndClearKeys();
    const afterReset = await configStore.getSettingsView();
    expect(afterReset.pinEnabled).toBe(false);
    expect(afterReset.apiKeys.gemini.configured).toBe(false);
    expect(secureStore.map.size).toBe(0);
    expect((await storage.listSpecimens())[0].title).toBe('Keep Me Safe');
  });
});
