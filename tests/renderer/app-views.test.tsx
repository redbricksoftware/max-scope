import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaxScopeAPI } from '@shared/ipc';
import type { CustomQuestInput } from '@shared/providers/storage';
import { STARTER_QUESTS } from '@shared/starter-quests';
import type {
  AIAnalysis,
  AppSettingsView,
  Quest,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { FieldNotebookView } from '@renderer/components/FieldNotebookView';
import { ScienceQuestsView } from '@renderer/components/ScienceQuestsView';
import { App } from '@renderer/App';

function makeAnalysis(overrides: Partial<AIAnalysis> = {}): AIAnalysis {
  return {
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    ageLevel: '6-9',
    title: 'Sodium Chloride Cube',
    identification: 'Table salt (halite)',
    confidence: 'high',
    summary: 'Sharp little cubic crystals formed when salty water dries.',
    coolFacts: ['Salt grows into cubes naturally.'],
    lookCloser: ['Check the shiny flat faces.'],
    revealed: true,
    analyzedAt: '2026-12-25T18:00:00.000Z',
    ...overrides
  };
}

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-1',
    type: 'photo',
    fileName: 'spec-1.jpg',
    mimeType: 'image/jpeg',
    width: 1280,
    height: 720,
    createdAt: '2026-12-25T18:00:00.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: [],
    ...overrides
  };
}

function makeQuestsWithProgress(customQuests: Quest[] = []): QuestWithProgress[] {
  return [...STARTER_QUESTS, ...customQuests].map((quest) => ({
    ...quest,
    progress: {},
    completedStepCount: 0,
    isComplete: false
  }));
}

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    workspacePath: '/tmp/Max-Scope',
    workspaceName: 'Max-Scope',
    ageLevel: '10-13',
    language: 'en',
    activeProvider: 'anthropic',
    models: {
      anthropic: 'claude-sonnet-4-20250514',
      gemini: 'gemini-2.5-flash',
      openai: 'gpt-4o-mini'
    },
    apiKeys: {
      anthropic: { configured: true, last4: '1234' },
      gemini: { configured: false },
      openai: { configured: false }
    },
    pinEnabled: false,
    safeStorageAvailable: true,
    ...overrides
  };
}

function createMockApi(overrides: Partial<MaxScopeAPI> = {}): MaxScopeAPI {
  return {
    getSettings: vi.fn(async () => makeSettings()),
    updateSettings: vi.fn(async () => makeSettings()),
    saveApiKey: vi.fn(async () => makeSettings()),
    clearApiKey: vi.fn(async () => makeSettings()),
    verifyPin: vi.fn(async () => true),
    lockSettings: vi.fn(async () => undefined),
    enablePin: vi.fn(async () => makeSettings()),
    disablePin: vi.fn(async () => makeSettings()),
    resetPinAndClearKeys: vi.fn(async () => makeSettings()),
    getWorkspaceInfo: vi.fn(async () => ({
      folderPath: '/tmp/Max-Scope',
      folderName: 'Max-Scope',
      mediaDir: '/tmp/Max-Scope/media',
      dataFilePath: '/tmp/Max-Scope/max-scope-data.json',
      specimenCount: 0
    })),
    chooseWorkspaceFolder: vi.fn(async () => null),
    requestCameraPermission: vi.fn(async () => true),
    showItemInFolder: vi.fn(async () => undefined),
    savePhoto: vi.fn(async () => makeSpecimen()),
    saveVideo: vi.fn(async () => makeSpecimen({ type: 'video', fileName: 'vid.webm' })),
    listSpecimens: vi.fn(async () => []),
    getSpecimen: vi.fn(async () => null),
    updateSpecimen: vi.fn(async (_id, patch) => makeSpecimen(patch)),
    deleteSpecimen: vi.fn(async () => undefined),
    identifySpecimen: vi.fn(async () => makeSpecimen({ aiAnalysis: makeAnalysis() })),
    followUpChat: vi.fn(async () => makeSpecimen()),
    verifyQuestStep: vi.fn(async () => ({ matches: false, feedback: '', confidence: 'low' as const })),
    testConnection: vi.fn(async () => ({ ok: true })),
    listModels: vi.fn(async () => ({ models: [], source: 'fallback' as const })),
    listQuests: vi.fn(async () => makeQuestsWithProgress()),
    saveCustomQuest: vi.fn(async (input: CustomQuestInput) => ({
      id: input.id ?? 'custom-1',
      title: input.title,
      description: input.description,
      badgeEmoji: input.badgeEmoji,
      badgeLabel: input.badgeLabel,
      builtIn: false,
      steps: input.steps.map((s, idx) => ({
        id: s.id ?? `step-${idx + 1}`,
        prompt: s.prompt,
        hint: s.hint
      }))
    })),
    deleteCustomQuest: vi.fn(async () => undefined),
    setQuestStepCompletion: vi.fn(async (input) => {
      const quest = STARTER_QUESTS.find((q) => q.id === input.questId) ?? STARTER_QUESTS[0];
      return {
        ...quest,
        progress: {
          [input.stepId]: {
            completed: input.completed,
            ...(input.completed ? { completedAt: '2026-12-25T18:10:00.000Z' } : {})
          }
        },
        completedStepCount: input.completed ? 1 : 0,
        isComplete: false
      };
    }),
    ...overrides
  };
}

