import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type ActiveQuestStepRef,
  type AppSettingsView,
  type QuestWithProgress,
  type Specimen,
  type TranslationKey
} from '@max-scope/core';
import { useI18n } from '../i18n/I18nContext';
import {
  AlertCircle,
  BookOpen,
  Camera,
  Check,
  Maximize2,
  Minus,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Video,
  X
} from 'lucide-react-native';
import { DiscoveryCard } from '../components/DiscoveryCard';
import { isSpecimenSpoilerLocked } from './live-scope-logic';
import {
  filterNotebookSpecimens,
  formatMobileError,
  formatSpecimenDuration,
  formatSpecimenTimestamp,
  getCardSubtitle,
  getCardTitle,
  type NotebookFilter
} from './notebook-logic';
import type { MobileConfigStore } from '../storage/mobile-config-store';
import type { MobileStorageProvider } from '../storage/mobile-storage';
import { shareSpecimen } from '../storage/share';
import { theme } from '../theme';

export interface FieldNotebookScreenProps {
  specimens: Specimen[];
  selectedSpecimenId?: string | null;
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  settings: AppSettingsView;
  activeQuestStep?: ActiveQuestStepRef | null;
  onSelectSpecimen?: (specimenId: string | null) => void;
  onOpenSettings: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onSpecimenDeleted: (specimenId: string) => void;
  onQuestVerified?: (quest: QuestWithProgress, specimen?: Specimen) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ value: NotebookFilter; labelKey: TranslationKey }> = [
  { value: 'all', labelKey: 'notebook.filterAll' },
  { value: 'photo', labelKey: 'notebook.filterPhotos' },
  { value: 'video', labelKey: 'notebook.filterVideos' },
  { value: 'ai', labelKey: 'notebook.filterAi' }
];

const SAVE_DEBOUNCE_MS = 500;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;

interface SpecimenDetailModalProps {
  specimen: Specimen | null;
  storage: MobileStorageProvider;
  configStore: MobileConfigStore;
  settings: AppSettingsView;
  activeQuestStep: ActiveQuestStepRef | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onSpecimenUpdated: (specimen: Specimen) => void;
  onSpecimenDeleted: (specimenId: string) => void;
  onQuestVerified?: (quest: QuestWithProgress, specimen?: Specimen) => void;
}

