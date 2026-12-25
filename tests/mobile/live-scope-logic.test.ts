import { describe, expect, it } from 'vitest';
import {
  applyPanDelta,
  applyPinchZoom,
  resetViewport
} from '../../apps/mobile/src/camera/viewport-math';
import {
  MAX_VIDEO_DURATION_SEC,
  MAX_VIDEO_FILE_BYTES,
  buildAIAnalysisFromResponse,
  computeCrosshairPosition,
  computePreviewTransform,
  createIdentifyRequestGuard,
  evaluateRecordingTabSwitch,
  formatRecordingDuration,
  isSpecimenSpoilerLocked,
  normalizeImportedPhoto,
  resolveCameraPermissionRecovery,
  screenPointToNormalized,
  shouldShowIphoneUsbNotice,
  validateRecordedVideoSize
} from '../../apps/mobile/src/screens/live-scope-logic';
import type { Specimen } from '@max-scope/core';

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-1',
    type: 'photo',
    fileName: '2026-12-25_10-00-00_spec-1.jpg',
    mimeType: 'image/jpeg',
    width: 1280,
    height: 960,
    createdAt: '2026-12-25T10:00:00.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: [],
    ...overrides
  };
}

describe('live-scope-logic', () => {
  describe('shouldShowIphoneUsbNotice', () => {
    it('shows the notice only on iPhone when viewing sources or tapping USB', () => {
      const iphone = { platform: 'ios' as const, isTablet: false, osVersion: 18 };
      const ipad = { platform: 'ios' as const, isTablet: true, osVersion: 18 };
      const androidPhone = { platform: 'android' as const, isTablet: false, osVersion: 14 };
      const web = { platform: 'web' as const, isTablet: false };

      expect(shouldShowIphoneUsbNotice(iphone, { isViewingSources: true })).toBe(true);
      expect(shouldShowIphoneUsbNotice(iphone, { tappedUsb: true })).toBe(true);
      expect(shouldShowIphoneUsbNotice(iphone, { isViewingSources: true, tappedUsb: true })).toBe(
        true
      );
      expect(shouldShowIphoneUsbNotice(iphone)).toBe(false);
      expect(shouldShowIphoneUsbNotice(iphone, { isViewingSources: false, tappedUsb: false })).toBe(
        false
      );

      expect(shouldShowIphoneUsbNotice(ipad, { isViewingSources: true, tappedUsb: true })).toBe(
        false
      );
      expect(
        shouldShowIphoneUsbNotice(androidPhone, { isViewingSources: true, tappedUsb: true })
      ).toBe(false);
      expect(shouldShowIphoneUsbNotice(web, { isViewingSources: true, tappedUsb: true })).toBe(false);
    });
  });

  describe('createIdentifyRequestGuard', () => {
    it('blocks concurrent identifySpecimen calls for the same specimen', async () => {
      const guard = createIdentifyRequestGuard();
      let resolveFirst!: (value: string) => void;
      let calls = 0;

      const firstPromise = guard.run('spec-1', () => {
        calls += 1;
        return new Promise<string>((resolve) => {
          resolveFirst = resolve;
        });
      });

      expect(guard.isInFlight('spec-1')).toBe(true);
      expect(guard.hasAnyInFlight()).toBe(true);

      const secondResult = await guard.run('spec-1', async () => {
        calls += 1;
        return 'duplicate';
      });

      expect(secondResult).toEqual({ started: false });
      expect(calls).toBe(1);

      resolveFirst('identified');
      const firstResult = await firstPromise;

      expect(firstResult).toEqual({ started: true, value: 'identified' });
      expect(guard.isInFlight('spec-1')).toBe(false);
      expect(guard.hasAnyInFlight()).toBe(false);

      const retryResult = await guard.run('spec-1', async () => {
        calls += 1;
        return 'retry-ok';
      });

      expect(retryResult).toEqual({ started: true, value: 'retry-ok' });
      expect(calls).toBe(2);
    });

    it('releases the guard when a request fails and allows concurrent distinct specimens', async () => {
      const guard = createIdentifyRequestGuard();

      let releaseSpecA!: (value: string) => void;
      const specAPromise = guard.run(
        'spec-a',
        () =>
          new Promise<string>((resolve) => {
            releaseSpecA = resolve;
          })
      );

      await expect(
        guard.run('spec-b', async () => {
          throw new Error('network error');
        })
      ).rejects.toThrow('network error');

      expect(guard.isInFlight('spec-b')).toBe(false);
      expect(guard.isInFlight('spec-a')).toBe(true);

      const specBRetry = await guard.run('spec-b', async () => 'recovered');
      expect(specBRetry).toEqual({ started: true, value: 'recovered' });

      releaseSpecA('done-a');
      await expect(specAPromise).resolves.toEqual({ started: true, value: 'done-a' });
      expect(guard.hasAnyInFlight()).toBe(false);
    });
  });

  describe('resolveCameraPermissionRecovery', () => {
    it('maps denied permission to a recovery message with photo import fallback', () => {
      const recoverable = resolveCameraPermissionRecovery('denied', { canAskAgain: true });
      expect(recoverable.blocked).toBe(true);
      expect(recoverable.primaryAction).toBe('request-permission');
      expect(recoverable.fallbackAction).toBe('photo-import');
      expect(recoverable.message.toLowerCase()).toContain('photo');

      const permanent = resolveCameraPermissionRecovery('denied', { canAskAgain: false });
      expect(permanent.blocked).toBe(true);
      expect(permanent.primaryAction).toBe('open-settings');
      expect(permanent.fallbackAction).toBe('photo-import');
      expect(permanent.message.toLowerCase()).toContain('settings');
    });

    it('handles undetermined and granted permissions cleanly', () => {
      const undetermined = resolveCameraPermissionRecovery('undetermined');
      expect(undetermined.blocked).toBe(true);
      expect(undetermined.primaryAction).toBe('request-permission');
      expect(undetermined.fallbackAction).toBe('photo-import');

      const granted = resolveCameraPermissionRecovery('granted');
      expect(granted.blocked).toBe(false);
      expect(granted.primaryAction).toBeNull();
      expect(granted.fallbackAction).toBeNull();
    });
  });

  describe('formatRecordingDuration', () => {
    it('formats millisecond durations as MM:SS', () => {
      expect(formatRecordingDuration(5_000)).toBe('00:05');
      expect(formatRecordingDuration(83_000)).toBe('01:23');
      expect(formatRecordingDuration(5_999)).toBe('00:05');
      expect(formatRecordingDuration(0)).toBe('00:00');
      expect(formatRecordingDuration(-2_500)).toBe('00:00');
      expect(formatRecordingDuration(Number.NaN)).toBe('00:00');
      expect(formatRecordingDuration(6_005_000)).toBe('100:05');
    });
  });

  describe('normalizeImportedPhoto', () => {
    it('normalizes valid assets and strips data URL prefixes from base64', () => {
      const normalized = normalizeImportedPhoto({
        uri: 'file:///cache/leaf_close_up.jpg',
        width: 1920,
        height: 1080,
        mimeType: 'image/png',
        fileName: 'oak_leaf-vein.png',
        base64: 'data:image/png;base64,iVBORw0KGgo='
      });

      expect(normalized).toEqual({
        uri: 'file:///cache/leaf_close_up.jpg',
        width: 1920,
        height: 1080,
        mimeType: 'image/png',
        title: 'oak leaf vein',
        base64: 'iVBORw0KGgo='
      });
    });

    it('rejects empty URIs and applies safe defaults for missing metadata', () => {
      expect(normalizeImportedPhoto(null)).toBeNull();
      expect(normalizeImportedPhoto({ uri: '   ' })).toBeNull();

      expect(
        normalizeImportedPhoto({
          uri: 'file:///cache/sample.jpg',
          width: 0,
          height: -10
        })
      ).toEqual({
        uri: 'file:///cache/sample.jpg',
        width: 1280,
        height: 960,
        mimeType: 'image/jpeg',
        title: ''
      });
    });
  });

  describe('evaluateRecordingTabSwitch', () => {
    it('allows immediate switching when idle and requires confirmation while recording', () => {
      expect(evaluateRecordingTabSwitch(false).canSwitchImmediately).toBe(true);

      const guard = evaluateRecordingTabSwitch(true);
      expect(guard.canSwitchImmediately).toBe(false);
      expect(guard.title.length).toBeGreaterThan(0);
      expect(guard.confirmLabel.length).toBeGreaterThan(0);
      expect(guard.cancelLabel.length).toBeGreaterThan(0);
    });
  });

  describe('viewport overlay coordinate helpers', () => {
    it('projects crosshair, preview transform, and tap coordinates consistently', () => {
      const initial = resetViewport();
      expect(computeCrosshairPosition(initial, 400, 300)).toEqual({ x: 200, y: 150 });
      expect(computePreviewTransform(initial, 400, 300)).toEqual({
        scale: 1,
        translateX: 0,
        translateY: 0
      });
      expect(screenPointToNormalized(initial, 100, 75, 400, 300)).toEqual({ u: 0.25, v: 0.25 });

      const zoomed = applyPanDelta(applyPinchZoom(initial, 2), 40, 0, 400, 300);
      const crosshair = computeCrosshairPosition(zoomed, 400, 300);
      const roundTrip = screenPointToNormalized(zoomed, crosshair.x, crosshair.y, 400, 300);
      expect(roundTrip.u).toBeCloseTo(zoomed.centerX, 5);
      expect(roundTrip.v).toBeCloseTo(zoomed.centerY, 5);

      const transform = computePreviewTransform(zoomed, 400, 300);
      expect(transform.scale).toBeCloseTo(2, 5);
      expect(transform.translateX).toBeGreaterThan(0);
    });
  });

  describe('isSpecimenSpoilerLocked', () => {
    it('returns true only when an unrevealed AI analysis exists', () => {
      expect(isSpecimenSpoilerLocked(null)).toBe(false);
      expect(isSpecimenSpoilerLocked(makeSpecimen())).toBe(false);
      expect(
        isSpecimenSpoilerLocked(
          makeSpecimen({
            aiAnalysis: {
              provider: 'anthropic',
              model: 'claude-opus-5-6',
              ageLevel: '10-13',
              title: 'Secret Salt Crystal',
              identification: 'Sodium chloride',
              confidence: 'high',
              summary: 'Cubic halite crystal.',
              coolFacts: [],
              lookCloser: [],
              revealed: false,
              analyzedAt: '2026-12-25T10:00:00.000Z'
            }
          })
        )
      ).toBe(true);
      expect(
        isSpecimenSpoilerLocked(
          makeSpecimen({
            aiAnalysis: {
              provider: 'anthropic',
              model: 'claude-opus-5-6',
              ageLevel: '10-13',
              title: 'Salt Crystal',
              identification: 'Sodium chloride',
              confidence: 'high',
              summary: 'Cubic halite crystal.',
              coolFacts: [],
              lookCloser: [],
              revealed: true,
              analyzedAt: '2026-12-25T10:00:00.000Z'
            }
          })
        )
      ).toBe(false);
    });
  });

  describe('buildAIAnalysisFromResponse', () => {
    it('preserves Guess-First lock state and clones array fields', () => {
      const response = {
        title: 'Leaf Vein',
        identification: 'Plant vascular tissue',
        confidence: 'high' as const,
        summary: 'Tiny tubes that carry water.',
        coolFacts: ['Veins also support the leaf.'],
        lookCloser: ['Zoom in on the smallest branch.'],
        guessFeedback: 'Great observation!',
        guessCorrect: true
      };

      const hidden = buildAIAnalysisFromResponse({
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '10-13',
        response,
        userGuess: 'leaf vein',
        revealed: false,
        analyzedAt: '2026-12-25T12:00:00.000Z'
      });

      expect(hidden.revealed).toBe(false);
      expect(hidden.userGuess).toBe('leaf vein');
      expect(hidden.guessCorrect).toBe(true);
      expect(hidden.analyzedAt).toBe('2026-12-25T12:00:00.000Z');
      response.coolFacts.push('mutated');
      expect(hidden.coolFacts).toEqual(['Veins also support the leaf.']);
    });
  });

  describe('validateRecordedVideoSize', () => {
    it('caps video recording at 45s and rejects clips over 25 MB', () => {
      expect(MAX_VIDEO_DURATION_SEC).toBe(45);
      expect(MAX_VIDEO_FILE_BYTES).toBe(25 * 1024 * 1024);

      expect(validateRecordedVideoSize(undefined)).toEqual({ ok: true });
      expect(validateRecordedVideoSize(MAX_VIDEO_FILE_BYTES)).toEqual({ ok: true });

      const oversized = validateRecordedVideoSize(MAX_VIDEO_FILE_BYTES + 1);
      expect(oversized.ok).toBe(false);
      if (!oversized.ok) {
        expect(oversized.message).toContain('25 MB');
      }
    });
  });
});
