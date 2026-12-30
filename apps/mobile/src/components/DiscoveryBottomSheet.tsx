import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getSpecimenDisplayTitle,
  type AIConfidence,
  type ActiveQuestStepRef,
  type AgeLevel,
  type Specimen,
  type TranslationKey
} from '@max-scope/core';
import { useI18n } from '../i18n/I18nContext';
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Eye,
  HelpCircle,
  Lightbulb,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  WifiOff,
  X
} from 'lucide-react-native';
import { isSpecimenSpoilerLocked } from '../screens/live-scope-logic';
import { theme } from '../theme';

export interface QuestCheckResult {
  matches: boolean;
  feedback: string;
}

export interface DiscoveryBottomSheetProps {
  visible: boolean;
  specimen: Specimen | null;
  previewUri?: string | null;
  activeQuestStep: ActiveQuestStepRef | null;
  ageLevel: AgeLevel;
  hasApiKey: boolean;
  isIdentifying: boolean;
  isCheckingQuest?: boolean;
  isSendingChat?: boolean;
  errorMessage?: string | null;
  questFeedback?: QuestCheckResult | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onIdentify: (options: { userGuess?: string; revealImmediately: boolean }) => void;
  onRevealAnswer: () => void;
  onCheckQuestStep: () => void;
  onSendChatQuestion: (question: string) => Promise<boolean> | boolean;
  onOpenInNotebook?: (specimenId: string) => void;
  onClearError?: () => void;
}

const CONFIDENCE_META: Record<
  AIConfidence,
  { labelKey: TranslationKey; bg: string; text: string; border: string }
> = {
  high: {
    labelKey: 'discovery.confidenceHigh',
    bg: theme.colors.successLight,
    text: theme.colors.success,
    border: '#BBF7D0'
  },
  medium: {
    labelKey: 'discovery.confidenceMedium',
    bg: theme.colors.amberLight,
    text: '#92400E',
    border: '#FDE68A'
  },
  low: {
    labelKey: 'discovery.confidenceLow',
    bg: theme.colors.dangerLight,
    text: theme.colors.danger,
    border: '#FECACA'
  }
};

/**
 * Instant capture & AI Discovery bottom sheet with strict Guess-First spoiler guarding.
 */