function SpecimenDetailModal({
  specimen,
  storage,
  configStore,
  settings,
  activeQuestStep,
  onClose,
  onOpenSettings,
  onSpecimenUpdated,
  onSpecimenDeleted,
  onQuestVerified
}: SpecimenDetailModalProps) {
  const { locale, isRTL, t } = useI18n();
  const insets = useSafeAreaInsets();
  const [titleDraft, setTitleDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(1);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const openSpecimenIdRef = useRef<string | null>(null);
  const draftRef = useRef<{
    specimenId: string | null;
    title: string;
    notes: string;
    dirty: boolean;
  }>({
    specimenId: null,
    title: '',
    notes: '',
    dirty: false
  });
  const onSpecimenUpdatedRef = useRef(onSpecimenUpdated);
  onSpecimenUpdatedRef.current = onSpecimenUpdated;

  openSpecimenIdRef.current = specimen?.id ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistDraft = useCallback(
    async (targetId: string, title: string, notes: string) => {
      if (mountedRef.current && openSpecimenIdRef.current === targetId) {
        setSaveState('saving');
        setSaveError(null);
      }
      try {
        const updated = await storage.updateSpecimen(targetId, { title, notes });
        if (
          draftRef.current.specimenId === targetId &&
          draftRef.current.title === title &&
          draftRef.current.notes === notes
        ) {
          draftRef.current.dirty = false;
        }
        onSpecimenUpdatedRef.current(updated);
        if (mountedRef.current && openSpecimenIdRef.current === targetId) {
          setSaveState('saved');
        }
      } catch (err) {
        if (mountedRef.current && openSpecimenIdRef.current === targetId) {
          setSaveState('error');
          setSaveError(formatMobileError(err, 'Could not save changes.'));
        }
      }
    },
    [storage]
  );

  const flushPendingSave = useCallback(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (draftRef.current.dirty && draftRef.current.specimenId) {
      const { specimenId, title, notes } = draftRef.current;
      draftRef.current.dirty = false;
      void persistDraft(specimenId, title, notes);
    }
  }, [persistDraft]);

  useEffect(() => {
    if (!specimen) {
      draftRef.current = { specimenId: null, title: '', notes: '', dirty: false };
      setSaveState('idle');
      setSaveError(null);
      setActionError(null);
      setPhotoZoom(1);
      return;
    }

    setTitleDraft(specimen.title);
    setNotesDraft(specimen.notes);
    setSaveState('idle');
    setSaveError(null);
    setActionError(null);
    setSharing(false);
    setDeleting(false);
    setPhotoZoom(1);

    draftRef.current = {
      specimenId: specimen.id,
      title: specimen.title,
      notes: specimen.notes,
      dirty: false
    };

    return () => {
      flushPendingSave();
    };
    // Intentionally reset local editor state only when switching specimen IDs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specimen?.id]);

  // Reflect external title updates (e.g., auto-title on reveal/identify) when not dirty.
  useEffect(() => {
    if (!specimen || draftRef.current.dirty || draftRef.current.specimenId !== specimen.id) {
      return;
    }
    if (specimen.title !== titleDraft) {
      setTitleDraft(specimen.title);
      draftRef.current.title = specimen.title;
    }
    if (specimen.notes !== notesDraft) {
      setNotesDraft(specimen.notes);
      draftRef.current.notes = specimen.notes;
    }
  }, [notesDraft, specimen, titleDraft]);

  const scheduleSave = (nextTitle: string, nextNotes: string) => {
    if (!specimen) {
      return;
    }
    const targetId = specimen.id;
    draftRef.current = {
      specimenId: targetId,
      title: nextTitle,
      notes: nextNotes,
      dirty: true
    };
    setSaveState('saving');
    setSaveError(null);

    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void persistDraft(targetId, nextTitle, nextNotes);
    }, SAVE_DEBOUNCE_MS);
  };

  const handleClose = () => {
    flushPendingSave();
    onClose();
  };

  const handleShare = async () => {
    if (!specimen || sharing) {
      return;
    }
    const targetId = specimen.id;
    setActionError(null);
    setSharing(true);
    try {
      const mediaUri = storage.resolveMediaUri(specimen.fileName);
      const result = await shareSpecimen(specimen, mediaUri, undefined, locale);
      if (!result.shared && mountedRef.current && openSpecimenIdRef.current === targetId) {
        Alert.alert(getCardTitle(specimen, locale), result.text);
      }
    } catch (err) {
      if (mountedRef.current && openSpecimenIdRef.current === targetId) {
        setActionError(formatMobileError(err, t('notebook.shareFailed')));
      }
    } finally {
      if (mountedRef.current && openSpecimenIdRef.current === targetId) {
        setSharing(false);
      }
    }
  };

  const executeDelete = async (targetId: string) => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    draftRef.current.dirty = false;
    setActionError(null);
    setDeleting(true);
    try {
      await storage.deleteSpecimen(targetId);
      onSpecimenDeleted(targetId);
      if (mountedRef.current && openSpecimenIdRef.current === targetId) {
        onClose();
      }
    } catch (err) {
      if (mountedRef.current && openSpecimenIdRef.current === targetId) {
        setActionError(formatMobileError(err, t('notebook.deleteError')));
        setDeleting(false);
      }
    }
  };

  const handleDeletePress = () => {
    if (!specimen || deleting) {
      return;
    }
    const targetId = specimen.id;
    const safeTitle = getCardTitle(specimen, locale);
    Alert.alert(
      t('notebook.deleteConfirmTitle'),
      `${safeTitle} — ${t('notebook.deleteConfirmBody')}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => {
            void executeDelete(targetId);
          }
        }
      ]
    );
  };

  if (!specimen) {
    return null;
  }

  const displayTitle = getCardTitle(specimen, locale);
  const spoilerLocked = isSpecimenSpoilerLocked(specimen);
  const mediaUri = storage.resolveMediaUri(specimen.fileName);
  const thumbUri = specimen.thumbnailFileName
    ? storage.resolveMediaUri(specimen.thumbnailFileName)
    : specimen.type === 'photo'
      ? mediaUri
      : null;

  return (
    <Modal
      visible
      animationType="slide"
      onRequestClose={handleClose}
      presentationStyle="fullScreen"
    >
      <View
        style={[
          styles.modalSafe,
          {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            direction: isRTL ? 'rtl' : 'ltr'
          }
        ]}
      >
        <KeyboardAvoidingView
          style={styles.modalRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Detail Header */}
          <View style={styles.detailHeader}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel={t('notebook.backToNotebook')}
            >
              <X size={22} color={theme.colors.slate} />
            </TouchableOpacity>

            <View style={styles.detailTitleWrap}>
              <Text style={styles.detailTitle} numberOfLines={1}>
                {displayTitle}
              </Text>
              <Text style={styles.detailMeta} numberOfLines={1}>
                {specimen.type === 'video' ? t('common.videoClip') : t('common.photo')} •{' '}
                {formatSpecimenTimestamp(specimen.createdAt, locale)}
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.iconButton, sharing && styles.disabledButton]}
              disabled={sharing}
              onPress={() => void handleShare()}
              accessibilityRole="button"
              accessibilityLabel={t('notebook.share')}
            >
              {sharing ? (
                <ActivityIndicator size="small" color={theme.colors.indigo} />
              ) : (
                <Share2 size={20} color={theme.colors.indigo} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.deleteIconButton, deleting && styles.disabledButton]}
              disabled={deleting}
              onPress={handleDeletePress}
              accessibilityRole="button"
              accessibilityLabel={t('common.delete')}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={theme.colors.danger} />
              ) : (
                <Trash2 size={20} color={theme.colors.danger} />
              )}
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.detailScroll}
            contentContainerStyle={styles.detailScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {actionError ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <AlertCircle size={18} color={theme.colors.danger} />
                <Text style={styles.errorText}>{actionError}</Text>
              </View>
            ) : null}

            {/* Media Preview */}
            <View style={styles.mediaCard}>
              {specimen.type === 'photo' ? (
                <>
                  <View style={styles.zoomToolbar}>
                    <Text style={styles.zoomLabel}>{t('notebook.specimenPreview')}</Text>
                    <View style={styles.zoomControls}>
                      <TouchableOpacity
                        style={[styles.zoomButton, photoZoom <= MIN_ZOOM && styles.disabledButton]}
                        disabled={photoZoom <= MIN_ZOOM}
                        onPress={() =>
                          setPhotoZoom((z) =>
                            Math.max(MIN_ZOOM, Math.round((z - ZOOM_STEP) * 100) / 100)
                          )
                        }
                        accessibilityRole="button"
                        accessibilityLabel={t('common.zoomOut')}
                      >
                        <Minus size={18} color={theme.colors.slate} />
                      </TouchableOpacity>
                      <Text style={styles.zoomValue}>{Math.round(photoZoom * 100)}%</Text>
                      <TouchableOpacity
                        style={[styles.zoomButton, photoZoom >= MAX_ZOOM && styles.disabledButton]}
                        disabled={photoZoom >= MAX_ZOOM}
                        onPress={() =>
                          setPhotoZoom((z) =>
                            Math.min(MAX_ZOOM, Math.round((z + ZOOM_STEP) * 100) / 100)
                          )
                        }
                        accessibilityRole="button"
                        accessibilityLabel={t('common.zoomIn')}
                      >
                        <Plus size={18} color={theme.colors.slate} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.fitButton}
                        onPress={() => setPhotoZoom(1)}
                        accessibilityRole="button"
                        accessibilityLabel={t('common.fitView')}
                      >
                        <Maximize2 size={16} color={theme.colors.slate} />
                        <Text style={styles.fitButtonText}>{t('common.fit')}</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.photoStage}>
                    <Image
                      source={{ uri: mediaUri }}
                      style={[styles.detailImage, { transform: [{ scale: photoZoom }] }]}
                      resizeMode="contain"
                      accessibilityLabel={displayTitle}
                    />
                  </View>
                </>
              ) : (
                <View style={styles.videoStage}>
                  {thumbUri ? (
                    <Image
                      source={{ uri: thumbUri }}
                      style={styles.videoThumb}
                      resizeMode="cover"
                      accessibilityLabel={displayTitle}
                    />
                  ) : (
                    <View style={styles.videoPlaceholder}>
                      <Video size={42} color={theme.colors.indigoLight} />
                    </View>
                  )}
                  <Text style={styles.videoStageTitle}>Saved Video Clip</Text>
                  <Text style={styles.videoStageBody}>
                    {specimen.durationMs !== undefined
                      ? `Duration: ${formatSpecimenDuration(specimen.durationMs)}. `
                      : ''}
                    Tap Share above to open or play this clip in another app.
                  </Text>
                </View>
              )}

              <View style={styles.mediaFooter}>
                <View style={styles.inlineRow}>
                  {specimen.type === 'video' ? (
                    <Video size={14} color={theme.colors.indigo} />
                  ) : (
                    <Camera size={14} color={theme.colors.teal} />
                  )}
                  <Text style={styles.mediaFooterText}>
                    {specimen.type === 'video' ? 'Video' : 'Photo'}
                    {specimen.width > 0 && specimen.height > 0
                      ? ` • ${specimen.width}×${specimen.height}`
                      : ''}
                    {specimen.type === 'video' && specimen.durationMs !== undefined
                      ? ` • ${formatSpecimenDuration(specimen.durationMs)}`
                      : ''}
                  </Text>
                </View>
              </View>
            </View>

            {/* Field Notes Editor */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>{t('notebook.fieldNotes')}</Text>
                {saveState === 'saving' ? (
                  <View style={styles.saveBadge}>
                    <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                    <Text style={styles.saveText}>{t('common.saving')}</Text>
                  </View>
                ) : saveState === 'saved' ? (
                  <View style={styles.saveBadge}>
                    <Check size={14} color={theme.colors.success} />
                    <Text style={[styles.saveText, styles.savedText]}>{t('common.saved')}</Text>
                  </View>
                ) : saveState === 'error' ? (
                  <Text style={[styles.saveText, styles.saveErrorText]}>
                    {t('common.saveFailed')}
                  </Text>
                ) : null}
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('notebook.titleLabel')}</Text>
                <TextInput
                  style={styles.textInput}
                  value={titleDraft}
                  onChangeText={(value) => {
                    setTitleDraft(value);
                    scheduleSave(value, notesDraft);
                  }}
                  placeholder={
                    spoilerLocked
                      ? t('notebook.titlePlaceholderMystery')
                      : t('notebook.titlePlaceholder')
                  }
                  placeholderTextColor={theme.colors.textMuted}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('notebook.notesLabel')}</Text>
                <TextInput
                  style={[styles.textInput, styles.notesInput]}
                  value={notesDraft}
                  onChangeText={(value) => {
                    setNotesDraft(value);
                    scheduleSave(titleDraft, value);
                  }}
                  placeholder={t('notebook.notesPlaceholder')}
                  placeholderTextColor={theme.colors.textMuted}
                  multiline
                  textAlignVertical="top"
                />
              </View>

              {saveError ? <Text style={styles.saveErrorText}>{saveError}</Text> : null}
            </View>

            {/* AI Discovery Card */}
            <View style={styles.sectionCard}>
              <View style={styles.inlineRow}>
                <Sparkles size={18} color={theme.colors.teal} />
                <Text style={styles.sectionTitle}>{t('notebook.aiDiscovery')}</Text>
              </View>
              <DiscoveryCard
                specimen={specimen}
                storage={storage}
                configStore={configStore}
                settings={settings}
                activeQuestStep={activeQuestStep}
                onOpenSettings={() => {
                  handleClose();
                  onOpenSettings();
                }}
                onSpecimenUpdated={onSpecimenUpdated}
                onQuestVerified={onQuestVerified}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

/**
 * Mobile Field Notebook screen with spoiler-safe gallery search, filter chips,
 * detail modal, zoomable preview, autosaved notes, Share Sheet, delete confirmation,
 * and embedded AI DiscoveryCard.
 */
export function FieldNotebookScreen({
  specimens,
  selectedSpecimenId: controlledSelectedId,
  storage,
  configStore,
  settings,
  activeQuestStep = null,
  onSelectSpecimen,
  onOpenSettings,
  onSpecimenUpdated,
  onSpecimenDeleted,
  onQuestVerified
}: FieldNotebookScreenProps) {
  const { locale, t } = useI18n();
  const { width } = useWindowDimensions();
  const numColumns = width >= 768 ? 3 : 2;

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<NotebookFilter>('all');
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);

  const activeSelectedId =
    controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId;

  const setSelectedId = useCallback(
    (id: string | null) => {
      if (controlledSelectedId === undefined) {
        setInternalSelectedId(id);
      }
      onSelectSpecimen?.(id);
    },
    [controlledSelectedId, onSelectSpecimen]
  );

  const filteredSpecimens = useMemo(
    () => filterNotebookSpecimens(specimens, { filter, search: searchQuery }),
    [filter, searchQuery, specimens]
  );

  const selectedSpecimen = useMemo(
    () => (activeSelectedId ? (specimens.find((s) => s.id === activeSelectedId) ?? null) : null),
    [activeSelectedId, specimens]
  );

  const hasActiveFilters = filter !== 'all' || searchQuery.trim().length > 0;

  const renderSpecimenCard = useCallback(
    ({ item }: { item: Specimen }) => {
      const title = getCardTitle(item, locale);
      const subtitle = getCardSubtitle(item, locale);
      const spoilerLocked = isSpecimenSpoilerLocked(item);
      const isRevealedAI = Boolean(item.aiAnalysis?.revealed);
      const thumbFile = item.thumbnailFileName || (item.type === 'photo' ? item.fileName : null);
      const thumbUri = thumbFile ? storage.resolveMediaUri(thumbFile) : null;

      return (
        <TouchableOpacity
          style={[styles.card, numColumns === 3 ? styles.cardThird : styles.cardHalf]}
          onPress={() => setSelectedId(item.id)}
          accessibilityRole="button"
          accessibilityLabel={`${title}. ${subtitle}`}
          activeOpacity={0.85}
        >
          <View style={styles.cardImageWrap}>
            {thumbUri ? (
              <Image source={{ uri: thumbUri }} style={styles.cardImage} resizeMode="cover" />
            ) : (
              <View style={styles.cardVideoFallback}>
                <Video size={28} color={theme.colors.indigoLight} />
              </View>
            )}

            <View style={styles.cardBadgeRow}>
              {item.type === 'video' ? (
                <View style={styles.videoBadge}>
                  <Video size={12} color="#FFFFFF" />
                  <Text style={styles.badgeTextWhite}>
                    {formatSpecimenDuration(item.durationMs)}
                  </Text>
                </View>
              ) : null}
              {spoilerLocked ? (
                <View style={styles.mysteryBadge}>
                  <Sparkles size={12} color="#92400E" />
                  <Text style={styles.mysteryBadgeText}>{t('common.mystery')}</Text>
                </View>
              ) : isRevealedAI ? (
                <View style={styles.aiBadge}>
                  <Sparkles size={12} color="#FFFFFF" />
                  <Text style={styles.badgeTextWhite}>{t('common.ai')}</Text>
                </View>
              ) : null}
            </View>
          </View>

          <View style={styles.cardBody}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {title}
            </Text>
            <Text style={styles.cardSubtitle} numberOfLines={1}>
              {subtitle}
            </Text>
            <Text style={styles.cardTimestamp} numberOfLines={1}>
              {formatSpecimenTimestamp(item.createdAt, locale)}
            </Text>
          </View>
        </TouchableOpacity>
      );
    },
    [locale, numColumns, setSelectedId, storage, t]
  );

  return (
    <View style={styles.root}>
      {/* Header & Controls */}
      <View style={styles.headerCard}>
        <View style={styles.headerTitleRow}>
          <View style={styles.headerIcon}>
            <BookOpen size={22} color={theme.colors.indigo} />
          </View>
          <View style={styles.headerTextWrap}>
            <Text style={styles.headerTitle}>{t('notebook.title')}</Text>
            <Text style={styles.headerSubtitle}>
              {t(
                specimens.length === 1
                  ? 'notebook.specimenCountOne'
                  : 'notebook.specimenCountOther',
                { count: specimens.length }
              )}
              {hasActiveFilters
                ? t('notebook.showingCount', { count: filteredSpecimens.length })
                : ''}
            </Text>
          </View>
        </View>

        <View style={styles.searchWrap}>
          <Search size={18} color={theme.colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('notebook.searchPlaceholder')}
            placeholderTextColor={theme.colors.textMuted}
            accessibilityLabel={t('notebook.searchAriaLabel')}
            returnKeyType="search"
          />
          {searchQuery ? (
            <TouchableOpacity
              style={styles.clearSearchButton}
              onPress={() => setSearchQuery('')}
              accessibilityRole="button"
              accessibilityLabel={t('notebook.clearSearch')}
            >
              <X size={18} color={theme.colors.textSecondary} />
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {FILTER_OPTIONS.map((option) => {
            const active = filter === option.value;
            return (
              <TouchableOpacity
                key={option.value}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => setFilter(option.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                  {t(option.labelKey)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Gallery Grid / Empty States */}
      {specimens.length === 0 ? (
        <View style={styles.emptyCard}>
          <View style={styles.emptyIcon}>
            <Camera size={28} color={theme.colors.teal} />
          </View>
          <Text style={styles.emptyTitle}>{t('notebook.emptyTitle')}</Text>
          <Text style={styles.emptyBody}>{t('notebook.emptyBody')}</Text>
        </View>
      ) : filteredSpecimens.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>{t('notebook.noMatches')}</Text>
          <TouchableOpacity
            style={styles.clearFiltersButton}
            onPress={() => {
              setSearchQuery('');
              setFilter('all');
            }}
            accessibilityRole="button"
          >
            <Text style={styles.clearFiltersText}>{t('notebook.clearFilters')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          key={`grid-${numColumns}`}
          data={filteredSpecimens}
          keyExtractor={(item) => item.id}
          numColumns={numColumns}
          renderItem={renderSpecimenCard}
          contentContainerStyle={styles.gridContent}
          columnWrapperStyle={styles.gridRow}
          keyboardShouldPersistTaps="handled"
        />
      )}

      <SpecimenDetailModal
        specimen={selectedSpecimen}
        storage={storage}
        configStore={configStore}
        settings={settings}
        activeQuestStep={activeQuestStep}
        onClose={() => setSelectedId(null)}
        onOpenSettings={onOpenSettings}
        onSpecimenUpdated={onSpecimenUpdated}
        onSpecimenDeleted={onSpecimenDeleted}
        onQuestVerified={onQuestVerified}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background,
    paddingHorizontal: theme.spacing.md,
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.md
  },
  headerCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: theme.spacing.sm
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm
  },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.indigoLight,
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.xs,
    gap: theme.spacing.sm
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    ...theme.typography.body,
    color: theme.colors.slate
  },
  clearSearchButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center'
  },
  filterRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    paddingVertical: 2
  },
  filterChip: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  filterChipActive: {
    backgroundColor: theme.colors.teal,
    borderColor: theme.colors.tealDark
  },
  filterChipText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  filterChipTextActive: {
    color: '#FFFFFF'
  },
  gridContent: {
    paddingBottom: theme.spacing.xl,
    gap: theme.spacing.sm
  },
  gridRow: {
    gap: theme.spacing.sm
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    marginBottom: theme.spacing.xs
  },
  cardHalf: {
    flex: 1,
    maxWidth: '49%'
  },
  cardThird: {
    flex: 1,
    maxWidth: '32.5%'
  },
  cardImageWrap: {
    aspectRatio: 4 / 3,
    width: '100%',
    backgroundColor: theme.colors.slate,
    position: 'relative'
  },
  cardImage: {
    width: '100%',
    height: '100%'
  },
  cardVideoFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.slate
  },
  cardBadgeRow: {
    position: 'absolute',
    top: theme.spacing.xs,
    left: theme.spacing.xs,
    right: theme.spacing.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4
  },
  videoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 3
  },
  aiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.teal,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 3
  },
  mysteryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.amberLight,
    borderRadius: theme.radii.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 3
  },
  badgeTextWhite: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF'
  },
  mysteryBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E'
  },
  cardBody: {
    padding: theme.spacing.sm,
    gap: 2
  },
  cardTitle: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  cardSubtitle: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
  },
  cardTimestamp: {
    fontSize: 12,
    color: theme.colors.textMuted,
    marginTop: 2
  },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: theme.radii.lg,
    padding: theme.spacing.xl,
    gap: theme.spacing.sm
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: theme.radii.lg,
    backgroundColor: theme.colors.tealLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate,
    textAlign: 'center'
  },
  emptyBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: 'center'
  },
  clearFiltersButton: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.lg,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.background
  },
  clearFiltersText: {
    ...theme.typography.body,
    fontWeight: '700',
    color: theme.colors.slate
  },
  modalSafe: {
    flex: 1,
    backgroundColor: theme.colors.background
  },
  modalRoot: {
    flex: 1
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs
  },
  iconButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center'
  },
  deleteIconButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.dangerLight,
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailTitleWrap: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: theme.spacing.xs
  },
  detailTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  detailMeta: {
    ...theme.typography.caption,
    color: theme.colors.textMuted
  },
  detailScroll: {
    flex: 1
  },
  detailScrollContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.xl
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
  mediaCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    overflow: 'hidden'
  },
  zoomToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.background,
    gap: theme.spacing.xs,
    flexWrap: 'wrap'
  },
  zoomLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  zoomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs
  },
  zoomButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center'
  },
  zoomValue: {
    minWidth: 46,
    textAlign: 'center',
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  fitButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border
  },
  fitButtonText: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.slate
  },
  photoStage: {
    height: 280,
    backgroundColor: theme.colors.slate,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center'
  },
  detailImage: {
    width: '100%',
    height: '100%'
  },
  videoStage: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.slate,
    alignItems: 'center',
    gap: theme.spacing.sm
  },
  videoThumb: {
    width: '100%',
    height: 200,
    borderRadius: theme.radii.md
  },
  videoPlaceholder: {
    width: '100%',
    height: 160,
    borderRadius: theme.radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  videoStageTitle: {
    ...theme.typography.heading,
    color: '#FFFFFF'
  },
  videoStageBody: {
    ...theme.typography.caption,
    color: theme.colors.border,
    textAlign: 'center'
  },
  mediaFooter: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.background,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs
  },
  mediaFooterText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
  },
  sectionCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.md,
    gap: theme.spacing.sm
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm
  },
  sectionTitle: {
    ...theme.typography.heading,
    color: theme.colors.slate
  },
  saveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4
  },
  saveText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary
  },
  savedText: {
    color: theme.colors.success
  },
  saveErrorText: {
    ...theme.typography.caption,
    color: theme.colors.danger
  },
  fieldGroup: {
    gap: 4
  },
  fieldLabel: {
    ...theme.typography.caption,
    fontWeight: '700',
    color: theme.colors.textSecondary
  },
  textInput: {
    minHeight: 48,
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    ...theme.typography.body,
    color: theme.colors.slate
  },
  notesInput: {
    minHeight: 112
  },
  disabledButton: {
    opacity: 0.5
  }
});
