import {
  t as translateKey,
  type AIAnalysis,
  type AgeLevel,
  type BYOKProviderKind,
  type CameraViewportState,
  type IdentifyResponse,
  type Specimen,
  type SupportedLocale
} from '@max-scope/core';
import type { PlatformInfo } from '../camera/source-manager';
import { computeNormalizedView } from '../camera/viewport-math';

export const IPHONE_USB_GUIDANCE_MESSAGE =
  'iPhone does not allow apps to access raw USB UVC microscopes due to Apple platform restrictions. Use the built-in camera (including a clip-on lens) or import a photo instead.';

export const MAX_VIDEO_DURATION_SEC = 45;
export const MAX_VIDEO_FILE_BYTES = 25 * 1024 * 1024;

export type VideoSizeValidationResult = { ok: true } | { ok: false; message: string };

/**
 * Guards against reading oversized video clips into memory as base64 on mobile devices.
 */
export function validateRecordedVideoSize(
  sizeBytes: number | null | undefined,
  locale: SupportedLocale = 'en'
): VideoSizeValidationResult {
  if (
    typeof sizeBytes === 'number' &&
    Number.isFinite(sizeBytes) &&
    sizeBytes > MAX_VIDEO_FILE_BYTES
  ) {
    return {
      ok: false,
      message: translateKey(locale, 'live.videoTooLarge')
    };
  }
  return { ok: true };
}

export interface UsbNoticeContext {
  isViewingSources?: boolean;
  tappedUsb?: boolean;
}

/**
 * Shows the iPhone USB UVC limitation notice only on iPhone when the user
 * opens the source picker or taps a USB option.
 */
export function shouldShowIphoneUsbNotice(
  platform: PlatformInfo,
  context: UsbNoticeContext = {}
): boolean {
  if (platform.platform !== 'ios' || platform.isTablet) {
    return false;
  }
  return Boolean(context.isViewingSources || context.tappedUsb);
}

export type PermissionPromptState = 'granted' | 'denied' | 'undetermined';

export interface CameraPermissionRecovery {
  blocked: boolean;
  title: string;
  message: string;
  primaryAction: 'request-permission' | 'open-settings' | null;
  primaryLabel: string | null;
  fallbackAction: 'photo-import' | null;
  fallbackLabel: string | null;
}

/**
 * Maps camera permission state to kid-friendly recovery UI with a photo import fallback.
 */
export function resolveCameraPermissionRecovery(
  permission: PermissionPromptState,
  options?: { canAskAgain?: boolean; locale?: SupportedLocale }
): CameraPermissionRecovery {
  const locale = options?.locale ?? 'en';
  if (permission === 'granted') {
    return {
      blocked: false,
      title: '',
      message: '',
      primaryAction: null,
      primaryLabel: null,
      fallbackAction: null,
      fallbackLabel: null
    };
  }

  if (permission === 'undetermined') {
    return {
      blocked: true,
      title: translateKey(locale, 'live.readyToExploreTitle'),
      message: translateKey(locale, 'live.readyToExplorePermBody'),
      primaryAction: 'request-permission',
      primaryLabel: translateKey(locale, 'live.allowCamera'),
      fallbackAction: 'photo-import',
      fallbackLabel: translateKey(locale, 'live.importPhoto')
    };
  }

  if (options?.canAskAgain === false) {
    return {
      blocked: true,
      title: translateKey(locale, 'live.cameraBlockedTitle'),
      message: translateKey(locale, 'live.cameraBlockedBody'),
      primaryAction: 'open-settings',
      primaryLabel: translateKey(locale, 'live.openSettings'),
      fallbackAction: 'photo-import',
      fallbackLabel: translateKey(locale, 'live.importPhoto')
    };
  }

  return {
    blocked: true,
    title: translateKey(locale, 'live.cameraNeededTitle'),
    message: translateKey(locale, 'live.cameraNeededBody'),
    primaryAction: 'request-permission',
    primaryLabel: translateKey(locale, 'live.allowCamera'),
    fallbackAction: 'photo-import',
    fallbackLabel: translateKey(locale, 'live.importPhoto')
  };
}

export interface IdentifyRequestGuard {
  isInFlight(specimenId: string): boolean;
  hasAnyInFlight(): boolean;
  run<T>(
    specimenId: string,
    task: () => Promise<T>
  ): Promise<{ started: true; value: T } | { started: false }>;
}

/**
 * Double-tap guard preventing concurrent `identifySpecimen` requests for the same specimen.
 */
export function createIdentifyRequestGuard(): IdentifyRequestGuard {
  const inFlight = new Set<string>();

  return {
    isInFlight(specimenId: string): boolean {
      return inFlight.has(specimenId);
    },
    hasAnyInFlight(): boolean {
      return inFlight.size > 0;
    },
    async run<T>(
      specimenId: string,
      task: () => Promise<T>
    ): Promise<{ started: true; value: T } | { started: false }> {
      if (inFlight.has(specimenId)) {
        return { started: false };
      }
      inFlight.add(specimenId);
      try {
        const value = await task();
        return { started: true, value };
      } finally {
        inFlight.delete(specimenId);
      }
    }
  };
}

/**
 * Formats a recording duration in milliseconds as `MM:SS` (e.g. `00:05`, `01:23`).
 */
