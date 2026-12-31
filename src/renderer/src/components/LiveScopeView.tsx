import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Compass,
  Crosshair,
  Film,
  Focus,
  Images,
  Loader2,
  Maximize2,
  Microscope,
  Minus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Video,
  X
} from 'lucide-react';
import { getSpecimenDisplayTitle as getCoreSpecimenDisplayTitle } from '@max-scope/core/specimen-helpers';
import type { SupportedLocale } from '@shared/i18n';
import type {
  ActiveQuestStepRef,
  AppSettingsView,
  CameraViewportState,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { useI18n } from '../i18n/I18nContext';
import { useCamera, type CameraResolutionPreset } from '../hooks/useCamera';
import {
  captureVideoFrame,
  captureVideoThumbnail,
  computeViewportCrop
} from '../lib/image-capture';
import { DiscoveryCard } from './DiscoveryCard';

export interface LiveScopeViewProps {
  settings: AppSettingsView;
  specimens: Specimen[];
  activeQuestStep: ActiveQuestStepRef | null;
  onClearActiveQuestStep: () => void;
  onOpenSettings: () => void;
  onSpecimenCreated: (specimen: Specimen) => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onQuestVerified: (quest: QuestWithProgress, specimen: Specimen) => void;
  onOpenSpecimenInNotebook: (specimenId: string) => void;
  onRecordingChange?: (isRecording: boolean) => void;
}

type LowerTab = 'ai' | 'recent';
type MediaFilter = 'all' | 'photo' | 'video';

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.25;

const INITIAL_VIEWPORT: CameraViewportState = {
  zoom: 1,
  panX: 0,
  panY: 0,
  centerX: 0.5,
  centerY: 0.5,
  crosshairVisible: true,
  setCenterMode: false
};

const RESOLUTION_PRESETS: Array<{ value: CameraResolutionPreset; label: string }> = [
  { value: '1920x1080', label: '1920×1080' },
  { value: '1280x720', label: '1280×720' },
  { value: '640x480', label: '640×480' }
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundZoom(zoom: number): number {
  return Math.round(clamp(zoom, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
}

function clampPanForViewport(
  zoom: number,
  centerX: number,
  centerY: number,
  panX: number,
  panY: number
): { panX: number; panY: number } {
  if (zoom <= 1) {
    return { panX: 0, panY: 0 };
  }
  const viewW = 1 / zoom;
  const viewH = 1 / zoom;
  const minPanX = centerX - viewW / 2 - (1 - viewW);
  const maxPanX = centerX - viewW / 2;
  const minPanY = centerY - viewH / 2 - (1 - viewH);
  const maxPanY = centerY - viewH / 2;
  return {
    panX: clamp(panX, minPanX, maxPanX),
    panY: clamp(panY, minPanY, maxPanY)
  };
}

/**
 * Computes normalized visible crop origin (u0, v0) using the exact same formula
 * as computeViewportCrop so the rendered CSS transform and SVG crosshair match
 * the cropped frame sent to AI.
 */
function computeNormalizedView(viewport: CameraViewportState): {
  zoom: number;
  u0: number;
  v0: number;
  viewW: number;
  viewH: number;
} {
  const zoom = roundZoom(viewport.zoom);
  if (zoom <= 1) {
    return { zoom: 1, u0: 0, v0: 0, viewW: 1, viewH: 1 };
  }
  const viewW = 1 / zoom;
  const viewH = 1 / zoom;
  const rawU0 = viewport.centerX - viewW / 2 - viewport.panX;
  const rawV0 = viewport.centerY - viewH / 2 - viewport.panY;
  return {
    zoom,
    u0: clamp(rawU0, 0, 1 - viewW),
    v0: clamp(rawV0, 0, 1 - viewH),
    viewW,
    viewH
  };
}

function formatDurationMMSS(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function selectSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]+Error:\s*)?/;

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const cleaned = raw.replace(IPC_ERROR_PREFIX, '').trim();
  return cleaned || fallback;
}

function getSpecimenDisplayTitle(
  specimen: Specimen,
  locale: SupportedLocale,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return t('specimen.mystery');
  }
  const hasExplicitTitle = Boolean(specimen.title.trim() || specimen.aiAnalysis?.title.trim());
  if (hasExplicitTitle) {
    return getCoreSpecimenDisplayTitle(specimen, locale);
  }
  return specimen.type === 'video' ? t('specimen.untitledVideo') : t('specimen.untitledPhoto');
}

function mediaUrlFor(fileName: string): string {
  return `maxscope-media://file/${encodeURIComponent(fileName)}`;
}

export function LiveScopeView({
  settings,
  specimens,
  activeQuestStep,
  onClearActiveQuestStep,
  onOpenSettings,
  onSpecimenCreated,
  onSpecimenUpdated,
  onQuestVerified,
  onOpenSpecimenInNotebook,
  onRecordingChange
}: LiveScopeViewProps) {
  const { locale, t } = useI18n();
  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    resolutionPreset,
    setResolutionPreset,
    activeResolution,
    stream,
    status,
    errorMessage,
    refreshDevices,
    videoRef
  } = useCamera();

  const [viewport, setViewport] = useState<CameraViewportState>(INITIAL_VIEWPORT);
  const [isDragging, setIsDragging] = useState(false);
  const [guessFirstMode, setGuessFirstMode] = useState(false);
  const [lowerTab, setLowerTab] = useState<LowerTab>('ai');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');

  const [shutterFlash, setShutterFlash] = useState(false);
  const [captureFeedback, setCaptureFeedback] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [preparingAI, setPreparingAI] = useState(false);
  const [askingAI, setAskingAI] = useState(false);

  const [activeSpecimenId, setActiveSpecimenId] = useState<string | null>(null);
  const [aiPayload, setAiPayload] = useState<{
    specimenId: string;
    base64: string;
    mimeType: string;
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [savingVideo, setSavingVideo] = useState(false);

  const viewportContainerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 360
  });

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    stageWidth: number;
    stageHeight: number;
  } | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStartRef = useRef<number>(0);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingMetaRef = useRef<{
    width: number;
    height: number;
    mimeType: string;
    thumbnailBytes?: Uint8Array;
  } | null>(null);
  const unmountedRef = useRef(false);
  const feedbackTimerRef = useRef<number | null>(null);
  const askAIRunningRef = useRef(false);

  const hasApiKey = Boolean(settings.apiKeys[settings.activeProvider]?.configured);

  const activeSpecimen = useMemo(
    () => (activeSpecimenId ? specimens.find((s) => s.id === activeSpecimenId) ?? null : null),
    [specimens, activeSpecimenId]
  );

  const filteredRecentMedia = useMemo(() => {
    const list =
      mediaFilter === 'all' ? specimens : specimens.filter((s) => s.type === mediaFilter);
    return list.slice(0, 24);
  }, [specimens, mediaFilter]);

  const showToast = useCallback((message: string) => {
    setCaptureFeedback(message);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setCaptureFeedback(null);
      feedbackTimerRef.current = null;
    }, 2400);
  }, []);

  const triggerShutterFlash = useCallback(() => {
    setShutterFlash(true);
    window.setTimeout(() => {
      if (!unmountedRef.current) {
        setShutterFlash(false);
      }
    }, 150);
  }, []);

  // Measure outer viewport container so the inner stage matches video aspect ratio cleanly.
  useEffect(() => {
    const el = viewportContainerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Inform parent shell when video recording starts/stops so tab switches can warn.
  useEffect(() => {
    onRecordingChange?.(isRecording);
  }, [isRecording, onRecordingChange]);

  useEffect(() => {
    return () => {
      onRecordingChange?.(false);
    };
  }, [onRecordingChange]);

  // Attach a non-passive native wheel listener so preventDefault() never warns.
  useEffect(() => {
    const el = viewportContainerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (status !== 'ready') return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setViewport((prev) => {
        const nextZoom = roundZoom(prev.zoom + delta);
        const clampedPan = clampPanForViewport(
          nextZoom,
          prev.centerX,
          prev.centerY,
          prev.panX,
          prev.panY
        );
        return {
          ...prev,
          zoom: nextZoom,
          panX: clampedPan.panX,
          panY: clampedPan.panY
        };
      });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [status]);

  // Keyboard shortcuts: Escape cancels setCenterMode; +/= zoom in, - zoom out, 0 fit view.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && viewport.setCenterMode) {
        setViewport((prev) => ({ ...prev, setCenterMode: false }));
        return;
      }
      if (status !== 'ready') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setViewport((prev) => {
          const nextZoom = roundZoom(prev.zoom + ZOOM_STEP);
          const clampedPan = clampPanForViewport(
            nextZoom,
            prev.centerX,
            prev.centerY,
            prev.panX,
            prev.panY
          );
          return { ...prev, zoom: nextZoom, panX: clampedPan.panX, panY: clampedPan.panY };
        });
      } else if (e.key === '-') {
        e.preventDefault();
        setViewport((prev) => {
          const nextZoom = roundZoom(prev.zoom - ZOOM_STEP);
          const clampedPan = clampPanForViewport(
            nextZoom,
            prev.centerX,
            prev.centerY,
            prev.panX,
            prev.panY
          );
          return { ...prev, zoom: nextZoom, panX: clampedPan.panX, panY: clampedPan.panY };
        });
      } else if (e.key === '0') {
        e.preventDefault();
        setViewport((prev) => ({ ...prev, zoom: 1, panX: 0, panY: 0 }));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [status, viewport.setCenterMode]);

  // Cleanup recorder and timers on unmount.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          recorder.stop();
        } catch {
          // Ignore recorder stop errors during unmount.
        }
      }
    };
  }, []);

  // Exact fitted stage dimensions matching active video aspect ratio.
  const videoAspect = useMemo(() => {
    if (activeResolution && activeResolution.width > 0 && activeResolution.height > 0) {
      return activeResolution.width / activeResolution.height;
    }
    return 16 / 9;
  }, [activeResolution]);

  const stageSize = useMemo(() => {
    const pad = 16;
    const availW = Math.max(120, containerSize.width - pad);
    const availH = Math.max(100, containerSize.height - pad);
    if (availW / availH > videoAspect) {
      const height = availH;
      return { width: height * videoAspect, height };
    }
    const width = availW;
    return { width, height: width / videoAspect };
  }, [containerSize, videoAspect]);

  const view = useMemo(() => computeNormalizedView(viewport), [viewport]);
  const isCenterOffset =
    Math.abs(viewport.centerX - 0.5) > 0.005 || Math.abs(viewport.centerY - 0.5) > 0.005;

  const crosshairXPercent = (viewport.centerX - view.u0) * view.zoom * 100;
  const crosshairYPercent = (viewport.centerY - view.v0) * view.zoom * 100;

  const applyZoom = useCallback((nextZoomRaw: number) => {
    setViewport((prev) => {
      const nextZoom = roundZoom(nextZoomRaw);
      const clampedPan = clampPanForViewport(
        nextZoom,
        prev.centerX,
        prev.centerY,
        prev.panX,
        prev.panY
      );
      return {
        ...prev,
        zoom: nextZoom,
        panX: clampedPan.panX,
        panY: clampedPan.panY
      };
    });
  }, []);

  const handleFit = useCallback(() => {
    setViewport((prev) => ({
      ...prev,
      zoom: 1,
      panX: 0,
      panY: 0
    }));
  }, []);

  const handleResetCenter = useCallback(() => {
    setViewport((prev) => ({
      ...prev,
      centerX: 0.5,
      centerY: 0.5,
      panX: 0,
      panY: 0,
      setCenterMode: false
    }));
  }, []);

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (status !== 'ready' || e.button !== 0) return;

    const stageEl = stageRef.current;
    if (!stageEl) return;

    if (viewport.setCenterMode) {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const vx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const vy = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      const cx = clamp(view.u0 + vx / view.zoom, 0, 1);
      const cy = clamp(view.v0 + vy / view.zoom, 0, 1);

      setViewport((prev) => ({
        ...prev,
        centerX: cx,
        centerY: cy,
        panX: 0,
        panY: 0,
        setCenterMode: false
      }));
      showToast(t('live.opticalCenterUpdated'));
      return;
    }

    if (viewport.zoom <= 1) return;

    const rect = stageEl.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: viewport.panX,
      startPanY: viewport.panY,
      stageWidth: rect.width,
      stageHeight: rect.height
    };
    setIsDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.stageWidth <= 0 || drag.stageHeight <= 0) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    setViewport((prev) => {
      const nextPanX = drag.startPanX + dx / (drag.stageWidth * prev.zoom);
      const nextPanY = drag.startPanY + dy / (drag.stageHeight * prev.zoom);
      const clamped = clampPanForViewport(
        prev.zoom,
        prev.centerX,
        prev.centerY,
        nextPanX,
        nextPanY
      );
      return {
        ...prev,
        panX: clamped.panX,
        panY: clamped.panY
      };
    });
  };

  const endStageDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const handleTakePhoto = async () => {
    const video = videoRef.current;
    if (!video || status !== 'ready' || capturingPhoto) return;

    setCaptureError(null);
    setCapturingPhoto(true);
    try {
      const frame = await captureVideoFrame(video, { quality: 0.92 });
      triggerShutterFlash();
      const saved = await window.maxScope.savePhoto({
        imageBytes: frame.bytes,
        width: frame.width,
        height: frame.height,
        ...(activeQuestStep
          ? {
              questLink: {
                questId: activeQuestStep.questId,
                stepId: activeQuestStep.stepId
              }
            }
          : {})
      });
      onSpecimenCreated(saved);
      showToast(t('live.photoSaved'));
    } catch (err) {
      setCaptureError(formatErrorMessage(err, t('live.photoCaptureFailed')));
    } finally {
      setCapturingPhoto(false);
    }
  };

  const handleStopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    try {
      recorder.stop();
    } catch {
      // Ignore already-stopped errors.
    }
  }, []);

  const handleStartRecording = async () => {
    const video = videoRef.current;
    if (!video || !stream || status !== 'ready' || isRecording || savingVideo) return;

    if (typeof MediaRecorder === 'undefined') {
      setCaptureError(t('live.videoUnsupported'));
      return;
    }

    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length === 0) {
      setCaptureError(t('live.noVideoTrack'));
      return;
    }

    setCaptureError(null);

    try {
      let thumbnailBytes: Uint8Array | undefined;
      try {
        const thumb = await captureVideoThumbnail(video, 480, 0.85);
        thumbnailBytes = thumb.bytes;
      } catch {
        thumbnailBytes = undefined;
      }

      const preferredMime = selectSupportedVideoMimeType();
      const videoOnlyStream = new MediaStream(videoTracks);
      const recorder = preferredMime
        ? new MediaRecorder(videoOnlyStream, { mimeType: preferredMime })
        : new MediaRecorder(videoOnlyStream);

      recordingChunksRef.current = [];
      recordingStartRef.current = Date.now();
      recordingMetaRef.current = {
        width: video.videoWidth || activeResolution?.width || 1280,
        height: video.videoHeight || activeResolution?.height || 720,
        mimeType: recorder.mimeType || preferredMime || 'video/webm',
        thumbnailBytes
      };

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordingChunksRef.current.push(event.data);
        }
      };

      const primaryTrack = videoTracks[0];
      const handleTrackEnded = () => {
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore already-stopped errors.
          }
        }
      };
      primaryTrack.addEventListener?.('ended', handleTrackEnded);

      recorder.onerror = () => {
        primaryTrack.removeEventListener?.('ended', handleTrackEnded);
        if (!unmountedRef.current) {
          setCaptureError(t('live.recordingError'));
          setIsRecording(false);
        }
      };

      recorder.onstop = () => {
        primaryTrack.removeEventListener?.('ended', handleTrackEnded);
        if (recordingTimerRef.current !== null) {
          window.clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        mediaRecorderRef.current = null;

        if (unmountedRef.current) return;

        const durationMs = Math.max(200, Date.now() - recordingStartRef.current);
        const meta = recordingMetaRef.current;
        const mimeType = meta?.mimeType || 'video/webm';
        const blob = new Blob(recordingChunksRef.current, { type: mimeType });
        recordingChunksRef.current = [];
        setIsRecording(false);
        setRecordingElapsedMs(0);

        if (blob.size === 0) {
          setCaptureError(t('live.recordingEmpty'));
          return;
        }

        setSavingVideo(true);
        void blob
          .arrayBuffer()
          .then((buffer) =>
            window.maxScope.saveVideo({
              videoBytes: new Uint8Array(buffer),
              thumbnailBytes: meta?.thumbnailBytes,
              mimeType,
              durationMs,
              width: meta?.width || 1280,
              height: meta?.height || 720
            })
          )
          .then((saved) => {
            if (unmountedRef.current) return;
            onSpecimenCreated(saved);
            showToast(t('live.videoSaved'));
          })
          .catch((err) => {
            if (unmountedRef.current) return;
            setCaptureError(formatErrorMessage(err, t('live.videoSaveFailed')));
          })
          .finally(() => {
            if (!unmountedRef.current) {
              setSavingVideo(false);
            }
          });
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordingElapsedMs(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingElapsedMs(Date.now() - recordingStartRef.current);
      }, 250);
    } catch (err) {
      setCaptureError(formatErrorMessage(err, t('live.recordingStartError')));
      setIsRecording(false);
    }
  };

  const handleAskAI = async () => {
    const video = videoRef.current;
    if (!video || status !== 'ready' || askAIRunningRef.current) return;

    askAIRunningRef.current = true;
    setPreparingAI(true);
    setCaptureError(null);
    setAiError(null);
    setLowerTab('ai');

    let savedSpecimen: Specimen | null = null;
    try {
      // 1. Always save the clean raw full-res frame locally first.
      const rawFrame = await captureVideoFrame(video, { quality: 0.92 });
      triggerShutterFlash();

      // 2. Capture <=1280px AI JPEG copy (cropped to visible viewport when zoom > 1).
      const crop =
        viewport.zoom > 1
          ? computeViewportCrop({
              videoWidth: video.videoWidth,
              videoHeight: video.videoHeight,
              zoom: viewport.zoom,
              panX: viewport.panX,
              panY: viewport.panY,
              centerX: viewport.centerX,
              centerY: viewport.centerY
            })
          : undefined;
      const aiFrame = await captureVideoFrame(video, {
        ...(crop ? { crop } : {}),
        maxEdge: 1280,
        quality: 0.85
      });

      savedSpecimen = await window.maxScope.savePhoto({
        imageBytes: rawFrame.bytes,
        width: rawFrame.width,
        height: rawFrame.height,
        ...(activeQuestStep
          ? {
              questLink: {
                questId: activeQuestStep.questId,
                stepId: activeQuestStep.stepId
              }
            }
          : {})
      });
      onSpecimenCreated(savedSpecimen);
      setActiveSpecimenId(savedSpecimen.id);
      setAiPayload({
        specimenId: savedSpecimen.id,
        base64: aiFrame.base64,
        mimeType: 'image/jpeg'
      });

      // If no API key or Guess-First is ON, stop here and let DiscoveryCard guide the user.
      if (!hasApiKey || guessFirstMode) {
        return;
      }

      // 3. Identify immediately with the active provider & age level.
      setAskingAI(true);
      const identified = await window.maxScope.identifySpecimen({
        specimenId: savedSpecimen.id,
        imageBase64: aiFrame.base64,
        mimeType: 'image/jpeg',
        ageLevel: settings.ageLevel,
        locale: settings.language,
        revealImmediately: true
      });
      onSpecimenUpdated(identified);
    } catch (err) {
      const msg = formatErrorMessage(err, t('live.analyzeError'));
      if (savedSpecimen) {
        setAiError(msg);
      } else {
        setCaptureError(msg);
      }
    } finally {
      askAIRunningRef.current = false;
      setPreparingAI(false);
      setAskingAI(false);
    }
  };

  const canCapture = status === 'ready' && Boolean(stream);
  const activeAiBase64 =
    aiPayload && activeSpecimen && aiPayload.specimenId === activeSpecimen.id
      ? aiPayload.base64
      : undefined;
  const activeAiMimeType =
    aiPayload && activeSpecimen && aiPayload.specimenId === activeSpecimen.id
      ? aiPayload.mimeType
      : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Camera Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lab-border bg-lab-surface px-3 py-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <label htmlFor="camera-select" className="text-[11px] font-semibold text-slate-500">
              {t('live.camera')}
            </label>
            <select
              id="camera-select"
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              disabled={devices.length === 0 || isRecording}
              className="max-w-[200px] rounded-lg border border-lab-border bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-lab-teal focus:outline-none focus:ring-2 focus:ring-lab-teal/20 disabled:opacity-60"
            >
              {devices.length === 0 ? (
                <option value="">{t('live.noCameraFound')}</option>
              ) : (
                devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => void refreshDevices()}
              disabled={isRecording}
              title={t('live.refreshCameras')}
              aria-label={t('live.refreshCameras')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-lab-border bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="h-4 w-px bg-lab-border" aria-hidden="true" />

          <div className="flex items-center gap-1.5">
            <label htmlFor="resolution-select" className="text-[11px] font-semibold text-slate-500">
              {t('live.resolution')}
            </label>
            <select
              id="resolution-select"
              value={resolutionPreset}
              onChange={(e) => setResolutionPreset(e.target.value as CameraResolutionPreset)}
              disabled={isRecording}
              className="rounded-lg border border-lab-border bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800 focus:border-lab-teal focus:outline-none focus:ring-2 focus:ring-lab-teal/20 disabled:opacity-60"
            >
              {RESOLUTION_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
            {activeResolution && (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                {activeResolution.width}×{activeResolution.height}
              </span>
            )}
          </div>
        </div>

        {/* Guess First Toggle */}
        <button
          type="button"
          role="switch"
          aria-checked={guessFirstMode}
          onClick={() => setGuessFirstMode((prev) => !prev)}
          className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
            guessFirstMode
              ? 'border-amber-300 bg-amber-50 text-amber-800'
              : 'border-lab-border bg-slate-50 text-slate-600 hover:bg-slate-100'
          }`}
        >
          <span>{t('live.guessFirst')}</span>
          <span
            className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
              guessFirstMode ? 'bg-lab-amber' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow transition-transform ${
                guessFirstMode
                  ? 'translate-x-3.5 rtl:-translate-x-3.5'
                  : 'translate-x-0.5 rtl:-translate-x-0.5'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 gap-3">
        {/* Left Slim Viewport Toolbar */}
        <aside
          aria-label={t('live.viewportControls')}
          className="flex w-14 shrink-0 flex-col items-center gap-1.5 rounded-xl border border-lab-border bg-lab-surface p-1.5 shadow-sm"
        >
          <button
            type="button"
            onClick={() => applyZoom(viewport.zoom + ZOOM_STEP)}
            disabled={viewport.zoom >= MAX_ZOOM || !canCapture}
            title={t('live.zoomInTitle')}
            aria-label={t('common.zoomIn')}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-lab-border bg-slate-50 text-slate-700 transition hover:bg-teal-50 hover:text-lab-teal disabled:opacity-40"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>

          <span className="py-0.5 text-[11px] font-bold tabular-nums text-slate-700">
            {Math.round(viewport.zoom * 100)}%
          </span>

          <button
            type="button"
            onClick={() => applyZoom(viewport.zoom - ZOOM_STEP)}
            disabled={viewport.zoom <= MIN_ZOOM || !canCapture}
            title={t('live.zoomOutTitle')}
            aria-label={t('common.zoomOut')}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-lab-border bg-slate-50 text-slate-700 transition hover:bg-teal-50 hover:text-lab-teal disabled:opacity-40"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleFit}
            disabled={viewport.zoom === 1 && viewport.panX === 0 && viewport.panY === 0}
            title={t('live.fitFullView')}
            aria-label={t('common.fitView')}
            className="flex h-8 w-full items-center justify-center gap-1 rounded-lg text-[11px] font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40"
          >
            <Maximize2 className="h-3 w-3" aria-hidden="true" />
            {t('common.fit')}
          </button>

          <div className="my-0.5 h-px w-8 bg-lab-border" aria-hidden="true" />

          <button
            type="button"
            aria-pressed={viewport.crosshairVisible}
            onClick={() =>
              setViewport((prev) => ({ ...prev, crosshairVisible: !prev.crosshairVisible }))
            }
            title={t('live.toggleCrosshairTitle')}
            aria-label={t('live.toggleCrosshair')}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              viewport.crosshairVisible
                ? 'border-lab-teal bg-teal-50 text-lab-teal'
                : 'border-lab-border bg-slate-50 text-slate-500 hover:bg-slate-100'
            }`}
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-pressed={viewport.setCenterMode}
            disabled={!canCapture}
            onClick={() =>
              setViewport((prev) => ({ ...prev, setCenterMode: !prev.setCenterMode }))
            }
            title={t('live.setCenterTitle')}
            aria-label={t('live.setCenter')}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition disabled:opacity-40 ${
              viewport.setCenterMode
                ? 'border-lab-amber bg-amber-50 text-amber-700 ring-2 ring-lab-amber/30'
                : 'border-lab-border bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Focus className="h-4 w-4" aria-hidden="true" />
          </button>

          {isCenterOffset && (
            <button
              type="button"
              onClick={handleResetCenter}
              title={t('live.resetCenterTitle')}
              aria-label={t('live.resetCenter')}
              className="mt-auto flex w-full flex-col items-center gap-0.5 rounded-lg border border-amber-200 bg-amber-50 px-1 py-1.5 text-[9px] font-bold leading-tight text-amber-800 transition hover:bg-amber-100"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('common.reset')}</span>
            </button>
          )}
        </aside>

        {/* Center Dark Charcoal Live Viewport (keep physical LTR for video/crosshair coordinates) */}
        <div
          ref={viewportContainerRef}
          dir="ltr"
          className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-lab-charcoal shadow-inner"
        >
          {/* Active Quest Banner */}
          {activeQuestStep && (
            <div className="absolute left-3 right-3 top-3 z-20 flex items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 backdrop-blur-sm" dir={locale === 'ar' || locale === 'ur' ? 'rtl' : 'ltr'}>
              <div className="flex min-w-0 items-center gap-2">
                <Compass className="h-4 w-4 shrink-0 text-lab-amber" aria-hidden="true" />
                <div className="min-w-0 truncate">
                  <span className="font-bold text-amber-300">{activeQuestStep.questTitle}:</span>{' '}
                  <span className="text-slate-100">{activeQuestStep.stepPrompt}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClearActiveQuestStep}
                aria-label={t('live.clearActiveQuest')}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                {t('common.clear')}
              </button>
            </div>
          )}

          {/* Recording Pill */}
          {isRecording && (
            <div
              className={`absolute end-3 z-20 inline-flex items-center gap-2 rounded-full border border-rose-400/50 bg-rose-600/90 px-3 py-1 text-xs font-bold tabular-nums text-white shadow-lg ${
                activeQuestStep ? 'top-14' : 'top-3'
              }`}
            >
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
              {t('live.recBadge', { duration: formatDurationMMSS(recordingElapsedMs) })}
            </div>
          )}

          {/* Set Center Instruction Pill */}
          {viewport.setCenterMode && status === 'ready' && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-amber-300/60 bg-slate-950/85 px-3.5 py-1.5 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur-sm">
              {t('live.setCenterHint')}
            </div>
          )}

          {/* Brief Shutter Flash */}
          {shutterFlash && (
            <div className="pointer-events-none absolute inset-0 z-30 bg-white/75 transition-opacity" />
          )}

          {/* Fitted Video Stage (matches active video aspect ratio 1:1) */}
          <div
            ref={stageRef}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={endStageDrag}
            onPointerCancel={endStageDrag}
            style={{ width: `${stageSize.width}px`, height: `${stageSize.height}px` }}
            className={`relative overflow-hidden rounded-lg bg-black ${
              status !== 'ready' ? 'invisible' : ''
            } ${
              viewport.setCenterMode
                ? 'cursor-crosshair'
                : viewport.zoom > 1
                  ? isDragging
                    ? 'cursor-grabbing'
                    : 'cursor-grab'
                  : 'cursor-default'
            }`}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                transformOrigin: '0 0',
                transform: `translate(${-view.u0 * view.zoom * 100}%, ${-view.v0 * view.zoom * 100}%) scale(${view.zoom})`
              }}
              className={`h-full w-full select-none object-fill ${
                isDragging ? '' : 'transition-transform duration-150 ease-out'
              }`}
            />

            {/* Crisp SVG Crosshair Overlay (never baked into saved photos) */}
            {viewport.crosshairVisible && status === 'ready' && (
              <svg
                aria-hidden="true"
                width="84"
                height="84"
                viewBox="-42 -42 84 84"
                style={{
                  left: `${crosshairXPercent}%`,
                  top: `${crosshairYPercent}%`
                }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              >
                <circle
                  cx="0"
                  cy="0"
                  r="24"
                  fill="none"
                  stroke="rgba(13, 148, 136, 0.85)"
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                />
                <line
                  x1="-38"
                  y1="0"
                  x2="-10"
                  y2="0"
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth="1.5"
                />
                <line
                  x1="10"
                  y1="0"
                  x2="38"
                  y2="0"
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth="1.5"
                />
                <line
                  x1="0"
                  y1="-38"
                  x2="0"
                  y2="-10"
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth="1.5"
                />
                <line
                  x1="0"
                  y1="10"
                  x2="0"
                  y2="38"
                  stroke="rgba(255, 255, 255, 0.85)"
                  strokeWidth="1.5"
                />
                <circle cx="0" cy="0" r="2.5" fill="#F59E0B" stroke="#151922" strokeWidth="1" />
              </svg>
            )}
          </div>

          {/* Camera Status Overlays */}
          {status !== 'ready' && (
            <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center" dir={locale === 'ar' || locale === 'ur' ? 'rtl' : 'ltr'}>
              <div className="max-w-md rounded-2xl border border-slate-700/80 bg-slate-900/90 p-6 text-slate-100 shadow-xl backdrop-blur-sm">
                {status === 'initializing' && (
                  <>
                    <Loader2 className="mx-auto h-9 w-9 animate-spin text-teal-400" aria-hidden="true" />
                    <h2 className="mt-3 text-base font-bold">{t('live.connectingTitle')}</h2>
                    <p className="mt-1 text-xs text-slate-300">{t('live.connectingBody')}</p>
                  </>
                )}

                {status === 'no-camera' && (
                  <>
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800 text-teal-300">
                      <Microscope className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="mt-3 text-base font-bold">{t('live.noCameraTitle')}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {t('live.noCameraBody')}
                    </p>
                    <button
                      type="button"
                      onClick={() => void refreshDevices()}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-lab-teal px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-600"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('live.refreshCamerasButton')}
                    </button>
                  </>
                )}

                {status === 'permission-denied' && (
                  <>
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300">
                      <ShieldAlert className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="mt-3 text-base font-bold">{t('live.permissionTitle')}</h2>
                    <div className="mt-2 space-y-1.5 rounded-xl bg-slate-800/80 p-3 text-start text-[11px] leading-relaxed text-slate-200">
                      <p>
                        <strong className="text-white">{t('live.permissionMacLabel')}</strong>{' '}
                        {t('live.permissionMacBody')}
                      </p>
                      <p>
                        <strong className="text-white">{t('live.permissionWinLabel')}</strong>{' '}
                        {t('live.permissionWinBody')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshDevices()}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-lab-teal px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-600"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('common.retry')}
                    </button>
                  </>
                )}

                {(status === 'in-use' || status === 'error') && (
                  <>
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-300">
                      <AlertCircle className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="mt-3 text-base font-bold">
                      {status === 'in-use'
                        ? t('live.cameraInUseTitle')
                        : t('live.cameraErrorTitle')}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-300">
                      {errorMessage ?? t('live.cameraErrorFallback')}
                    </p>
                    <button
                      type="button"
                      onClick={() => void refreshDevices()}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-lab-teal px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-600"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('live.refreshCamerasButton')}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Capture Controls + Lower Tabs */}
        <aside className="flex min-h-0 w-[300px] shrink-0 flex-col gap-3 lg:w-[340px]">
          {/* Capture Controls Card */}
          <div className="rounded-xl border border-lab-border bg-lab-surface p-3 shadow-sm">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canCapture || capturingPhoto || isRecording}
                onClick={() => void handleTakePhoto()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-lab-border bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-800 transition hover:border-slate-300 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {capturingPhoto ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Camera className="h-4 w-4 text-slate-700" aria-hidden="true" />
                )}
                {t('live.takePhoto')}
              </button>

              <button
                type="button"
                disabled={(!canCapture && !isRecording) || savingVideo}
                onClick={() =>
                  isRecording ? handleStopRecording() : void handleStartRecording()
                }
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isRecording
                    ? 'bg-rose-600 text-white shadow-sm hover:bg-rose-700'
                    : 'border border-lab-border bg-slate-50 text-slate-800 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700'
                }`}
              >
                {savingVideo ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : isRecording ? (
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Video className="h-4 w-4 text-rose-500" aria-hidden="true" />
                )}
                {savingVideo
                  ? t('common.saving')
                  : isRecording
                    ? t('live.stopRecording')
                    : t('live.recordVideo')}
              </button>
            </div>

            <button
              type="button"
              disabled={!canCapture || preparingAI || askingAI || isRecording}
              onClick={() => void handleAskAI()}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-lab-teal to-lab-indigo px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preparingAI || askingAI ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              {askingAI
                ? t('live.analyzingSpecimen')
                : preparingAI
                  ? t('live.capturing')
                  : t('live.askAI')}
            </button>

            {captureFeedback && (
              <p className="mt-2 flex items-center justify-center gap-1 text-[11px] font-semibold text-lab-teal">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {captureFeedback}
              </p>
            )}
            {captureError && (
              <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
                {captureError}
              </p>
            )}
          </div>

          {/* Lower Panel Tabs */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-lab-border bg-lab-surface shadow-sm">
            <div className="flex border-b border-lab-border p-1">
              <button
                type="button"
                onClick={() => setLowerTab('ai')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold transition ${
                  lowerTab === 'ai'
                    ? 'bg-teal-50 text-lab-teal'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {t('live.aiDiscoveryTab')}
              </button>
              <button
                type="button"
                onClick={() => setLowerTab('recent')}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold transition ${
                  lowerTab === 'recent'
                    ? 'bg-indigo-50 text-lab-indigo'
                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                <Images className="h-3.5 w-3.5" aria-hidden="true" />
                {t('live.recentMediaTab')}
                <span className="rounded-full bg-slate-200/80 px-1.5 text-[10px] font-bold text-slate-700">
                  {specimens.length}
                </span>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {lowerTab === 'ai' &&
                (activeSpecimen ? (
                  <DiscoveryCard
                    specimen={activeSpecimen}
                    activeQuestStep={activeQuestStep}
                    ageLevel={settings.ageLevel}
                    hasApiKey={hasApiKey}
                    isIdentifying={askingAI}
                    errorMessage={aiError}
                    aiImageBase64={activeAiBase64}
                    aiImageMimeType={activeAiMimeType}
                    guessFirstMode={guessFirstMode}
                    onOpenSettings={onOpenSettings}
                    onSpecimenUpdated={onSpecimenUpdated}
                    onQuestVerified={onQuestVerified}
                    onErrorClear={() => setAiError(null)}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center py-6 text-center">
                    <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-lab-teal">
                      <Sparkles className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">
                      {t('live.readyToExploreTitle')}
                    </h3>
                    <p className="mt-1 max-w-[220px] text-xs leading-relaxed text-slate-500">
                      {t('live.readyToExploreBody')}
                    </p>
                  </div>
                ))}

              {lowerTab === 'recent' && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5">
                    {(
                      [
                        { id: 'all', labelKey: 'common.all' },
                        { id: 'photo', labelKey: 'common.photos' },
                        { id: 'video', labelKey: 'common.videos' }
                      ] as const
                    ).map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setMediaFilter(option.id)}
                        className={`flex-1 rounded-md py-1 text-[11px] font-semibold transition ${
                          mediaFilter === option.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {t(option.labelKey)}
                      </button>
                    ))}
                  </div>

                  {filteredRecentMedia.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      <Film className="mx-auto mb-2 h-6 w-6 text-slate-300" aria-hidden="true" />
                      {mediaFilter === 'photo'
                        ? t('live.noPhotosYet')
                        : mediaFilter === 'video'
                          ? t('live.noVideosYet')
                          : t('live.noCapturesYet')}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {filteredRecentMedia.map((specimen) => {
                        const thumbFile = specimen.thumbnailFileName ?? specimen.fileName;
                        const label = getSpecimenDisplayTitle(specimen, locale, t);
                        return (
                          <button
                            key={specimen.id}
                            type="button"
                            onClick={() => onOpenSpecimenInNotebook(specimen.id)}
                            className="group overflow-hidden rounded-lg border border-lab-border bg-slate-50 text-start transition hover:border-lab-indigo hover:shadow-sm"
                          >
                            <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
                              <img
                                src={mediaUrlFor(thumbFile)}
                                alt={label}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform group-hover:scale-105"
                              />
                              {specimen.type === 'video' && (
                                <span className="absolute bottom-1 end-1 inline-flex items-center gap-0.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                  <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                                  {specimen.durationMs
                                    ? formatDurationMMSS(specimen.durationMs)
                                    : t('common.video')}
                                </span>
                              )}
                              {specimen.aiAnalysis && !specimen.aiAnalysis.revealed && (
                                <span className="absolute start-1 top-1 rounded bg-lab-amber px-1.5 py-0.5 text-[9px] font-bold text-slate-950">
                                  ?
                                </span>
                              )}
                            </div>
                            <p className="truncate px-2 py-1.5 text-[11px] font-semibold text-slate-800">
                              {label}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
