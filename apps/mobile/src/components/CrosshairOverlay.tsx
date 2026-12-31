import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import type { CameraViewportState } from '@max-scope/core';
import { computeCrosshairPosition } from '../screens/live-scope-logic';
import { useI18n } from '../i18n/I18nContext';
import { theme } from '../theme';

export interface CrosshairOverlayProps {
  viewport: CameraViewportState;
  width: number;
  height: number;
}

/**
 * Non-interactive SVG optical crosshair aligned to `viewport` center coordinates.
 */
export function CrosshairOverlay({ viewport, width, height }: CrosshairOverlayProps) {
  const { isRTL, t } = useI18n();
  if (width <= 0 || height <= 0) {
    return null;
  }

  const showReticle = viewport.crosshairVisible || viewport.setCenterMode;
  if (!showReticle) {
    return null;
  }

  const { x, y } = computeCrosshairPosition(viewport, width, height);
  const strokeColor = viewport.setCenterMode ? theme.colors.amber : theme.colors.teal;
  const outerRadius = 26;
  const innerRadius = 6;
  const armOuter = 40;
  const armInner = 11;

  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={width} height={height} style={{ direction: 'ltr' }}>
        {/* Subtle dark halo keeps the reticle legible on bright glass slides */}
        <Circle
          cx={x}
          cy={y}
          r={outerRadius}
          stroke="rgba(15, 23, 42, 0.55)"
          strokeWidth={4}
          fill="none"
        />
        <Line
          x1={x - armOuter}
          y1={y}
          x2={x - armInner}
          y2={y}
          stroke="rgba(15, 23, 42, 0.55)"
          strokeWidth={4}
          strokeLinecap="round"
        />
        <Line
          x1={x + armInner}
          y1={y}
          x2={x + armOuter}
          y2={y}
          stroke="rgba(15, 23, 42, 0.55)"
          strokeWidth={4}
          strokeLinecap="round"
        />
        <Line
          x1={x}
          y1={y - armOuter}
          x2={x}
          y2={y - armInner}
          stroke="rgba(15, 23, 42, 0.55)"
          strokeWidth={4}
          strokeLinecap="round"
        />
        <Line
          x1={x}
          y1={y + armInner}
          x2={x}
          y2={y + armOuter}
          stroke="rgba(15, 23, 42, 0.55)"
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Crisp foreground crosshair */}
        <Circle
          cx={x}
          cy={y}
          r={outerRadius}
          stroke={strokeColor}
          strokeWidth={2}
          strokeDasharray={viewport.setCenterMode ? '6 4' : undefined}
          fill="none"
        />
        <Circle cx={x} cy={y} r={innerRadius} stroke="#FFFFFF" strokeWidth={2} fill="none" />
        <Circle cx={x} cy={y} r={2.2} fill={strokeColor} />
        <Line
          x1={x - armOuter}
          y1={y}
          x2={x - armInner}
          y2={y}
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Line
          x1={x + armInner}
          y1={y}
          x2={x + armOuter}
          y2={y}
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Line
          x1={x}
          y1={y - armOuter}
          x2={x}
          y2={y - armInner}
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinecap="round"
        />
        <Line
          x1={x}
          y1={y + armInner}
          x2={x}
          y2={y + armOuter}
          stroke={strokeColor}
          strokeWidth={2}
          strokeLinecap="round"
        />
      </Svg>

      {viewport.setCenterMode && (
        <View style={[styles.hintWrap, { direction: isRTL ? 'rtl' : 'ltr' }]}>
          <View style={styles.hintPill}>
            <Text style={styles.hintText}>{t('live.setCenterHintMobile')}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hintWrap: {
    position: 'absolute',
    top: theme.spacing.md,
    left: theme.spacing.md,
    right: theme.spacing.md,
    alignItems: 'center'
  },
  hintPill: {
    backgroundColor: theme.colors.amber,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.pill
  },
  hintText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  }
});
