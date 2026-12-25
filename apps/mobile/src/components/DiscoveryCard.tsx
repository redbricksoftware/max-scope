import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import {
  createAIProvider,
  type AIConfidence,
  type ActiveQuestStepRef,
  type AppSettingsView,
  type ChatMessage,
  type QuestWithProgress,
  type Specimen
} from '@max-scope/core';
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
  WifiOff
} from 'lucide-react-native';
import {
  buildAIAnalysisFromResponse,
  isSpecimenSpoilerLocked
} from '../screens/live-scope-logic';
import { formatMobileError } from '../screens/notebook-logic';
import { generateUuid } from '../storage/adapters';
import type { MobileConfigStore } from '../storage/mobile-config-store';
import type { MobileStorageProvider } from '../storage/mobile-storage';
import { theme } from '../theme';

export interface DiscoveryCardProps {
  specimen: Specimen;
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  settings: AppSettingsView;
  activeQuestStep?: ActiveQuestStepRef | null;
  guessFirstMode?: boolean;
  onOpenSettings: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onQuestVerified?: (quest: QuestWithProgress, specimen?: Specimen) => void;
}

interface QuestStepFeedback {
  matches: boolean;
  feedback: string;
}

const CONFIDENCE_META: Record<
  AIConfidence,
  { label: string; bg: string; text: string; border: string }
> = {
  high: {
    label: 'High Confidence',
    bg: theme.colors.successLight,
    text: theme.colors.success,
    border: '#BBF7D0'
  },
  medium: {
    label: 'Good Match',
    bg: theme.colors.amberLight,
    text: '#92400E',
    border: '#FDE68A'
  },
  low: {
    label: 'Needs Clearer View',
    bg: theme.colors.dangerLight,
    text: theme.colors.danger,
    border: '#FECACA'
  }
};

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

function setEntry<T>(map: Record<string, T>, key: string, value: T): Record<string, T> {
  return { ...map, [key]: value };
}

function removeEntry<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) {
    return map;
  }
  const next = { ...map };
  delete next[key];
  return next;
}

/**
 * Lazily reads a saved specimen photo from local storage as base64 for RN AI calls.
 */
export async function readSpecimenPhotoBase64(
  storage: MobileStorageProvider,
  fileName: string
): Promise<string> {
  const FileSystem = await import('expo-file-system');
  const uri = storage.resolveMediaUri(fileName);
  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64
  });
}

/**
 * Reusable AI Discovery card with Guess-First spoiler guarding, age-level
 * re-explain, Cool Facts, Look Closer tips, quest verification, and follow-up Q&A.
 * All async AI calls are guarded per specimen ID so switching specimens never
 * clobbers the open specimen's UI state.
 */