let api: MaxScopeAPI;

beforeEach(() => {
  api = createMockApi();
  Object.defineProperty(window, 'maxScope', {
    value: api,
    configurable: true,
    writable: true
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FieldNotebookView', () => {
  it('displays Mystery Specimen for unrevealed specimens and prevents spoiler search matches', () => {
    const mystery = makeSpecimen({
      id: 'mystery-1',
      fileName: 'mystery-1.jpg',
      notes: 'Shiny white cube found in kitchen',
      aiAnalysis: makeAnalysis({
        revealed: false,
        title: 'Secret Halite Crystal',
        identification: 'Sodium chloride',
        summary: 'Hidden cubic explanation'
      })
    });
    const revealed = makeSpecimen({
      id: 'revealed-1',
      fileName: 'revealed-1.jpg',
      title: 'Maple Leaf Vein',
      notes: 'Branching green lines',
      aiAnalysis: makeAnalysis({
        revealed: true,
        title: 'Maple Leaf Vein',
        identification: 'Acer leaf vascular tissue'
      })
    });

    render(
      <FieldNotebookView
        specimens={[mystery, revealed]}
        selectedSpecimenId={null}
        ageLevel="10-13"
        hasApiKey={true}
        activeQuestStep={null}
        onSelectSpecimen={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onSpecimenDeleted={vi.fn()}
        onQuestVerified={vi.fn()}
      />
    );

    expect(screen.getByText('Mystery Specimen')).toBeInTheDocument();
    expect(screen.queryByText('Secret Halite Crystal')).not.toBeInTheDocument();
    expect(screen.queryByText('Sodium chloride')).not.toBeInTheDocument();
    expect(screen.getByText('Maple Leaf Vein')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/search/i);

    // Searching by hidden AI title/identification/summary must NOT match unrevealed specimen.
    fireEvent.change(searchInput, { target: { value: 'Secret Halite' } });
    expect(screen.queryByText('Mystery Specimen')).not.toBeInTheDocument();
    expect(screen.queryByText('Maple Leaf Vein')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'Hidden cubic' } });
    expect(screen.queryByText('Mystery Specimen')).not.toBeInTheDocument();

    // Searching by visible notes DOES match the unrevealed specimen.
    fireEvent.change(searchInput, { target: { value: 'kitchen' } });
    expect(screen.getByText('Mystery Specimen')).toBeInTheDocument();

    // Searching by revealed AI identification DOES match the revealed specimen.
    fireEvent.change(searchInput, { target: { value: 'vascular tissue' } });
    expect(screen.getByText('Maple Leaf Vein')).toBeInTheDocument();
    expect(screen.queryByText('Mystery Specimen')).not.toBeInTheDocument();
  });

  it('filters specimens by All, Photos, Videos, and AI Identified', () => {
    const plainPhoto = makeSpecimen({
      id: 'photo-1',
      title: 'Plain Pebble',
      type: 'photo'
    });
    const aiPhoto = makeSpecimen({
      id: 'photo-ai',
      title: 'Salt Cube',
      type: 'photo',
      aiAnalysis: makeAnalysis({ title: 'Salt Cube', revealed: true })
    });
    const clip = makeSpecimen({
      id: 'vid-1',
      title: 'Wiggling Pond Water',
      type: 'video',
      fileName: 'vid-1.webm',
      thumbnailFileName: 'vid-1-thumb.jpg',
      mimeType: 'video/webm',
      durationMs: 65000
    });

    render(
      <FieldNotebookView
        specimens={[plainPhoto, aiPhoto, clip]}
        selectedSpecimenId={null}
        ageLevel="6-9"
        hasApiKey={true}
        activeQuestStep={null}
        onSelectSpecimen={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onSpecimenDeleted={vi.fn()}
        onQuestVerified={vi.fn()}
      />
    );

    expect(screen.getByText('Plain Pebble')).toBeInTheDocument();
    expect(screen.getByText('Salt Cube')).toBeInTheDocument();
    expect(screen.getByText('Wiggling Pond Water')).toBeInTheDocument();
    expect(screen.getByText('01:05')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
    expect(screen.getByText('Plain Pebble')).toBeInTheDocument();
    expect(screen.getByText('Salt Cube')).toBeInTheDocument();
    expect(screen.queryByText('Wiggling Pond Water')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Videos' }));
    expect(screen.getByText('Wiggling Pond Water')).toBeInTheDocument();
    expect(screen.queryByText('Plain Pebble')).not.toBeInTheDocument();
    expect(screen.queryByText('Salt Cube')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'AI Identified' }));
    expect(screen.getByText('Salt Cube')).toBeInTheDocument();
    expect(screen.queryByText('Plain Pebble')).not.toBeInTheDocument();
    expect(screen.queryByText('Wiggling Pond Water')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Plain Pebble')).toBeInTheDocument();
    expect(screen.getByText('Wiggling Pond Water')).toBeInTheDocument();
  });

  it('opens detail view with debounced title/notes save, Re-explain for age, Show in Folder, and Delete confirmation', async () => {
    vi.useFakeTimers();

    const specimen = makeSpecimen({
      id: 'spec-detail',
      fileName: 'spec-detail.jpg',
      title: 'Old Title',
      notes: 'Initial observation',
      aiAnalysis: makeAnalysis({ ageLevel: '6-9', revealed: true })
    });
    const updatedFromSave = {
      ...specimen,
      title: 'New Salt Title',
      notes: 'Looks like tiny glass cubes!'
    };
    const reExplainedSpecimen = {
      ...specimen,
      aiAnalysis: makeAnalysis({ ageLevel: '14+', revealed: true, summary: 'Ionic lattice crystal.' })
    };

    const updateSpecimen = vi.fn(async () => updatedFromSave);
    const identifySpecimen = vi.fn(async () => reExplainedSpecimen);
    const showItemInFolder = vi.fn(async () => undefined);
    const deleteSpecimen = vi.fn(async () => undefined);
    const onSpecimenUpdated = vi.fn();
    const onSpecimenDeleted = vi.fn();
    const onSelectSpecimen = vi.fn();

    api = createMockApi({
      updateSpecimen,
      identifySpecimen,
      showItemInFolder,
      deleteSpecimen
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    render(
      <FieldNotebookView
        specimens={[specimen]}
        selectedSpecimenId="spec-detail"
        ageLevel="14+"
        hasApiKey={true}
        activeQuestStep={null}
        onSelectSpecimen={onSelectSpecimen}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
        onSpecimenDeleted={onSpecimenDeleted}
        onQuestVerified={vi.fn()}
      />
    );

    const titleInput = screen.getByLabelText(/title/i);
    const notesInput = screen.getByLabelText(/notes/i);
    expect(titleInput).toHaveValue('Old Title');
    expect(notesInput).toHaveValue('Initial observation');

    // Debounced auto-save for notes/title.
    fireEvent.change(notesInput, { target: { value: 'Looks like tiny glass cubes!' } });
    expect(updateSpecimen).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(updateSpecimen).toHaveBeenCalledWith('spec-detail', {
      title: 'Old Title',
      notes: 'Looks like tiny glass cubes!'
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(updatedFromSave);

    // Re-explain for current age level (14+).
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: /Re-explain for 14\+/i }));
    await waitFor(() => {
      expect(identifySpecimen).toHaveBeenCalledWith({
        specimenId: 'spec-detail',
        imageBase64: '',
        mimeType: 'image/jpeg',
        ageLevel: '14+',
        locale: 'en',
        revealImmediately: true
      });
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(reExplainedSpecimen);

    // Show in Folder.
    fireEvent.click(screen.getByRole('button', { name: /show in folder/i }));
    expect(showItemInFolder).toHaveBeenCalledWith('spec-detail');

    // Delete requires confirmation first.
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(deleteSpecimen).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: /confirm delete/i });
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(deleteSpecimen).not.toHaveBeenCalled();
    expect(confirmBtn).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm delete/i }));
    await waitFor(() => {
      expect(deleteSpecimen).toHaveBeenCalledWith('spec-detail');
    });
    expect(onSpecimenDeleted).toHaveBeenCalledWith('spec-detail');
    expect(onSelectSpecimen).toHaveBeenCalledWith(null);
  });

  it('renders HTML5 video player with controls for video specimens', () => {
    const videoSpecimen = makeSpecimen({
      id: 'vid-9',
      type: 'video',
      fileName: 'pond-clip.webm',
      thumbnailFileName: 'pond-clip.jpg',
      mimeType: 'video/webm',
      durationMs: 12000,
      title: 'Pond Clip'
    });

    const { container } = render(
      <FieldNotebookView
        specimens={[videoSpecimen]}
        selectedSpecimenId="vid-9"
        ageLevel="6-9"
        hasApiKey={false}
        activeQuestStep={null}
        onSelectSpecimen={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onSpecimenDeleted={vi.fn()}
        onQuestVerified={vi.fn()}
      />
    );

    const videoEl = container.querySelector('video');
    expect(videoEl).not.toBeNull();
    expect(videoEl).toHaveAttribute('controls');
    expect(videoEl).toHaveAttribute('src', 'maxscope-media://file/pond-clip.webm');
  });

  it('sizes zoomed photos via layout dimensions and disables flex centering so corners remain scrollable', () => {
    const specimen = makeSpecimen({
      id: 'spec-zoom',
      fileName: 'spec-zoom.jpg',
      title: 'Leaf Cell'
    });

    render(
      <FieldNotebookView
        specimens={[specimen]}
        selectedSpecimenId="spec-zoom"
        ageLevel="10-13"
        hasApiKey={false}
        activeQuestStep={null}
        onSelectSpecimen={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onSpecimenDeleted={vi.fn()}
        onQuestVerified={vi.fn()}
      />
    );

    const img = screen.getByRole('img', { name: 'Leaf Cell' });
    const stage = img.parentElement!;

    expect(stage.className).toContain('items-center');
    expect(stage.className).toContain('justify-center');
    expect(img.style.transform).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));

    expect(stage.className).toContain('items-start');
    expect(stage.className).toContain('justify-start');
    expect(stage.className).not.toContain('justify-center');
    expect(img.style.width).toBe('150%');
    expect(img.style.maxWidth).toBe('none');
    expect(img.style.maxHeight).toBe('none');
    expect(img.style.transform).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /^fit$/i }));
    expect(stage.className).toContain('items-center');
    expect(stage.className).toContain('justify-center');
    expect(img.style.width).toBe('');
  });
});

