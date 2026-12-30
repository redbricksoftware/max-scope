import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  Compass,
  FolderOpen,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Video,
  X
} from 'lucide-react';
import { getSpecimenDisplayTitle as getCoreSpecimenDisplayTitle } from '@max-scope/core/specimen-helpers';
import type { SupportedLocale } from '@shared/i18n';
import type {
  ActiveQuestStepRef,
  AgeLevel,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { useI18n } from '../i18n/I18nContext';
import { DiscoveryCard } from './DiscoveryCard';

export interface FieldNotebookViewProps {
  specimens: Specimen[];
  selectedSpecimenId: string | null;
  ageLevel: AgeLevel;
  hasApiKey: boolean;
  activeQuestStep: ActiveQuestStepRef | null;
  onSelectSpecimen: (specimenId: string | null) => void;
  onOpenSettings: () => void;
  onOpenLiveScope?: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onSpecimenDeleted: (specimenId: string) => void;
  onQuestVerified: (quest: QuestWithProgress, specimen: Specimen) => void;
}

type NotebookFilter = 'all' | 'photo' | 'video' | 'ai';

const FILTER_OPTIONS: Array<{
  value: NotebookFilter;
  labelKey: 'notebook.filterAll' | 'notebook.filterPhotos' | 'notebook.filterVideos' | 'notebook.filterAi';
}> = [
  { value: 'all', labelKey: 'notebook.filterAll' },
  { value: 'photo', labelKey: 'notebook.filterPhotos' },
  { value: 'video', labelKey: 'notebook.filterVideos' },
  { value: 'ai', labelKey: 'notebook.filterAi' }
];

const SAVE_DEBOUNCE_MS = 500;
const MIN_DETAIL_ZOOM = 1;
const MAX_DETAIL_ZOOM = 4;
const DETAIL_ZOOM_STEP = 0.5;

function mediaUrlFor(fileName: string): string {
  return `maxscope-media://file/${encodeURIComponent(fileName)}`;
}

function formatDurationMMSS(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]+Error:\s*)?/;

function formatErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const cleaned = raw.replace(IPC_ERROR_PREFIX, '').trim();
  return cleaned || fallback;
}

function getSpecimenDisplayTitle(
  specimen: Specimen,
  locale: SupportedLocale,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return t('specimen.mystery');
  }
  const hasExplicitTitle = Boolean(specimen.title.trim() || specimen.aiAnalysis?.title.trim());
  if (hasExplicitTitle) {
    return getCoreSpecimenDisplayTitle(specimen, locale);
  }
  return specimen.type === 'video' ? t('specimen.untitledVideo') : t('specimen.untitledPhoto');
}

function matchesSearchQuery(
  specimen: Specimen,
  queryLower: string,
  locale: SupportedLocale,
  t: ReturnType<typeof useI18n>['t']
): boolean {
  const haystacks: string[] = [
    specimen.title,
    specimen.notes,
    getSpecimenDisplayTitle(specimen, locale, t)
  ];

  // Spoiler guard: never match hidden AI analysis fields while unrevealed.
  if (specimen.aiAnalysis && specimen.aiAnalysis.revealed) {
    haystacks.push(
      specimen.aiAnalysis.title,
      specimen.aiAnalysis.identification,
      specimen.aiAnalysis.summary
    );
  }

  return haystacks.some((field) => field.toLowerCase().includes(queryLower));
}

interface SpecimenDetailProps {
  specimen: Specimen;
  ageLevel: AgeLevel;
  hasApiKey: boolean;
  activeQuestStep: ActiveQuestStepRef | null;
  onBack: () => void;
  onOpenSettings: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onSpecimenDeleted: (specimenId: string) => void;
  onQuestVerified: (quest: QuestWithProgress, specimen: Specimen) => void;
}