export function DiscoveryCard({
  specimen,
  storage,
  configStore,
  settings,
  activeQuestStep = null,
  guessFirstMode = false,
  onOpenSettings,
  onSpecimenUpdated,
  onQuestVerified
}: DiscoveryCardProps) {
  const [guessInput, setGuessInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [showOptionalGuess, setShowOptionalGuess] = useState(false);

  const [identifyingById, setIdentifyingById] = useState<Record<string, true>>({});
  const [revealingById, setRevealingById] = useState<Record<string, true>>({});
  const [sendingChatById, setSendingChatById] = useState<Record<string, true>>({});
  const [checkingQuestById, setCheckingQuestById] = useState<Record<string, true>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [questFeedbackByKey, setQuestFeedbackByKey] = useState<Record<string, QuestStepFeedback>>(
    {}
  );

  const mountedRef = useRef(true);
  const activeSpecimenIdRef = useRef(specimen.id);
  const identifyingInFlightRef = useRef<Set<string>>(new Set());
  const revealingInFlightRef = useRef<Set<string>>(new Set());
  const checkingQuestInFlightRef = useRef<Set<string>>(new Set());
  const sendingChatInFlightRef = useRef<Set<string>>(new Set());
  activeSpecimenIdRef.current = specimen.id;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setGuessInput('');
    setChatInput('');
    setShowOptionalGuess(false);
  }, [specimen.id]);

  const hasApiKey = Boolean(settings.apiKeys[settings.activeProvider]?.configured);
  const analysis = specimen.aiAnalysis;
  const spoilerLocked = isSpecimenSpoilerLocked(specimen);
  const isIdentifying = Boolean(identifyingById[specimen.id]);
  const isRevealing = Boolean(revealingById[specimen.id]);
  const isSendingChat = Boolean(sendingChatById[specimen.id]);
  const isCheckingQuest = Boolean(checkingQuestById[specimen.id]);
  const errorMessage = errorById[specimen.id] ?? null;
  const questFeedbackKey = activeQuestStep
    ? `${specimen.id}:${activeQuestStep.questId}:${activeQuestStep.stepId}`
    : null;
  const questFeedback = questFeedbackKey ? (questFeedbackByKey[questFeedbackKey] ?? null) : null;

  const clearSpecimenError = (targetId: string) => {
    if (!mountedRef.current) {
      return;
    }
    setErrorById((prev) => removeEntry(prev, targetId));
  };

  const setSpecimenError = (targetId: string, message: string) => {
    if (!mountedRef.current) {
      return;
    }
    setErrorById((prev) => setEntry(prev, targetId, message));
  };

  const runIdentify = async (opts: { userGuess?: string; revealImmediately: boolean }) => {
    if (specimen.type !== 'photo' || !hasApiKey) {
      return;
    }
    const targetId = specimen.id;
    const targetFileName = specimen.fileName;
    const targetMimeType = specimen.mimeType;
    if (identifyingInFlightRef.current.has(targetId) || identifyingById[targetId]) {
      return;
    }

    identifyingInFlightRef.current.add(targetId);
    clearSpecimenError(targetId);
    setIdentifyingById((prev) => addFlag(prev, targetId));
    try {
      const apiKey = await configStore.getDecryptedApiKey(settings.activeProvider);
      if (!apiKey) {
        throw new Error('Add an AI API key in Settings before identifying specimens.');
      }
      const model = settings.models[settings.activeProvider];
      const provider = createAIProvider(settings.activeProvider, apiKey, model);
      const imageBase64 = await readSpecimenPhotoBase64(storage, targetFileName);

      const response = await provider.identifySpecimen({
        imageBase64,
        mimeType: targetMimeType,
        ageLevel: settings.ageLevel,
        ...(opts.userGuess ? { userGuess: opts.userGuess } : {})
      });

      const aiAnalysis = buildAIAnalysisFromResponse({
        provider: settings.activeProvider,
        model,
        ageLevel: settings.ageLevel,
        response,
        userGuess: opts.userGuess,
        revealed: opts.revealImmediately
      });

      const fresh = await storage.getSpecimen(targetId);
      if (!fresh) {
        return;
      }
      const nextTitle =
        opts.revealImmediately && !fresh.title.trim() ? aiAnalysis.title : undefined;
      const updated = await storage.updateSpecimen(targetId, {
        aiAnalysis,
        ...(nextTitle ? { title: nextTitle } : {})
      });
      onSpecimenUpdated(updated);
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setGuessInput('');
      }
    } catch (err) {
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setSpecimenError(
          targetId,
          formatMobileError(err, 'Could not identify this specimen right now.')
        );
      }
    } finally {
      identifyingInFlightRef.current.delete(targetId);
      if (mountedRef.current) {
        setIdentifyingById((prev) => removeFlag(prev, targetId));
      }
    }
  };

  const handleGuessSubmit = () => {
    const trimmed = guessInput.trim();
    if (!trimmed || isIdentifying) {
      return;
    }
    void runIdentify({ userGuess: trimmed, revealImmediately: false });
  };

  const handleRevealAnswer = async () => {
    const targetAnalysis = specimen.aiAnalysis;
    if (!targetAnalysis) {
      return;
    }
    const targetId = specimen.id;
    if (revealingInFlightRef.current.has(targetId) || revealingById[targetId]) {
      return;
    }

    revealingInFlightRef.current.add(targetId);
    clearSpecimenError(targetId);
    setRevealingById((prev) => addFlag(prev, targetId));
    try {
      const fresh = await storage.getSpecimen(targetId);
      if (!fresh) {
        return;
      }
      const analysisToReveal = fresh.aiAnalysis ?? targetAnalysis;
      const nextTitle = !fresh.title.trim() ? analysisToReveal.title : undefined;
      const updated = await storage.updateSpecimen(targetId, {
        aiAnalysis: {
          ...analysisToReveal,
          revealed: true
        },
        ...(nextTitle ? { title: nextTitle } : {})
      });
      onSpecimenUpdated(updated);
    } catch (err) {
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setSpecimenError(
          targetId,
          formatMobileError(err, 'Could not reveal the answer right now.')
        );
      }
    } finally {
      revealingInFlightRef.current.delete(targetId);
      if (mountedRef.current) {
        setRevealingById((prev) => removeFlag(prev, targetId));
      }
    }
  };

  const handleCheckQuestStep = async () => {
    const targetQuestStep = activeQuestStep;
    if (!targetQuestStep || specimen.type !== 'photo' || !hasApiKey) {
      return;
    }
    const targetSpecimen = specimen;
    const targetId = targetSpecimen.id;
    const feedbackKey = `${targetId}:${targetQuestStep.questId}:${targetQuestStep.stepId}`;
    if (checkingQuestInFlightRef.current.has(targetId) || checkingQuestById[targetId]) {
      return;
    }

    checkingQuestInFlightRef.current.add(targetId);
    clearSpecimenError(targetId);
    setCheckingQuestById((prev) => addFlag(prev, targetId));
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
      const imageBase64 = await readSpecimenPhotoBase64(storage, targetSpecimen.fileName);
      const result = await provider.verifyQuestStep({
        imageBase64,
        mimeType: targetSpecimen.mimeType,
        questTitle: targetQuestStep.questTitle,
        stepPrompt: targetQuestStep.stepPrompt,
        ageLevel: settings.ageLevel
      });

      if (mountedRef.current) {
        setQuestFeedbackByKey((prev) =>
          setEntry(prev, feedbackKey, { matches: result.matches, feedback: result.feedback })
        );
      }

      if (result.matches) {
        const fresh = await storage.getSpecimen(targetId);
        const updatedQuest = await storage.setQuestStepCompletion({
          questId: targetQuestStep.questId,
          stepId: targetQuestStep.stepId,
          completed: true,
          ...(fresh ? { specimenId: targetId } : {}),
          verifiedByAI: true
        });
        onQuestVerified?.(updatedQuest, fresh ?? undefined);
      }
    } catch (err) {
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setSpecimenError(
          targetId,
          formatMobileError(err, 'Could not check this quest step right now.')
        );
      }
    } finally {
      checkingQuestInFlightRef.current.delete(targetId);
      if (mountedRef.current) {
        setCheckingQuestById((prev) => removeFlag(prev, targetId));
      }
    }
  };

  const handleChatSubmit = async () => {
    const trimmed = chatInput.trim();
    const targetAnalysis = specimen.aiAnalysis;
    if (!trimmed || !targetAnalysis?.revealed || !hasApiKey) {
      return;
    }
    const targetId = specimen.id;
    const baseHistory = specimen.chatHistory;
    if (sendingChatInFlightRef.current.has(targetId) || sendingChatById[targetId]) {
      return;
    }

    sendingChatInFlightRef.current.add(targetId);
    clearSpecimenError(targetId);
    setSendingChatById((prev) => addFlag(prev, targetId));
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
        specimenTitle: targetAnalysis.title,
        analysisSummary: targetAnalysis.summary,
        history: baseHistory,
        question: trimmed,
        ageLevel: settings.ageLevel
      });

      const fresh = await storage.getSpecimen(targetId);
      if (!fresh || !fresh.aiAnalysis?.revealed) {
        return;
      }
      const historyToAppend = fresh.chatHistory;
      const now = new Date().toISOString();
      const nextHistory: ChatMessage[] = [
        ...historyToAppend,
        { id: generateUuid(), role: 'user', content: trimmed, createdAt: now },
        { id: generateUuid(), role: 'assistant', content: response.reply, createdAt: now }
      ];
      const updated = await storage.updateSpecimen(targetId, { chatHistory: nextHistory });
      onSpecimenUpdated(updated);
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setChatInput('');
      }
    } catch (err) {
      if (mountedRef.current && activeSpecimenIdRef.current === targetId) {
        setSpecimenError(
          targetId,
          formatMobileError(err, 'Could not send your follow-up question.')
        );
      }
    } finally {
      sendingChatInFlightRef.current.delete(targetId);
      if (mountedRef.current) {
        setSendingChatById((prev) => removeFlag(prev, targetId));
      }
    }
  };

  if (specimen.type === 'video' && !analysis) {
    return (
      <View style={styles.infoCard}>
        <Text style={styles.infoBody}>
          AI Discovery works on photo captures. Capture a photo in Live Scope to identify a
          specimen.
        </Text>
      </View>
    );
  }

  if (isIdentifying) {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="large" color={theme.colors.teal} />
        <Text style={styles.loadingTitle}>Looking closely at your specimen...</Text>
        <Text style={styles.loadingBody}>
          Your photo is already saved safely in your Field Notebook.
        </Text>
      </View>
    );
  }

  if (!analysis) {
    return (
      <View style={styles.stack}>
        {errorMessage ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <AlertCircle size={18} color={theme.colors.danger} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {!hasApiKey ? (
          <View style={styles.offlineCard}>
            <View style={styles.iconCircle}>
              <WifiOff size={22} color={theme.colors.textSecondary} />
            </View>
            <Text style={styles.cardHeading}>Saved Locally &amp; Offline</Text>
            <Text style={styles.cardBodyCenter}>
              Add an AI API key in Settings whenever you want instant identification and follow-up
              questions.
            </Text>
            <TouchableOpacity
              style={styles.indigoButton}
              onPress={onOpenSettings}
              accessibilityRole="button"
            >
              <Settings size={18} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>Open Settings</Text>
            </TouchableOpacity>
          </View>
        ) : guessFirstMode || showOptionalGuess ? (
          <View style={styles.guessCard}>
            <View style={styles.inlineRow}>
              <HelpCircle size={20} color="#92400E" />
              <Text style={styles.guessTitle}>What do you think this is?</Text>
            </View>
            <Text style={styles.guessSubtitle}>
              Make a scientist&apos;s guess first, then check how close you are!
            </Text>
            <TextInput
              style={styles.textInput}
              value={guessInput}
              onChangeText={setGuessInput}
              placeholder="Type your guess (e.g., leaf vein, salt cube)..."
              placeholderTextColor={theme.colors.textMuted}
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
                <Text style={styles.primaryButtonText}>Submit Guess</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryButton}
                disabled={isIdentifying}
                onPress={() => void runIdentify({ revealImmediately: true })}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Skip &amp; Identify</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.readyCard}>
            <View style={styles.iconCircle}>
              <Sparkles size={22} color={theme.colors.tealDark} />
            </View>
            <Text style={styles.cardHeading}>Ready to Discover</Text>
            <Text style={styles.cardBodyCenter}>
              Ask AI to identify this specimen tailored for ages {settings.ageLevel}.
            </Text>
            <TouchableOpacity
              style={[styles.tealButton, styles.fullWidth]}
              onPress={() => void runIdentify({ revealImmediately: true })}
              accessibilityRole="button"
            >
              <Sparkles size={18} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>Identify Specimen</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.linkButton}
              onPress={() => setShowOptionalGuess(true)}
              accessibilityRole="button"
            >
              <Text style={styles.linkButtonText}>Want to guess first?</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  }

  // CRITICAL Guess-First spoiler guard: while revealed === false, NEVER render
  // analysis.title, identification, summary, coolFacts, lookCloser, or follow-up chat.
  if (spoilerLocked) {
    return (
      <View style={styles.stack}>
        {errorMessage ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <AlertCircle size={18} color={theme.colors.danger} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        <View style={styles.mysteryCard}>
          <View style={styles.mysteryHeader}>
            <View style={styles.mysteryBadge}>
              <Sparkles size={14} color="#92400E" />
              <Text style={styles.mysteryBadgeText}>Mystery Specimen</Text>
            </View>
            <Text style={styles.mysteryStatus}>
              {analysis.guessCorrect ? 'You nailed it!' : 'Keep exploring!'}
            </Text>
          </View>

          {analysis.userGuess ? (
            <View style={styles.guessQuoteBox}>
              <Text style={styles.guessQuoteText}>
                Your guess:{' '}
                <Text style={styles.guessQuoteBold}>&ldquo;{analysis.userGuess}&rdquo;</Text>
              </Text>
            </View>
          ) : null}

          {analysis.guessFeedback ? (
            <Text style={styles.mysteryFeedback}>{analysis.guessFeedback}</Text>
          ) : null}

          <TouchableOpacity
            style={[styles.indigoButton, styles.fullWidth, isRevealing && styles.disabledButton]}
            disabled={isRevealing}
            onPress={() => void handleRevealAnswer()}
            accessibilityRole="button"
          >
            {isRevealing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Eye size={18} color="#FFFFFF" />
            )}
            <Text style={styles.primaryButtonText}>Reveal Answer</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const confidenceMeta = CONFIDENCE_META[analysis.confidence] ?? CONFIDENCE_META.medium;
  const isDifferentAgeLevel = analysis.ageLevel !== settings.ageLevel;

  return (
    <View style={styles.stack}>
      {errorMessage ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <AlertCircle size={18} color={theme.colors.danger} />
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      <View style={styles.analysisCard}>
        <View style={styles.analysisHeader}>
          <View style={styles.analysisTitleWrap}>
            <Text style={styles.whatIsItLabel}>What is it?</Text>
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
              {confidenceMeta.label}
            </Text>
          </View>
        </View>

        {analysis.confidence === 'low' ? (
          <View style={styles.tipBanner}>
            <AlertCircle size={16} color={theme.colors.danger} />
            <Text style={styles.tipBannerText}>
              This photo looks a little blurry or far away. Try adjusting focus, adding more light,
              or zooming closer for a clearer view.
            </Text>
          </View>
        ) : null}

        {analysis.guessFeedback ? (
          <View
            style={[
              styles.hypothesisBox,
              analysis.guessCorrect ? styles.hypothesisCorrect : styles.hypothesisOther
            ]}
          >
            <Text style={styles.hypothesisText}>
              <Text style={styles.hypothesisBold}>
                {analysis.guessCorrect ? 'Great guess! ' : 'Your hypothesis: '}
              </Text>
              {analysis.guessFeedback}
            </Text>
          </View>
        ) : null}

        <Text style={styles.summaryText}>{analysis.summary}</Text>

        <View style={styles.metaRow}>
          <Text style={styles.metaText}>
            {analysis.provider} • Ages {analysis.ageLevel}
          </Text>
          {hasApiKey && specimen.type === 'photo' ? (
            <TouchableOpacity
              style={[
                isDifferentAgeLevel ? styles.reExplainIndigoButton : styles.secondaryButton,
                isIdentifying && styles.disabledButton
              ]}
              disabled={isIdentifying}
              onPress={() => void runIdentify({ revealImmediately: true })}
              accessibilityRole="button"
            >
              <RefreshCw
                size={16}
                color={isDifferentAgeLevel ? '#FFFFFF' : theme.colors.indigo}
              />
              <Text
                style={
                  isDifferentAgeLevel
                    ? styles.reExplainIndigoText
                    : styles.reExplainOutlineText
                }
              >
                Re-explain for {settings.ageLevel}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {analysis.coolFacts.length > 0 ? (
        <View style={styles.factsCard}>
          <View style={styles.inlineRow}>
            <Lightbulb size={18} color={theme.colors.indigo} />
            <Text style={styles.factsTitle}>Cool Facts</Text>
          </View>
          {analysis.coolFacts.map((fact, idx) => (
            <Text key={`${idx}-${fact.slice(0, 12)}`} style={styles.bulletText}>
              • {fact}
            </Text>
          ))}
        </View>
      ) : null}

      {analysis.lookCloser.length > 0 ? (
        <View style={styles.lookCloserCard}>
          <View style={styles.inlineRow}>
            <Search size={18} color={theme.colors.tealDark} />
            <Text style={styles.lookCloserTitle}>Look Closer</Text>
          </View>
          {analysis.lookCloser.map((tip, idx) => (
            <Text key={`${idx}-${tip.slice(0, 12)}`} style={styles.bulletText}>
              • {tip}
            </Text>
          ))}
        </View>
      ) : null}

      {activeQuestStep && specimen.type === 'photo' ? (
        <View style={styles.questCard}>
          <View style={styles.inlineRow}>
            <Compass size={18} color="#92400E" />
            <Text style={styles.questTitle} numberOfLines={1}>
              Active Quest • {activeQuestStep.questTitle}
            </Text>
          </View>
          <Text style={styles.questPrompt}>{activeQuestStep.stepPrompt}</Text>
          <TouchableOpacity
            style={[
              styles.amberButton,
              (!hasApiKey || isCheckingQuest) && styles.disabledButton
            ]}
            disabled={!hasApiKey || isCheckingQuest}
            onPress={() => void handleCheckQuestStep()}
            accessibilityRole="button"
          >
            {isCheckingQuest ? (
              <ActivityIndicator size="small" color={theme.colors.slate} />
            ) : (
              <CheckCircle2 size={18} color={theme.colors.slate} />
            )}
            <Text style={styles.amberButtonText}>Check Quest Step</Text>
          </TouchableOpacity>
          {questFeedback ? (
            <View
              style={[
                styles.questFeedbackBox,
                questFeedback.matches ? styles.questMatch : styles.questMiss
              ]}
            >
              <Text style={styles.questFeedbackTitle}>
                {questFeedback.matches ? 'Quest Step Verified!' : 'Almost there!'}
              </Text>
              <Text style={styles.questFeedbackBody}>{questFeedback.feedback}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.chatCard}>
        <View style={styles.inlineRow}>
          <MessageCircle size={18} color={theme.colors.indigo} />
          <Text style={styles.chatTitle}>Follow-up Questions</Text>
        </View>

        {specimen.chatHistory.length > 0 ? (
          <View style={styles.chatList}>
            {specimen.chatHistory.map((msg) => (
              <View
                key={msg.id}
                style={[
                  styles.chatBubble,
                  msg.role === 'user' ? styles.chatUser : styles.chatAssistant
                ]}
              >
                <Text
                  style={[styles.chatText, msg.role === 'user' && styles.chatUserText]}
                >
                  {msg.content}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {hasApiKey ? (
          <View style={styles.chatInputRow}>
            <TextInput
              style={[styles.textInput, styles.chatInput]}
              value={chatInput}
              onChangeText={setChatInput}
              placeholder="Ask a follow-up question..."
              placeholderTextColor={theme.colors.textMuted}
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
              accessibilityLabel="Send follow-up question"
            >
              {isSendingChat ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Send size={18} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.offlineChatBar}>
            <Text style={styles.offlineChatText}>Add an API key to ask follow-up questions.</Text>
            <TouchableOpacity
              style={styles.linkButton}
              onPress={onOpenSettings}
              accessibilityRole="button"
            >
              <Text style={styles.linkButtonText}>Open Settings</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: theme.spacing.md
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm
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
    padding: theme.spacing.md
  },
  infoBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: 'center'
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
  iconCircle: {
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
  fullWidth: {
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
  reExplainIndigoButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigo,
    paddingHorizontal: theme.spacing.md
  },
  reExplainIndigoText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  reExplainOutlineText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.indigo
  },
  amberButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amber,
    paddingHorizontal: theme.spacing.md
  },
  amberButtonText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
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
  disabledButton: {
    opacity: 0.5
  },
  mysteryCard: {
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    borderWidth: 1,
    borderColor: '#FDE68A'
  },
  mysteryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    flexWrap: 'wrap'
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
    backgroundColor: theme.colors.surface,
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
  analysisCard: {
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border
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
  whatIsItLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.teal,
    textTransform: 'uppercase'
  },
  analysisTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate,
    marginTop: 2
  },
  analysisIdentification: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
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
  tipBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.dangerLight,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm
  },
  tipBannerText: {
    ...theme.typography.caption,
    color: theme.colors.danger,
    flex: 1
  },
  hypothesisBox: {
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm
  },
  hypothesisCorrect: {
    backgroundColor: theme.colors.successLight,
    borderColor: '#BBF7D0'
  },
  hypothesisOther: {
    backgroundColor: theme.colors.amberLight,
    borderColor: '#FDE68A'
  },
  hypothesisText: {
    ...theme.typography.caption,
    color: theme.colors.slate
  },
  hypothesisBold: {
    fontWeight: '700'
  },
  summaryText: {
    ...theme.typography.body,
    color: theme.colors.text
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.surfaceMuted,
    paddingTop: theme.spacing.sm
  },
  metaText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  factsCard: {
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigoLight,
    borderWidth: 1,
    borderColor: '#C7D2FE'
  },
  factsTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.indigo
  },
  lookCloserCard: {
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.tealLight,
    borderWidth: 1,
    borderColor: '#99F6E4'
  },
  lookCloserTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.tealDark
  },
  bulletText: {
    ...theme.typography.body,
    color: theme.colors.text
  },
  questCard: {
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.amberLight,
    borderWidth: 1,
    borderColor: '#FDE68A'
  },
  questTitle: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: '#92400E',
    flex: 1
  },
  questPrompt: {
    ...theme.typography.body,
    color: theme.colors.slate
  },
  questFeedbackBox: {
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    padding: theme.spacing.sm,
    gap: 2
  },
  questMatch: {
    backgroundColor: theme.colors.successLight,
    borderColor: '#BBF7D0'
  },
  questMiss: {
    backgroundColor: theme.colors.surface,
    borderColor: '#FDE68A'
  },
  questFeedbackTitle: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  questFeedbackBody: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
  },
  chatCard: {
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  chatTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  chatList: {
    gap: theme.spacing.sm
  },
  chatBubble: {
    maxWidth: '90%',
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm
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
  offlineChatBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.background,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm
  },
  offlineChatText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    flex: 1
  }
});