describe('ScienceQuestsView', () => {
  it('renders all 4 starter packs, earned badge count, toggles manual completion, activates Live Scope, and opens linked specimen', async () => {
    const linkedSpecimen = makeSpecimen({
      id: 'spec-linked',
      fileName: 'salt-thumb.jpg',
      title: 'My Salt Crystal'
    });

    // Mark Kitchen Lab fully complete so 1 badge is earned.
    const quests = makeQuestsWithProgress().map((q) => {
      if (q.id !== 'kitchen-lab') return q;
      const progress: QuestWithProgress['progress'] = {};
      for (const step of q.steps) {
        progress[step.id] = {
          completed: true,
          completedAt: '2026-12-25T18:00:00.000Z',
          ...(step.id === 'kitchen-crystals' ? { specimenId: 'spec-linked', verifiedByAI: true } : {})
        };
      }
      return { ...q, progress, completedStepCount: q.steps.length, isComplete: true };
    });

    const onActivateQuestStep = vi.fn();
    const onQuestUpdated = vi.fn();
    const onOpenSpecimenInNotebook = vi.fn();

    render(
      <ScienceQuestsView
        quests={quests}
        specimens={[linkedSpecimen]}
        onActivateQuestStep={onActivateQuestStep}
        onQuestsChanged={vi.fn()}
        onQuestUpdated={onQuestUpdated}
        onOpenSpecimenInNotebook={onOpenSpecimenInNotebook}
      />
    );

    // All 12 starter packs appear.
    for (const starter of STARTER_QUESTS) {
      expect(screen.getByRole('heading', { name: starter.title })).toBeInTheDocument();
    }

    // Earned badge appears in summary and on the completed quest card.
    expect(screen.getByText(/Badges Earned \(1\)/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Kitchen Explorer/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/1 \/ 12 packs/i)).toBeInTheDocument();

    // Built-in starter packs cannot be edited or deleted.
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument();

    // Linked specimen thumbnail opens in Field Notebook.
    fireEvent.click(screen.getByRole('button', { name: /my salt crystal/i }));
    expect(onOpenSpecimenInNotebook).toHaveBeenCalledWith('spec-linked');

    // Manual Undo on a completed step.
    const undoButtons = screen.getAllByRole('button', { name: /undo/i });
    fireEvent.click(undoButtons[0]);
    await waitFor(() => {
      expect(api.setQuestStepCompletion).toHaveBeenCalledWith({
        questId: 'kitchen-lab',
        stepId: 'kitchen-crystals',
        completed: false
      });
    });

    // Manual Mark Complete on an incomplete step.
    const markCompleteButtons = screen.getAllByRole('button', { name: /mark complete/i });
    fireEvent.click(markCompleteButtons[0]);
    await waitFor(() => {
      expect(api.setQuestStepCompletion).toHaveBeenCalledWith({
        questId: 'backyard-plants',
        stepId: 'plants-veins',
        completed: true
      });
    });

    // Start in Live Scope.
    const startButtons = screen.getAllByRole('button', { name: /start in live scope/i });
    fireEvent.click(startButtons[0]);
    expect(onActivateQuestStep).toHaveBeenCalledWith({
      questId: 'kitchen-lab',
      questTitle: 'Kitchen Lab',
      stepId: 'kitchen-crystals',
      stepPrompt: STARTER_QUESTS[0].steps[0].prompt
    });
  });

  it('creates a custom quest via the + New Quest modal and supports deleting custom quests', async () => {
    const customQuest: Quest = {
      id: 'custom-room',
      title: 'Classroom Hunt',
      description: 'Find textures around our science lab.',
      badgeEmoji: '🧪',
      badgeLabel: 'Lab Scout',
      builtIn: false,
      steps: [
        {
          id: 'step-a',
          prompt: 'Inspect a chalk smudge',
          hint: 'Look for dusty white grains.'
        }
      ]
    };

    const onQuestsChanged = vi.fn(async () => undefined);
    render(
      <ScienceQuestsView
        quests={makeQuestsWithProgress([customQuest])}
        specimens={[]}
        onActivateQuestStep={vi.fn()}
        onQuestsChanged={onQuestsChanged}
        onQuestUpdated={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );

    // Open + New Quest modal.
    fireEvent.click(screen.getByRole('button', { name: /new quest/i }));
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText(/quest title/i), {
      target: { value: 'Bug Safari' }
    });
    fireEvent.change(within(dialog).getByLabelText(/description/i), {
      target: { value: 'Safe outdoor texture hunt.' }
    });
    fireEvent.change(within(dialog).getByLabelText(/badge label/i), {
      target: { value: 'Safari Ranger' }
    });
    fireEvent.change(within(dialog).getByLabelText(/step 1 prompt/i), {
      target: { value: 'Check an ant trail surface' }
    });
    fireEvent.change(within(dialog).getByLabelText(/step 1 hint/i), {
      target: { value: 'Keep the lens steady near the sidewalk.' }
    });

    // Add a second step.
    fireEvent.click(within(dialog).getByRole('button', { name: /add step/i }));
    fireEvent.change(within(dialog).getByLabelText(/step 2 prompt/i), {
      target: { value: 'Inspect a leaf edge' }
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /save quest/i }));

    await waitFor(() => {
      expect(api.saveCustomQuest).toHaveBeenCalledWith({
        title: 'Bug Safari',
        description: 'Safe outdoor texture hunt.',
        badgeEmoji: '🔬',
        badgeLabel: 'Safari Ranger',
        steps: [
          { prompt: 'Check an ant trail surface', hint: 'Keep the lens steady near the sidewalk.' },
          { prompt: 'Inspect a leaf edge', hint: '' }
        ]
      });
    });
    expect(onQuestsChanged).toHaveBeenCalled();

    // Custom quest shows Delete button and confirms before deleting.
    const customCard = screen.getByText('Classroom Hunt').closest('article')!;
    fireEvent.click(within(customCard).getByRole('button', { name: /^delete$/i }));
    expect(api.deleteCustomQuest).not.toHaveBeenCalled();
    fireEvent.click(within(customCard).getByRole('button', { name: /confirm delete/i }));
    await waitFor(() => {
      expect(api.deleteCustomQuest).toHaveBeenCalledWith('custom-room');
    });

    // Custom quest Edit button opens modal pre-filled with existing quest details.
    fireEvent.click(within(customCard).getByRole('button', { name: /^edit$/i }));
    const editDialog = screen.getByRole('dialog');
    expect(within(editDialog).getByLabelText(/quest title/i)).toHaveValue('Classroom Hunt');
    expect(within(editDialog).getByLabelText(/step 1 prompt/i)).toHaveValue(
      'Inspect a chalk smudge'
    );
    fireEvent.change(within(editDialog).getByLabelText(/quest title/i), {
      target: { value: 'Updated Lab Hunt' }
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: /save quest/i }));
    await waitFor(() => {
      expect(api.saveCustomQuest).toHaveBeenCalledWith({
        id: 'custom-room',
        title: 'Updated Lab Hunt',
        description: 'Find textures around our science lab.',
        badgeEmoji: '🧪',
        badgeLabel: 'Lab Scout',
        steps: [
          {
            id: 'step-a',
            prompt: 'Inspect a chalk smudge',
            hint: 'Look for dusty white grains.'
          }
        ]
      });
    });
  });
});

