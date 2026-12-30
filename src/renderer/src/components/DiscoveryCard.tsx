import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Eye,
  HelpCircle,
  Lightbulb,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  WifiOff
} from 'lucide-react';
import type {
  ActiveQuestStepRef,
  AIConfidence,
  AgeLevel,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { useI18n } from '../i18n/I18nContext';

const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]+Error:\s*)?/;

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const cleaned = raw.replace(IPC_ERROR_PREFIX, '').trim();
  return cleaned || fallback;
}

export interface DiscoveryCardProps {
  specimen: Specimen;
  activeQuestStep: ActiveQuestStepRef | null;
  ageLevel: AgeLevel;
  hasApiKey: boolean;
  isIdentifying?: boolean;
  errorMessage?: string | null;
  aiImageBase64?: string;
  aiImageMimeType?: string;
  guessFirstMode?: boolean;
  onOpenSettings: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onQuestVerified?: (quest: QuestWithProgress, specimen: Specimen) => void;
  onReExplain?: () => void;
  onErrorClear?: () => void;
}

const CONFIDENCE_STYLES: Record<
  AIConfidence,
  { labelKey: 'discovery.confidenceHigh' | 'discovery.confidenceMedium' | 'discovery.confidenceLow'; className: string }
> = {
  high: {
    labelKey: 'discovery.confidenceHigh',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200'
  },
  medium: {
    labelKey: 'discovery.confidenceMedium',
    className: 'bg-amber-50 text-amber-700 border-amber-200'
  },
  low: {
    labelKey: 'discovery.confidenceLow',
    className: 'bg-rose-50 text-rose-700 border-rose-200'
  }
};

