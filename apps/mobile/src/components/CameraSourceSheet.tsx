import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, Check, Images, Info, RefreshCw, Usb, X } from 'lucide-react-native';
import type { TranslationKey } from '@max-scope/core';
import type {
  CameraSourceState,
  PlatformInfo,
  UsbMicroscopeDevice
} from '../camera/source-manager';
import { useI18n } from '../i18n/I18nContext';
import { shouldShowIphoneUsbNotice } from '../screens/live-scope-logic';
import { theme } from '../theme';

export interface CameraSourceSheetProps {
  visible: boolean;
  sourceState: CameraSourceState;
  platform: PlatformInfo;
  onClose: () => void;
  onSelectSource: (source: UsbMicroscopeDevice) => void;
  onRefresh: () => void;
}

function sourceSubtitleKey(device: UsbMicroscopeDevice): TranslationKey {
  switch (device.source) {
    case 'builtin-back':
      return 'live.sourceBackCamera';
    case 'builtin-front':
      return 'live.sourceFrontCamera';
    case 'usb-uvc':
      return device.hasPermission === false
        ? 'live.sourceUsbPermission'
        : 'live.sourceUsbExternal';
    case 'photo-import':
      return 'live.sourcePhotoImport';
  }
}

function renderSourceIcon(device: UsbMicroscopeDevice, active: boolean) {
  const color = active ? theme.colors.tealDark : theme.colors.textSecondary;
  if (device.source === 'usb-uvc') {
    return <Usb size={22} color={color} />;
  }
  if (device.source === 'photo-import') {
    return <Images size={22} color={color} />;
  }
  return <Camera size={22} color={color} />;
}

/**
 * Bottom sheet for picking between built-in cameras, USB UVC microscopes, and photo import.
 */
export function CameraSourceSheet({
  visible,
  sourceState,
  platform,
  onClose,
  onSelectSource,
  onRefresh
}: CameraSourceSheetProps) {
  const { isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const [tappedUsb, setTappedUsb] = useState(false);

  const showIphoneNotice = shouldShowIphoneUsbNotice(platform, {
    isViewingSources: visible,
    tappedUsb
  });
  const bannerMessage = showIphoneNotice
    ? sourceState.guidanceMessage || t('live.usbIphoneGuidance')
    : sourceState.guidanceMessage;
  const hasUsbDevice = sourceState.sources.some((device) => device.source === 'usb-uvc');

  const handleClose = () => {
    setTappedUsb(false);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.backdropDismiss}
          onPress={handleClose}
          accessibilityLabel={t('live.closeSourcePicker')}
        />
        <View
          style={[
            styles.sheet,
            {
              paddingBottom: Math.max(insets.bottom, theme.spacing.md),
              direction: isRTL ? 'rtl' : 'ltr'
            }
          ]}
        >
          <View style={styles.handle} />

          <View style={styles.header}>
            <Text style={styles.title}>{t('live.cameraSource')}</Text>
            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.iconButton}
                onPress={onRefresh}
                accessibilityRole="button"
                accessibilityLabel={t('live.refreshSources')}
              >
                <RefreshCw size={20} color={theme.colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconButton}
                onPress={handleClose}
                accessibilityRole="button"
                accessibilityLabel={t('common.close')}
              >
                <X size={22} color={theme.colors.slate} />
              </TouchableOpacity>
            </View>
          </View>

          {bannerMessage ? (
            <View
              style={styles.guidanceBanner}
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
            >
              <Info size={20} color={theme.colors.amber} style={styles.bannerIcon} />
              <Text style={styles.guidanceText}>{bannerMessage}</Text>
            </View>
          ) : null}

          <ScrollView contentContainerStyle={styles.listContent}>
            {sourceState.sources.map((device) => {
              const isSelected = sourceState.activeSource?.id === device.id;
              return (
                <TouchableOpacity
                  key={device.id}
                  style={[styles.sourceRow, isSelected && styles.sourceRowSelected]}
                  onPress={() => {
                    onSelectSource(device);
                    handleClose();
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                >
                  <View style={[styles.sourceIconWrap, isSelected && styles.sourceIconWrapSelected]}>
                    {renderSourceIcon(device, isSelected)}
                  </View>
                  <View style={styles.sourceTextWrap}>
                    <Text style={[styles.sourceName, isSelected && styles.sourceNameSelected]}>
                      {device.name}
                    </Text>
                    <Text style={styles.sourceSubtitle}>{t(sourceSubtitleKey(device))}</Text>
                  </View>
                  {isSelected ? <Check size={22} color={theme.colors.teal} /> : null}
                </TouchableOpacity>
              );
            })}

            {platform.platform === 'ios' && !platform.isTablet && !hasUsbDevice ? (
              <TouchableOpacity
                style={styles.usbInfoRow}
                onPress={() => setTappedUsb(true)}
                accessibilityRole="button"
                accessibilityLabel="Learn about USB microscopes on iPhone"
              >
                <View style={styles.usbInfoIcon}>
                  <Usb size={20} color={theme.colors.textMuted} />
                </View>
                <View style={styles.sourceTextWrap}>
                  <Text style={styles.usbInfoTitle}>{t('live.usbIphoneNotSupported')}</Text>
                  <Text style={styles.sourceSubtitle}>{t('live.usbIphoneLearnMore')}</Text>
                </View>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'flex-end'
  },
  backdropDismiss: {
    flex: 1
  },
  sheet: {
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radii.xl,
    borderTopRightRadius: theme.radii.xl,
    paddingHorizontal: theme.spacing.md,
    paddingTop: theme.spacing.sm,
    paddingBottom: theme.spacing.xl,
    maxHeight: '78%'
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.border,
    marginBottom: theme.spacing.sm
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing.sm
  },
  title: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs
  },
  iconButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceMuted
  },
  guidanceBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.amberLight,
    borderColor: theme.colors.amber,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md
  },
  bannerIcon: {
    marginTop: 2
  },
  guidanceText: {
    ...theme.typography.caption,
    color: theme.colors.slate,
    flex: 1,
    lineHeight: 20
  },
  listContent: {
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.sm
  },
  sourceRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background
  },
  sourceRowSelected: {
    borderColor: theme.colors.teal,
    backgroundColor: theme.colors.tealLight
  },
  sourceIconWrap: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  sourceIconWrapSelected: {
    backgroundColor: theme.colors.surface
  },
  sourceTextWrap: {
    flex: 1,
    minWidth: 0
  },
  sourceName: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  sourceNameSelected: {
    color: theme.colors.tealDark
  },
  sourceSubtitle: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: 2
  },
  usbInfoRow: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted
  },
  usbInfoIcon: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  usbInfoTitle: {
    ...theme.typography.body,
    fontWeight: '600',
    color: theme.colors.textSecondary
  }
});