describe('App view wiring', () => {
  it('switches from Science Quests Start in Live Scope to Live Scope with the Active Quest banner pinned', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        enumerateDevices: vi.fn(async () => []),
        getUserMedia: vi.fn(async () => {
          throw new Error('No camera in test');
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      },
      configurable: true,
      writable: true
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /science quests/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /science quests/i }));
    expect(screen.getByText('Kitchen Lab')).toBeInTheDocument();

    const startButtons = screen.getAllByRole('button', { name: /start in live scope/i });
    fireEvent.click(startButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Find salt or sugar crystals up close/i)).toBeInTheDocument();
    });
  });

  it('clears activeQuestStep when its custom quest is deleted', async () => {
    const customQuest: Quest = {
      id: 'custom-temp',
      title: 'Temporary Hunt',
      description: 'Will be deleted while pinned.',
      badgeEmoji: '🧪',
      badgeLabel: 'Temp Scout',
      builtIn: false,
      steps: [
        {
          id: 'temp-step-1',
          prompt: 'Find a fuzzy yarn fiber',
          hint: 'Look at the frayed end.'
        }
      ]
    };

    let currentQuests = makeQuestsWithProgress([customQuest]);
    api = createMockApi({
      listQuests: vi.fn(async () => currentQuests),
      deleteCustomQuest: vi.fn(async (questId) => {
        currentQuests = currentQuests.filter((q) => q.id !== questId);
      })
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        enumerateDevices: vi.fn(async () => []),
        getUserMedia: vi.fn(async () => {
          throw new Error('No camera in test');
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      },
      configurable: true,
      writable: true
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /science quests/i })).toBeInTheDocument();
    });

    // Pin custom quest step in Live Scope.
    fireEvent.click(screen.getByRole('button', { name: /science quests/i }));
    const customCard = screen.getByText('Temporary Hunt').closest('article')!;
    fireEvent.click(within(customCard).getByRole('button', { name: /start in live scope/i }));

    await waitFor(() => {
      expect(screen.getByText(/Find a fuzzy yarn fiber/i)).toBeInTheDocument();
    });

    // Go back to Science Quests and delete the pinned custom quest.
    fireEvent.click(screen.getByRole('button', { name: /science quests/i }));
    const cardAgain = screen.getByText('Temporary Hunt').closest('article')!;
    fireEvent.click(within(cardAgain).getByRole('button', { name: /^delete$/i }));
    fireEvent.click(within(cardAgain).getByRole('button', { name: /confirm delete/i }));

    await waitFor(() => {
      expect(screen.queryByText('Temporary Hunt')).not.toBeInTheDocument();
    });

    // Returning to Live Scope must NOT show the deleted quest's Active Quest banner.
    fireEvent.click(
      within(screen.getByRole('navigation')).getByRole('button', { name: /live scope/i })
    );
    expect(screen.queryByText(/Find a fuzzy yarn fiber/i)).not.toBeInTheDocument();
  });

  it('recovers from startup load error via Try Again and navigates from empty Notebook to Live Scope', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        enumerateDevices: vi.fn(async () => []),
        getUserMedia: vi.fn(async () => {
          throw new Error('No camera');
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      },
      configurable: true,
      writable: true
    });

    api = createMockApi({
      getSettings: vi
        .fn()
        .mockRejectedValueOnce(new Error('Disk temporarily busy'))
        .mockResolvedValue(makeSettings({ pinEnabled: true }))
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    render(<App />);
    expect(await screen.findByText(/Unable to load Max-Scope/i)).toBeInTheDocument();
    expect(screen.getByText('Disk temporarily busy')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Field Notebook/i })).toBeInTheDocument();
    });

    // Empty Field Notebook shows Open Live Scope CTA
    fireEvent.click(screen.getByRole('button', { name: /Field Notebook/i }));
    expect(screen.getByText(/Your Field Notebook is empty/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open Live Scope' }));
    expect(await screen.findByText(/No Camera Detected/i)).toBeInTheDocument();

    // Clicking folder badge while PIN enabled opens Settings directly on Storage tab
    fireEvent.click(screen.getByRole('button', { name: /Max-Scope/i }));
    expect(screen.getByText(/Enter your Parent\/Teacher PIN to switch workspace folders/i)).toBeInTheDocument();
  });

  it('shows and dismisses loadError banner when updateSettings or chooseWorkspaceFolder rejects', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        enumerateDevices: vi.fn(async () => []),
        getUserMedia: vi.fn(async () => {
          throw new Error('No camera');
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      },
      configurable: true,
      writable: true
    });

    api = createMockApi({
      updateSettings: vi.fn().mockRejectedValueOnce(new Error('Depth save failed')),
      chooseWorkspaceFolder: vi.fn().mockRejectedValueOnce(new Error('Folder denied'))
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Scientist/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Scientist/i }));
    expect(await screen.findByText('Depth save failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Depth save failed')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Max-Scope/i }));
    expect(await screen.findByText('Folder denied')).toBeInTheDocument();
  });

  it('validates custom quest modal fields, closes on Escape, and surfaces Notebook save/folder errors', async () => {
    render(
      <ScienceQuestsView
        quests={makeQuestsWithProgress()}
        specimens={[]}
        onActivateQuestStep={vi.fn()}
        onQuestsChanged={vi.fn()}
        onQuestUpdated={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /new quest/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /save quest/i }));
    expect(within(dialog).getByText(/Please enter a quest title/i)).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/quest title/i), {
      target: { value: 'No Steps Yet' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /save quest/i }));
    expect(within(dialog).getByText(/at least one quest step/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    cleanup();

    const spec = makeSpecimen({ id: 'spec-err', title: 'Error Specimen' });
    api = createMockApi({
      updateSpecimen: vi.fn().mockRejectedValueOnce(new Error('Write blocked')),
      showItemInFolder: vi.fn().mockRejectedValueOnce(new Error('Finder failed'))
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    vi.useFakeTimers();
    render(
      <FieldNotebookView
        specimens={[spec]}
        selectedSpecimenId="spec-err"
        ageLevel="10-13"
        hasApiKey={false}
        activeQuestStep={null}
        onSelectSpecimen={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onSpecimenDeleted={vi.fn()}
        onQuestVerified={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/notes/i), { target: { value: 'Changed note' } });
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.getByText('Write blocked')).toBeInTheDocument();

    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: /show in folder/i }));
    expect(await screen.findByText('Finder failed')).toBeInTheDocument();
  });

  it('supports v2 search, status/category filters, difficulty highlight, safety notes, expandable lab tips, bonus steps, and mastery ribbon', async () => {
    const bonusCustomQuest: Quest = {
      id: 'custom-bonus',
      title: 'Bonus Lab',
      description: 'Test optional bonus step behavior.',
      badgeEmoji: '🌟',
      badgeLabel: 'Bonus Ace',
      builtIn: false,
      category: 'custom',
      difficulty: '10-13',
      estimatedMinutes: 12,
      tags: ['special'],
      safetyNote: 'Use plastic slides only.',
      steps: [
        {
          id: 'req-1',
          prompt: 'Inspect a leaf hair',
          hint: 'Use side light',
          magnificationTip: 'Start at 50x',
          lightingTip: 'Low LED',
          discussionQuestion: 'Why are hairs helpful?',
          required: true
        },
        {
          id: 'opt-1',
          prompt: 'Compare two leaf edges',
          hint: 'Optional challenge',
          required: false
        }
      ]
    };

    const quests = makeQuestsWithProgress([bonusCustomQuest]).map((q) => {
      if (q.id === 'custom-bonus') {
        return {
          ...q,
          progress: { 'req-1': { completed: true } },
          completedStepCount: 1,
          isComplete: true,
          isMastered: false
        };
      }
      if (q.id === 'kitchen-lab') {
        return {
          ...q,
          progress: { 'kitchen-crystals': { completed: true } },
          completedStepCount: 1,
          isComplete: false
        };
      }
      return q;
    });

    render(
      <ScienceQuestsView
        quests={quests}
        specimens={[]}
        ageLevel="10-13"
        onActivateQuestStep={vi.fn()}
        onQuestsChanged={vi.fn()}
        onQuestUpdated={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );

    // Difficulty badge highlights matching ageLevel (10-13)
    const bonusCard = screen.getByText('Bonus Lab').closest('article')!;
    expect(within(bonusCard).getByText('10-13')).toHaveAttribute('data-age-match', 'true');
    expect(within(bonusCard).getByText('12 min')).toBeInTheDocument();

    // Safety note callout renders on packs with safety guidance
    expect(within(bonusCard).getByText(/Use plastic slides only\./i)).toBeInTheDocument();
    const waterCard = screen.getByText('Water & Pond Lab').closest('article')!;
    expect(within(waterCard).getByText(/Safety Note:/i)).toBeInTheDocument();

    // Bonus step badge & base badge earned without mastering
    expect(within(bonusCard).getByText('Bonus')).toBeInTheDocument();
    expect(within(bonusCard).getByText('Bonus Ace')).toBeInTheDocument();
    expect(within(bonusCard).queryByText('★ Mastered')).not.toBeInTheDocument();

    // Expand & collapse Lab Tips & Discussion
    const tipsBtn = within(bonusCard).getByRole('button', { name: /Lab Tips & Discussion/i });
    expect(tipsBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(tipsBtn);
    expect(within(bonusCard).getByText('Start at 50x')).toBeInTheDocument();
    expect(within(bonusCard).getByText('Low LED')).toBeInTheDocument();
    expect(within(bonusCard).getByText('Why are hairs helpful?')).toBeInTheDocument();
    const hideBtn = within(bonusCard).getByRole('button', { name: /Hide Lab Tips/i });
    expect(hideBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(hideBtn);
    expect(within(bonusCard).queryByText('Start at 50x')).not.toBeInTheDocument();

    // Status filter pills: In Progress, Completed, Assigned, All
    const statusGroup = screen.getByRole('group', { name: /Filter quests by status/i });
    fireEvent.click(within(statusGroup).getByRole('button', { name: 'In Progress' }));
    expect(screen.getByText('Kitchen Lab')).toBeInTheDocument();
    expect(screen.queryByText('Bonus Lab')).not.toBeInTheDocument();

    fireEvent.click(within(statusGroup).getByRole('button', { name: 'Completed' }));
    expect(screen.getByText('Bonus Lab')).toBeInTheDocument();
    expect(screen.queryByText('Kitchen Lab')).not.toBeInTheDocument();

    fireEvent.click(within(statusGroup).getByRole('button', { name: 'Assigned' }));
    expect(screen.getByText(/No quests match your current search or filters/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Filters' }));
    expect(screen.getByText('Kitchen Lab')).toBeInTheDocument();

    // Category filter chip
    const categoryGroup = screen.getByRole('group', { name: /Filter quests by category/i });
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'Optics' }));
    expect(screen.getByText('Light & Optics Challenge')).toBeInTheDocument();
    expect(screen.queryByText('Kitchen Lab')).not.toBeInTheDocument();
    fireEvent.click(within(categoryGroup).getByRole('button', { name: 'All Categories' }));

    // Search input + clear search button
    const searchInput = screen.getByLabelText('Search quests');
    fireEvent.change(searchInput, { target: { value: 'hologram' } });
    expect(screen.getByText('Micro-Security & Forensics')).toBeInTheDocument();
    expect(screen.queryByText('Kitchen Lab')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('Kitchen Lab')).toBeInTheDocument();

    cleanup();

    // Mastered ribbon renders when all required and bonus steps are completed
    const masteredQuests = quests.map((q) =>
      q.id === 'custom-bonus'
        ? {
            ...q,
            progress: { 'req-1': { completed: true }, 'opt-1': { completed: true } },
            completedStepCount: 2,
            isComplete: true,
            isMastered: true
          }
        : q
    );
    render(
      <ScienceQuestsView
        quests={masteredQuests}
        specimens={[]}
        ageLevel="10-13"
        onActivateQuestStep={vi.fn()}
        onQuestsChanged={vi.fn()}
        onQuestUpdated={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );
    expect(screen.getByText('★ Mastered')).toBeInTheDocument();

    // Creating a custom quest with Optional bonus step checked sends required: false
    fireEvent.click(screen.getByRole('button', { name: /new quest/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/quest title/i), {
      target: { value: 'Optional Hunt' }
    });
    fireEvent.change(within(dialog).getByLabelText(/step 1 prompt/i), {
      target: { value: 'Extra challenge' }
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Optional bonus step/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /save quest/i }));
    await waitFor(() => {
      expect(api.saveCustomQuest).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Optional Hunt',
          steps: [{ prompt: 'Extra challenge', hint: '', required: false }]
        })
      );
    });
  });
});