export function DiscoveryBottomSheet({
  visible,
  specimen,
  previewUri,
  activeQuestStep,
  ageLevel,
  hasApiKey,
  isIdentifying,
  isCheckingQuest = false,
  isSendingChat = false,
  errorMessage = null,
  questFeedback = null,
  onClose,
  onOpenSettings,
  onIdentify,
  onRevealAnswer,
  onCheckQuestStep,
  onSendChatQuestion,
  onOpenInNotebook,
  onClearError
}: DiscoveryBottomSheetProps) {
  const { locale, isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const [guessInput, setGuessInput] = useState('');
  const [showGuessForm, setShowGuessForm] = useState(false);
  const [chatInput, setChatInput] = useState('');

  useEffect(() => {
    setGuessInput('');
    setShowGuessForm(false);
    setChatInput('');
  }, [specimen?.id]);

  if (!specimen) {
    return null;
  }

  const analysis = specimen.aiAnalysis;
  const spoilerLocked = isSpecimenSpoilerLocked(specimen);
  const headerTitle = getSpecimenDisplayTitle(specimen, locale);
  const confidenceMeta = analysis
    ? (CONFIDENCE_META[analysis.confidence] ?? CONFIDENCE_META.medium)
    : CONFIDENCE_META.medium;

  const handleGuessSubmit = () => {
    const trimmed = guessInput.trim();
    if (!trimmed || isIdentifying) {
      return;
    }
    onClearError?.();
    onIdentify({ userGuess: trimmed, revealImmediately: false });
    setGuessInput('');
  };

  const handleDirectIdentify = () => {
    if (isIdentifying) {
      return;
    }
    onClearError?.();
    onIdentify({ revealImmediately: true });
  };

  const handleChatSubmit = async () => {
    const trimmed = chatInput.trim();
    if (!trimmed || !hasApiKey || isSendingChat) {
      return;
    }
    onClearError?.();
    const sent = await onSendChatQuestion(trimmed);
    if (sent) {
      setChatInput('');
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={styles.backdropDismiss}
          onPress={onClose}
          accessibilityLabel={t('discovery.closeSheet')}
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
            <View style={styles.headerTitleWrap}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {headerTitle}
              </Text>
              <Text style={styles.headerSubtitle}>{t('discovery.sheetTitle')}</Text>
            </View>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t('discovery.closeSheet')}
            >
              <X size={22} color={theme.colors.slate} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {previewUri && specimen.type === 'photo' ? (
              <Image
                source={{ uri: previewUri }}
                style={styles.previewImage}
                resizeMode="cover"
                accessibilityLabel="Captured specimen preview"
              />
            ) : null}

            {errorMessage ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <AlertCircle size={18} color={theme.colors.danger} />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {specimen.type === 'video' && !analysis ? (
              <View style={styles.infoCard}>
                <Text style={styles.cardHeading}>{t('live.videoSaved')}</Text>
                <Text style={styles.cardBody}>{t('discovery.videoNotSupported')}</Text>
              </View>
            ) : isIdentifying ? (
              <View style={styles.loadingCard}>
                <ActivityIndicator size="large" color={theme.colors.teal} />
                <Text style={styles.loadingTitle}>{t('discovery.identifyingTitle')}</Text>
                <Text style={styles.loadingBody}>{t('discovery.identifyingBody')}</Text>
              </View>
            ) : !analysis ? (
              !hasApiKey ? (
                <View style={styles.offlineCard}>
                  <View style={styles.roundIcon}>
                    <WifiOff size={24} color={theme.colors.textSecondary} />
                  </View>
                  <Text style={styles.cardHeading}>{t('discovery.offlineTitle')}</Text>
                  <Text style={styles.cardBodyCenter}>{t('discovery.offlineBody')}</Text>
                  <TouchableOpacity
                    style={styles.indigoButton}
                    onPress={onOpenSettings}
                    accessibilityRole="button"
                  >
                    <Settings size={18} color="#FFFFFF" />
                    <Text style={styles.primaryButtonText}>{t('discovery.openSettings')}</Text>
                  </TouchableOpacity>
                </View>
              ) : showGuessForm ? (
                <View style={styles.guessCard}>
                  <View style={styles.inlineRow}>
                    <HelpCircle size={20} color="#92400E" />
                    <Text style={styles.guessTitle}>{t('discovery.guessHeading')}</Text>
                  </View>
                  <Text style={styles.guessSubtitle}>{t('discovery.guessBody')}</Text>
                  <TextInput
                    style={styles.textInput}
                    value={guessInput}
                    onChangeText={setGuessInput}
                    placeholder={t('discovery.guessPlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                    maxLength={200}
                    editable={!isIdentifying}
                    returnKeyType="send"
                    onSubmitEditing={handleGuessSubmit}
                  />
                  <View style={styles.buttonRow}>
                    <TouchableOpacity
                      style={[
                        styles.tealButton,
                        styles.flexButton,
                        (!guessInput.trim() || isIdentifying) && styles.disabledButton
                      ]}
                      disabled={!guessInput.trim() || isIdentifying}
                      onPress={handleGuessSubmit}
                      accessibilityRole="button"
                    >
                      <Sparkles size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>{t('discovery.submitGuess')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.secondaryButton}
                      disabled={isIdentifying}
                      onPress={handleDirectIdentify}
                      accessibilityRole="button"
                    >
                      <Text style={styles.secondaryButtonText}>
                        {t('discovery.skipAndIdentify')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.readyCard}>
                  <View style={styles.roundIconTeal}>
                    <Sparkles size={24} color={theme.colors.tealDark} />
                  </View>
                  <Text style={styles.cardHeading}>{t('discovery.readyTitle')}</Text>
                  <Text style={styles.cardBodyCenter}>
                    {t('discovery.readyBody', { ageLevel })}
                  </Text>
                  <TouchableOpacity
                    style={[styles.tealButton, styles.fullWidthButton]}
                    disabled={isIdentifying}
                    onPress={handleDirectIdentify}
                    accessibilityRole="button"
                  >
                    <Sparkles size={18} color="#FFFFFF" />
                    <Text style={styles.primaryButtonText}>
                      {t('discovery.identifySpecimen')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.linkButton}
                    onPress={() => setShowGuessForm(true)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.linkButtonText}>{t('discovery.wantToGuessFirst')}</Text>
                  </TouchableOpacity>
                </View>
              )
            ) : spoilerLocked ? (
              // CRITICAL: While revealed === false, NEVER render title, identification, summary, coolFacts, or lookCloser.
              <View style={styles.mysteryCard}>
                <View style={styles.mysteryHeader}>
                  <View style={styles.mysteryBadge}>
                    <Sparkles size={14} color="#92400E" />
                    <Text style={styles.mysteryBadgeText}>{t('specimen.mystery')}</Text>
                  </View>
                  <Text style={styles.mysteryStatus}>
                    {analysis.guessCorrect
                      ? t('discovery.guessCorrectBadge')
                      : t('discovery.guessKeepExploring')}
                  </Text>
                </View>

                {analysis.userGuess ? (
                  <View style={styles.guessQuoteBox}>
                    <Text style={styles.guessQuoteText}>
                      {t('discovery.yourGuess')}{' '}
                      <Text style={styles.guessQuoteBold}>&ldquo;{analysis.userGuess}&rdquo;</Text>
                    </Text>
                  </View>
                ) : null}

                {analysis.guessFeedback ? (
                  <Text style={styles.mysteryFeedback}>{analysis.guessFeedback}</Text>
                ) : null}

                <TouchableOpacity
                  style={[styles.indigoButton, styles.fullWidthButton]}
                  onPress={onRevealAnswer}
                  accessibilityRole="button"
                >
                  <Eye size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>{t('discovery.revealAnswer')}</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.analysisContainer}>
                <View style={styles.analysisHeader}>
                  <View style={styles.analysisTitleWrap}>
                    <Text style={styles.analysisTitle}>{analysis.title}</Text>
                    {analysis.identification ? (
                      <Text style={styles.analysisIdentification}>{analysis.identification}</Text>
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.confidencePill,
                      {
                        backgroundColor: confidenceMeta.bg,
                        borderColor: confidenceMeta.border
                      }
                    ]}
                  >
                    <Text style={[styles.confidenceText, { color: confidenceMeta.text }]}>
                      {t(confidenceMeta.labelKey)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.summaryText}>{analysis.summary}</Text>

                {analysis.coolFacts.length > 0 ? (
                  <View style={styles.subCard}>
                    <View style={styles.inlineRow}>
                      <Lightbulb size={18} color={theme.colors.amber} />
                      <Text style={styles.subCardTitle}>{t('discovery.coolFacts')}</Text>
                    </View>
                    {analysis.coolFacts.map((fact, index) => (
                      <Text key={`${index}-${fact.slice(0, 12)}`} style={styles.bulletText}>
                        • {fact}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {analysis.lookCloser.length > 0 ? (
                  <View style={styles.subCard}>
                    <View style={styles.inlineRow}>
                      <Search size={18} color={theme.colors.teal} />
                      <Text style={styles.subCardTitle}>{t('discovery.lookCloser')}</Text>
                    </View>
                    {analysis.lookCloser.map((tip, index) => (
                      <Text key={`${index}-${tip.slice(0, 12)}`} style={styles.bulletText}>
                        • {tip}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {hasApiKey ? (
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    disabled={isIdentifying}
                    onPress={handleDirectIdentify}
                    accessibilityRole="button"
                  >
                    <RefreshCw size={16} color={theme.colors.slate} />
                    <Text style={styles.secondaryButtonText}>
                      {t('discovery.reExplainFor', { ageLevel })}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {hasApiKey ? (
                  <View style={styles.chatSection}>
                    <View style={styles.inlineRow}>
                      <MessageCircle size={18} color={theme.colors.indigo} />
                      <Text style={styles.subCardTitle}>{t('discovery.followUpChat')}</Text>
                    </View>

                    {specimen.chatHistory.map((msg) => (
                      <View
                        key={msg.id}
                        style={[
                          styles.chatBubble,
                          msg.role === 'user' ? styles.chatUser : styles.chatAssistant
                        ]}
                      >
                        <Text
                          style={[
                            styles.chatText,
                            msg.role === 'user' && styles.chatUserText
                          ]}
                        >
                          {msg.content}
                        </Text>
                      </View>
                    ))}

                    <View style={styles.chatInputRow}>
                      <TextInput
                        style={[styles.textInput, styles.chatInput]}
                        value={chatInput}
                        onChangeText={setChatInput}
                        placeholder={t('discovery.chatPlaceholder')}
                        placeholderTextColor={theme.colors.textMuted}
                        maxLength={500}
                        editable={!isSendingChat}
                        returnKeyType="send"
                        onSubmitEditing={() => void handleChatSubmit()}
                      />
                      <TouchableOpacity
                        style={[
                          styles.sendButton,
                          (!chatInput.trim() || isSendingChat) && styles.disabledButton
                        ]}
                        disabled={!chatInput.trim() || isSendingChat}
                        onPress={() => void handleChatSubmit()}
                        accessibilityRole="button"
                        accessibilityLabel={t('common.send')}
                      >
                        {isSendingChat ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Send size={18} color="#FFFFFF" />
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : null}
              </View>
            )}

            {activeQuestStep && specimen.type === 'photo' && hasApiKey && !spoilerLocked ? (
              <View style={styles.questCard}>
                <View style={styles.inlineRow}>
                  <Compass size={18} color={theme.colors.indigo} />
                  <Text style={styles.questCardTitle}>
                    {t('discovery.activeQuestHeader', { questTitle: activeQuestStep.questTitle })}
                  </Text>
                </View>
                <Text style={styles.questPrompt}>{activeQuestStep.stepPrompt}</Text>
                <TouchableOpacity
                  style={[styles.indigoButton, isCheckingQuest && styles.disabledButton]}
                  disabled={isCheckingQuest}
                  onPress={onCheckQuestStep}
                  accessibilityRole="button"
                >
                  {isCheckingQuest ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <CheckCircle2 size={18} color="#FFFFFF" />
                  )}
                  <Text style={styles.primaryButtonText}>{t('discovery.checkQuestStep')}</Text>
                </TouchableOpacity>
                {questFeedback ? (
                  <View
                    style={[
                      styles.questFeedbackBox,
                      questFeedback.matches ? styles.questMatch : styles.questMiss
                    ]}
                  >
                    <Text style={styles.questFeedbackText}>{questFeedback.feedback}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {onOpenInNotebook ? (
              <TouchableOpacity
                style={styles.notebookButton}
                onPress={() => {
                  onClose();
                  onOpenInNotebook(specimen.id);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.notebookButtonText}>{t('discovery.openInNotebook')}</Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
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
    paddingBottom: theme.spacing.lg,
    maxHeight: '88%'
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
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0
  },
  headerTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  headerSubtitle: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center'
  },
  scroll: {
    flexGrow: 0
  },
  scrollContent: {
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.lg
  },
  previewImage: {
    width: '100%',
    height: 180,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.slate
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.dangerLight,
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md
  },
  errorText: {
    ...theme.typography.caption,
    color: theme.colors.danger,
    flex: 1
  },
  infoCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs
  },
  loadingCard: {
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.tealLight,
    borderWidth: 1,
    borderColor: '#99F6E4'
  },
  loadingTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate,
    textAlign: 'center'
  },
  loadingBody: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  offlineCard: {
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.background,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  readyCard: {
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.tealLight,
    borderWidth: 1,
    borderColor: '#99F6E4'
  },
  roundIcon: {
    width: 48,
    height: 48,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  roundIconTeal: {
    width: 48,
    height: 48,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cardHeading: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  cardBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary
  },
  cardBodyCenter: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  guessCard: {
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    borderWidth: 1,
    borderColor: '#FDE68A'
  },
  guessTitle: {
    ...theme.typography.heading,
    color: '#92400E',
    flex: 1
  },
  guessSubtitle: {
    ...theme.typography.caption,
    color: '#78350F'
  },
  textInput: {
    minHeight: 48,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    ...theme.typography.body,
    color: theme.colors.slate
  },
  buttonRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    flexWrap: 'wrap'
  },
  flexButton: {
    flex: 1
  },
  fullWidthButton: {
    width: '100%'
  },
  tealButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.teal,
    paddingHorizontal: theme.spacing.md
  },
  indigoButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo,
    paddingHorizontal: theme.spacing.md
  },
  primaryButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  secondaryButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md
  },
  secondaryButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  disabledButton: {
    opacity: 0.5
  },
  linkButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.md
  },
  linkButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.indigo
  },
  mysteryCard: {
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    borderWidth: 1,
    borderColor: theme.colors.amber
  },
  mysteryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm
  },
  mysteryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: '#FDE68A',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.pill
  },
  mysteryBadgeText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#92400E'
  },
  mysteryStatus: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#92400E'
  },
  guessQuoteBox: {
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm
  },
  guessQuoteText: {
    ...theme.typography.body,
    color: theme.colors.textSecondary
  },
  guessQuoteBold: {
    fontWeight: '700',
    color: theme.colors.slate
  },
  mysteryFeedback: {
    ...theme.typography.body,
    color: theme.colors.slate,
    fontWeight: '500'
  },
  analysisContainer: {
    gap: theme.spacing.md
  },
  analysisHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: theme.spacing.sm
  },
  analysisTitleWrap: {
    flex: 1,
    minWidth: 0
  },
  analysisTitle: {
    ...theme.typography.title,
    color: theme.colors.slate
  },
  analysisIdentification: {
    ...theme.typography.caption,
    color: theme.colors.tealDark,
    marginTop: 2
  },
  confidencePill: {
    borderWidth: 1,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs
  },
  confidenceText: {
    ...theme.typography.caption,
    fontWeight: '700'
  },
  summaryText: {
    ...theme.typography.body,
    color: theme.colors.textSecondary
  },
  subCard: {
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs
  },
  subCardTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs
  },
  bulletText: {
    ...theme.typography.body,
    color: theme.colors.textSecondary
  },
  chatSection: {
    gap: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing.md
  },
  chatBubble: {
    maxWidth: '88%',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md
  },
  chatUser: {
    alignSelf: 'flex-end',
    backgroundColor: theme.colors.indigo
  },
  chatAssistant: {
    alignSelf: 'flex-start',
    backgroundColor: theme.colors.surfaceMuted
  },
  chatText: {
    ...theme.typography.body,
    color: theme.colors.slate
  },
  chatUserText: {
    color: '#FFFFFF'
  },
  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm
  },
  chatInput: {
    flex: 1
  },
  sendButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo,
    alignItems: 'center',
    justifyContent: 'center'
  },
  questCard: {
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.indigoLight,
    borderColor: '#C7D2FE',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md
  },
  questCardTitle: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.indigo,
    flex: 1
  },
  questPrompt: {
    ...theme.typography.body,
    color: theme.colors.slate
  },
  questFeedbackBox: {
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm
  },
  questMatch: {
    backgroundColor: theme.colors.successLight
  },
  questMiss: {
    backgroundColor: theme.colors.amberLight
  },
  questFeedbackText: {
    ...theme.typography.caption,
    color: theme.colors.slate
  },
  notebookButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.teal,
    backgroundColor: theme.colors.surface
  },
  notebookButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.tealDark
  }
});
