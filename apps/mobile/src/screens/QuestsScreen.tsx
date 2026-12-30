import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  createAIProvider,
  localizeQuestWithProgress,
  type ActiveQuestStepRef,
  type AppSettingsView,
  type QuestWithProgress,
  type Specimen
} from '@max-scope/core';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Circle,
  Compass,
  Image as ImageIcon,
  Microscope,
  Pencil,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  WifiOff,
  X
} from 'lucide-react-native';
import { readSpecimenPhotoBase64 } from '../components/DiscoveryCard';
import { useI18n } from '../i18n/I18nContext';
import {
  computeQuestSummary,
  formatMobileError,
  formatSpecimenTimestamp,
  getCardTitle,
  getQuestVerificationCandidates,
  getSafeSpecimenLabel
} from './notebook-logic';
import type { MobileConfigStore } from '../storage/mobile-config-store';
import type { MobileStorageProvider } from '../storage/mobile-storage';
import { theme } from '../theme';

export interface QuestsScreenProps {
  quests: QuestWithProgress[];
  specimens: Specimen[];
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  settings: AppSettingsView;
  onActivateQuestStep: (step: ActiveQuestStepRef) => void;
  onQuestsChanged: () => Promise<void> | void;
  onQuestUpdated: (quest: QuestWithProgress) => void;
  onOpenSpecimenInNotebook: (specimenId: string) => void;
  onOpenSettings: () => void;
}

interface DraftStep {
  id?: string;
  prompt: string;
  hint: string;
}

interface VerifyTarget {
  questId: string;
  questTitle: string;
  stepId: string;
  stepPrompt: string;
}

interface VerifyFeedback {
  specimenId: string;
  matches: boolean;
  feedback: string;
}

const BADGE_EMOJI_PRESETS = ['🔬', '🌿', '🧂', '💎', '🎨', '🐛', '⭐', '🧪'] as const;

function addFlag(map: Record<string, true>, key: string): Record<string, true> {
  if (map[key]) {
    return map;
  }
  return { ...map, [key]: true };
}

function removeFlag(map: Record<string, true>, key: string): Record<string, true> {
  if (!map[key]) {
    return map;
  }
  const next = { ...map };
  delete next[key];
  return next;
}

/**
 * Discovery Quests screen displaying starter and custom quests, progress badges,
 * custom quest CRUD, Live Scope jump-to-capture, and AI photo verification using
 * existing Field Notebook photos.
 */