export function formatRecordingDuration(durationMs: number): string {
  const safeMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface RawPhotoImportAsset {
  uri?: string | null;
  width?: number | null;
  height?: number | null;
  mimeType?: string | null;
  fileName?: string | null;
  base64?: string | null;
}

export interface NormalizedPhotoImport {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
  title: string;
  base64?: string;
}

function stripDataUrlPrefix(value: string): string {
  const trimmed = value.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx >= 0) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function deriveTitleFromFileName(fileName: string | null | undefined): string {
  if (!fileName || typeof fileName !== 'string') {
    return '';
  }
  const base = fileName.trim().replace(/^.*[\\/]/, '');
  const withoutExt = base.replace(/\.[a-z0-9]+$/i, '');
  return withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Normalizes an `expo-image-picker` asset into consistent specimen import metadata.
 */
export function normalizeImportedPhoto(
  asset: RawPhotoImportAsset | null | undefined
): NormalizedPhotoImport | null {
  const uri = typeof asset?.uri === 'string' ? asset.uri.trim() : '';
  if (!uri) {
    return null;
  }

  const width =
    typeof asset?.width === 'number' && Number.isFinite(asset.width) && asset.width > 0
      ? Math.round(asset.width)
      : 1280;
  const height =
    typeof asset?.height === 'number' && Number.isFinite(asset.height) && asset.height > 0
      ? Math.round(asset.height)
      : 960;
  const mimeType =
    typeof asset?.mimeType === 'string' && asset.mimeType.trim().length > 0
      ? asset.mimeType.trim()
      : 'image/jpeg';
  const title = deriveTitleFromFileName(asset?.fileName);
  const rawBase64 = typeof asset?.base64 === 'string' ? stripDataUrlPrefix(asset.base64) : '';

  const normalized: NormalizedPhotoImport = {
    uri,
    width,
    height,
    mimeType,
    title
  };
  if (rawBase64.length > 0) {
    normalized.base64 = rawBase64;
  }
  return normalized;
}

export interface RecordingGuardDecision {
  canSwitchImmediately: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
}

/**
 * Guard helper used by Live Scope and tab navigation before discarding an active recording.
 */
export function evaluateRecordingTabSwitch(
  isRecording: boolean,
  locale: SupportedLocale = 'en'
): RecordingGuardDecision {
  if (!isRecording) {
    return {
      canSwitchImmediately: true,
      title: '',
      message: '',
      confirmLabel: '',
      cancelLabel: ''
    };
  }

  return {
    canSwitchImmediately: false,
    title: translateKey(locale, 'app.recordingLeaveTitle'),
    message: translateKey(locale, 'app.recordingLeaveMessage'),
    confirmLabel: translateKey(locale, 'app.recordingStopAndSwitch'),
    cancelLabel: translateKey(locale, 'app.recordingKeep')
  };
}

/**
 * Computes pixel coordinates of the optical crosshair center inside the rendered viewport.
 */
export function computeCrosshairPosition(
  viewport: CameraViewportState,
  width: number,
  height: number
): { x: number; y: number } {
  if (width <= 0 || height <= 0) {
    return { x: 0, y: 0 };
  }
  const view = computeNormalizedView(viewport);
  return {
    x: ((viewport.centerX - view.u0) / view.viewW) * width,
    y: ((viewport.centerY - view.v0) / view.viewH) * height
  };
}

/**
 * Computes RN transform values matching `computeNormalizedView` for centered transform origin.
 */
export function computePreviewTransform(
  viewport: CameraViewportState,
  width: number,
  height: number
): { scale: number; translateX: number; translateY: number } {
  const view = computeNormalizedView(viewport);
  const cu = view.u0 + view.viewW / 2;
  const cv = view.v0 + view.viewH / 2;
  return {
    scale: view.zoom,
    translateX: width > 0 ? -width * view.zoom * (cu - 0.5) || 0 : 0,
    translateY: height > 0 ? -height * view.zoom * (cv - 0.5) || 0 : 0
  };
}

/**
 * Converts a tap point `(screenX, screenY)` on the preview into clamped normalized coordinates.
 */
export function screenPointToNormalized(
  viewport: CameraViewportState,
  screenX: number,
  screenY: number,
  width: number,
  height: number
): { u: number; v: number } {
  if (width <= 0 || height <= 0) {
    return { u: 0.5, v: 0.5 };
  }
  const view = computeNormalizedView(viewport);
  const rawU = view.u0 + (screenX / width) * view.viewW;
  const rawV = view.v0 + (screenY / height) * view.viewH;
  return {
    u: Math.min(1, Math.max(0, rawU)),
    v: Math.min(1, Math.max(0, rawV))
  };
}

/**
 * Guess-First spoiler lock check shared by DiscoveryBottomSheet and callers.
 */
export function isSpecimenSpoilerLocked(specimen: Specimen | null | undefined): boolean {
  return Boolean(specimen?.aiAnalysis && !specimen.aiAnalysis.revealed);
}

/**
 * Maps an `IdentifyResponse` from `@max-scope/core` into a persisted `AIAnalysis` record.
 */
export function buildAIAnalysisFromResponse(params: {
  provider: BYOKProviderKind;
  model: string;
  ageLevel: AgeLevel;
  language?: SupportedLocale;
  response: IdentifyResponse;
  userGuess?: string;
  revealed: boolean;
  analyzedAt?: string;
}): AIAnalysis {
  return {
    provider: params.provider,
    model: params.model,
    ageLevel: params.ageLevel,
    ...(params.language ? { language: params.language } : {}),
    title: params.response.title,
    identification: params.response.identification,
    confidence: params.response.confidence,
    summary: params.response.summary,
    coolFacts: [...params.response.coolFacts],
    lookCloser: [...params.response.lookCloser],
    ...(params.userGuess ? { userGuess: params.userGuess } : {}),
    ...(params.response.guessFeedback !== undefined
      ? { guessFeedback: params.response.guessFeedback }
      : {}),
    ...(params.response.guessCorrect !== undefined
      ? { guessCorrect: params.response.guessCorrect }
      : {}),
    revealed: params.revealed,
    analyzedAt: params.analyzedAt ?? new Date().toISOString()
  };
}