function SpecimenDetailView({
  specimen,
  ageLevel,
  hasApiKey,
  activeQuestStep,
  onBack,
  onOpenSettings,
  onSpecimenUpdated,
  onSpecimenDeleted,
  onQuestVerified
}: SpecimenDetailProps) {
  const { locale, t, formatDate } = useI18n();
  const [titleDraft, setTitleDraft] = useState(specimen.title);
  const [notesDraft, setNotesDraft] = useState(specimen.notes);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [photoZoom, setPhotoZoom] = useState(1);
  const [reExplaining, setReExplaining] = useState(false);
  const [reExplainError, setReExplainError] = useState<string | null>(null);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const debounceTimerRef = useRef<number | null>(null);
  const draftRef = useRef({
    specimenId: specimen.id,
    title: specimen.title,
    notes: specimen.notes,
    dirty: false
  });
  const onSpecimenUpdatedRef = useRef(onSpecimenUpdated);
  onSpecimenUpdatedRef.current = onSpecimenUpdated;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistDraft = useCallback(async (targetId: string, title: string, notes: string) => {
    if (mountedRef.current) {
      setSaveState('saving');
      setSaveError(null);
    }
    try {
      const updated = await window.maxScope.updateSpecimen(targetId, { title, notes });
      if (draftRef.current.specimenId === targetId && draftRef.current.title === title && draftRef.current.notes === notes) {
        draftRef.current.dirty = false;
      }
      onSpecimenUpdatedRef.current(updated);
      if (mountedRef.current) {
        setSaveState('saved');
      }
    } catch (err) {
      if (mountedRef.current) {
        setSaveState('error');
        setSaveError(formatErrorMessage(err, t('notebook.saveChangesError')));
      }
    }
  }, [t]);

  const flushPendingSave = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (draftRef.current.dirty) {
      const { specimenId, title, notes } = draftRef.current;
      draftRef.current.dirty = false;
      void persistDraft(specimenId, title, notes);
    }
  }, [persistDraft]);

  // Reset local editor state when switching to a different specimen.
  useEffect(() => {
    setTitleDraft(specimen.title);
    setNotesDraft(specimen.notes);
    setSaveState('idle');
    setSaveError(null);
    setPhotoZoom(1);
    setReExplaining(false);
    setReExplainError(null);
    setConfirmingDelete(false);
    setDeleting(false);
    setActionError(null);

    draftRef.current = {
      specimenId: specimen.id,
      title: specimen.title,
      notes: specimen.notes,
      dirty: false
    };

    return () => {
      flushPendingSave();
    };
    // Intentionally reset only when specimen.id changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specimen.id]);

  // Sync external title updates (e.g. auto-title after Guess-First reveal) when not actively dirty.
  useEffect(() => {
    if (!draftRef.current.dirty && specimen.id === draftRef.current.specimenId) {
      if (specimen.title !== titleDraft) {
        setTitleDraft(specimen.title);
        draftRef.current.title = specimen.title;
      }
      if (specimen.notes !== notesDraft) {
        setNotesDraft(specimen.notes);
        draftRef.current.notes = specimen.notes;
      }
    }
  }, [specimen.id, specimen.title, specimen.notes, titleDraft, notesDraft]);

  const scheduleSave = (nextTitle: string, nextNotes: string) => {
    draftRef.current = {
      specimenId: specimen.id,
      title: nextTitle,
      notes: nextNotes,
      dirty: true
    };
    setSaveState('saving');
    setSaveError(null);

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void persistDraft(specimen.id, nextTitle, nextNotes);
    }, SAVE_DEBOUNCE_MS);
  };

  const handleTitleChange = (value: string) => {
    setTitleDraft(value);
    scheduleSave(value, notesDraft);
  };

  const handleNotesChange = (value: string) => {
    setNotesDraft(value);
    scheduleSave(titleDraft, value);
  };

  const handleBackClick = () => {
    flushPendingSave();
    onBack();
  };

  const handleShowInFolder = async () => {
    setActionError(null);
    try {
      await window.maxScope.showItemInFolder(specimen.id);
    } catch (err) {
      setActionError(formatErrorMessage(err, t('notebook.openFolderError')));
    }
  };

  const handleConfirmDelete = async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    draftRef.current.dirty = false;
    setDeleting(true);
    setActionError(null);
    try {
      await window.maxScope.deleteSpecimen(specimen.id);
      onSpecimenDeleted(specimen.id);
      onBack();
    } catch (err) {
      setActionError(formatErrorMessage(err, t('notebook.deleteError')));
      setDeleting(false);
    }
  };

  const handleReExplain = async () => {
    setReExplainError(null);
    setReExplaining(true);
    try {
      const updated = await window.maxScope.identifySpecimen({
        specimenId: specimen.id,
        imageBase64: '',
        mimeType: specimen.mimeType,
        ageLevel,
        locale,
        revealImmediately: true
      });
      onSpecimenUpdated(updated);
    } catch (err) {
      setReExplainError(formatErrorMessage(err, t('discovery.reExplainFailed')));
    } finally {
      setReExplaining(false);
    }
  };

  const displayTitle = getSpecimenDisplayTitle(specimen, locale, t);
  const isUnrevealed = Boolean(specimen.aiAnalysis && !specimen.aiAnalysis.revealed);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      {/* Detail Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-lab-border bg-lab-surface px-4 py-3 shadow-sm">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={handleBackClick}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-lab-border bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
            {t('notebook.backToNotebook')}
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-slate-900">{displayTitle}</h1>
            <p className="text-[11px] text-slate-500">
              {specimen.type === 'video' ? t('common.videoClip') : t('common.photo')} ·{' '}
              {formatDate(specimen.createdAt) || formatTimestamp(specimen.createdAt)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleShowInFolder()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-lab-border bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {t('notebook.showInFolder')}
          </button>

          {confirmingDelete ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1">
              <span className="text-xs font-semibold text-rose-800">
                {t('common.deleteQuestion')}
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                {t('common.confirmDelete')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmingDelete(false)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              {t('common.delete')}
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Main Detail Split Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Media Stage */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-lab-border bg-lab-surface shadow-sm lg:col-span-7">
          {specimen.type === 'photo' && (
            <div className="flex items-center justify-between border-b border-lab-border bg-slate-50 px-3 py-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {t('notebook.specimenPreview')}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={t('common.zoomOut')}
                  disabled={photoZoom <= MIN_DETAIL_ZOOM}
                  onClick={() =>
                    setPhotoZoom((z) => Math.max(MIN_DETAIL_ZOOM, Math.round((z - DETAIL_ZOOM_STEP) * 100) / 100))
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-lab-border bg-white text-slate-700 transition hover:bg-slate-100 disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="min-w-[44px] text-center text-xs font-semibold tabular-nums text-slate-700">
                  {Math.round(photoZoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label={t('common.zoomIn')}
                  disabled={photoZoom >= MAX_DETAIL_ZOOM}
                  onClick={() =>
                    setPhotoZoom((z) => Math.min(MAX_DETAIL_ZOOM, Math.round((z + DETAIL_ZOOM_STEP) * 100) / 100))
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-lab-border bg-white text-slate-700 transition hover:bg-slate-100 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoZoom(1)}
                  className="ms-1 inline-flex h-7 items-center gap-1 rounded-md border border-lab-border bg-white px-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                  {t('common.fit')}
                </button>
              </div>
            </div>
          )}

          <div
            className={`relative flex max-h-[560px] min-h-[320px] flex-1 overflow-auto bg-lab-charcoal p-4 sm:min-h-[420px] ${
              specimen.type === 'photo' && photoZoom > 1
                ? 'items-start justify-start'
                : 'items-center justify-center'
            }`}
          >
            {specimen.type === 'video' ? (
              <video
                controls
                playsInline
                src={mediaUrlFor(specimen.fileName)}
                poster={
                  specimen.thumbnailFileName
                    ? mediaUrlFor(specimen.thumbnailFileName)
                    : undefined
                }
                className="max-h-[520px] w-full rounded-lg bg-black object-contain"
              />
            ) : (
              <img
                src={mediaUrlFor(specimen.fileName)}
                alt={displayTitle}
                style={
                  photoZoom > 1
                    ? {
                        width: `${photoZoom * 100}%`,
                        maxWidth: 'none',
                        maxHeight: 'none'
                      }
                    : undefined
                }
                className={`rounded-lg object-contain ${
                  photoZoom > 1 ? 'shrink-0' : 'max-h-[520px] max-w-full'
                }`}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-lab-border bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1 font-semibold">
                {specimen.type === 'video' ? (
                  <Video className="h-3.5 w-3.5 text-lab-indigo" aria-hidden="true" />
                ) : (
                  <Camera className="h-3.5 w-3.5 text-lab-teal" aria-hidden="true" />
                )}
                {specimen.type === 'video' ? t('common.video') : t('common.photo')}
              </span>
              {specimen.width > 0 && specimen.height > 0 && (
                <span className="tabular-nums">
                  {specimen.width}×{specimen.height}
                </span>
              )}
              {specimen.type === 'video' && specimen.durationMs !== undefined && (
                <span className="tabular-nums">{formatDurationMMSS(specimen.durationMs)}</span>
              )}
            </div>
            <span className="truncate font-mono text-[10px] text-slate-400">
              {specimen.fileName}
            </span>
          </div>
        </div>

        {/* Editable Notes & Discovery Panel */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          {/* Title & Notes Card */}
          <section className="rounded-2xl border border-lab-border bg-lab-surface p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">{t('notebook.fieldNotes')}</h2>
              <span className="text-[11px] font-medium">
                {saveState === 'saving' && (
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    {t('common.saving')}
                  </span>
                )}
                {saveState === 'saved' && (
                  <span className="inline-flex items-center gap-1 text-emerald-600">
                    <Check className="h-3 w-3" aria-hidden="true" />
                    {t('common.saved')}
                  </span>
                )}
                {saveState === 'error' && (
                  <span className="text-rose-600">{t('common.saveFailed')}</span>
                )}
              </span>
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label
                  htmlFor="specimen-title-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  {t('notebook.titleLabel')}
                </label>
                <input
                  id="specimen-title-input"
                  type="text"
                  value={titleDraft}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder={
                    isUnrevealed
                      ? t('notebook.titlePlaceholderMystery')
                      : t('notebook.titlePlaceholder')
                  }
                  className="w-full rounded-lg border border-lab-border bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-lab-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-teal/20"
                />
              </div>

              <div>
                <label
                  htmlFor="specimen-notes-input"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  {t('notebook.notesLabel')}
                </label>
                <textarea
                  id="specimen-notes-input"
                  rows={4}
                  value={notesDraft}
                  onChange={(e) => handleNotesChange(e.target.value)}
                  placeholder={t('notebook.notesPlaceholder')}
                  className="w-full resize-y rounded-lg border border-lab-border bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-lab-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-teal/20"
                />
              </div>

              {saveError && (
                <p className="text-xs font-medium text-rose-600">{saveError}</p>
              )}
            </div>
          </section>

          {/* AI Discovery Card (Photos) */}
          <section className="rounded-2xl border border-lab-border bg-lab-surface p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <Sparkles className="h-4 w-4 text-lab-teal" aria-hidden="true" />
                {t('notebook.aiDiscovery')}
              </h2>
            </div>

            <DiscoveryCard
              specimen={specimen}
              activeQuestStep={activeQuestStep}
              ageLevel={ageLevel}
              hasApiKey={hasApiKey}
              isIdentifying={reExplaining}
              errorMessage={reExplainError}
              onOpenSettings={onOpenSettings}
              onSpecimenUpdated={onSpecimenUpdated}
              onQuestVerified={onQuestVerified}
              onReExplain={handleReExplain}
              onErrorClear={() => setReExplainError(null)}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

export function FieldNotebookView({
  specimens,
  selectedSpecimenId,
  ageLevel,
  hasApiKey,
  activeQuestStep,
  onSelectSpecimen,
  onOpenSettings,
  onOpenLiveScope,
  onSpecimenUpdated,
  onSpecimenDeleted,
  onQuestVerified
}: FieldNotebookViewProps) {
  const { locale, t, formatDate } = useI18n();
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<NotebookFilter>('all');

  const selectedSpecimen = useMemo(
    () => (selectedSpecimenId ? specimens.find((s) => s.id === selectedSpecimenId) ?? null : null),
    [specimens, selectedSpecimenId]
  );

  const filteredSpecimens = useMemo(() => {
    const queryLower = searchQuery.trim().toLowerCase();
    return specimens.filter((specimen) => {
      if (filter === 'photo' && specimen.type !== 'photo') return false;
      if (filter === 'video' && specimen.type !== 'video') return false;
      if (filter === 'ai' && !specimen.aiAnalysis) return false;
      if (queryLower && !matchesSearchQuery(specimen, queryLower, locale, t)) return false;
      return true;
    });
  }, [specimens, filter, searchQuery, locale, t]);

  if (selectedSpecimen) {
    return (
      <SpecimenDetailView
        specimen={selectedSpecimen}
        ageLevel={ageLevel}
        hasApiKey={hasApiKey}
        activeQuestStep={activeQuestStep}
        onBack={() => onSelectSpecimen(null)}
        onOpenSettings={onOpenSettings}
        onSpecimenUpdated={onSpecimenUpdated}
        onSpecimenDeleted={onSpecimenDeleted}
        onQuestVerified={onQuestVerified}
      />
    );
  }

  const hasActiveFilters = filter !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      {/* Header & Controls */}
      <header className="flex flex-col gap-3 rounded-2xl border border-lab-border bg-lab-surface p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-lab-indigo">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold leading-tight text-slate-900">
              {t('notebook.title')}
            </h1>
            <p className="text-xs text-slate-500">
              {t(
                specimens.length === 1
                  ? 'notebook.specimenCountOne'
                  : 'notebook.specimenCountOther',
                { count: specimens.length }
              )}
              {hasActiveFilters
                ? t('notebook.showingCount', { count: filteredSpecimens.length })
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('notebook.searchPlaceholder')}
              aria-label={t('notebook.searchAriaLabel')}
              className="w-full rounded-lg border border-lab-border bg-slate-50 py-1.5 ps-8 pe-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-lab-teal focus:bg-white focus:outline-none focus:ring-2 focus:ring-lab-teal/20"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t('notebook.clearSearch')}
                onClick={() => setSearchQuery('')}
                className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label={t('notebook.filterAriaLabel')}
            className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(option.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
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
      </header>

      {/* Grid / Empty States */}
      {specimens.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-lab-surface p-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-lab-teal">
            <Camera className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-slate-900">{t('notebook.emptyTitle')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t('notebook.emptyBody')}</p>
          {onOpenLiveScope && (
            <button
              type="button"
              onClick={onOpenLiveScope}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-lab-teal px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-teal-700"
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              {t('notebook.openLiveScope')}
            </button>
          )}
        </section>
      ) : filteredSpecimens.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-lab-surface p-10 text-center">
          <p className="text-sm font-semibold text-slate-700">{t('notebook.noMatches')}</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setFilter('all');
            }}
            className="mt-3 rounded-lg border border-lab-border bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            {t('notebook.clearFilters')}
          </button>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredSpecimens.map((specimen) => {
            const displayTitle = getSpecimenDisplayTitle(specimen, locale, t);
            const isUnrevealed = Boolean(specimen.aiAnalysis && !specimen.aiAnalysis.revealed);
            const isRevealedAI = Boolean(specimen.aiAnalysis && specimen.aiAnalysis.revealed);
            const thumbFile = specimen.thumbnailFileName || specimen.fileName;

            return (
              <button
                key={specimen.id}
                type="button"
                onClick={() => onSelectSpecimen(specimen.id)}
                className="group flex flex-col overflow-hidden rounded-2xl border border-lab-border bg-lab-surface text-start shadow-sm transition hover:-translate-y-0.5 hover:border-lab-teal/50 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-lab-teal/30"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-lab-charcoal">
                  <img
                    src={mediaUrlFor(thumbFile)}
                    alt={displayTitle}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                  />

                  {/* Type & Video Duration Badge */}
                  <span className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-full bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                    {specimen.type === 'video' ? (
                      <>
                        <Video className="h-3 w-3" aria-hidden="true" />
                        {specimen.durationMs !== undefined && (
                          <span className="tabular-nums">
                            {formatDurationMMSS(specimen.durationMs)}
                          </span>
                        )}
                      </>
                    ) : (
                      <Camera className="h-3 w-3" aria-hidden="true" />
                    )}
                  </span>

                  {/* Status Badges */}
                  <div className="absolute end-2 top-2 flex items-center gap-1">
                    {isUnrevealed && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-950 shadow-sm">
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        {t('common.mystery')}
                      </span>
                    )}
                    {isRevealedAI && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-lab-teal px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
                        <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                        {t('common.ai')}
                      </span>
                    )}
                    {specimen.questLinks.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-lab-indigo px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
                        <Compass className="h-2.5 w-2.5" aria-hidden="true" />
                        {t('common.quest')}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-3">
                  <h2 className="truncate text-sm font-bold text-slate-900">{displayTitle}</h2>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {formatDate(specimen.createdAt) || formatTimestamp(specimen.createdAt)}
                  </p>
                  {specimen.notes.trim() && (
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                      {specimen.notes}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
