import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type PanResponderGestureState
} from 'react-native';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import {
  STARTER_QUESTS,
  createAIProvider,
  findQuestStepSampleObjective,
  type ActiveQuestStepRef,
  type AppSettingsView,
  type CameraViewportState,
  type ChatMessage,
  type QuestWithProgress,
  type Specimen
} from '@max-scope/core';
import {
  AlertCircle,
  Camera,
  ChevronDown,
  Compass,
  Crosshair,
  Focus,
  Images,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Usb,
  Video,
  X
} from 'lucide-react-native';
import type {
  CameraSourceManager,
  CameraSourceState,
  PlatformInfo,
  UsbMicroscopeDevice
} from '../camera/source-manager';
import {
  applyPanDelta,
  applyPinchZoom,
  resetViewport,
  setNormalizedCenter
} from '../camera/viewport-math';
import { CameraSourceSheet } from '../components/CameraSourceSheet';
import { CrosshairOverlay } from '../components/CrosshairOverlay';
import {
  DiscoveryBottomSheet,
  type QuestCheckResult
} from '../components/DiscoveryBottomSheet';
import { useI18n } from '../i18n/I18nContext';
import { base64ToBytes, generateUuid } from '../storage/adapters';
import type { MobileConfigStore } from '../storage/mobile-config-store';
import type { MobileStorageProvider } from '../storage/mobile-storage';
import { theme } from '../theme';
import {
  MAX_VIDEO_DURATION_SEC,
  buildAIAnalysisFromResponse,
  computePreviewTransform,
  createIdentifyRequestGuard,
  evaluateRecordingTabSwitch,
  formatRecordingDuration,
  normalizeImportedPhoto,
  resolveCameraPermissionRecovery,
  screenPointToNormalized,
  validateRecordedVideoSize
} from './live-scope-logic';

export type CaptureMode = 'photo' | 'video';

export interface LiveScopeScreenHandle {
  isRecording(): boolean;
  confirmLeaveIfRecording(): Promise<boolean>;
  stopRecordingAndDiscard(): Promise<void>;
}

export interface LiveScopeScreenProps {
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  sourceManager: CameraSourceManager;
  settings: AppSettingsView;
  platform?: PlatformInfo;
  activeQuestStep?: ActiveQuestStepRef | null;
  onClearActiveQuestStep?: () => void;
  onOpenSettings: () => void;
  onSpecimenCreated?: (specimen: Specimen) => void;
  onSpecimenUpdated?: (specimen: Specimen) => void;
  onQuestVerified?: (quest: QuestWithProgress, specimen?: Specimen) => void;
  onOpenSpecimenInNotebook?: (specimenId: string) => void;
  onRecordingChange?: (isRecording: boolean) => void;
}

const ZOOM_BUTTON_STEP = 1.25;
const TAP_SLOP_PX = 8;
const RECORD_STOP_TIMEOUT_MS = 5000;

interface RecordingSession {
  discarded: boolean;
}

function addSpecimenFlag(map: Record<string, true>, id: string): Record<string, true> {
  if (map[id]) {
    return map;
  }
  return { ...map, [id]: true };
}

function removeSpecimenFlag(map: Record<string, true>, id: string): Record<string, true> {
  if (!map[id]) {
    return map;
  }
  const next = { ...map };
  delete next[id];
  return next;
}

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

function getTouchDistance(e: GestureResponderEvent): number | null {
  const touches = e.nativeEvent.touches;
  if (!touches || touches.length < 2) {
    return null;
  }
  const dx = touches[1].pageX - touches[0].pageX;
  const dy = touches[1].pageY - touches[0].pageY;
  return Math.hypot(dx, dy);
}

function getPinchFocalNormalized(
  e: GestureResponderEvent,
  width: number,
  height: number
): { x: number; y: number } {
  const touches = e.nativeEvent.touches;
  if (!touches || touches.length < 2 || width <= 0 || height <= 0) {
    return { x: 0.5, y: 0.5 };
  }
  const mx = (touches[0].locationX + touches[1].locationX) / 2;
  const my = (touches[0].locationY + touches[1].locationY) / 2;
  return {
    x: Math.min(1, Math.max(0, mx / width)),
    y: Math.min(1, Math.max(0, my / height))
  };
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return fallback;
}

async function readUriAsBase64(uri: string): Promise<string> {
  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64
  });
}

/**
 * Primary touch-first microscope viewer supporting live camera preview, USB source
 * selection, photo library import, pinch/pan/crosshair gestures, photo/video capture,
 * and on-device BYOK AI Discovery.
 */