export function QuestsScreen({
  quests,
  specimens,
  storage,
  configStore,
  settings,
  onActivateQuestStep,
  onQuestsChanged,
  onQuestUpdated,
  onOpenSpecimenInNotebook,
  onOpenSettings
}: QuestsScreenProps) {
  const { locale, isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const [togglingByKey, setTogglingByKey] = useState<Record<string, true>>({});
  const [deletingById, setDeletingById] = useState<Record<string, true>>({});
  const [viewError, setViewError] = useState<string | null>(null);

  // Create / Edit custom quest modal state.
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuestId, setEditingQuestId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftEmoji, setDraftEmoji] = useState('🔬');
  const [draftBadgeLabel, setDraftBadgeLabel] = useState('');
  const [draftSteps, setDraftSteps] = useState<DraftStep[]>([{ prompt: '', hint: '' }]);
  const [savingQuest, setSavingQuest] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Notebook photo verification modal state.
  const [verifyTarget, setVerifyTarget] = useState<VerifyTarget | null>(null);
  const [verifyingSpecimenId, setVerifyingSpecimenId] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<VerifyFeedback | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const verifySessionSeqRef = useRef(0);
  const activeVerifySessionRef = useRef<number | null>(null);
  const verifyingInFlightRef = useRef<Set<string>>(new Set());
  const savingQuestRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasApiKey = Boolean(settings.apiKeys[settings.activeProvider]?.configured);

  const localizedQuests = useMemo(
    () => quests.map((q) => localizeQuestWithProgress(q, locale)),
    [quests, locale]
  );

  const summary = useMemo(() => computeQuestSummary(localizedQuests), [localizedQuests]);

  const specimenById = useMemo(() => {
    const map = new Map<string, Specimen>();
    for (const specimen of specimens) {
      map.set(specimen.id, specimen);
    }
    return map;
  }, [specimens]);

  const photoCandidates = useMemo(
    () => getQuestVerificationCandidates(specimens),
    [specimens]
  );

  const openCreateModal = () => {
    setEditingQuestId(null);
    setDraftTitle('');
    setDraftDescription('');
    setDraftEmoji('🔬');
    setDraftBadgeLabel('');
    setDraftSteps([{ prompt: '', hint: '' }]);
    setEditorError(null);
    setEditorOpen(true);
  };

  const openEditModal = (quest: QuestWithProgress) => {
    setEditingQuestId(quest.id);
    setDraftTitle(quest.title);
    setDraftDescription(quest.description);
    setDraftEmoji(quest.badgeEmoji);
    setDraftBadgeLabel(quest.badgeLabel);
    setDraftSteps(
      quest.steps.length > 0
        ? quest.steps.map((step) => ({ id: step.id, prompt: step.prompt, hint: step.hint }))
        : [{ prompt: '', hint: '' }]
    );
    setEditorError(null);
    setEditorOpen(true);
  };

  const handleToggleStep = async (
    questId: string,
    stepId: string,
    currentlyCompleted: boolean
  ) => {
    const key = `${questId}:${stepId}`;
    if (togglingByKey[key]) {
      return;
    }
    setViewError(null);
    setTogglingByKey((prev) => addFlag(prev, key));
    try {
      const updated = await storage.setQuestStepCompletion({
        questId,
        stepId,
        completed: !currentlyCompleted
      });
      onQuestUpdated(updated);
    } catch (err) {
      if (mountedRef.current) {
        setViewError(formatMobileError(err, t('quests.errUpdateProgress')));
      }
    } finally {
      if (mountedRef.current) {
        setTogglingByKey((prev) => removeFlag(prev, key));
      }
    }
  };

  const executeDeleteQuest = async (questId: string) => {
    setViewError(null);
    setDeletingById((prev) => addFlag(prev, questId));
    try {
      await storage.deleteCustomQuest(questId);
      await onQuestsChanged();
    } catch (err) {
      if (mountedRef.current) {
        setViewError(formatMobileError(err, t('quests.errDelete')));
      }
    } finally {
      if (mountedRef.current) {
        setDeletingById((prev) => removeFlag(prev, questId));
      }
    }
  };

  const handleDeletePress = (quest: QuestWithProgress) => {
    if (quest.builtIn || deletingById[quest.id]) {
      return;
    }
    Alert.alert(
      t('quests.deleteConfirmTitle'),
      t('quests.deleteConfirmBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => {
            void executeDeleteQuest(quest.id);
          }
        }
      ]
    );
  };

  const handleStepChange = (index: number, field: 'prompt' | 'hint', value: string) => {
    setDraftSteps((prev) =>
      prev.map((step, idx) => (idx === index ? { ...step, [field]: value } : step))
    );
  };

  const handleAddStep = () => {
    setDraftSteps((prev) => [...prev, { prompt: '', hint: '' }]);
  };

  const handleRemoveStep = (index: number) => {
    setDraftSteps((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  };

  const closeEditorModal = () => {
    if (savingQuestRef.current) {
      return;
    }
    setEditorOpen(false);
  };

  const handleSaveQuest = async () => {
    if (savingQuestRef.current) {
      return;
    }
    const title = draftTitle.trim();
    if (!title) {
      setEditorError(t('quests.errTitleRequired'));
      return;
    }
    const validSteps = draftSteps
      .map((step) => ({
        ...(step.id ? { id: step.id } : {}),
        prompt: step.prompt.trim(),
        hint: step.hint.trim()
      }))
      .filter((step) => step.prompt.length > 0);

    if (validSteps.length === 0) {
      setEditorError(t('quests.errStepRequired'));
      return;
    }

    savingQuestRef.current = true;
    setEditorError(null);
    setSavingQuest(true);
    try {
      await storage.saveCustomQuest({
        ...(editingQuestId ? { id: editingQuestId } : {}),
        title,
        description: draftDescription.trim(),
        badgeEmoji: draftEmoji.trim() || '🔬',
        badgeLabel: draftBadgeLabel.trim() || title,
        steps: validSteps
      });
      await onQuestsChanged();
      if (mountedRef.current) {
        setEditorOpen(false);
      }
    } catch (err) {
      if (mountedRef.current) {
        setEditorError(formatMobileError(err, t('quests.errSave')));
      }
    } finally {
      savingQuestRef.current = false;
      if (mountedRef.current) {
        setSavingQuest(false);
      }
    }
  };

  const openVerifyModal = (target: VerifyTarget) => {
    verifySessionSeqRef.current += 1;
    activeVerifySessionRef.current = verifySessionSeqRef.current;
    setVerifyTarget(target);
    setVerifyFeedback(null);
    setVerifyError(null);
    setVerifyingSpecimenId(null);
  };

  const closeVerifyModal = () => {
    activeVerifySessionRef.current = null;
    setVerifyTarget(null);
    setVerifyFeedback(null);
    setVerifyError(null);
    setVerifyingSpecimenId(null);
  };

  const handleVerifyWithSpecimen = async (specimen: Specimen) => {
    const target = verifyTarget;
    const sessionId = activeVerifySessionRef.current;
    if (!target || sessionId === null || !hasApiKey) {
      return;
    }
    const flightKey = `${target.questId}:${target.stepId}:${specimen.id}`;
    if (verifyingInFlightRef.current.has(flightKey)) {
      return;
    }

    verifyingInFlightRef.current.add(flightKey);
    if (mountedRef.current && activeVerifySessionRef.current === sessionId) {
      setVerifyError(null);
      setVerifyFeedback(null);
      setVerifyingSpecimenId(specimen.id);
    }

    try {
      const apiKey = await configStore.getDecryptedApiKey(settings.activeProvider);
      if (!apiKey) {
        throw new Error(t('quests.noApiKeyVerify'));
      }
      const provider = createAIProvider(
        settings.activeProvider,
        apiKey,
        settings.models[settings.activeProvider]
      );
      const imageBase64 = await readSpecimenPhotoBase64(storage, specimen.fileName);
      const result = await provider.verifyQuestStep({
        imageBase64,
        mimeType: specimen.mimeType,
        questTitle: target.questTitle,
        stepPrompt: target.stepPrompt,
        ageLevel: settings.ageLevel,
        locale: settings.language
      });

      if (result.matches) {
        const fresh = await storage.getSpecimen(specimen.id);
        const updatedQuest = await storage.setQuestStepCompletion({
          questId: target.questId,
          stepId: target.stepId,
          completed: true,
          ...(fresh ? { specimenId: specimen.id } : {}),
          verifiedByAI: true
        });
        onQuestUpdated(updatedQuest);
      }

      if (mountedRef.current && activeVerifySessionRef.current === sessionId) {
        setVerifyFeedback({
          specimenId: specimen.id,
          matches: result.matches,
          feedback: result.feedback
        });
      }
    } catch (err) {
      if (mountedRef.current && activeVerifySessionRef.current === sessionId) {
        setVerifyError(formatMobileError(err, t('discovery.verifyQuestFailed')));
      }
    } finally {
      verifyingInFlightRef.current.delete(flightKey);
      if (mountedRef.current && activeVerifySessionRef.current === sessionId) {
        setVerifyingSpecimenId((current) => (current === specimen.id ? null : current));
      }
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Progress & Earned Badges Header */}
        <View style={styles.headerCard}>
          <View style={styles.headerTopRow}>
            <View style={styles.headerTitleGroup}>
              <View style={styles.headerIcon}>
                <Compass size={24} color="#B45309" />
              </View>
              <View style={styles.headerTextWrap}>
                <Text style={styles.headerTitle}>{t('quests.title')}</Text>
                <Text style={styles.headerSubtitle}>{t('quests.subtitle')}</Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.newQuestButton}
              onPress={openCreateModal}
              accessibilityRole="button"
            >
              <Plus size={18} color="#FFFFFF" />
              <Text style={styles.newQuestText}>{t('quests.newQuest')}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.statTile}>
              <Text style={styles.statLabel}>{t('quests.stepsFound')}</Text>
              <Text style={styles.statValue}>
                {summary.completedSteps} / {summary.totalSteps}
              </Text>
            </View>

            <View style={styles.statTile}>
              <Text style={styles.statLabel}>{t('quests.questPacks')}</Text>
              <Text style={styles.statValue}>
                {summary.completedQuests} / {summary.totalQuests}
              </Text>
              <Text style={styles.statHint}>
                {summary.completedStarterQuests}/{summary.starterQuestCount} {t('quests.starterPack')}
                {summary.customQuestCount > 0
                  ? ` • ${summary.completedCustomQuests}/${summary.customQuestCount} ${t('quests.customQuest')}`
                  : ''}
              </Text>
            </View>
          </View>

          <View style={styles.badgesCard}>
            <View style={styles.inlineRow}>
              <Award size={16} color="#92400E" />
              <Text style={styles.badgesLabel}>
                {t('quests.badgesEarned', { count: summary.earnedBadges.length })}
              </Text>
            </View>
            {summary.earnedBadges.length === 0 ? (
              <Text style={styles.badgesEmpty}>{t('quests.badgesEmpty')}</Text>
            ) : (
              <View style={styles.badgePillWrap}>
                {summary.earnedBadges.map((badge) => (
                  <View key={badge.id} style={styles.earnedBadgePill}>
                    <Text style={styles.earnedBadgeEmoji}>{badge.emoji}</Text>
                    <Text style={styles.earnedBadgeText}>{badge.label}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.progressBarRow}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${summary.overallPercent}%` }]} />
            </View>
            <Text style={styles.progressPercent}>{summary.overallPercent}%</Text>
          </View>
        </View>

        {viewError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <AlertCircle size={18} color={theme.colors.danger} />
            <Text style={styles.errorText}>{viewError}</Text>
          </View>
        ) : null}

        {/* Quest Cards */}
        {localizedQuests.map((quest) => {
          const percent =
            quest.steps.length > 0
              ? Math.round((quest.completedStepCount / quest.steps.length) * 100)
              : 0;
          const isDeleting = Boolean(deletingById[quest.id]);

          return (
            <View
              key={quest.id}
              style={[styles.questCard, quest.isComplete && styles.questCardComplete]}
            >
              <View style={styles.questHeader}>
                <View style={styles.questHeaderMain}>
                  <View style={styles.questEmojiTile}>
                    <Text style={styles.questEmoji}>{quest.badgeEmoji}</Text>
                  </View>
                  <View style={styles.questTitleWrap}>
                    <View style={styles.questBadgeRow}>
                      <Text style={styles.questTitle}>{quest.title}</Text>
                      <View
                        style={[
                          styles.kindPill,
                          quest.builtIn ? styles.starterPill : styles.customPill
                        ]}
                      >
                        <Text
                          style={[
                            styles.kindPillText,
                            quest.builtIn ? styles.starterPillText : styles.customPillText
                          ]}
                        >
                          {quest.builtIn ? t('quests.starterPack') : t('quests.customQuest')}
                        </Text>
                      </View>
                    </View>
                    {quest.isComplete ? (
                      <View style={styles.completeBadgePill}>
                        <Award size={12} color={theme.colors.success} />
                        <Text style={styles.completeBadgeText}>{quest.badgeLabel}</Text>
                      </View>
                    ) : null}
                    {quest.description ? (
                      <Text style={styles.questDescription}>{quest.description}</Text>
                    ) : null}
                  </View>
                </View>

                {!quest.builtIn ? (
                  <View style={styles.questActionsRow}>
                    <TouchableOpacity
                      style={styles.iconActionButton}
                      onPress={() => openEditModal(quest)}
                      accessibilityRole="button"
                      accessibilityLabel={t('quests.editQuest')}
                    >
                      <Pencil size={18} color={theme.colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.deleteActionButton, isDeleting && styles.disabledButton]}
                      disabled={isDeleting}
                      onPress={() => handleDeletePress(quest)}
                      accessibilityRole="button"
                      accessibilityLabel={t('quests.deleteQuest')}
                    >
                      {isDeleting ? (
                        <ActivityIndicator size="small" color={theme.colors.danger} />
                      ) : (
                        <Trash2 size={18} color={theme.colors.danger} />
                      )}
                    </TouchableOpacity>
                  </View>
                ) : null}

                <View style={styles.progressBarRow}>
                  <View style={styles.progressTrackThin}>
                    <View
                      style={[
                        styles.progressFillThin,
                        quest.isComplete ? styles.progressFillComplete : styles.progressFillAmber,
                        { width: `${percent}%` }
                      ]}
                    />
                  </View>
                  <Text style={styles.questStepCount}>
                    {quest.completedStepCount} / {quest.steps.length}
                  </Text>
                </View>
              </View>

              {/* Steps */}
              <View style={styles.stepsList}>
                {quest.steps.map((step, index) => {
                  const stepProgress = quest.progress[step.id];
                  const isCompleted = Boolean(stepProgress?.completed);
                  const isToggling = Boolean(togglingByKey[`${quest.id}:${step.id}`]);
                  const linkedSpecimen = stepProgress?.specimenId
                    ? specimenById.get(stepProgress.specimenId)
                    : undefined;
                  const linkedThumbFile = linkedSpecimen
                    ? linkedSpecimen.thumbnailFileName ||
                      (linkedSpecimen.type === 'photo' ? linkedSpecimen.fileName : null)
                    : null;

                  return (
                    <View
                      key={step.id}
                      style={[
                        styles.stepRow,
                        index > 0 && styles.stepRowBorder,
                        isCompleted && styles.stepRowComplete
                      ]}
                    >
                      <View style={styles.stepTop}>
                        {isCompleted ? (
                          <CheckCircle2 size={22} color={theme.colors.success} />
                        ) : (
                          <Circle size={22} color={theme.colors.border} />
                        )}
                        <View style={styles.stepTextWrap}>
                          <Text
                            style={[styles.stepPrompt, isCompleted && styles.stepPromptComplete]}
                          >
                            {step.prompt}
                          </Text>
                          {isCompleted && stepProgress?.verifiedByAI ? (
                            <View style={styles.aiVerifiedPill}>
                              <Sparkles size={12} color={theme.colors.tealDark} />
                              <Text style={styles.aiVerifiedText}>{t('quests.aiVerified')}</Text>
                            </View>
                          ) : null}
                          {step.hint ? (
                            <Text style={styles.stepHint}>
                              {t('quests.hintPrefix', { hint: step.hint })}
                            </Text>
                          ) : null}

                          {linkedSpecimen ? (
                            <TouchableOpacity
                              style={styles.linkedSpecimenChip}
                              onPress={() => onOpenSpecimenInNotebook(linkedSpecimen.id)}
                              accessibilityRole="button"
                              accessibilityLabel={getSafeSpecimenLabel(linkedSpecimen, locale)}
                            >
                              {linkedThumbFile ? (
                                <Image
                                  source={{ uri: storage.resolveMediaUri(linkedThumbFile) }}
                                  style={styles.linkedThumb}
                                />
                              ) : null}
                              <Text style={styles.linkedLabel} numberOfLines={1}>
                                {getSafeSpecimenLabel(linkedSpecimen, locale)}
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      </View>

                      <View style={styles.stepButtonsRow}>
                        <TouchableOpacity
                          style={styles.liveScopeButton}
                          onPress={() =>
                            onActivateQuestStep({
                              questId: quest.id,
                              questTitle: quest.title,
                              stepId: step.id,
                              stepPrompt: step.prompt
                            })
                          }
                          accessibilityRole="button"
                        >
                          <Microscope size={16} color={theme.colors.tealDark} />
                          <Text style={styles.liveScopeButtonText}>{t('nav.live')}</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.verifyButton}
                          onPress={() =>
                            openVerifyModal({
                              questId: quest.id,
                              questTitle: quest.title,
                              stepId: step.id,
                              stepPrompt: step.prompt
                            })
                          }
                          accessibilityRole="button"
                        >
                          <ImageIcon size={16} color={theme.colors.indigo} />
                          <Text style={styles.verifyButtonText}>{t('quests.verifyWithPhoto')}</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            isCompleted ? styles.undoButton : styles.completeButton,
                            isToggling && styles.disabledButton
                          ]}
                          disabled={isToggling}
                          onPress={() => void handleToggleStep(quest.id, step.id, isCompleted)}
                          accessibilityRole="button"
                        >
                          {isToggling ? (
                            <ActivityIndicator
                              size="small"
                              color={isCompleted ? theme.colors.slate : theme.colors.success}
                            />
                          ) : null}
                          <Text
                            style={
                              isCompleted ? styles.undoButtonText : styles.completeButtonText
                            }
                          >
                            {isCompleted ? t('common.undo') : t('quests.markComplete')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Verify with Notebook Photo Modal */}
      <Modal
        visible={Boolean(verifyTarget)}
        animationType="slide"
        onRequestClose={closeVerifyModal}
        presentationStyle="fullScreen"
      >
        <View
          style={[
            styles.modalSafe,
            {
              direction: isRTL ? 'rtl' : 'ltr',
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right
            }
          ]}
        >
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleWrap}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {t('quests.verifyModalTitle')}
              </Text>
              {verifyTarget ? (
                <Text style={styles.modalSubtitle} numberOfLines={2}>
                  {verifyTarget.questTitle} • {verifyTarget.stepPrompt}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.modalCloseButton}
              onPress={closeVerifyModal}
              accessibilityRole="button"
              accessibilityLabel={t('quests.closeModal')}
            >
              <X size={22} color={theme.colors.slate} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.modalContent}>
            {verifyTarget ? (
              <TouchableOpacity
                style={styles.launchLiveScopeCard}
                onPress={() => {
                  const target = verifyTarget;
                  closeVerifyModal();
                  onActivateQuestStep(target);
                }}
                accessibilityRole="button"
              >
                <Microscope size={20} color={theme.colors.tealDark} />
                <Text style={styles.launchLiveScopeText}>
                  {t('quests.startInLiveScope')}
                </Text>
              </TouchableOpacity>
            ) : null}

            {verifyError ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <AlertCircle size={18} color={theme.colors.danger} />
                <Text style={styles.errorText}>{verifyError}</Text>
              </View>
            ) : null}

            {verifyFeedback ? (
              <View
                style={[
                  styles.verifyFeedbackCard,
                  verifyFeedback.matches ? styles.verifyMatch : styles.verifyMiss
                ]}
              >
                <Text style={styles.verifyFeedbackTitle}>
                  {verifyFeedback.matches
                    ? t('discovery.questVerified')
                    : t('discovery.questAlmostThere')}
                </Text>
                <Text style={styles.verifyFeedbackBody}>{verifyFeedback.feedback}</Text>
              </View>
            ) : null}

            {!hasApiKey ? (
              <View style={styles.offlineVerifyCard}>
                <WifiOff size={24} color={theme.colors.textSecondary} />
                <Text style={styles.offlineVerifyTitle}>{t('quests.verifyModalTitle')}</Text>
                <Text style={styles.offlineVerifyBody}>{t('quests.noApiKeyVerify')}</Text>
                <TouchableOpacity
                  style={styles.indigoButton}
                  onPress={() => {
                    closeVerifyModal();
                    onOpenSettings();
                  }}
                  accessibilityRole="button"
                >
                  <Settings size={18} color="#FFFFFF" />
                  <Text style={styles.primaryButtonText}>{t('discovery.openSettings')}</Text>
                </TouchableOpacity>
              </View>
            ) : photoCandidates.length === 0 ? (
              <View style={styles.offlineVerifyCard}>
                <ImageIcon size={24} color={theme.colors.textSecondary} />
                <Text style={styles.offlineVerifyTitle}>{t('live.noPhotosYet')}</Text>
                <Text style={styles.offlineVerifyBody}>{t('quests.verifyModalEmpty')}</Text>
              </View>
            ) : (
              <View style={styles.candidateList}>
                <Text style={styles.sectionLabel}>{t('quests.verifyModalPick')}</Text>
                {photoCandidates.map((specimen) => {
                  const safeTitle = getCardTitle(specimen, locale);
                  const isVerifyingThis = verifyingSpecimenId === specimen.id;
                  const isBusy = verifyingSpecimenId !== null;
                  return (
                    <TouchableOpacity
                      key={specimen.id}
                      style={[styles.candidateRow, isBusy && !isVerifyingThis && styles.disabledButton]}
                      disabled={isBusy}
                      onPress={() => void handleVerifyWithSpecimen(specimen)}
                      accessibilityRole="button"
                      accessibilityLabel={safeTitle}
                    >
                      <Image
                        source={{ uri: storage.resolveMediaUri(specimen.fileName) }}
                        style={styles.candidateThumb}
                      />
                      <View style={styles.candidateInfo}>
                        <Text style={styles.candidateTitle} numberOfLines={1}>
                          {safeTitle}
                        </Text>
                        <Text style={styles.candidateMeta}>
                          {formatSpecimenTimestamp(specimen.createdAt, locale)}
                        </Text>
                      </View>
                      {isVerifyingThis ? (
                        <ActivityIndicator size="small" color={theme.colors.indigo} />
                      ) : (
                        <Sparkles size={18} color={theme.colors.indigo} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Create / Edit Custom Quest Modal */}
      <Modal
        visible={editorOpen}
        animationType="slide"
        onRequestClose={closeEditorModal}
        presentationStyle="fullScreen"
      >
        <View
          style={[
            styles.modalSafe,
            {
              direction: isRTL ? 'rtl' : 'ltr',
              paddingTop: insets.top,
              paddingBottom: insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right
            }
          ]}
        >
          <KeyboardAvoidingView
            style={styles.modalRoot}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingQuestId ? t('quests.editModalTitle') : t('quests.createModalTitle')}
              </Text>
              <TouchableOpacity
                style={[styles.modalCloseButton, savingQuest && styles.disabledButton]}
                disabled={savingQuest}
                onPress={closeEditorModal}
                accessibilityRole="button"
                accessibilityLabel={t('quests.closeModal')}
              >
                <X size={22} color={theme.colors.slate} />
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalContent}
              keyboardShouldPersistTaps="handled"
            >
              {editorError ? (
                <View style={styles.errorBanner} accessibilityRole="alert">
                  <AlertCircle size={18} color={theme.colors.danger} />
                  <Text style={styles.errorText}>{editorError}</Text>
                </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('quests.titleLabel')}</Text>
                <TextInput
                  style={styles.textInput}
                  value={draftTitle}
                  onChangeText={setDraftTitle}
                  placeholder={t('quests.titlePlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('quests.descriptionLabel')}</Text>
                <TextInput
                  style={[styles.textInput, styles.multilineInput]}
                  value={draftDescription}
                  onChangeText={setDraftDescription}
                  placeholder={t('quests.descriptionPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                  multiline
                  textAlignVertical="top"
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('quests.badgeEmojiLabel')}</Text>
                <TextInput
                  style={styles.textInput}
                  value={draftEmoji}
                  onChangeText={setDraftEmoji}
                  placeholder="🔬"
                  placeholderTextColor={theme.colors.textMuted}
                />
                <View style={styles.emojiPresetRow}>
                  {BADGE_EMOJI_PRESETS.map((emoji) => (
                    <TouchableOpacity
                      key={emoji}
                      style={[
                        styles.emojiChip,
                        draftEmoji === emoji && styles.emojiChipSelected
                      ]}
                      onPress={() => setDraftEmoji(emoji)}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('quests.badgeEmojiLabel')} ${emoji}`}
                    >
                      <Text style={styles.emojiChipText}>{emoji}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('quests.badgeLabelLabel')}</Text>
                <TextInput
                  style={styles.textInput}
                  value={draftBadgeLabel}
                  onChangeText={setDraftBadgeLabel}
                  placeholder={t('quests.badgeLabelPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                />
              </View>

              <View style={styles.stepsEditorHeader}>
                <Text style={styles.sectionLabel}>{t('quests.stepsHeading')}</Text>
                <TouchableOpacity
                  style={styles.addStepButton}
                  onPress={handleAddStep}
                  accessibilityRole="button"
                >
                  <Plus size={16} color={theme.colors.slate} />
                  <Text style={styles.addStepText}>{t('quests.addStep')}</Text>
                </TouchableOpacity>
              </View>

              {draftSteps.map((step, index) => (
                <View key={step.id ?? `draft-${index}`} style={styles.stepEditorCard}>
                  <View style={styles.stepEditorHeader}>
                    <Text style={styles.fieldLabel}>
                      {t('quests.stepNumber', { number: index + 1 })}
                    </Text>
                    {draftSteps.length > 1 ? (
                      <TouchableOpacity
                        style={styles.removeStepButton}
                        onPress={() => handleRemoveStep(index)}
                        accessibilityRole="button"
                        accessibilityLabel={t('quests.removeStepAria', { number: index + 1 })}
                      >
                        <Text style={styles.removeStepText}>{t('common.remove')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  <TextInput
                    style={styles.textInput}
                    value={step.prompt}
                    onChangeText={(value) => handleStepChange(index, 'prompt', value)}
                    placeholder={t('quests.stepPromptPlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                  />
                  <TextInput
                    style={styles.textInput}
                    value={step.hint}
                    onChangeText={(value) => handleStepChange(index, 'hint', value)}
                    placeholder={t('quests.stepHintPlaceholder')}
                    placeholderTextColor={theme.colors.textMuted}
                  />
                </View>
              ))}
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={[styles.cancelButton, savingQuest && styles.disabledButton]}
                disabled={savingQuest}
                onPress={closeEditorModal}
                accessibilityRole="button"
              >
                <Text style={styles.cancelButtonText}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveQuestButton, savingQuest && styles.disabledButton]}
                disabled={savingQuest}
                onPress={() => void handleSaveQuest()}
                accessibilityRole="button"
              >
                {savingQuest ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : null}
                <Text style={styles.primaryButtonText}>{t('quests.saveQuest')}</Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  scrollContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.xl
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs
  },
  headerCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: theme.spacing.md
  },
  headerTopRow: {
    gap: theme.spacing.sm
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm
  },
  headerIcon: {
    width: 48,
    height: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 0
  },
  headerTitle: {
    ...theme.typography.title,
    color: theme.colors.slate
  },
  headerSubtitle: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  newQuestButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo,
    paddingHorizontal: theme.spacing.md
  },
  newQuestText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  statsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm
  },
  statTile: {
    flex: 1,
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    gap: 2
  },
  statLabel: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    textTransform: 'uppercase'
  },
  statValue: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  statHint: {
    fontSize: 12,
    color: theme.colors.textSecondary
  },
  badgesCard: {
    backgroundColor: theme.colors.amberLight,
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs
  },
  badgesLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#92400E',
    textTransform: 'uppercase'
  },
  badgesEmpty: {
    ...theme.typography.caption,
    color: '#78350F'
  },
  badgePillWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs
  },
  earnedBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 4
  },
  earnedBadgeEmoji: {
    fontSize: 14
  },
  earnedBadgeText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  progressBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm
  },
  progressTrack: {
    flex: 1,
    height: 10,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    overflow: 'hidden'
  },
  progressFill: {
    height: '100%',
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.teal
  },
  progressPercent: {
    minWidth: 38,
    textAlign: 'right',
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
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
  questCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    overflow: 'hidden'
  },
  questCardComplete: {
    borderColor: '#86EFAC'
  },
  questHeader: {
    backgroundColor: theme.colors.background,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm
  },
  questHeaderMain: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm
  },
  questEmojiTile: {
    width: 48,
    height: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  questEmoji: {
    fontSize: 24
  },
  questTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 4
  },
  questBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs
  },
  questTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  kindPill: {
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2
  },
  starterPill: {
    backgroundColor: theme.colors.tealLight
  },
  customPill: {
    backgroundColor: theme.colors.indigoLight
  },
  kindPillText: {
    fontSize: 11,
    fontWeight: '700'
  },
  starterPillText: {
    color: theme.colors.tealDark
  },
  customPillText: {
    color: theme.colors.indigo
  },
  completeBadgePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.successLight,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2
  },
  completeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.success
  },
  questDescription: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
  },
  questActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs
  },
  iconActionButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  deleteActionButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.dangerLight,
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center'
  },
  progressTrackThin: {
    flex: 1,
    height: 8,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    overflow: 'hidden'
  },
  progressFillThin: {
    height: '100%',
    borderRadius: theme.radii.pill
  },
  progressFillAmber: {
    backgroundColor: theme.colors.amber
  },
  progressFillComplete: {
    backgroundColor: theme.colors.success
  },
  questStepCount: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  stepsList: {
    backgroundColor: theme.colors.surface
  },
  stepRow: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm
  },
  stepRowBorder: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.surfaceMuted
  },
  stepRowComplete: {
    backgroundColor: 'rgba(220, 252, 231, 0.35)'
  },
  stepTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm
  },
  stepTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 4
  },
  stepPrompt: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  stepPromptComplete: {
    color: theme.colors.textSecondary,
    textDecorationLine: 'line-through'
  },
  aiVerifiedPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.tealLight,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2
  },
  aiVerifiedText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.tealDark
  },
  stepHint: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  linkedSpecimenChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minHeight: 48,
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingLeft: 4,
    paddingRight: theme.spacing.sm,
    marginTop: 4
  },
  linkedThumb: {
    width: 38,
    height: 38,
    borderRadius: theme.radii.sm
  },
  linkedLabel: {
    maxWidth: 180,
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  stepButtonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs
  },
  liveScopeButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.tealLight
  },
  liveScopeButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.tealDark
  },
  verifyButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigoLight
  },
  verifyButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.indigo
  },
  completeButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.successLight,
    borderWidth: 1,
    borderColor: '#BBF7D0'
  },
  completeButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.success
  },
  undoButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  undoButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  modalSafe: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  modalRoot: {
    flex: 1
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm
  },
  modalTitleWrap: {
    flex: 1,
    minWidth: 0
  },
  modalTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  modalSubtitle: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  modalCloseButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center'
  },
  modalContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.xl
  },
  launchLiveScopeCard: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.tealLight,
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md
  },
  launchLiveScopeText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.tealDark
  },
  verifyFeedbackCard: {
    borderRadius: theme.radii.md,
    borderWidth: 1,
    padding: theme.spacing.md,
    gap: 4
  },
  verifyMatch: {
    backgroundColor: theme.colors.successLight,
    borderColor: '#BBF7D0'
  },
  verifyMiss: {
    backgroundColor: theme.colors.amberLight,
    borderColor: '#FDE68A'
  },
  verifyFeedbackTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  verifyFeedbackBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary
  },
  offlineVerifyCard: {
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.lg
  },
  offlineVerifyTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate,
    textAlign: 'center'
  },
  offlineVerifyBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  indigoButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo,
    paddingHorizontal: theme.spacing.lg
  },
  primaryButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  candidateList: {
    gap: theme.spacing.sm
  },
  sectionLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary,
    textTransform: 'uppercase'
  },
  candidateRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm
  },
  candidateThumb: {
    width: 52,
    height: 52,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.slate
  },
  candidateInfo: {
    flex: 1,
    minWidth: 0
  },
  candidateTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  candidateMeta: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  fieldGroup: {
    gap: 6
  },
  fieldLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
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
  multilineInput: {
    minHeight: 84
  },
  emojiPresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs
  },
  emojiChip: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emojiChipSelected: {
    borderColor: theme.colors.indigo,
    backgroundColor: theme.colors.indigoLight
  },
  emojiChipText: {
    fontSize: 22
  },
  stepsEditorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm
  },
  addStepButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted
  },
  addStepText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  stepEditorCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm
  },
  stepEditorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  removeStepButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.sm
  },
  removeStepText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.danger
  },
  modalFooter: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    padding: theme.spacing.md
  },
  cancelButton: {
    minHeight: 48,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background
  },
  cancelButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  saveQuestButton: {
    minHeight: 48,
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo
  },
  disabledButton: {
    opacity: 0.5
  }
});
