import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Compass,
  Lightbulb,
  Loader2,
  Microscope,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  QUEST_CATEGORIES,
  evaluateQuestProgress,
  filterQuests,
  isDifficultyMatchForAge,
  type QuestStatusFilter
} from '@max-scope/core/quest-helpers';
import { getSpecimenDisplayTitle } from '@max-scope/core/specimen-helpers';
import { localizeQuestWithProgress, type SupportedLocale, type TranslationKey } from '@shared/i18n';
import type {
  ActiveQuestStepRef,
  AgeLevel,
  QuestCategory,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { useI18n } from '../i18n/I18nContext';

export interface ScienceQuestsViewProps {
  quests: QuestWithProgress[];
  specimens: Specimen[];
  ageLevel?: AgeLevel;
  onActivateQuestStep: (step: ActiveQuestStepRef) => void;
  onQuestsChanged: () => Promise<void> | void;
  onQuestUpdated: (quest: QuestWithProgress) => void;
  onOpenSpecimenInNotebook: (specimenId: string) => void;
}

interface DraftStep {
  id?: string;
  prompt: string;
  hint: string;
  required?: boolean;
}

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: QuestStatusFilter; labelKey: TranslationKey }> = [
  { value: 'all', labelKey: 'quests.statusAll' },
  { value: 'in-progress', labelKey: 'quests.statusInProgress' },
  { value: 'completed', labelKey: 'quests.statusCompleted' },
  { value: 'assigned', labelKey: 'quests.statusAssigned' }
];

function categoryLabelKey(category: QuestCategory): TranslationKey {
  return `quests.category.${category}` as TranslationKey;
}

const BADGE_EMOJI_PRESETS = ['🔬', '🌿', '🧂', '💎', '🎨', '🐛', '⭐', '🧪'];

function mediaUrlFor(fileName: string): string {
  return `maxscope-media://file/${encodeURIComponent(fileName)}`;
}

function getSafeSpecimenLabel(
  specimen: Specimen,
  locale: SupportedLocale,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return t('specimen.mystery');
  }
  const hasExplicitTitle = Boolean(specimen.title.trim() || specimen.aiAnalysis?.title.trim());
  return hasExplicitTitle ? getSpecimenDisplayTitle(specimen, locale) : t('specimen.generic');
}

