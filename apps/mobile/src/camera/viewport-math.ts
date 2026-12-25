import type { CameraViewportState } from '@max-scope/core';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;

const DEFAULT_VIEWPORT: Readonly<CameraViewportState> = Object.freeze({
  zoom: MIN_ZOOM,
  panX: 0,
  panY: 0,
  centerX: 0.5,
  centerY: 0.5,
  crosshairVisible: true,
  setCenterMode: false
});

export interface NormalizedViewportView {
  zoom: number;
  u0: number;
  v0: number;
  viewW: number;
  viewH: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clampPanForViewport(
  zoom: number,
  centerX: number,
  centerY: number,
  panX: number,
  panY: number
): { panX: number; panY: number } {
  if (zoom <= MIN_ZOOM) {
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
 * Returns a fresh default viewport state (1x zoom, centered crosshair).
 */
export function resetViewport(): CameraViewportState {
  return { ...DEFAULT_VIEWPORT };
}

/**
 * Clamps zoom to [1, 8], center coordinates to [0, 1], and pan offsets to the
 * scaled visible bounds so the camera frame never shows out-of-bounds edges.
 */
export function clampViewport(viewport: CameraViewportState): CameraViewportState {
  const zoom = clamp(finiteOr(viewport.zoom, MIN_ZOOM), MIN_ZOOM, MAX_ZOOM);
  const centerX = clamp(finiteOr(viewport.centerX, 0.5), 0, 1);
  const centerY = clamp(finiteOr(viewport.centerY, 0.5), 0, 1);
  const rawPanX = finiteOr(viewport.panX, 0);
  const rawPanY = finiteOr(viewport.panY, 0);
  const { panX, panY } = clampPanForViewport(zoom, centerX, centerY, rawPanX, rawPanY);

  return {
    zoom,
    panX,
    panY,
    centerX,
    centerY,
    crosshairVisible: Boolean(viewport.crosshairVisible),
    setCenterMode: Boolean(viewport.setCenterMode)
  };
}

/**
 * Computes the normalized visible crop origin (u0, v0) and size (viewW, viewH)
 * matching the desktop viewport projection formula.
 */
export function computeNormalizedView(viewport: CameraViewportState): NormalizedViewportView {
  const clamped = clampViewport(viewport);
  if (clamped.zoom <= MIN_ZOOM) {
    return { zoom: MIN_ZOOM, u0: 0, v0: 0, viewW: 1, viewH: 1 };
  }
  const viewW = 1 / clamped.zoom;
  const viewH = 1 / clamped.zoom;
  const rawU0 = clamped.centerX - viewW / 2 - clamped.panX;
  const rawV0 = clamped.centerY - viewH / 2 - clamped.panY;
  return {
    zoom: clamped.zoom,
    u0: clamp(rawU0, 0, 1 - viewW),
    v0: clamp(rawV0, 0, 1 - viewH),
    viewW,
    viewH
  };
}

/**
 * Multiplies viewport zoom by `scale` while keeping the normalized focal point
 * `(focalX, focalY)` (default center `0.5, 0.5`) anchored under the pinch gesture.
 */
export function applyPinchZoom(
  viewport: CameraViewportState,
  scale: number,
  focalX = 0.5,
  focalY = 0.5
): CameraViewportState {
  const current = clampViewport(viewport);
  if (!Number.isFinite(scale) || scale <= 0) {
    return current;
  }

  const nextZoom = clamp(current.zoom * scale, MIN_ZOOM, MAX_ZOOM);
  if (nextZoom <= MIN_ZOOM) {
    return clampViewport({ ...current, zoom: MIN_ZOOM, panX: 0, panY: 0 });
  }

  const fx = clamp(finiteOr(focalX, 0.5), 0, 1);
  const fy = clamp(finiteOr(focalY, 0.5), 0, 1);
  const before = computeNormalizedView(current);
  const anchorX = before.u0 + fx / before.zoom;
  const anchorY = before.v0 + fy / before.zoom;
  const nextU0 = anchorX - fx / nextZoom;
  const nextV0 = anchorY - fy / nextZoom;

  return clampViewport({
    ...current,
    zoom: nextZoom,
    panX: current.centerX - 1 / (2 * nextZoom) - nextU0,
    panY: current.centerY - 1 / (2 * nextZoom) - nextV0
  });
}

/**
 * Applies a drag delta in screen pixels (or normalized viewport fractions when
 * `viewportWidth` and `viewportHeight` default to `1`) and clamps to scaled bounds.
 */
export function applyPanDelta(
  viewport: CameraViewportState,
  deltaX: number,
  deltaY: number,
  viewportWidth = 1,
  viewportHeight = 1
): CameraViewportState {
  const current = clampViewport(viewport);
  if (
    current.zoom <= MIN_ZOOM ||
    !Number.isFinite(deltaX) ||
    !Number.isFinite(deltaY) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return current;
  }

  return clampViewport({
    ...current,
    panX: current.panX + deltaX / (viewportWidth * current.zoom),
    panY: current.panY + deltaY / (viewportHeight * current.zoom)
  });
}

/**
 * Sets the normalized optical crosshair center `[0, 1]`, resets pan offsets,
 * and exits set-center tap mode while keeping the visible crop in bounds.
 */
export function setNormalizedCenter(
  viewport: CameraViewportState,
  centerX: number,
  centerY: number
): CameraViewportState {
  const current = clampViewport(viewport);
  return clampViewport({
    ...current,
    centerX: Number.isFinite(centerX) ? centerX : current.centerX,
    centerY: Number.isFinite(centerY) ? centerY : current.centerY,
    panX: 0,
    panY: 0,
    setCenterMode: false
  });
}