export function DiscoveryCard({
  specimen,
  activeQuestStep,
  ageLevel,
  hasApiKey,
  isIdentifying = false,
  errorMessage = null,
  aiImageBase64,
  aiImageMimeType,
  guessFirstMode = false,
  onOpenSettings,
  onSpecimenUpdated,
  onQuestVerified,
  onReExplain,
  onErrorClear
}: DiscoveryCardProps) {
  const { locale, t } = useI18n();
  const [guessInput, setGuessInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [showOptionalGuess, setShowOptionalGuess] = useState(false);

  const [submittingAction, setSubmittingAction] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [reExplaining, setReExplaining] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [checkingQuest, setCheckingQuest] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [questFeedback, setQuestFeedback] = useState<{
    matches: boolean;
    feedback: string;
  } | null>(null);

  useEffect(() => {
    setGuessInput('');
    setChatInput('');
    setShowOptionalGuess(false);
    setActionError(null);
    setQuestFeedback(null);
  }, [specimen.id]);

  useEffect(() => {
    setQuestFeedback(null);
  }, [activeQuestStep?.questId, activeQuestStep?.stepId]);

  const analysis = specimen.aiAnalysis;
  const combinedError = errorMessage || actionError;

  const clearErrors = () => {
    setActionError(null);
    onErrorClear?.();
  };

  const runIdentify = async (opts: { userGuess?: string; revealImmediately: boolean }) => {
    clearErrors();
    setSubmittingAction(true);
    try {
      const updated = await window.maxScope.identifySpecimen({
        specimenId: specimen.id,
        imageBase64: aiImageBase64 ?? '',
        mimeType: aiImageMimeType ?? specimen.mimeType,
        ageLevel,
        locale,
        ...(opts.userGuess ? { userGuess: opts.userGuess } : {}),
        revealImmediately: opts.revealImmediately
      });
      onSpecimenUpdated(updated);
      setGuessInput('');
    } catch (err) {
      setActionError(formatErrorMessage(err, t('discovery.identifyFailed')));
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleGuessSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = guessInput.trim();
    if (!trimmed) return;
    await runIdentify({ userGuess: trimmed, revealImmediately: false });
  };

  const handleRevealAnswer = async () => {
    if (!analysis) return;
    clearErrors();
    setRevealing(true);
    try {
      const nextTitle = !specimen.title.trim() ? analysis.title : undefined;
      const updated = await window.maxScope.updateSpecimen(specimen.id, {
        aiAnalysis: {
          ...analysis,
          revealed: true
        },
        ...(nextTitle ? { title: nextTitle } : {})
      });
      onSpecimenUpdated(updated);
    } catch (err) {
      setActionError(formatErrorMessage(err, t('discovery.revealFailed')));
    } finally {
      setRevealing(false);
    }
  };

  const handleReExplain = async () => {
    if (onReExplain) {
      onReExplain();
      return;
    }
    clearErrors();
    setReExplaining(true);
    try {
      const updated = await window.maxScope.identifySpecimen({
        specimenId: specimen.id,
        imageBase64: aiImageBase64 ?? '',
        mimeType: aiImageMimeType ?? specimen.mimeType,
        ageLevel,
        locale,
        revealImmediately: true
      });
      onSpecimenUpdated(updated);
    } catch (err) {
      setActionError(formatErrorMessage(err, t('discovery.reExplainFailed')));
    } finally {
      setReExplaining(false);
    }
  };

  const handleCheckQuestStep = async () => {
    if (!activeQuestStep) return;
    clearErrors();
    setCheckingQuest(true);
    try {
      const result = await window.maxScope.verifyQuestStep({
        specimenId: specimen.id,
        imageBase64: aiImageBase64 ?? '',
        mimeType: aiImageMimeType ?? specimen.mimeType,
        questId: activeQuestStep.questId,
        stepId: activeQuestStep.stepId,
        ageLevel,
        locale
      });
      setQuestFeedback({ matches: result.matches, feedback: result.feedback });
      if (result.matches && result.quest) {
        onQuestVerified?.(result.quest, specimen);
      }
    } catch (err) {
      setActionError(formatErrorMessage(err, t('discovery.verifyQuestFailed')));
    } finally {
      setCheckingQuest(false);
    }
  };

  const handleChatSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || !hasApiKey) return;
    clearErrors();
    setSendingChat(true);
    try {
      const updated = await window.maxScope.followUpChat({
        specimenId: specimen.id,
        question: trimmed,
        ageLevel,
        locale
      });
      onSpecimenUpdated(updated);
      setChatInput('');
    } catch (err) {
      setActionError(formatErrorMessage(err, t('discovery.chatSendFailed')));
    } finally {
      setSendingChat(false);
    }
  };

  if (specimen.type === 'video' && !analysis) {
    return (
      <div className="rounded-xl border border-lab-border bg-slate-50 p-4 text-center text-xs text-slate-600">
        {t('discovery.videoNotSupported')}
      </div>
    );
  }

  if (isIdentifying) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-8 text-center">
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-white text-lab-teal shadow-sm">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        </div>
        <p className="text-sm font-bold text-slate-900">{t('discovery.identifyingTitle')}</p>
        <p className="mt-1 text-xs text-slate-600">{t('discovery.identifyingBody')}</p>
      </div>
    );
  }

  if (!analysis) {
    return (
      <div className="flex flex-col gap-3">
        {combinedError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t('discovery.errorTitle')}</p>
              <p className="mt-0.5 break-words">{combinedError}</p>
            </div>
          </div>
        )}

        {!hasApiKey ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
            <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-500 shadow-sm">
              <WifiOff className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">{t('discovery.offlineTitle')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {t('discovery.offlineBody')}
            </p>
            <button
              type="button"
              onClick={onOpenSettings}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-lab-indigo px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-600"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              {t('discovery.openSettings')}
            </button>
          </div>
        ) : guessFirstMode || showOptionalGuess ? (
          <form
            onSubmit={handleGuessSubmit}
            className="rounded-xl border border-amber-200 bg-amber-50/70 p-4"
          >
            <div className="flex items-center gap-2 text-amber-800">
              <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-bold">{t('discovery.guessHeading')}</h3>
            </div>
            <p className="mt-1 text-xs text-amber-900/80">{t('discovery.guessBody')}</p>
            <input
              type="text"
              value={guessInput}
              onChange={(e) => setGuessInput(e.target.value)}
              placeholder={t('discovery.guessPlaceholder')}
              maxLength={200}
              disabled={submittingAction}
              className="mt-3 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-teal focus:outline-none focus:ring-2 focus:ring-lab-teal/20"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={submittingAction || !guessInput.trim()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-lab-teal px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submittingAction ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t('discovery.submitGuess')}
              </button>
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => void runIdentify({ revealImmediately: true })}
                className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {t('discovery.skipAndIdentify')}
              </button>
            </div>
          </form>
        ) : (
          <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 text-center">
            <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-white text-lab-teal shadow-sm">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">{t('discovery.readyTitle')}</h3>
            <p className="mt-1 text-xs text-slate-600">
              {t('discovery.readyBody', { ageLevel })}
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => void runIdentify({ revealImmediately: true })}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-lab-teal px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60"
              >
                {submittingAction ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {t('discovery.identifySpecimen')}
              </button>
              <button
                type="button"
                onClick={() => setShowOptionalGuess(true)}
                className="text-xs font-semibold text-lab-indigo hover:underline"
              >
                {t('discovery.wantToGuessFirst')}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // CRITICAL: While revealed === false, NEVER render identification, title, summary, or coolFacts.
  if (!analysis.revealed) {
    return (
      <div className="flex flex-col gap-3">
        {combinedError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="break-words">{combinedError}</p>
          </div>
        )}

        <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50/60 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {t('specimen.mystery')}
            </span>
            <span className="text-[11px] font-semibold text-amber-700">
              {analysis.guessCorrect
                ? t('discovery.guessCorrectBadge')
                : t('discovery.guessKeepExploring')}
            </span>
          </div>

          {analysis.userGuess && (
            <p className="mt-3 rounded-lg bg-white/80 px-3 py-2 text-xs text-slate-700">
              {t('discovery.yourGuess')}{' '}
              <span className="font-semibold text-slate-900">&ldquo;{analysis.userGuess}&rdquo;</span>
            </p>
          )}

          {analysis.guessFeedback && (
            <p className="mt-3 text-sm font-medium leading-relaxed text-slate-800">
              {analysis.guessFeedback}
            </p>
          )}

          <button
            type="button"
            disabled={revealing}
            onClick={() => void handleRevealAnswer()}
            className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-lab-indigo px-3.5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-600 disabled:opacity-60"
          >
            {revealing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t('discovery.revealAnswer')}
          </button>
        </div>
      </div>
    );
  }

  const confidenceStyle = CONFIDENCE_STYLES[analysis.confidence] ?? CONFIDENCE_STYLES.medium;

  return (
    <div className="flex flex-col gap-3">
      {combinedError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="break-words">{combinedError}</p>
          </div>
        </div>
      )}

      {/* What is it? */}
      <section className="rounded-xl border border-lab-border bg-white p-3.5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-lab-teal">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {t('discovery.whatIsIt')}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${confidenceStyle.className}`}
          >
            {t(confidenceStyle.labelKey)}
          </span>
        </div>

        <h3 className="mt-1.5 text-base font-bold leading-snug text-slate-900">
          {analysis.title}
        </h3>
        <p className="text-xs font-medium text-slate-500">{analysis.identification}</p>

        {analysis.confidence === 'low' && (
          <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <p>{t('discovery.blurryTip')}</p>
          </div>
        )}

        {analysis.guessFeedback && (
          <div
            className={`mt-2.5 rounded-lg border px-2.5 py-2 text-[11px] ${
              analysis.guessCorrect
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            <span className="font-bold">
              {analysis.guessCorrect
                ? t('discovery.greatGuessPrefix')
                : t('discovery.hypothesisPrefix')}
            </span>
            {analysis.guessFeedback}
          </div>
        )}

        <p className="mt-2.5 text-xs leading-relaxed text-slate-700">{analysis.summary}</p>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[10px] text-slate-400">
          <span>
            {t('discovery.metaLine', { provider: analysis.provider, ageLevel: analysis.ageLevel })}
          </span>
          {hasApiKey && (
            <button
              type="button"
              disabled={reExplaining}
              onClick={() => void handleReExplain()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
                analysis.ageLevel !== ageLevel
                  ? 'bg-lab-indigo text-white shadow-sm hover:bg-indigo-600'
                  : 'border border-indigo-200 bg-indigo-50 text-lab-indigo hover:bg-indigo-100'
              }`}
            >
              {reExplaining ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
              )}
              {t('discovery.reExplainFor', { ageLevel })}
            </button>
          )}
        </div>
      </section>

      {/* Cool Facts */}
      {analysis.coolFacts.length > 0 && (
        <section className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
          <h4 className="flex items-center gap-1.5 text-xs font-bold text-lab-indigo">
            <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
            {t('discovery.coolFacts')}
          </h4>
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700">
            {analysis.coolFacts.map((fact, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-lab-indigo" />
                <span>{fact}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Look Closer */}
      {analysis.lookCloser.length > 0 && (
        <section className="rounded-xl border border-teal-100 bg-teal-50/50 p-3">
          <h4 className="flex items-center gap-1.5 text-xs font-bold text-lab-teal">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            {t('discovery.lookCloser')}
          </h4>
          <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-700">
            {analysis.lookCloser.map((tip, idx) => (
              <li key={idx} className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-lab-teal" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Active Quest Step verification */}
      {activeQuestStep && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <div className="flex items-start gap-2">
            <Compass className="mt-0.5 h-4 w-4 shrink-0 text-lab-amber" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                {t('discovery.activeQuestHeader', { questTitle: activeQuestStep.questTitle })}
              </p>
              <p className="mt-0.5 text-xs text-slate-800">{activeQuestStep.stepPrompt}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={checkingQuest || !hasApiKey}
            onClick={() => void handleCheckQuestStep()}
            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-lab-amber px-3 py-2 text-xs font-bold text-slate-950 shadow-sm transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {checkingQuest ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t('discovery.checkQuestStep')}
          </button>

          {questFeedback && (
            <div
              className={`mt-2.5 rounded-lg border px-2.5 py-2 text-xs ${
                questFeedback.matches
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-300 bg-white text-slate-700'
              }`}
            >
              <p className="font-bold">
                {questFeedback.matches
                  ? t('discovery.questVerified')
                  : t('discovery.questAlmostThere')}
              </p>
              <p className="mt-0.5">{questFeedback.feedback}</p>
            </div>
          )}
        </section>
      )}

      {/* Follow-up Chat */}
      <section className="rounded-xl border border-lab-border bg-white p-3 shadow-sm">
        <h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
          <MessageCircle className="h-3.5 w-3.5 text-lab-indigo" aria-hidden="true" />
          {t('discovery.followUpChat')}
        </h4>

        {specimen.chatHistory.length > 0 && (
          <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto pe-1">
            {specimen.chatHistory.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-xl px-2.5 py-1.5 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-lab-indigo text-white'
                      : 'bg-slate-100 text-slate-800'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleChatSubmit} className="mt-2.5 flex gap-1.5">
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={t('discovery.chatPlaceholder')}
            maxLength={500}
            disabled={!hasApiKey || sendingChat}
            className="min-w-0 flex-1 rounded-lg border border-lab-border bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20 disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            aria-label={t('common.send')}
            disabled={!hasApiKey || sendingChat || !chatInput.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg bg-lab-indigo px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sendingChat ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {t('common.send')}
          </button>
        </form>

        {!hasApiKey && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
            <span>{t('discovery.chatOfflineNote')}</span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 font-semibold text-lab-indigo hover:underline"
            >
              {t('discovery.openSettings')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
