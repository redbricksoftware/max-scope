export interface ViewportCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface ComputeViewportCropParams {
  videoWidth: number;
  videoHeight: number;
  zoom: number;
  panX: number;
  panY: number;
  centerX: number;
  centerY: number;
}

export interface CaptureVideoFrameOptions {
  crop?: ViewportCropRect;
  maxEdge?: number;
  quality?: number;
}

export interface CapturedFrame {
  bytes: Uint8Array;
  base64: string;
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeFinite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Computes a clamped source crop rectangle in video pixel coordinates for the
 * current zoom, pan, and Set Center coordinates.
 */
export function computeViewportCrop(params: ComputeViewportCropParams): ViewportCropRect {
  const { videoWidth, videoHeight, zoom, panX, panY, centerX, centerY } = params;

  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return { sx: 0, sy: 0, sw: 0, sh: 0 };
  }

  const safeZoom = Number.isFinite(zoom) && zoom > 1 ? zoom : 1;
  if (safeZoom <= 1) {
    return { sx: 0, sy: 0, sw: videoWidth, sh: videoHeight };
  }

  const safeCenterX = clamp(sanitizeFinite(centerX, 0.5), 0, 1);
  const safeCenterY = clamp(sanitizeFinite(centerY, 0.5), 0, 1);
  const safePanX = sanitizeFinite(panX, 0);
  const safePanY = sanitizeFinite(panY, 0);

  const sw =
    videoWidth >= 1
      ? Math.min(videoWidth, Math.max(1, Math.round(videoWidth / safeZoom)))
      : videoWidth;
  const sh =
    videoHeight >= 1
      ? Math.min(videoHeight, Math.max(1, Math.round(videoHeight / safeZoom)))
      : videoHeight;

  const rawSx = safeCenterX * videoWidth - sw / 2 - safePanX * videoWidth;
  const rawSy = safeCenterY * videoHeight - sh / 2 - safePanY * videoHeight;

  const maxSx = Math.max(0, videoWidth - sw);
  const maxSy = Math.max(0, videoHeight - sh);

  const sx = clamp(Math.round(rawSx), 0, maxSx);
  const sy = clamp(Math.round(rawSy), 0, maxSy);

  return { sx, sy, sw, sh };
}

/**
 * Proportionally downscales dimensions so the longest edge does not exceed maxEdge.
 * Never upscales smaller images.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdge: number
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }

  if (!Number.isFinite(maxEdge) || maxEdge <= 0) {
    return { width: Math.round(width), height: Math.round(height) };
  }

  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }

  const scale = maxEdge / longestEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function encodeCanvasAsJpeg(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ bytes: Uint8Array; base64: string }> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', quality);
    });
    if (blob) {
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      return { bytes, base64: uint8ArrayToBase64(bytes) };
    }
  }

  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] ?? '';
    return { bytes: base64ToUint8Array(base64), base64 };
  }

  throw new Error('Failed to encode canvas image as JPEG');
}

function clampCropToVideo(
  crop: ViewportCropRect,
  videoWidth: number,
  videoHeight: number
): ViewportCropRect {
  const sw = clamp(Math.round(sanitizeFinite(crop.sw, videoWidth)), 1, videoWidth);
  const sh = clamp(Math.round(sanitizeFinite(crop.sh, videoHeight)), 1, videoHeight);
  const sx = clamp(Math.round(sanitizeFinite(crop.sx, 0)), 0, Math.max(0, videoWidth - sw));
  const sy = clamp(Math.round(sanitizeFinite(crop.sy, 0)), 0, Math.max(0, videoHeight - sh));
  return { sx, sy, sw, sh };
}

/**
 * Captures a frame from an HTMLVideoElement onto an offscreen canvas with optional
 * crop and downscaling, returning JPEG bytes, base64, and final pixel dimensions.
 */
export async function captureVideoFrame(
  video: HTMLVideoElement,
  opts: CaptureVideoFrameOptions = {}
): Promise<CapturedFrame> {
  if (
    !video ||
    !Number.isFinite(video.videoWidth) ||
    !Number.isFinite(video.videoHeight) ||
    video.videoWidth <= 0 ||
    video.videoHeight <= 0
  ) {
    throw new Error('Video stream is not ready for capture');
  }

  const sourceRect = opts.crop
    ? clampCropToVideo(opts.crop, video.videoWidth, video.videoHeight)
    : { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight };

  const targetDims =
    opts.maxEdge !== undefined
      ? computeScaledDimensions(sourceRect.sw, sourceRect.sh, opts.maxEdge)
      : { width: sourceRect.sw, height: sourceRect.sh };

  const canvas = document.createElement('canvas');
  canvas.width = targetDims.width;
  canvas.height = targetDims.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context');
  }

  ctx.drawImage(
    video,
    sourceRect.sx,
    sourceRect.sy,
    sourceRect.sw,
    sourceRect.sh,
    0,
    0,
    targetDims.width,
    targetDims.height
  );

  const quality = clamp(sanitizeFinite(opts.quality ?? 0.92, 0.92), 0.1, 1);
  const { bytes, base64 } = await encodeCanvasAsJpeg(canvas, quality);

  return {
    bytes,
    base64,
    width: targetDims.width,
    height: targetDims.height
  };
}

/**
 * Captures a compact JPEG poster thumbnail from an active video element.
 */
export async function captureVideoThumbnail(
  video: HTMLVideoElement,
  maxEdge = 480,
  quality = 0.85
): Promise<CapturedFrame> {
  return captureVideoFrame(video, { maxEdge, quality });
}