export const LiveScopeScreen = forwardRef<LiveScopeScreenHandle, LiveScopeScreenProps>(
  function LiveScopeScreen(
    {
      storage,
      configStore,
      sourceManager,
      settings,
      platform: platformProp,
      activeQuestStep = null,
      onClearActiveQuestStep,
      onOpenSettings,
      onSpecimenCreated,
      onSpecimenUpdated,
      onQuestVerified,
      onOpenSpecimenInNotebook,
      onRecordingChange
    },
    ref
  ) {
    const { locale, isRTL, t } = useI18n();
    const platform = useMemo(() => platformProp ?? detectPlatformInfo(), [platformProp]);
    const [cameraPermission, requestCameraPermission] = useCameraPermissions();
    const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();

    const [sourceState, setSourceState] = useState<CameraSourceState>(() =>
      sourceManager.getState()
    );
    const [sourceSheetVisible, setSourceSheetVisible] = useState(false);

    const [captureMode, setCaptureMode] = useState<CaptureMode>('photo');
    const [cameraReady, setCameraReady] = useState(false);
    const [cameraMountError, setCameraMountError] = useState<string | null>(null);
    const [isCapturing, setIsCapturing] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
    const [statusBanner, setStatusBanner] = useState<string | null>(null);

    const [viewport, setViewport] = useState<CameraViewportState>(() => resetViewport());
    const [previewSize, setPreviewSize] = useState({ width: 0, height: 0 });
    const [importedPreview, setImportedPreview] = useState<{
      uri: string;
      base64: string;
      mimeType: string;
      width: number;
      height: number;
    } | null>(null);

    const [sheetVisible, setSheetVisible] = useState(false);
    const [sheetSpecimen, setSheetSpecimen] = useState<Specimen | null>(null);
    const [sheetPreviewUri, setSheetPreviewUri] = useState<string | null>(null);
    const [sheetImageBase64, setSheetImageBase64] = useState<string | null>(null);
    const [sheetError, setSheetError] = useState<string | null>(null);
    const [identifyingById, setIdentifyingById] = useState<Record<string, true>>({});
    const [checkingQuestById, setCheckingQuestById] = useState<Record<string, true>>({});
    const [sendingChatById, setSendingChatById] = useState<Record<string, true>>({});
    const [questFeedback, setQuestFeedback] = useState<QuestCheckResult | null>(null);

    const cameraRef = useRef<CameraView | null>(null);
    const identifyGuardRef = useRef(createIdentifyRequestGuard());
    const sheetSpecimenIdRef = useRef<string | null>(null);
    const viewportRef = useRef(viewport);
    const previewSizeRef = useRef(previewSize);
    const isRecordingRef = useRef(false);
    const recordingStartRef = useRef<number>(0);
    const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const activeRecordingSessionRef = useRef<RecordingSession | null>(null);
    const activeRecordPromiseRef = useRef<Promise<void> | null>(null);
    const checkingQuestInFlightRef = useRef<Set<string>>(new Set());
    const sendingChatInFlightRef = useRef<Set<string>>(new Set());
    const lastPinchDistRef = useRef<number | null>(null);
    const lastPanRef = useRef({ x: 0, y: 0 });
    const wasMultiTouchRef = useRef(false);
    const grantLocationRef = useRef<{ x: number; y: number } | null>(null);

    sheetSpecimenIdRef.current = sheetSpecimen?.id ?? null;
    viewportRef.current = viewport;
    previewSizeRef.current = previewSize;
    isRecordingRef.current = isRecording;

    const isIdentifying = sheetSpecimen ? Boolean(identifyingById[sheetSpecimen.id]) : false;
    const isCheckingQuest = sheetSpecimen ? Boolean(checkingQuestById[sheetSpecimen.id]) : false;
    const isSendingChat = sheetSpecimen ? Boolean(sendingChatById[sheetSpecimen.id]) : false;

    const hasApiKey = Boolean(settings.apiKeys[settings.activeProvider]?.configured);

    const clearRecordingTimer = useCallback(() => {
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
    }, []);

    const setRecordingActive = useCallback(
      (active: boolean) => {
        isRecordingRef.current = active;
        setIsRecording(active);
        onRecordingChange?.(active);
      },
      [onRecordingChange]
    );

    const stopRecordingAndDiscard = useCallback(async () => {
      if (!isRecordingRef.current) {
        return;
      }
      const session = activeRecordingSessionRef.current;
      if (session) {
        session.discarded = true;
      }
      clearRecordingTimer();

      if (!cameraRef.current) {
        if (activeRecordingSessionRef.current === session) {
          activeRecordingSessionRef.current = null;
          activeRecordPromiseRef.current = null;
        }
        setRecordingActive(false);
        setRecordingElapsedMs(0);
        return;
      }

      try {
        cameraRef.current.stopRecording();
      } catch {
        // Fall through to await active promise / reset state cleanly.
      }

      const activePromise = activeRecordPromiseRef.current;
      if (activePromise) {
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            activePromise,
            new Promise<void>((resolve) => {
              timeoutId = setTimeout(resolve, RECORD_STOP_TIMEOUT_MS);
            })
          ]);
        } finally {
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
          }
        }
      }

      if (activeRecordingSessionRef.current === session) {
        activeRecordingSessionRef.current = null;
        activeRecordPromiseRef.current = null;
      }
      setRecordingActive(false);
      setRecordingElapsedMs(0);
    }, [clearRecordingTimer, setRecordingActive]);

    const confirmLeaveIfRecording = useCallback((): Promise<boolean> => {
      const decision = evaluateRecordingTabSwitch(isRecordingRef.current, locale);
      if (decision.canSwitchImmediately) {
        return Promise.resolve(true);
      }

      return new Promise<boolean>((resolve) => {
        Alert.alert(decision.title, decision.message, [
          {
            text: decision.cancelLabel,
            style: 'cancel',
            onPress: () => resolve(false)
          },
          {
            text: decision.confirmLabel,
            style: 'destructive',
            onPress: () => {
              void stopRecordingAndDiscard().then(() => resolve(true));
            }
          }
        ]);
      });
    }, [locale, stopRecordingAndDiscard]);

    useImperativeHandle(
      ref,
      () => ({
        isRecording: () => isRecordingRef.current,
        confirmLeaveIfRecording,
        stopRecordingAndDiscard
      }),
      [confirmLeaveIfRecording, stopRecordingAndDiscard]
    );

    useEffect(() => {
      const unsubscribe = sourceManager.subscribe((next) => {
        setSourceState(next);
      });
      void sourceManager.refreshSources().catch((err) => {
        setStatusBanner(formatErrorMessage(err, t('live.sourceNoneDetected')));
      });
      return () => {
        unsubscribe();
        clearRecordingTimer();
        if (isRecordingRef.current) {
          if (activeRecordingSessionRef.current) {
            activeRecordingSessionRef.current.discarded = true;
          }
          try {
            cameraRef.current?.stopRecording();
          } catch {
            // Ignore errors during unmount cleanup.
          }
        }
      };
    }, [clearRecordingTimer, sourceManager]);

    useEffect(() => {
      setQuestFeedback(null);
    }, [activeQuestStep?.questId, activeQuestStep?.stepId, sheetSpecimen?.id]);

    const handlePreviewLayout = useCallback((event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setPreviewSize({ width, height });
    }, []);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: () => true,
          onPanResponderGrant: (e: GestureResponderEvent) => {
            lastPanRef.current = { x: 0, y: 0 };
            wasMultiTouchRef.current = false;
            grantLocationRef.current = {
              x: e.nativeEvent.locationX,
              y: e.nativeEvent.locationY
            };
            const dist = getTouchDistance(e);
            if (dist !== null && dist > 0) {
              wasMultiTouchRef.current = true;
              lastPinchDistRef.current = dist;
            } else {
              lastPinchDistRef.current = null;
            }
          },
          onPanResponderMove: (e: GestureResponderEvent, gestureState: PanResponderGestureState) => {
            const { width, height } = previewSizeRef.current;
            const dist = getTouchDistance(e);
            if (dist !== null && dist > 0) {
              wasMultiTouchRef.current = true;
              const prevDist = lastPinchDistRef.current;
              lastPinchDistRef.current = dist;
              if (prevDist !== null && prevDist > 0) {
                const scale = dist / prevDist;
                const focal = getPinchFocalNormalized(e, width, height);
                setViewport((prev) => applyPinchZoom(prev, scale, focal.x, focal.y));
              }
              return;
            }

            if (wasMultiTouchRef.current) {
              lastPinchDistRef.current = null;
              return;
            }
            lastPinchDistRef.current = null;

            const deltaX = gestureState.dx - lastPanRef.current.x;
            const deltaY = gestureState.dy - lastPanRef.current.y;
            lastPanRef.current = { x: gestureState.dx, y: gestureState.dy };

            if (viewportRef.current.zoom > 1 && width > 0 && height > 0) {
              setViewport((prev) => applyPanDelta(prev, deltaX, deltaY, width, height));
            }
          },
          onPanResponderRelease: (_e: GestureResponderEvent, gestureState: PanResponderGestureState) => {
            const moved = Math.hypot(gestureState.dx, gestureState.dy);
            const grantLoc = grantLocationRef.current;
            if (
              !wasMultiTouchRef.current &&
              moved < TAP_SLOP_PX &&
              viewportRef.current.setCenterMode &&
              grantLoc
            ) {
              const { width, height } = previewSizeRef.current;
              const point = screenPointToNormalized(
                viewportRef.current,
                grantLoc.x,
                grantLoc.y,
                width,
                height
              );
              setViewport((prev) => setNormalizedCenter(prev, point.u, point.v));
            }
            lastPinchDistRef.current = null;
            lastPanRef.current = { x: 0, y: 0 };
            wasMultiTouchRef.current = false;
            grantLocationRef.current = null;
          },
          onPanResponderTerminate: () => {
            lastPinchDistRef.current = null;
            lastPanRef.current = { x: 0, y: 0 };
            wasMultiTouchRef.current = false;
            grantLocationRef.current = null;
          }
        }),
      []
    );

    const resolveSpecimenBase64 = useCallback(
      async (specimen: Specimen): Promise<{ base64: string; mimeType: string }> => {
        if (sheetSpecimen?.id === specimen.id && sheetImageBase64) {
          return { base64: sheetImageBase64, mimeType: specimen.mimeType };
        }
        const mediaUri = storage.resolveMediaUri(specimen.fileName);
        const base64 = await readUriAsBase64(mediaUri);
        return { base64, mimeType: specimen.mimeType };
      },
      [sheetImageBase64, sheetSpecimen?.id, storage]
    );

    const runIdentifyForSpecimen = useCallback(
      async (
        specimen: Specimen,
        options: { userGuess?: string; revealImmediately: boolean; imageBase64?: string }
      ) => {
        if (!hasApiKey) {
          return;
        }
        const targetSpecimenId = specimen.id;
        if (identifyGuardRef.current.isInFlight(targetSpecimenId)) {
          return;
        }

        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setSheetError(null);
        }
        setIdentifyingById((prev) => addSpecimenFlag(prev, targetSpecimenId));
        try {
          const outcome = await identifyGuardRef.current.run(targetSpecimenId, async () => {
            const apiKey = await configStore.getDecryptedApiKey(settings.activeProvider);
            if (!apiKey) {
              throw new Error('Add an AI API key in Settings before identifying specimens.');
            }
            const model = settings.models[settings.activeProvider];
            const provider = createAIProvider(settings.activeProvider, apiKey, model);

            const imageBase64 =
              options.imageBase64 ?? (await resolveSpecimenBase64(specimen)).base64;
            const response = await provider.identifySpecimen({
              imageBase64,
              mimeType: specimen.mimeType,
              ageLevel: settings.ageLevel,
              locale: settings.language,
              ...(options.userGuess ? { userGuess: options.userGuess } : {})
            });

            const revealed =
              options.revealImmediately || !options.userGuess || Boolean(response.guessCorrect);
            const aiAnalysis = buildAIAnalysisFromResponse({
              provider: settings.activeProvider,
              model,
              ageLevel: settings.ageLevel,
              response,
              userGuess: options.userGuess,
              revealed,
              language: settings.language
            });

            const fresh = await storage.getSpecimen(targetSpecimenId);
            if (!fresh) {
              return null;
            }
            const nextTitle =
              revealed && !fresh.title.trim() ? aiAnalysis.title : undefined;
            return storage.updateSpecimen(targetSpecimenId, {
              aiAnalysis,
              ...(nextTitle ? { title: nextTitle } : {})
            });
          });

          if (outcome.started && outcome.value) {
            if (sheetSpecimenIdRef.current === targetSpecimenId) {
              setSheetSpecimen(outcome.value);
            }
            onSpecimenUpdated?.(outcome.value);
          }
        } catch (err) {
          if (sheetSpecimenIdRef.current === targetSpecimenId) {
            setSheetError(formatErrorMessage(err, t('discovery.identifyFailed')));
          }
        } finally {
          setIdentifyingById((prev) => removeSpecimenFlag(prev, targetSpecimenId));
        }
      },
      [configStore, hasApiKey, onSpecimenUpdated, resolveSpecimenBase64, settings, storage]
    );

    const openDiscoverySheet = useCallback(
      (specimen: Specimen, previewUri: string, imageBase64?: string) => {
        sheetSpecimenIdRef.current = specimen.id;
        setSheetSpecimen(specimen);
        setSheetPreviewUri(previewUri);
        setSheetImageBase64(imageBase64 ?? null);
        setSheetError(null);
        setQuestFeedback(null);
        setSheetVisible(true);
      },
      []
    );

    const savePhotoAndOpenSheet = useCallback(
      async (params: {
        base64: string;
        width: number;
        height: number;
        title?: string;
        autoIdentify?: boolean;
      }) => {
        const bytes = base64ToBytes(params.base64);
        const specimen = await storage.savePhoto({
          imageBytes: bytes,
          width: params.width,
          height: params.height,
          ...(params.title ? { title: params.title } : {}),
          ...(activeQuestStep
            ? {
                questLink: {
                  questId: activeQuestStep.questId,
                  stepId: activeQuestStep.stepId
                }
              }
            : {})
        });
        const savedUri = storage.resolveMediaUri(specimen.fileName);
        onSpecimenCreated?.(specimen);
        openDiscoverySheet(specimen, savedUri, params.base64);

        if (params.autoIdentify && hasApiKey) {
          void runIdentifyForSpecimen(specimen, {
            revealImmediately: true,
            imageBase64: params.base64
          });
        }
      },
      [activeQuestStep, hasApiKey, onSpecimenCreated, openDiscoverySheet, runIdentifyForSpecimen, storage]
    );

    const handleImportPhoto = useCallback(async () => {
      setStatusBanner(null);
      try {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          base64: true,
          quality: 0.85
        });
        if (result.canceled || !result.assets || result.assets.length === 0) {
          return;
        }
        const normalized = normalizeImportedPhoto(result.assets[0]);
        if (!normalized) {
          setStatusBanner(t('live.importFailed'));
          return;
        }
        const base64 = normalized.base64 ?? (await readUriAsBase64(normalized.uri));
        await savePhotoAndOpenSheet({
          base64,
          width: normalized.width,
          height: normalized.height,
          title: normalized.title || undefined,
          autoIdentify: false
        });
        setImportedPreview({
          uri: normalized.uri,
          base64,
          mimeType: normalized.mimeType,
          width: normalized.width,
          height: normalized.height
        });
        setViewport(resetViewport());
      } catch (err) {
        setStatusBanner(formatErrorMessage(err, t('live.importFailed')));
      }
    }, [savePhotoAndOpenSheet]);

    const handleSelectSource = useCallback(
      async (source: UsbMicroscopeDevice) => {
        if (isRecordingRef.current) {
          const canSwitch = await confirmLeaveIfRecording();
          if (!canSwitch) {
            return;
          }
        }
        const prevSourceId = sourceState.activeSource?.id;
        try {
          if (source.id === prevSourceId) {
            await sourceManager.selectSource(source.id);
            if (source.source === 'photo-import') {
              await handleImportPhoto();
            }
            return;
          }
          const nextState = await sourceManager.selectSource(source.id);
          if (nextState.activeSource?.id !== prevSourceId) {
            setCameraMountError(null);
            setCameraReady(false);
          }
          if (source.source === 'photo-import') {
            await handleImportPhoto();
          }
        } catch (err) {
          setStatusBanner(formatErrorMessage(err, t('live.streamStartError')));
        }
      },
      [confirmLeaveIfRecording, handleImportPhoto, sourceManager, sourceState.activeSource?.id]
    );

    const handleCapturePhoto = useCallback(
      async (autoIdentify: boolean) => {
        if (isCapturing || isRecordingRef.current) {
          return;
        }
        setStatusBanner(null);

        if (sourceState.activeSource?.source === 'photo-import') {
          if (importedPreview) {
            setIsCapturing(true);
            try {
              await savePhotoAndOpenSheet({
                base64: importedPreview.base64,
                width: importedPreview.width,
                height: importedPreview.height,
                autoIdentify
              });
            } catch (err) {
              setStatusBanner(formatErrorMessage(err, t('live.photoCaptureFailed')));
            } finally {
              setIsCapturing(false);
            }
            return;
          }
          await handleImportPhoto();
          return;
        }

        if (!cameraRef.current || !cameraReady) {
          setStatusBanner(t('live.connectingTitle'));
          return;
        }

        setIsCapturing(true);
        try {
          const photo = await cameraRef.current.takePictureAsync({
            base64: true,
            quality: 0.85
          });
          if (!photo?.uri) {
            throw new Error(t('live.photoCaptureFailed'));
          }
          const base64 = photo.base64 ?? (await readUriAsBase64(photo.uri));
          await savePhotoAndOpenSheet({
            base64,
            width: photo.width || 1280,
            height: photo.height || 960,
            autoIdentify
          });
        } catch (err) {
          setStatusBanner(formatErrorMessage(err, t('live.photoCaptureFailed')));
        } finally {
          setIsCapturing(false);
        }
      },
      [
        cameraReady,
        handleImportPhoto,
        importedPreview,
        isCapturing,
        savePhotoAndOpenSheet,
        sourceState.activeSource?.source
      ]
    );

    const handleToggleVideoRecording = useCallback(async () => {
      if (isRecordingRef.current) {
        if (activeRecordingSessionRef.current) {
          activeRecordingSessionRef.current.discarded = false;
        }
        clearRecordingTimer();
        try {
          cameraRef.current?.stopRecording();
        } catch (err) {
          activeRecordingSessionRef.current = null;
          activeRecordPromiseRef.current = null;
          setRecordingActive(false);
          setRecordingElapsedMs(0);
          setStatusBanner(formatErrorMessage(err, t('live.recordingError')));
        }
        return;
      }

      if (sourceState.activeSource?.source === 'photo-import' || !cameraRef.current || !cameraReady) {
        setStatusBanner(t('live.noCameraTitle'));
        return;
      }

      setStatusBanner(null);
      if (microphonePermission && !microphonePermission.granted && microphonePermission.canAskAgain) {
        await requestMicrophonePermission().catch(() => undefined);
      }

      const session: RecordingSession = { discarded: false };
      activeRecordingSessionRef.current = session;
      recordingStartRef.current = Date.now();
      setRecordingElapsedMs(0);
      setRecordingActive(true);
      clearRecordingTimer();
      recordingTimerRef.current = setInterval(() => {
        setRecordingElapsedMs(Date.now() - recordingStartRef.current);
      }, 500);

      const recordTask = (async () => {
        try {
          const result = await cameraRef.current!.recordAsync({
            maxDuration: MAX_VIDEO_DURATION_SEC
          });
          const durationMs = Math.max(0, Date.now() - recordingStartRef.current);

          if (session.discarded) {
            if (result?.uri) {
              await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
            }
            return;
          }

          if (!result?.uri) {
            throw new Error(t('live.recordingEmpty'));
          }

          const fileInfo = await FileSystem.getInfoAsync(result.uri);
          const fileSize = fileInfo.exists && 'size' in fileInfo ? fileInfo.size : undefined;
          const sizeCheck = validateRecordedVideoSize(fileSize, locale);
          if (!sizeCheck.ok) {
            await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
            setStatusBanner(sizeCheck.message);
            return;
          }

          const base64 = await readUriAsBase64(result.uri);
          const videoBytes = base64ToBytes(base64);
          const specimen = await storage.saveVideo({
            videoBytes,
            mimeType: Platform.OS === 'ios' ? 'video/quicktime' : 'video/mp4',
            width: 1280,
            height: 720,
            durationMs
          });
          onSpecimenCreated?.(specimen);
          openDiscoverySheet(specimen, storage.resolveMediaUri(specimen.fileName));
          await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
        } catch (err) {
          if (!session.discarded) {
            setStatusBanner(formatErrorMessage(err, t('live.recordingStartError')));
          }
        } finally {
          if (activeRecordingSessionRef.current === session) {
            clearRecordingTimer();
            activeRecordingSessionRef.current = null;
            activeRecordPromiseRef.current = null;
            setRecordingActive(false);
            setRecordingElapsedMs(0);
          }
        }
      })();

      activeRecordPromiseRef.current = recordTask;
      await recordTask;
    }, [
      cameraReady,
      clearRecordingTimer,
      microphonePermission,
      onSpecimenCreated,
      openDiscoverySheet,
      requestMicrophonePermission,
      setRecordingActive,
      sourceState.activeSource?.source,
      storage
    ]);

    const handleShutterPress = useCallback(() => {
      if (captureMode === 'video') {
        void handleToggleVideoRecording();
      } else {
        void handleCapturePhoto(false);
      }
    }, [captureMode, handleCapturePhoto, handleToggleVideoRecording]);

    const handleRevealAnswer = useCallback(async () => {
      const targetSpecimen = sheetSpecimen;
      if (!targetSpecimen?.aiAnalysis) {
        return;
      }
      const targetSpecimenId = targetSpecimen.id;
      if (sheetSpecimenIdRef.current === targetSpecimenId) {
        setSheetError(null);
      }
      try {
        const fresh = await storage.getSpecimen(targetSpecimenId);
        if (!fresh) {
          return;
        }
        const analysisToReveal = fresh.aiAnalysis ?? targetSpecimen.aiAnalysis;
        const nextTitle = !fresh.title.trim() ? analysisToReveal.title : undefined;
        const updated = await storage.updateSpecimen(targetSpecimenId, {
          aiAnalysis: {
            ...analysisToReveal,
            revealed: true
          },
          ...(nextTitle ? { title: nextTitle } : {})
        });
        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setSheetSpecimen(updated);
        }
        onSpecimenUpdated?.(updated);
      } catch (err) {
        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setSheetError(formatErrorMessage(err, t('discovery.revealFailed')));
        }
      }
    }, [onSpecimenUpdated, sheetSpecimen, storage]);

    const handleCheckQuestStep = useCallback(async () => {
      const targetSpecimen = sheetSpecimen;
      if (!targetSpecimen || !activeQuestStep || !hasApiKey) {
        return;
      }
      const targetSpecimenId = targetSpecimen.id;
      if (checkingQuestInFlightRef.current.has(targetSpecimenId) || checkingQuestById[targetSpecimenId]) {
        return;
      }
      checkingQuestInFlightRef.current.add(targetSpecimenId);
      if (sheetSpecimenIdRef.current === targetSpecimenId) {
        setSheetError(null);
      }
      setCheckingQuestById((prev) => addSpecimenFlag(prev, targetSpecimenId));
      try {
        const apiKey = await configStore.getDecryptedApiKey(settings.activeProvider);
        if (!apiKey) {
          throw new Error('Add an AI API key in Settings to check quest steps.');
        }
        const provider = createAIProvider(
          settings.activeProvider,
          apiKey,
          settings.models[settings.activeProvider]
        );
        const { base64, mimeType } = await resolveSpecimenBase64(targetSpecimen);
        const sampleObjective = findQuestStepSampleObjective(
          STARTER_QUESTS,
          activeQuestStep.questId,
          activeQuestStep.stepId
        );
        const result = await provider.verifyQuestStep({
          imageBase64: base64,
          mimeType,
          questTitle: activeQuestStep.questTitle,
          stepPrompt: activeQuestStep.stepPrompt,
          ...(sampleObjective ? { sampleObjective } : {}),
          ageLevel: settings.ageLevel,
          locale: settings.language
        });
        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setQuestFeedback({ matches: result.matches, feedback: result.feedback });
        }

        if (result.matches) {
          const fresh = await storage.getSpecimen(targetSpecimenId);
          const updatedQuest = await storage.setQuestStepCompletion({
            questId: activeQuestStep.questId,
            stepId: activeQuestStep.stepId,
            completed: true,
            ...(fresh ? { specimenId: targetSpecimenId } : {}),
            verifiedByAI: true
          });
          onQuestVerified?.(updatedQuest, fresh ?? undefined);
        }
      } catch (err) {
        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setSheetError(formatErrorMessage(err, t('discovery.verifyQuestFailed')));
        }
      } finally {
        checkingQuestInFlightRef.current.delete(targetSpecimenId);
        setCheckingQuestById((prev) => removeSpecimenFlag(prev, targetSpecimenId));
      }
    }, [
      activeQuestStep,
      checkingQuestById,
      configStore,
      hasApiKey,
      onQuestVerified,
      resolveSpecimenBase64,
      settings,
      sheetSpecimen,
      storage
    ]);

    const handleSendChatQuestion = useCallback(
      async (question: string): Promise<boolean> => {
        const targetSpecimen = sheetSpecimen;
        if (!targetSpecimen?.aiAnalysis?.revealed || !hasApiKey) {
          return false;
        }
        const targetSpecimenId = targetSpecimen.id;
        if (sendingChatInFlightRef.current.has(targetSpecimenId) || sendingChatById[targetSpecimenId]) {
          return false;
        }
        sendingChatInFlightRef.current.add(targetSpecimenId);
        if (sheetSpecimenIdRef.current === targetSpecimenId) {
          setSheetError(null);
        }
        setSendingChatById((prev) => addSpecimenFlag(prev, targetSpecimenId));
        try {
          const apiKey = await configStore.getDecryptedApiKey(settings.activeProvider);
          if (!apiKey) {
            throw new Error('Add an AI API key in Settings to ask follow-up questions.');
          }
          const provider = createAIProvider(
            settings.activeProvider,
            apiKey,
            settings.models[settings.activeProvider]
          );
          const response = await provider.followUpChat({
            specimenTitle: targetSpecimen.aiAnalysis.title,
            analysisSummary: targetSpecimen.aiAnalysis.summary,
            history: targetSpecimen.chatHistory,
            question,
            ageLevel: settings.ageLevel,
            locale: settings.language
          });

          const fresh = await storage.getSpecimen(targetSpecimenId);
          if (!fresh || !fresh.aiAnalysis?.revealed) {
            return false;
          }
          const now = new Date().toISOString();
          const nextHistory: ChatMessage[] = [
            ...fresh.chatHistory,
            { id: generateUuid(), role: 'user', content: question, createdAt: now },
            { id: generateUuid(), role: 'assistant', content: response.reply, createdAt: now }
          ];
          const updated = await storage.updateSpecimen(targetSpecimenId, {
            chatHistory: nextHistory
          });
          if (sheetSpecimenIdRef.current === targetSpecimenId) {
            setSheetSpecimen(updated);
          }
          onSpecimenUpdated?.(updated);
          return sheetSpecimenIdRef.current === targetSpecimenId;
        } catch (err) {
          if (sheetSpecimenIdRef.current === targetSpecimenId) {
            setSheetError(formatErrorMessage(err, t('discovery.chatSendFailed')));
          }
          return false;
        } finally {
          sendingChatInFlightRef.current.delete(targetSpecimenId);
          setSendingChatById((prev) => removeSpecimenFlag(prev, targetSpecimenId));
        }
      },
      [configStore, hasApiKey, onSpecimenUpdated, sendingChatById, settings, sheetSpecimen, storage]
    );

    const handleModeSwitch = useCallback(
      async (nextMode: CaptureMode) => {
        if (nextMode === captureMode) {
          return;
        }
        if (isRecordingRef.current) {
          const allowed = await confirmLeaveIfRecording();
          if (!allowed) {
            return;
          }
        }
        if (
          nextMode === 'video' &&
          microphonePermission &&
          !microphonePermission.granted &&
          microphonePermission.canAskAgain
        ) {
          await requestMicrophonePermission().catch(() => undefined);
        }
        setCaptureMode(nextMode);
      },
      [captureMode, confirmLeaveIfRecording, microphonePermission, requestMicrophonePermission]
    );

    const isPhotoImportSource = sourceState.activeSource?.source === 'photo-import';
    const permissionStatus = cameraPermission
      ? cameraPermission.granted
        ? 'granted'
        : cameraPermission.status === 'denied'
          ? 'denied'
          : 'undetermined'
      : 'undetermined';
    const permissionRecovery = resolveCameraPermissionRecovery(permissionStatus, {
      canAskAgain: cameraPermission?.canAskAgain,
      locale
    });
    const isUsbPermissionDenied =
      sourceState.status === 'permission-denied' &&
      sourceState.activeSource?.source === 'usb-uvc' &&
      !permissionRecovery.blocked;
    const showPermissionRecovery =
      !isPhotoImportSource &&
      (permissionRecovery.blocked || sourceState.status === 'permission-denied');

    const handlePermissionPrimaryAction = useCallback(
      async (action: 'request-permission' | 'open-settings' | null) => {
        try {
          if (isUsbPermissionDenied && sourceState.activeSource) {
            await sourceManager.selectSource(sourceState.activeSource.id);
            return;
          }
          if (action === 'open-settings') {
            await Linking.openSettings().catch(() => undefined);
            return;
          }
          const response = await requestCameraPermission();
          if (response.granted) {
            await sourceManager.refreshSources();
          }
        } catch (err) {
          setStatusBanner(formatErrorMessage(err, 'Could not update camera permission.'));
        }
      },
      [isUsbPermissionDenied, requestCameraPermission, sourceManager, sourceState.activeSource]
    );

    const cameraFacing =
      sourceState.activeSource?.source === 'builtin-front' ? 'front' : 'back';
    const previewTransform = computePreviewTransform(
      viewport,
      previewSize.width,
      previewSize.height
    );
    const activeSourceLabel = sourceState.activeSource?.name ?? t('live.cameraSource');
    const recordMuted = Boolean(microphonePermission && !microphonePermission.granted);

    return (
      <View style={styles.root}>
        {/* Top bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            style={styles.sourcePill}
            onPress={() => setSourceSheetVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={`${t('live.cameraSource')}: ${activeSourceLabel}`}
          >
            {sourceState.activeSource?.source === 'usb-uvc' ? (
              <Usb size={18} color={theme.colors.teal} />
            ) : isPhotoImportSource ? (
              <Images size={18} color={theme.colors.indigo} />
            ) : (
              <Camera size={18} color={theme.colors.teal} />
            )}
            <Text style={styles.sourcePillText} numberOfLines={1}>
              {activeSourceLabel}
            </Text>
            <ChevronDown size={18} color={theme.colors.textSecondary} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.topIconButton}
            onPress={() => void handleImportPhoto()}
            accessibilityRole="button"
            accessibilityLabel={t('live.importPhoto')}
          >
            <Images size={22} color={theme.colors.slate} />
          </TouchableOpacity>
        </View>

        {/* Active Quest banner */}
        {activeQuestStep ? (
          <View style={styles.questBanner}>
            <Compass size={18} color={theme.colors.indigo} />
            <View style={styles.questBannerTextWrap}>
              <Text style={styles.questBannerTitle} numberOfLines={1}>
                {activeQuestStep.questTitle}
              </Text>
              <Text style={styles.questBannerPrompt} numberOfLines={2}>
                {activeQuestStep.stepPrompt}
              </Text>
            </View>
            {onClearActiveQuestStep ? (
              <TouchableOpacity
                style={styles.questClearButton}
                onPress={onClearActiveQuestStep}
                accessibilityRole="button"
                accessibilityLabel={t('live.clearActiveQuest')}
              >
                <X size={18} color={theme.colors.indigo} />
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {/* Status or error banner */}
        {statusBanner ? (
          <View style={styles.statusBanner} accessibilityRole="alert">
            <AlertCircle size={18} color={theme.colors.danger} />
            <Text style={styles.statusBannerText}>{statusBanner}</Text>
            <TouchableOpacity
              style={styles.bannerClose}
              onPress={() => setStatusBanner(null)}
              accessibilityRole="button"
              accessibilityLabel={t('common.dismiss')}
            >
              <X size={18} color={theme.colors.danger} />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Viewport stage keeps physical LTR so pan/zoom/crosshair math never mirrors in RTL */}
        <View style={[styles.viewportContainer, { direction: 'ltr' }]} onLayout={handlePreviewLayout}>
          {showPermissionRecovery ? (
            <View style={[styles.recoveryCard, { direction: isRTL ? 'rtl' : 'ltr' }]}>
              <View style={styles.recoveryIconWrap}>
                {isUsbPermissionDenied ? (
                  <Usb size={32} color={theme.colors.teal} />
                ) : (
                  <Camera size={32} color={theme.colors.teal} />
                )}
              </View>
              <Text style={styles.recoveryTitle}>
                {isUsbPermissionDenied
                  ? t('live.cameraNeededTitle')
                  : permissionRecovery.title || t('live.cameraNeededTitle')}
              </Text>
              <Text style={styles.recoveryMessage}>
                {sourceState.status === 'permission-denied' && sourceState.errorMessage
                  ? sourceState.errorMessage
                  : permissionRecovery.message}
              </Text>
              <View style={styles.recoveryActions}>
                <TouchableOpacity
                  style={styles.recoveryPrimaryButton}
                  onPress={() => void handlePermissionPrimaryAction(permissionRecovery.primaryAction)}
                  accessibilityRole="button"
                >
                  <Text style={styles.recoveryPrimaryText}>
                    {isUsbPermissionDenied
                      ? t('common.retry')
                      : (permissionRecovery.primaryLabel ?? t('live.allowCamera'))}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.recoverySecondaryButton}
                  onPress={() => void handleImportPhoto()}
                  accessibilityRole="button"
                >
                  <Images size={18} color={theme.colors.slate} />
                  <Text style={styles.recoverySecondaryText}>
                    {permissionRecovery.fallbackLabel ?? t('live.importPhoto')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : isPhotoImportSource && !importedPreview ? (
            <View style={[styles.recoveryCard, { direction: isRTL ? 'rtl' : 'ltr' }]}>
              <View style={styles.recoveryIconWrap}>
                <Images size={32} color={theme.colors.indigo} />
              </View>
              <Text style={styles.recoveryTitle}>{t('live.photoImportTitle')}</Text>
              <Text style={styles.recoveryMessage}>{t('live.photoImportBody')}</Text>
              <TouchableOpacity
                style={styles.recoveryPrimaryButton}
                onPress={() => void handleImportPhoto()}
                accessibilityRole="button"
              >
                <Images size={18} color="#FFFFFF" />
                <Text style={styles.recoveryPrimaryText}>{t('live.photoImportButton')}</Text>
              </TouchableOpacity>
            </View>
          ) : cameraMountError ? (
            <View style={[styles.recoveryCard, { direction: isRTL ? 'rtl' : 'ltr' }]}>
              <AlertCircle size={32} color={theme.colors.danger} />
              <Text style={styles.recoveryTitle}>{t('live.cameraErrorTitle')}</Text>
              <Text style={styles.recoveryMessage}>{cameraMountError}</Text>
              <TouchableOpacity
                style={styles.recoverySecondaryButton}
                onPress={() => void handleImportPhoto()}
                accessibilityRole="button"
              >
                <Images size={18} color={theme.colors.slate} />
                <Text style={styles.recoverySecondaryText}>{t('live.importPhoto')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View
                style={styles.gestureSurface}
                pointerEvents="box-only"
                {...panResponder.panHandlers}
              >
                <View
                  pointerEvents="none"
                  style={[
                    styles.transformedMedia,
                    {
                      transform: [
                        { translateX: previewTransform.translateX },
                        { translateY: previewTransform.translateY },
                        { scale: previewTransform.scale }
                      ]
                    }
                  ]}
                >
                  {isPhotoImportSource && importedPreview ? (
                    <Image
                      source={{ uri: importedPreview.uri }}
                      style={StyleSheet.absoluteFill}
                      resizeMode="contain"
                      accessibilityLabel="Imported specimen preview"
                    />
                  ) : (
                    <CameraView
                      key={sourceState.activeSource?.id ?? 'default'}
                      ref={cameraRef}
                      style={StyleSheet.absoluteFill}
                      facing={cameraFacing}
                      mode={captureMode === 'video' ? 'video' : 'picture'}
                      mute={recordMuted}
                      onCameraReady={() => {
                        setCameraReady(true);
                        setCameraMountError(null);
                      }}
                      onMountError={(event) => {
                        setCameraReady(false);
                        setCameraMountError(
                          event.message || 'Unable to start camera preview on this device.'
                        );
                      }}
                    />
                  )}
                </View>
              </View>

              <CrosshairOverlay
                viewport={viewport}
                width={previewSize.width}
                height={previewSize.height}
              />

              {sourceState.activeSource?.source === 'usb-uvc' ? (
                <View style={styles.usbFallbackBanner} pointerEvents="none" accessibilityLiveRegion="polite">
                  <Usb size={14} color="#FDE68A" />
                  <Text style={styles.usbFallbackText}>
                    USB microscope detected — using built-in camera preview until native UVC video frame view is wired
                  </Text>
                </View>
              ) : null}

              {/* Recording indicator */}
              {isRecording ? (
                <View style={styles.recordingBadge} accessibilityLiveRegion="polite">
                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingText}>
                    {t('live.recBadge', { duration: formatRecordingDuration(recordingElapsedMs) })}
                  </Text>
                </View>
              ) : null}

              {/* Zoom badge */}
              <View style={styles.zoomBadge} pointerEvents="none">
                <Text style={styles.zoomBadgeText}>{viewport.zoom.toFixed(1)}×</Text>
              </View>

              {/* Floating viewport controls (all >= 48pt touch targets) */}
              <View style={styles.sideControls}>
                <TouchableOpacity
                  style={styles.toolButton}
                  onPress={() => setViewport((prev) => applyPinchZoom(prev, ZOOM_BUTTON_STEP))}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.zoomIn')}
                >
                  <Plus size={22} color={theme.colors.slate} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolButton}
                  onPress={() => setViewport((prev) => applyPinchZoom(prev, 1 / ZOOM_BUTTON_STEP))}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.zoomOut')}
                >
                  <Minus size={22} color={theme.colors.slate} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolButton}
                  onPress={() => setViewport(resetViewport())}
                  accessibilityRole="button"
                  accessibilityLabel={t('live.fitFullView')}
                >
                  <RotateCcw size={20} color={theme.colors.slate} />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.toolButton, viewport.crosshairVisible && styles.toolButtonActive]}
                  onPress={() =>
                    setViewport((prev) => ({
                      ...prev,
                      crosshairVisible: !prev.crosshairVisible
                    }))
                  }
                  accessibilityRole="button"
                  accessibilityState={{ selected: viewport.crosshairVisible }}
                  accessibilityLabel={t('live.toggleCrosshair')}
                >
                  <Crosshair
                    size={20}
                    color={viewport.crosshairVisible ? '#FFFFFF' : theme.colors.slate}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.toolButton, viewport.setCenterMode && styles.toolButtonAmber]}
                  onPress={() =>
                    setViewport((prev) => ({
                      ...prev,
                      setCenterMode: !prev.setCenterMode
                    }))
                  }
                  accessibilityRole="button"
                  accessibilityState={{ selected: viewport.setCenterMode }}
                  accessibilityLabel={t('live.setCenterHintMobile')}
                >
                  <Focus size={20} color={theme.colors.slate} />
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* Bottom capture controls */}
        <View style={styles.controlsBar}>
          <View style={styles.modeRow}>
            <TouchableOpacity
              style={[styles.modePill, captureMode === 'photo' && styles.modePillActive]}
              onPress={() => void handleModeSwitch('photo')}
              accessibilityRole="button"
              accessibilityState={{ selected: captureMode === 'photo' }}
            >
              <Camera
                size={16}
                color={captureMode === 'photo' ? '#FFFFFF' : theme.colors.textSecondary}
              />
              <Text
                style={[styles.modePillText, captureMode === 'photo' && styles.modePillTextActive]}
              >
                {t('common.photo')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modePill, captureMode === 'video' && styles.modePillActive]}
              onPress={() => void handleModeSwitch('video')}
              accessibilityRole="button"
              accessibilityState={{ selected: captureMode === 'video' }}
            >
              <Video
                size={16}
                color={captureMode === 'video' ? '#FFFFFF' : theme.colors.textSecondary}
              />
              <Text
                style={[styles.modePillText, captureMode === 'video' && styles.modePillTextActive]}
              >
                {t('common.video')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.shutterRow}>
            <TouchableOpacity
              style={styles.sideActionButton}
              onPress={() => void handleImportPhoto()}
              disabled={isRecording}
              accessibilityRole="button"
              accessibilityLabel={t('live.importPhoto')}
            >
              <Images size={22} color={theme.colors.slate} />
              <Text style={styles.sideActionLabel}>{t('live.importPhoto')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.shutterOuter,
                captureMode === 'video' && styles.shutterOuterVideo,
                (isCapturing || showPermissionRecovery) && styles.disabledControl
              ]}
              onPress={handleShutterPress}
              disabled={isCapturing || showPermissionRecovery}
              accessibilityRole="button"
              accessibilityLabel={
                captureMode === 'video'
                  ? isRecording
                    ? t('live.stopRecording')
                    : t('live.recordVideo')
                  : t('live.takePhoto')
              }
            >
              {isCapturing ? (
                <ActivityIndicator size="large" color={theme.colors.teal} />
              ) : captureMode === 'video' && isRecording ? (
                <View style={styles.shutterStopInner}>
                  <Square size={24} color="#FFFFFF" fill="#FFFFFF" />
                </View>
              ) : captureMode === 'video' ? (
                <View style={styles.shutterVideoInner} />
              ) : (
                <View style={styles.shutterPhotoInner} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.sideActionButton,
                styles.askAiButton,
                (isCapturing || isRecording || showPermissionRecovery) && styles.disabledControl
              ]}
              onPress={() => void handleCapturePhoto(true)}
              disabled={isCapturing || isRecording || showPermissionRecovery}
              accessibilityRole="button"
              accessibilityLabel={t('live.askAI')}
            >
              <Sparkles size={22} color="#FFFFFF" />
              <Text style={styles.askAiLabel}>{t('live.askAI')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        <CameraSourceSheet
          visible={sourceSheetVisible}
          sourceState={sourceState}
          platform={platform}
          onClose={() => setSourceSheetVisible(false)}
          onSelectSource={(source) => void handleSelectSource(source)}
          onRefresh={() => void sourceManager.refreshSources()}
        />

        <DiscoveryBottomSheet
          visible={sheetVisible}
          specimen={sheetSpecimen}
          previewUri={sheetPreviewUri}
          activeQuestStep={activeQuestStep}
          ageLevel={settings.ageLevel}
          hasApiKey={hasApiKey}
          isIdentifying={isIdentifying}
          isCheckingQuest={isCheckingQuest}
          isSendingChat={isSendingChat}
          errorMessage={sheetError}
          questFeedback={questFeedback}
          onClose={() => setSheetVisible(false)}
          onOpenSettings={() => {
            setSheetVisible(false);
            onOpenSettings();
          }}
          onIdentify={(options) => {
            if (sheetSpecimen) {
              void runIdentifyForSpecimen(sheetSpecimen, options);
            }
          }}
          onRevealAnswer={() => void handleRevealAnswer()}
          onCheckQuestStep={() => void handleCheckQuestStep()}
          onSendChatQuestion={handleSendChatQuestion}
          onOpenInNotebook={onOpenSpecimenInNotebook}
          onClearError={() => setSheetError(null)}
        />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border
  },
  sourcePill: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.md,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  sourcePillText: {
    flex: 1,
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  topIconButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  questBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginHorizontal: theme.spacing.md,
    marginTop: theme.spacing.sm,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.indigoLight,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: '#C7D2FE'
  },
  questBannerTextWrap: {
    flex: 1,
    minWidth: 0
  },
  questBannerTitle: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.indigo
  },
  questBannerPrompt: {
    ...theme.typography.caption,
    color: theme.colors.slate
  },
  questClearButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center'
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginHorizontal: theme.spacing.md,
    marginTop: theme.spacing.sm,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.dangerLight,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: '#FECACA'
  },
  statusBannerText: {
    flex: 1,
    ...theme.typography.caption,
    color: theme.colors.danger
  },
  bannerClose: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center'
  },
  viewportContainer: {
    flex: 1,
    margin: theme.spacing.md,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.slate,
    justifyContent: 'center',
    alignItems: 'center'
  },
  gestureSurface: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden'
  },
  transformedMedia: {
    ...StyleSheet.absoluteFill
  },
  recoveryCard: {
    width: '90%',
    maxWidth: 380,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg,
    alignItems: 'center',
    gap: theme.spacing.md
  },
  recoveryIconWrap: {
    width: 64,
    height: 64,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center'
  },
  recoveryTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate,
    textAlign: 'center'
  },
  recoveryMessage: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  recoveryActions: {
    width: '100%',
    gap: theme.spacing.sm
  },
  recoveryPrimaryButton: {
    minHeight: 52,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.teal,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md
  },
  recoveryPrimaryText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  recoverySecondaryButton: {
    minHeight: 52,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md
  },
  recoverySecondaryText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  usbFallbackBanner: {
    position: 'absolute',
    bottom: theme.spacing.md,
    left: theme.spacing.md,
    right: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs
  },
  usbFallbackText: {
    ...theme.typography.caption,
    color: '#FDE68A',
    flex: 1
  },
  recordingBadge: {
    position: 'absolute',
    top: theme.spacing.md,
    left: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.pill
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.danger
  },
  recordingText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  zoomBadge: {
    position: 'absolute',
    bottom: theme.spacing.md,
    left: theme.spacing.md,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.pill
  },
  zoomBadgeText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  sideControls: {
    position: 'absolute',
    right: theme.spacing.sm,
    top: theme.spacing.md,
    gap: theme.spacing.xs
  },
  toolButton: {
    width: 48,
    height: 48,
    borderRadius: theme.radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  toolButtonActive: {
    backgroundColor: theme.colors.teal,
    borderColor: theme.colors.tealDark
  },
  toolButtonAmber: {
    backgroundColor: theme.colors.amber,
    borderColor: '#D97706'
  },
  controlsBar: {
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md,
    paddingTop: theme.spacing.sm,
    paddingBottom: theme.spacing.md,
    gap: theme.spacing.sm
  },
  modeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: theme.spacing.sm
  },
  modePill: {
    minHeight: 48,
    minWidth: 96,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  modePillActive: {
    backgroundColor: theme.colors.slate,
    borderColor: theme.colors.slate
  },
  modePillText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  modePillTextActive: {
    color: '#FFFFFF'
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    gap: theme.spacing.md
  },
  sideActionButton: {
    minWidth: 72,
    minHeight: 56,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: theme.spacing.sm
  },
  sideActionLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  askAiButton: {
    backgroundColor: theme.colors.teal,
    borderColor: theme.colors.tealDark
  },
  askAiLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  shutterOuter: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 4,
    borderColor: theme.colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface
  },
  shutterOuterVideo: {
    borderColor: theme.colors.danger
  },
  shutterPhotoInner: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: theme.colors.teal
  },
  shutterVideoInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.danger
  },
  shutterStopInner: {
    width: 56,
    height: 56,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.danger,
    alignItems: 'center',
    justifyContent: 'center'
  },
  disabledControl: {
    opacity: 0.45
  }
});
