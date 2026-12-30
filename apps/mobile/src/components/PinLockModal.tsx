import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertTriangle, Delete, Lock, Unlock, X } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nContext';
import {
  formatSettingsError,
  sanitizePinInput,
  validatePinEntry
} from '../screens/settings-logic';
import { theme } from '../theme';

export interface PinLockModalProps {
  visible: boolean;
  notice?: string | null;
  onUnlock: (pin: string) => Promise<boolean>;
  onResetPinAndClearKeys: () => Promise<void>;
  onClose?: () => void;
}

const KEYPAD_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['clear', '0', 'back']
];

/**
 * Full-screen touch-friendly 4-digit keypad modal protecting Parent/Teacher
 * Settings, API keys, and workspace tools, with a Forgot-PIN destructive reset flow.
 */
export function PinLockModal({
  visible,
  notice,
  onUnlock,
  onResetPinAndClearKeys,
  onClose
}: PinLockModalProps) {
  const { locale, isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (!visible) {
      setPinEntry('');
      setPinError(null);
      setVerifying(false);
      setShowResetConfirm(false);
      setResetting(false);
    }
  }, [visible]);

  const handleDigitPress = (digit: string) => {
    if (verifying || resetting) {
      return;
    }
    setPinError(null);
    setPinEntry((prev) => sanitizePinInput(`${prev}${digit}`));
  };

  const handleBackspace = () => {
    if (verifying || resetting) {
      return;
    }
    setPinError(null);
    setPinEntry((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    if (verifying || resetting) {
      return;
    }
    setPinError(null);
    setPinEntry('');
  };

  const handleUnlockPress = async () => {
    if (verifying || resetting) {
      return;
    }
    const validation = validatePinEntry(pinEntry, locale);
    if (!validation.valid) {
      setPinError(validation.error ?? t('settings.pinDigitError'));
      return;
    }
    setPinError(null);
    setVerifying(true);
    try {
      const ok = await onUnlock(pinEntry);
      if (!ok) {
        setPinError(t('settings.pinIncorrect'));
        setPinEntry('');
        return;
      }
      setPinEntry('');
      setShowResetConfirm(false);
    } catch (err) {
      setPinError(formatSettingsError(err, t('settings.pinVerifyError')));
      setPinEntry('');
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmReset = async () => {
    if (resetting || verifying) {
      return;
    }
    setPinError(null);
    setResetting(true);
    try {
      await onResetPinAndClearKeys();
      setPinEntry('');
      setShowResetConfirm(false);
    } catch (err) {
      setPinError(formatSettingsError(err, t('settings.resetPinError')));
    } finally {
      setResetting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!resetting) {
          onClose?.();
        }
      }}
    >
      <View
        style={[
          styles.safeArea,
          {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            direction: isRTL ? 'rtl' : 'ltr'
          }
        ]}
      >
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIcon}>
              <Lock size={20} color="#B45309" />
            </View>
            <View>
              <Text style={styles.headerTitle}>{t('settings.pinLockHeading')}</Text>
              <Text style={styles.headerSubtitle}>{t('pin.unlockSubtitle')}</Text>
            </View>
          </View>
          {onClose ? (
            <TouchableOpacity
              style={[styles.closeButton, resetting && { opacity: 0.4 }]}
              disabled={resetting}
              onPress={() => {
                if (!resetting) {
                  onClose();
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={t('settings.closeAria')}
            >
              <X size={22} color={theme.colors.slate} />
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {notice ? (
            <View style={styles.noticeBanner}>
              <Text style={styles.noticeText}>{notice}</Text>
            </View>
          ) : null}

          <View style={styles.iconCircle}>
            <Lock size={30} color="#B45309" />
          </View>
          <Text style={styles.title}>{t('pin.enterTitle')}</Text>
          <Text style={styles.subtitle}>{t('settings.pinLockDescription')}</Text>

          {/* Masked PIN Indicators */}
          <View
            style={styles.dotsRow}
            accessibilityLabel={`${pinEntry.length} of 4 digits entered`}
          >
            {[0, 1, 2, 3].map((index) => {
              const filled = index < pinEntry.length;
              return <View key={index} style={[styles.dot, filled && styles.dotFilled]} />;
            })}
          </View>

          {pinError ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Text style={styles.errorText}>{pinError}</Text>
            </View>
          ) : null}

          {/* 4-Digit Touch Keypad */}
          <View style={styles.keypad}>
            {KEYPAD_ROWS.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.keypadRow}>
                {row.map((key) => {
                  if (key === 'clear') {
                    return (
                      <TouchableOpacity
                        key={key}
                        style={styles.keypadActionKey}
                        onPress={handleClear}
                        disabled={verifying || resetting}
                        accessibilityRole="button"
                        accessibilityLabel={t('pin.clearAria')}
                      >
                        <Text style={styles.keypadActionText}>{t('common.clear')}</Text>
                      </TouchableOpacity>
                    );
                  }
                  if (key === 'back') {
                    return (
                      <TouchableOpacity
                        key={key}
                        style={styles.keypadActionKey}
                        onPress={handleBackspace}
                        disabled={verifying || resetting}
                        accessibilityRole="button"
                        accessibilityLabel={t('pin.backspaceAria')}
                      >
                        <Delete size={22} color={theme.colors.slate} />
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity
                      key={key}
                      style={styles.keypadDigitKey}
                      onPress={() => handleDigitPress(key)}
                      disabled={verifying || resetting}
                      accessibilityRole="button"
                      accessibilityLabel={`Digit ${key}`}
                    >
                      <Text style={styles.keypadDigitText}>{key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={[
              styles.unlockButton,
              (verifying || resetting || pinEntry.length !== 4) && styles.disabledButton
            ]}
            disabled={verifying || resetting}
            onPress={() => void handleUnlockPress()}
            accessibilityRole="button"
            accessibilityLabel={t('settings.pinUnlock')}
          >
            {verifying ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Unlock size={18} color="#FFFFFF" />
            )}
            <Text style={styles.unlockButtonText}>
              {verifying ? t('settings.pinChecking') : t('settings.pinUnlock')}
            </Text>
          </TouchableOpacity>

          {/* Forgot PIN Reset Flow */}
          <View style={styles.forgotSection}>
            <Text style={styles.forgotLabel}>{t('settings.forgotPin')}</Text>
            {!showResetConfirm ? (
              <TouchableOpacity
                style={styles.forgotLinkButton}
                onPress={() => setShowResetConfirm(true)}
                accessibilityRole="button"
              >
                <Text style={styles.forgotLinkText}>{t('settings.resetPinButton')}</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.resetWarningCard}>
                <View style={styles.resetWarningHeader}>
                  <AlertTriangle size={18} color={theme.colors.danger} />
                  <View style={styles.resetWarningCopy}>
                    <Text style={styles.resetWarningTitle}>
                      {t('settings.resetPinWarningTitle')}
                    </Text>
                    <Text style={styles.resetWarningBody}>
                      {t('settings.resetPinWarningBody')}
                    </Text>
                  </View>
                </View>

                <View style={styles.resetButtonsRow}>
                  <TouchableOpacity
                    style={styles.resetCancelButton}
                    onPress={() => setShowResetConfirm(false)}
                    disabled={resetting}
                    accessibilityRole="button"
                  >
                    <Text style={styles.resetCancelText}>{t('common.cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.resetConfirmButton, resetting && styles.disabledButton]}
                    onPress={() => void handleConfirmReset()}
                    disabled={resetting}
                    accessibilityRole="button"
                  >
                    {resetting ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : null}
                    <Text style={styles.resetConfirmText}>
                      {resetting ? t('settings.resetting') : t('settings.resetPinConfirm')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1
  },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.colors.slate
  },
  headerSubtitle: {
    fontSize: 12,
    color: theme.colors.textMuted
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.md,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scrollContent: {
    padding: theme.spacing.lg,
    alignItems: 'center',
    gap: 14
  },
  noticeBanner: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: theme.colors.indigoLight,
    borderColor: '#C7D2FE',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  noticeText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.indigo,
    textAlign: 'center'
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: theme.colors.amberLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: theme.colors.slate
  },
  subtitle: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 20
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    marginVertical: 6
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface
  },
  dotFilled: {
    borderColor: theme.colors.teal,
    backgroundColor: theme.colors.teal
  },
  errorBanner: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: theme.colors.dangerLight,
    borderRadius: theme.radii.md,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.danger,
    textAlign: 'center'
  },
  keypad: {
    width: '100%',
    maxWidth: 300,
    gap: 12,
    marginTop: 6
  },
  keypadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12
  },
  keypadDigitKey: {
    flex: 1,
    height: 60,
    borderRadius: theme.radii.lg,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  keypadDigitText: {
    fontSize: 24,
    fontWeight: '700',
    color: theme.colors.slate
  },
  keypadActionKey: {
    flex: 1,
    height: 60,
    borderRadius: theme.radii.lg,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  keypadActionText: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.colors.textSecondary
  },
  unlockButton: {
    width: '100%',
    maxWidth: 300,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.colors.teal,
    borderRadius: theme.radii.md,
    minHeight: 48,
    paddingHorizontal: theme.spacing.md,
    marginTop: 6
  },
  unlockButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  disabledButton: {
    opacity: 0.6
  },
  forgotSection: {
    width: '100%',
    maxWidth: 360,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing.md,
    marginTop: theme.spacing.sm,
    alignItems: 'center',
    gap: 10
  },
  forgotLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: theme.colors.textMuted
  },
  forgotLinkButton: {
    paddingVertical: 8,
    paddingHorizontal: 12
  },
  forgotLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.danger
  },
  resetWarningCard: {
    width: '100%',
    backgroundColor: theme.colors.dangerLight,
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: 12
  },
  resetWarningHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10
  },
  resetWarningCopy: {
    flex: 1,
    gap: 4
  },
  resetWarningTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#991B1B'
  },
  resetWarningBody: {
    fontSize: 12,
    color: '#7F1D1D',
    lineHeight: 17
  },
  resetButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8
  },
  resetCancelButton: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  resetCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary
  },
  resetConfirmButton: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6
  },
  resetConfirmText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF'
  }
});