export function ScienceQuestsView({
  quests,
  specimens,
  ageLevel,
  onActivateQuestStep,
  onQuestsChanged,
  onQuestUpdated,
  onOpenSpecimenInNotebook
}: ScienceQuestsViewProps) {
  const { locale, t } = useI18n();
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);

  // Filters & expandable step tips state.
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<QuestStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<QuestCategory | 'all'>('all');
  const [expandedTips, setExpandedTips] = useState<Record<string, boolean>>({});

  // Delete confirmation state for custom quests.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Create / edit modal state.
  const [modalOpen, setModalOpen] = useState(false);
  const [editingQuestId, setEditingQuestId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftEmoji, setDraftEmoji] = useState('🔬');
  const [draftBadgeLabel, setDraftBadgeLabel] = useState('');
  const [draftSteps, setDraftSteps] = useState<DraftStep[]>([{ prompt: '', hint: '', required: true }]);
  const [savingQuest, setSavingQuest] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (!modalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen]);

  const specimenById = useMemo(() => {
    const map = new Map<string, Specimen>();
    for (const s of specimens) {
      map.set(s.id, s);
    }
    return map;
  }, [specimens]);

  const localizedQuests = useMemo(
    () => quests.map((quest) => localizeQuestWithProgress(quest, locale)),
    [quests, locale]
  );

  const availableCategories = useMemo(() => {
    const present = new Set<QuestCategory>();
    for (const quest of localizedQuests) {
      present.add(quest.category ?? 'custom');
    }
    return QUEST_CATEGORIES.filter((cat) => present.has(cat));
  }, [localizedQuests]);

  const filteredQuests = useMemo(
    () =>
      filterQuests(localizedQuests, {
        search: searchQuery,
        status: statusFilter,
        category: categoryFilter
      }),
    [localizedQuests, searchQuery, statusFilter, categoryFilter]
  );

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('all');
  };

  const toggleStepTips = (tipKey: string) => {
    setExpandedTips((prev) => ({ ...prev, [tipKey]: !prev[tipKey] }));
  };

  const stats = useMemo(() => {
    let totalSteps = 0;
    let completedSteps = 0;
    const earnedBadges: Array<{ id: string; emoji: string; label: string }> = [];

    for (const quest of localizedQuests) {
      const evaluated = evaluateQuestProgress(quest, quest.progress);
      totalSteps += quest.steps.length;
      completedSteps += evaluated.completedStepCount;
      if (evaluated.isComplete) {
        earnedBadges.push({
          id: quest.id,
          emoji: quest.badgeEmoji,
          label: quest.badgeLabel
        });
      }
    }

    const overallPercent = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

    return {
      totalSteps,
      completedSteps,
      totalPacks: localizedQuests.length,
      completedPacks: earnedBadges.length,
      earnedBadges,
      overallPercent
    };
  }, [localizedQuests]);

  const openCreateModal = () => {
    setEditingQuestId(null);
    setDraftTitle('');
    setDraftDescription('');
    setDraftEmoji('🔬');
    setDraftBadgeLabel('');
    setDraftSteps([{ prompt: '', hint: '', required: true }]);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (quest: QuestWithProgress) => {
    setEditingQuestId(quest.id);
    setDraftTitle(quest.title);
    setDraftDescription(quest.description);
    setDraftEmoji(quest.badgeEmoji);
    setDraftBadgeLabel(quest.badgeLabel);
    setDraftSteps(
      quest.steps.length > 0
        ? quest.steps.map((s) => ({
            id: s.id,
            prompt: s.prompt,
            hint: s.hint,
            required: s.required !== false
          }))
        : [{ prompt: '', hint: '', required: true }]
    );
    setModalError(null);
    setModalOpen(true);
  };

  const handleToggleStep = async (questId: string, stepId: string, currentlyCompleted: boolean) => {
    const key = `${questId}:${stepId}`;
    setViewError(null);
    setTogglingKey(key);
    try {
      const updated = await window.maxScope.setQuestStepCompletion({
        questId,
        stepId,
        completed: !currentlyCompleted
      });
      onQuestUpdated(updated);
    } catch (err) {
      setViewError(err instanceof Error ? err.message : t('quests.errUpdateProgress'));
    } finally {
      setTogglingKey(null);
    }
  };

  const handleConfirmDeleteQuest = async (questId: string) => {
    setViewError(null);
    setDeletingId(questId);
    try {
      await window.maxScope.deleteCustomQuest(questId);
      setConfirmDeleteId(null);
      await onQuestsChanged();
    } catch (err) {
      setViewError(err instanceof Error ? err.message : t('quests.errDelete'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleStepChange = (index: number, field: 'prompt' | 'hint', value: string) => {
    setDraftSteps((prev) =>
      prev.map((step, idx) => (idx === index ? { ...step, [field]: value } : step))
    );
  };

  const handleStepRequiredChange = (index: number, required: boolean) => {
    setDraftSteps((prev) =>
      prev.map((step, idx) => (idx === index ? { ...step, required } : step))
    );
  };

  const handleAddStep = () => {
    setDraftSteps((prev) => [...prev, { prompt: '', hint: '', required: true }]);
  };

  const handleRemoveStep = (index: number) => {
    setDraftSteps((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  };

  const handleSaveQuest = async (e: FormEvent) => {
    e.preventDefault();
    const title = draftTitle.trim();
    if (!title) {
      setModalError(t('quests.errTitleRequired'));
      return;
    }

    const validSteps = draftSteps
      .map((step) => ({
        ...(step.id ? { id: step.id } : {}),
        prompt: step.prompt.trim(),
        hint: step.hint.trim(),
        ...(step.required === false ? { required: false } : {})
      }))
      .filter((step) => step.prompt.length > 0);

    if (validSteps.length === 0) {
      setModalError(t('quests.errStepRequired'));
      return;
    }

    setModalError(null);
    setSavingQuest(true);
    try {
      await window.maxScope.saveCustomQuest({
        ...(editingQuestId ? { id: editingQuestId } : {}),
        title,
        description: draftDescription.trim(),
        badgeEmoji: draftEmoji.trim() || '🔬',
        badgeLabel: draftBadgeLabel.trim() || title,
        steps: validSteps
      });
      await onQuestsChanged();
      setModalOpen(false);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : t('quests.errSave'));
    } finally {
      setSavingQuest(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      {/* Progress & Earned Badges Header */}
      <header className="rounded-2xl border border-lab-border bg-lab-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-lab-amber">
              <Compass className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-bold leading-tight text-slate-900">
                {t('quests.title')}
              </h1>
              <p className="text-xs text-slate-500">{t('quests.subtitle')}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-lab-indigo px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-600"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('quests.newQuest')}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-lab-border bg-slate-50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {t('quests.stepsFound')}
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">
              {t('quests.stepsCount', {
                completed: stats.completedSteps,
                total: stats.totalSteps
              })}
            </p>
          </div>

          <div className="rounded-xl border border-lab-border bg-slate-50 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {t('quests.questPacks')}
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">
              {t('quests.packsCount', {
                completed: stats.completedPacks,
                total: stats.totalPacks
              })}
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5">
            <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-800">
              <Award className="h-3.5 w-3.5" aria-hidden="true" />
              {t('quests.badgesEarned', { count: stats.earnedBadges.length })}
            </p>
            {stats.earnedBadges.length === 0 ? (
              <p className="mt-1 text-xs text-amber-900/75">{t('quests.badgesEmpty')}</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {stats.earnedBadges.map((badge) => (
                  <span
                    key={badge.id}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-slate-800 shadow-sm"
                  >
                    <span aria-hidden="true">{badge.emoji}</span>
                    {badge.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-gradient-to-r from-lab-teal to-lab-indigo transition-all duration-300"
              style={{ width: `${stats.overallPercent}%` }}
            />
          </div>
          <span className="text-xs font-bold tabular-nums text-slate-600">
            {stats.overallPercent}%
          </span>
        </div>
      </header>

      {/* Search & Filter Toolbar */}
      <section className="flex flex-col gap-3 rounded-2xl border border-lab-border bg-lab-surface p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('quests.searchPlaceholder')}
              aria-label={t('quests.searchAriaLabel')}
              className="w-full rounded-xl border border-lab-border bg-slate-50 py-2 pe-9 ps-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t('notebook.clearSearch')}
                onClick={() => setSearchQuery('')}
                className="absolute end-2.5 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label={t('quests.statusFilterAriaLabel')}
            className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1"
          >
            {STATUS_FILTER_OPTIONS.map((option) => {
              const active = statusFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(option.value)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>
        </div>

        <div
          role="group"
          aria-label={t('quests.categoryFilterAriaLabel')}
          className="flex flex-wrap items-center gap-1.5"
        >
          <button
            type="button"
            aria-pressed={categoryFilter === 'all'}
            onClick={() => setCategoryFilter('all')}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
              categoryFilter === 'all'
                ? 'border-lab-teal bg-lab-teal text-white'
                : 'border-lab-border bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            {t('quests.category.all')}
          </button>
          {availableCategories.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? 'border-lab-teal bg-lab-teal text-white'
                    : 'border-lab-border bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {t(categoryLabelKey(cat))}
              </button>
            );
          })}
        </div>
      </section>

      {viewError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{viewError}</span>
        </div>
      )}

      {/* Quest Packs */}
      {filteredQuests.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-lab-border bg-lab-surface p-10 text-center">
          <Compass className="h-8 w-8 text-slate-300" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-600">{t('quests.noMatches')}</p>
          <button
            type="button"
            onClick={clearFilters}
            className="rounded-xl border border-lab-border bg-white px-4 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            {t('quests.clearFilters')}
          </button>
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {filteredQuests.map((quest) => {
          const evaluated = evaluateQuestProgress(quest, quest.progress);
          const percent =
            quest.steps.length > 0
              ? Math.round((evaluated.completedStepCount / quest.steps.length) * 100)
              : 0;
          const confirmingDelete = confirmDeleteId === quest.id;
          const matchesAge = Boolean(ageLevel && isDifficultyMatchForAge(quest.difficulty, ageLevel));

          return (
            <article
              key={quest.id}
              className={`flex flex-col overflow-hidden rounded-2xl border bg-lab-surface shadow-sm transition ${
                evaluated.isMastered
                  ? 'border-amber-400 ring-1 ring-amber-200'
                  : evaluated.isComplete
                    ? 'border-emerald-300'
                    : 'border-lab-border'
              }`}
            >
              {/* Card Header */}
              <div className="border-b border-lab-border bg-slate-50/70 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white text-2xl shadow-sm">
                      <span aria-hidden="true">{quest.badgeEmoji}</span>
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="text-base font-bold text-slate-900">{quest.title}</h2>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            quest.builtIn
                              ? 'bg-teal-50 text-lab-teal'
                              : 'bg-indigo-50 text-lab-indigo'
                          }`}
                        >
                          {quest.builtIn ? t('quests.starterPack') : t('quests.customQuest')}
                        </span>
                        {quest.category && (
                          <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {t(categoryLabelKey(quest.category))}
                          </span>
                        )}
                        {quest.difficulty && (
                          <span
                            data-age-match={matchesAge ? 'true' : 'false'}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              matchesAge
                                ? 'bg-lab-indigo text-white ring-1 ring-indigo-300'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {quest.difficulty === 'all'
                              ? t('quests.difficultyAll')
                              : quest.difficulty}
                          </span>
                        )}
                        {quest.estimatedMinutes !== undefined && quest.estimatedMinutes > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                            {t('quests.estimatedMinutes', { minutes: quest.estimatedMinutes })}
                          </span>
                        )}
                        {evaluated.isMastered && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 ring-1 ring-amber-300">
                            {t('quests.masteredRibbon')}
                          </span>
                        )}
                        {evaluated.isComplete && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            <Award className="h-3 w-3" aria-hidden="true" />
                            {quest.badgeLabel}
                          </span>
                        )}
                      </div>
                      {quest.description && (
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">
                          {quest.description}
                        </p>
                      )}
                    </div>
                  </div>

                  {!quest.builtIn && (
                    <div className="flex shrink-0 items-center gap-1">
                      {confirmingDelete ? (
                        <div className="flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
                          <button
                            type="button"
                            disabled={deletingId === quest.id}
                            onClick={() => void handleConfirmDeleteQuest(quest.id)}
                            className="rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                          >
                            {t('common.confirmDelete')}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === quest.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label={t('common.edit')}
                            title={t('quests.editQuest')}
                            onClick={() => openEditModal(quest)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-lab-border bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={t('common.delete')}
                            title={t('quests.deleteQuest')}
                            onClick={() => setConfirmDeleteId(quest.id)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 transition hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {quest.safetyNote && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                    <div>
                      <span className="font-bold">{t('quests.safetyNoteTitle')}: </span>
                      <span>{quest.safetyNote}</span>
                    </div>
                  </div>
                )}

                <div className="mt-3 flex items-center gap-2.5">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        evaluated.isComplete ? 'bg-emerald-500' : 'bg-lab-amber'
                      }`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-bold tabular-nums text-slate-600">
                    {evaluated.completedStepCount} / {quest.steps.length}
                  </span>
                </div>
              </div>

              {/* Steps Checklist */}
              <ul className="flex flex-1 flex-col divide-y divide-slate-100">
                {quest.steps.map((step) => {
                  const stepProgress = quest.progress[step.id];
                  const isCompleted = Boolean(stepProgress?.completed);
                  const isBonus = step.required === false;
                  const tipKey = `${quest.id}:${step.id}`;
                  const isToggling = togglingKey === tipKey;
                  const hasTips = Boolean(
                    step.magnificationTip || step.lightingTip || step.discussionQuestion
                  );
                  const tipsOpen = Boolean(expandedTips[tipKey]);
                  const linkedSpecimen = stepProgress?.specimenId
                    ? specimenById.get(stepProgress.specimenId)
                    : undefined;

                  return (
                    <li
                      key={step.id}
                      className={`flex flex-col gap-2.5 p-4 transition ${
                        isCompleted ? 'bg-emerald-50/35' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="mt-0.5 shrink-0">
                          {isCompleted ? (
                            <CheckCircle2
                              className="h-5 w-5 text-emerald-600"
                              aria-label={t('quests.completedAria')}
                            />
                          ) : (
                            <Circle
                              className="h-5 w-5 text-slate-300"
                              aria-label={t('quests.incompleteAria')}
                            />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p
                              className={`text-sm font-semibold leading-snug ${
                                isCompleted ? 'text-slate-600 line-through' : 'text-slate-900'
                              }`}
                            >
                              {step.prompt}
                            </p>
                            {isBonus && (
                              <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                {t('quests.bonusStepBadge')}
                              </span>
                            )}
                            {isCompleted && stepProgress?.verifiedByAI && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold text-lab-teal">
                                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                {t('quests.aiVerified')}
                              </span>
                            )}
                          </div>
                          {step.hint && (
                            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                              {t('quests.hintPrefix', { hint: step.hint })}
                            </p>
                          )}

                          {hasTips && (
                            <div className="mt-2">
                              <button
                                type="button"
                                aria-expanded={tipsOpen}
                                onClick={() => toggleStepTips(tipKey)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                              >
                                <Lightbulb className="h-3 w-3 text-amber-500" aria-hidden="true" />
                                {tipsOpen ? t('quests.hideTips') : t('quests.showTips')}
                                {tipsOpen ? (
                                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                                )}
                              </button>

                              {tipsOpen && (
                                <div className="mt-1.5 space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                                  {step.magnificationTip && (
                                    <p>
                                      <span className="font-bold text-slate-800">
                                        {t('quests.magnificationTipLabel')}:{' '}
                                      </span>
                                      {step.magnificationTip}
                                    </p>
                                  )}
                                  {step.lightingTip && (
                                    <p>
                                      <span className="font-bold text-slate-800">
                                        {t('quests.lightingTipLabel')}:{' '}
                                      </span>
                                      {step.lightingTip}
                                    </p>
                                  )}
                                  {step.discussionQuestion && (
                                    <p>
                                      <span className="font-bold text-slate-800">
                                        {t('quests.discussionQuestionLabel')}:{' '}
                                      </span>
                                      {step.discussionQuestion}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {linkedSpecimen && (
                            <button
                              type="button"
                              onClick={() => onOpenSpecimenInNotebook(linkedSpecimen.id)}
                              className="mt-2 inline-flex items-center gap-2 rounded-lg border border-lab-border bg-white p-1 pe-2.5 text-start transition hover:border-lab-teal/50 hover:bg-teal-50/30"
                            >
                              <img
                                src={mediaUrlFor(
                                  linkedSpecimen.thumbnailFileName || linkedSpecimen.fileName
                                )}
                                alt={getSafeSpecimenLabel(linkedSpecimen, locale, t)}
                                className="h-8 w-8 rounded-md object-cover"
                              />
                              <span className="max-w-[160px] truncate text-xs font-semibold text-slate-700">
                                {getSafeSpecimenLabel(linkedSpecimen, locale, t)}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 ps-7">
                        <button
                          type="button"
                          onClick={() =>
                            onActivateQuestStep({
                              questId: quest.id,
                              questTitle: quest.title,
                              stepId: step.id,
                              stepPrompt: step.prompt
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-lab-teal/10 px-2.5 py-1 text-xs font-semibold text-lab-teal transition hover:bg-lab-teal/20"
                        >
                          <Microscope className="h-3.5 w-3.5" aria-hidden="true" />
                          {t('quests.startInLiveScope')}
                        </button>

                        <button
                          type="button"
                          disabled={isToggling}
                          onClick={() => void handleToggleStep(quest.id, step.id, isCompleted)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50 ${
                            isCompleted
                              ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {isToggling && (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          )}
                          {isCompleted ? t('common.undo') : t('quests.markComplete')}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </article>
          );
        })}
      </div>
      )}

      {/* Create / Edit Custom Quest Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setModalOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="custom-quest-modal-title"
            className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-lab-border bg-lab-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-lab-border px-5 py-3.5">
              <h2 id="custom-quest-modal-title" className="text-base font-bold text-slate-900">
                {editingQuestId ? t('quests.editModalTitle') : t('quests.createModalTitle')}
              </h2>
              <button
                type="button"
                aria-label={t('quests.closeModal')}
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveQuest} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {modalError && (
                  <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{modalError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="quest-title-input"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    {t('quests.titleLabel')}
                  </label>
                  <input
                    id="quest-title-input"
                    type="text"
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder={t('quests.titlePlaceholder')}
                    className="w-full rounded-lg border border-lab-border bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="quest-description-input"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    {t('quests.descriptionLabel')}
                  </label>
                  <textarea
                    id="quest-description-input"
                    rows={2}
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    placeholder={t('quests.descriptionPlaceholder')}
                    className="w-full rounded-lg border border-lab-border bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="quest-emoji-input"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      {t('quests.badgeEmojiLabel')}
                    </label>
                    <input
                      id="quest-emoji-input"
                      type="text"
                      value={draftEmoji}
                      onChange={(e) => setDraftEmoji(e.target.value)}
                      className="w-full rounded-lg border border-lab-border bg-slate-50 px-3 py-1.5 text-sm text-slate-900 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {BADGE_EMOJI_PRESETS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setDraftEmoji(emoji)}
                          className={`rounded-md border px-1.5 py-0.5 text-sm transition ${
                            draftEmoji === emoji
                              ? 'border-lab-indigo bg-indigo-50'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="quest-badge-label-input"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      {t('quests.badgeLabelLabel')}
                    </label>
                    <input
                      id="quest-badge-label-input"
                      type="text"
                      value={draftBadgeLabel}
                      onChange={(e) => setDraftBadgeLabel(e.target.value)}
                      placeholder={t('quests.badgeLabelPlaceholder')}
                      className="w-full rounded-lg border border-lab-border bg-slate-50 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                    />
                  </div>
                </div>

                {/* Ordered Steps */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {t('quests.stepsHeading')}
                    </h3>
                    <button
                      type="button"
                      onClick={handleAddStep}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-200"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('quests.addStep')}
                    </button>
                  </div>

                  {draftSteps.map((step, index) => (
                    <div
                      key={index}
                      className="rounded-xl border border-lab-border bg-slate-50 p-3"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700">
                          {t('quests.stepNumber', { number: index + 1 })}
                        </span>
                        {draftSteps.length > 1 && (
                          <button
                            type="button"
                            aria-label={t('quests.removeStepAria', { number: index + 1 })}
                            onClick={() => handleRemoveStep(index)}
                            className="text-xs font-semibold text-rose-600 hover:underline"
                          >
                            {t('common.remove')}
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div>
                          <label
                            htmlFor={`step-${index + 1}-prompt`}
                            className="sr-only"
                          >
                            {t('quests.stepPromptAria', { number: index + 1 })}
                          </label>
                          <input
                            id={`step-${index + 1}-prompt`}
                            type="text"
                            value={step.prompt}
                            onChange={(e) => handleStepChange(index, 'prompt', e.target.value)}
                            placeholder={t('quests.stepPromptPlaceholder')}
                            className="w-full rounded-lg border border-lab-border bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`step-${index + 1}-hint`}
                            className="sr-only"
                          >
                            {t('quests.stepHintAria', { number: index + 1 })}
                          </label>
                          <input
                            id={`step-${index + 1}-hint`}
                            type="text"
                            value={step.hint}
                            onChange={(e) => handleStepChange(index, 'hint', e.target.value)}
                            placeholder={t('quests.stepHintPlaceholder')}
                            className="w-full rounded-lg border border-lab-border bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-indigo focus:outline-none focus:ring-2 focus:ring-lab-indigo/20"
                          />
                        </div>

                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
                          <input
                            type="checkbox"
                            checked={step.required === false}
                            onChange={(e) => handleStepRequiredChange(index, !e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-lab-amber focus:ring-lab-amber"
                          />
                          <span>{t('quests.stepBonusLabel')}</span>
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-lab-border bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-lab-border bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingQuest}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-lab-indigo px-4 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-600 disabled:opacity-60"
                >
                  {savingQuest && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {t('quests.saveQuest')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
