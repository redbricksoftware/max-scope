import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaxScopeAPI } from '@shared/ipc';
import type {
  ActiveQuestStepRef,
  AIAnalysis,
  QuestWithProgress,
  Specimen
} from '@shared/types';
import { DiscoveryCard } from '@renderer/components/DiscoveryCard';

function makeAnalysis(overrides: Partial<AIAnalysis> = {}): AIAnalysis {
  return {
    provider: 'anthropic',
    model: 'claude-sonnet-4-20250514',
    ageLevel: '6-9',
    title: 'Table Salt Crystals',
    identification: 'Sodium chloride (halite crystals)',
    confidence: 'high',
    summary: 'Tiny cube-shaped crystals that grow when salty water evaporates.',
    coolFacts: [
      'Every salt grain tries to grow into a tiny cube.',
      'Salt crystals are clear even though a pile looks white.'
    ],
    lookCloser: [
      'Count the flat shiny faces on the biggest cube.',
      'Compare a salt crystal next to a sugar crystal.'
    ],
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

function makeActiveQuestStep(): ActiveQuestStepRef {
  return {
    questId: 'kitchen-lab',
    questTitle: 'Kitchen Lab',
    stepId: 'salt-cube',
    stepPrompt: 'Find a tiny cube-shaped salt crystal.'
  };
}

function makeQuestWithProgress(): QuestWithProgress {
  return {
    id: 'kitchen-lab',
    title: 'Kitchen Lab',
    description: 'Explore everyday kitchen science.',
    badgeEmoji: '🧂',
    badgeLabel: 'Kitchen Scientist',
    builtIn: true,
    steps: [
      {
        id: 'salt-cube',
        prompt: 'Find a tiny cube-shaped salt crystal.',
        hint: 'Sprinkle a pinch of salt on dark paper.'
      }
    ],
    progress: {
      'salt-cube': {
        completed: true,
        completedAt: '2026-12-25T18:05:00.000Z',
        specimenId: 'spec-1',
        verifiedByAI: true
      }
    },
    completedStepCount: 1,
    isComplete: true
  };
}

function createMockApi(): {
  api: MaxScopeAPI;
  mocks: Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;
} {
  const mocks = {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    saveApiKey: vi.fn(),
    clearApiKey: vi.fn(),
    verifyPin: vi.fn(),
    lockSettings: vi.fn().mockResolvedValue(undefined),
    enablePin: vi.fn(),
    disablePin: vi.fn(),
    resetPinAndClearKeys: vi.fn(),
    getWorkspaceInfo: vi.fn(),
    chooseWorkspaceFolder: vi.fn(),
    requestCameraPermission: vi.fn().mockResolvedValue(true),
    showItemInFolder: vi.fn().mockResolvedValue(undefined),
    savePhoto: vi.fn(),
    saveVideo: vi.fn(),
    listSpecimens: vi.fn().mockResolvedValue([]),
    getSpecimen: vi.fn().mockResolvedValue(null),
    updateSpecimen: vi.fn(),
    deleteSpecimen: vi.fn().mockResolvedValue(undefined),
    identifySpecimen: vi.fn(),
    followUpChat: vi.fn(),
    verifyQuestStep: vi.fn(),
    testConnection: vi.fn().mockResolvedValue({ ok: true }),
    listModels: vi.fn().mockResolvedValue({ models: [], source: 'fallback' }),
    listQuests: vi.fn().mockResolvedValue([]),
    saveCustomQuest: vi.fn(),
    deleteCustomQuest: vi.fn().mockResolvedValue(undefined),
    setQuestStepCompletion: vi.fn()
  } satisfies Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;

  return { api: mocks as unknown as MaxScopeAPI, mocks };
}

describe('DiscoveryCard', () => {
  let mocks: Record<keyof MaxScopeAPI, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    const created = createMockApi();
    mocks = created.mocks;
    Object.defineProperty(window, 'maxScope', {
      value: created.api,
      writable: true,
      configurable: true
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows friendly offline prompt with Open Settings button when no API key is configured and no analysis exists', () => {
    const onOpenSettings = vi.fn();

    render(
      <DiscoveryCard
        specimen={makeSpecimen()}
        activeQuestStep={null}
        ageLevel="6-9"
        hasApiKey={false}
        onOpenSettings={onOpenSettings}
        onSpecimenUpdated={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /photo saved locally/i })).toBeInTheDocument();
    const openSettingsButton = screen.getByRole('button', { name: /open settings/i });
    fireEvent.click(openSettingsButton);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('prompts for a guess first when guessFirstMode is enabled and supports Submit Guess and Skip & Identify', async () => {
    const specimen = makeSpecimen();
    const updatedWithHiddenGuess = makeSpecimen({
      aiAnalysis: makeAnalysis({
        userGuess: 'sugar',
        guessCorrect: false,
        guessFeedback: 'Super close! Look at the sharp 90-degree corners on those tiny cubes.',
        revealed: false
      })
    });
    const updatedRevealed = makeSpecimen({
      title: 'Table Salt Crystals',
      aiAnalysis: makeAnalysis({ revealed: true })
    });

    mocks.identifySpecimen
      .mockResolvedValueOnce(updatedWithHiddenGuess)
      .mockResolvedValueOnce(updatedRevealed);

    const onSpecimenUpdated = vi.fn();

    render(
      <DiscoveryCard
        specimen={specimen}
        activeQuestStep={null}
        ageLevel="10-13"
        hasApiKey={true}
        guessFirstMode={true}
        aiImageBase64="ZmFrZQ=="
        aiImageMimeType="image/jpeg"
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
      />
    );

    expect(screen.getByText(/what do you think this is\?/i)).toBeInTheDocument();

    const input = screen.getByPlaceholderText(/guess/i);
    fireEvent.change(input, { target: { value: 'sugar' } });
    fireEvent.click(screen.getByRole('button', { name: /submit guess/i }));

    await waitFor(() => {
      expect(mocks.identifySpecimen).toHaveBeenCalledWith({
        specimenId: 'spec-1',
        imageBase64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        ageLevel: '10-13',
        locale: 'en',
        userGuess: 'sugar',
        revealImmediately: false
      });
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(updatedWithHiddenGuess);

    fireEvent.click(screen.getByRole('button', { name: /skip & identify/i }));

    await waitFor(() => {
      expect(mocks.identifySpecimen).toHaveBeenLastCalledWith({
        specimenId: 'spec-1',
        imageBase64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        ageLevel: '10-13',
        locale: 'en',
        revealImmediately: true
      });
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(updatedRevealed);
  });

  it('hides identification, title, summary, and coolFacts when revealed is false, and reveals on click', async () => {
    const analysis = makeAnalysis({
      userGuess: 'snowflake',
      guessCorrect: false,
      guessFeedback: 'Awesome observation! These clear shapes look frosty, but check their square edges.',
      revealed: false
    });
    const specimen = makeSpecimen({ title: '', aiAnalysis: analysis });
    const revealedSpecimen = makeSpecimen({
      title: 'Table Salt Crystals',
      aiAnalysis: { ...analysis, revealed: true }
    });
    mocks.updateSpecimen.mockResolvedValueOnce(revealedSpecimen);

    const onSpecimenUpdated = vi.fn();

    render(
      <DiscoveryCard
        specimen={specimen}
        activeQuestStep={null}
        ageLevel="6-9"
        hasApiKey={true}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
      />
    );

    // Must show guess feedback and Reveal Answer CTA
    expect(screen.getByText(/square edges/i)).toBeInTheDocument();
    expect(screen.getByText(/snowflake/i)).toBeInTheDocument();

    // Must NOT spoil the answer
    expect(screen.queryByText('Table Salt Crystals')).not.toBeInTheDocument();
    expect(screen.queryByText('Sodium chloride (halite crystals)')).not.toBeInTheDocument();
    expect(screen.queryByText(/tiny cube-shaped crystals that grow/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/every salt grain tries to grow/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reveal answer/i }));

    await waitFor(() => {
      expect(mocks.updateSpecimen).toHaveBeenCalledWith('spec-1', {
        aiAnalysis: { ...analysis, revealed: true },
        title: 'Table Salt Crystals'
      });
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(revealedSpecimen);
  });

  it('renders revealed discovery details, Check Quest Step, Re-explain, and follow-up chat submission', async () => {
    const specimen = makeSpecimen({
      title: 'Table Salt Crystals',
      aiAnalysis: makeAnalysis({ revealed: true }),
      chatHistory: [
        {
          id: 'm1',
          role: 'user',
          content: 'Why are they square?',
          createdAt: '2026-12-25T18:01:00.000Z'
        },
        {
          id: 'm2',
          role: 'assistant',
          content: 'Salt atoms snap together in neat rows like building blocks!',
          createdAt: '2026-12-25T18:01:05.000Z'
        }
      ]
    });
    const activeQuestStep = makeActiveQuestStep();
    const verifiedQuest = makeQuestWithProgress();
    const updatedAfterChat = makeSpecimen({
      ...specimen,
      chatHistory: [
        ...specimen.chatHistory,
        {
          id: 'm3',
          role: 'user',
          content: 'Can I grow a bigger cube?',
          createdAt: '2026-12-25T18:02:00.000Z'
        },
        {
          id: 'm4',
          role: 'assistant',
          content: 'Yes! Let warm salty water cool slowly in a jar.',
          createdAt: '2026-12-25T18:02:05.000Z'
        }
      ]
    });

    mocks.followUpChat.mockResolvedValueOnce(updatedAfterChat);
    mocks.verifyQuestStep.mockResolvedValueOnce({
      matches: true,
      feedback: 'Spot on! Those crisp little cubes are textbook salt crystals.',
      confidence: 'high',
      quest: verifiedQuest
    });

    const onSpecimenUpdated = vi.fn();
    const onQuestVerified = vi.fn();
    const onReExplain = vi.fn();

    render(
      <DiscoveryCard
        specimen={specimen}
        activeQuestStep={activeQuestStep}
        ageLevel="10-13"
        hasApiKey={true}
        aiImageBase64="ZmFrZQ=="
        aiImageMimeType="image/jpeg"
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
        onQuestVerified={onQuestVerified}
        onReExplain={onReExplain}
      />
    );

    expect(screen.getByText(/what is it\?/i)).toBeInTheDocument();
    expect(screen.getByText('Table Salt Crystals')).toBeInTheDocument();
    expect(screen.getByText('Sodium chloride (halite crystals)')).toBeInTheDocument();
    expect(screen.getByText(/cool facts/i)).toBeInTheDocument();
    expect(screen.getByText(/every salt grain tries to grow/i)).toBeInTheDocument();
    expect(screen.getByText(/look closer/i)).toBeInTheDocument();
    expect(screen.getByText(/count the flat shiny faces/i)).toBeInTheDocument();
    expect(screen.getByText(/salt atoms snap together/i)).toBeInTheDocument();

    // Re-explain action
    fireEvent.click(screen.getByRole('button', { name: /re-explain/i }));
    expect(onReExplain).toHaveBeenCalledTimes(1);

    // Check Quest Step action
    fireEvent.click(screen.getByRole('button', { name: /check quest step/i }));
    await waitFor(() => {
      expect(mocks.verifyQuestStep).toHaveBeenCalledWith({
        specimenId: 'spec-1',
        imageBase64: 'ZmFrZQ==',
        mimeType: 'image/jpeg',
        questId: 'kitchen-lab',
        stepId: 'salt-cube',
        ageLevel: '10-13',
        locale: 'en'
      });
    });
    expect(await screen.findByText(/textbook salt crystals/i)).toBeInTheDocument();
    expect(onQuestVerified).toHaveBeenCalledWith(verifiedQuest, specimen);

    // Follow-up chat submission
    const chatInput = screen.getByPlaceholderText(/ask a follow-up question/i);
    fireEvent.change(chatInput, { target: { value: 'Can I grow a bigger cube?' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(mocks.followUpChat).toHaveBeenCalledWith({
        specimenId: 'spec-1',
        question: 'Can I grow a bigger cube?',
        ageLevel: '10-13',
        locale: 'en'
      });
    });
    expect(onSpecimenUpdated).toHaveBeenCalledWith(updatedAfterChat);
  });

  it('shows honest blurry note when confidence is low and disables chat when offline without API key', () => {
    const specimen = makeSpecimen({
      title: 'Mystery Fuzz',
      aiAnalysis: makeAnalysis({
        title: 'Possible Fabric Fiber',
        confidence: 'low',
        revealed: true
      })
    });

    render(
      <DiscoveryCard
        specimen={specimen}
        activeQuestStep={null}
        ageLevel="6-9"
        hasApiKey={false}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
      />
    );

    expect(screen.getByText(/looks a little blurry/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/ask a follow-up question/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: /open settings/i })).toBeInTheDocument();
  });

  it('shows video-only notice, supports optional guess toggle, internal Re-explain, and surfaces errors cleanly', async () => {
    const videoSpecimen = makeSpecimen({ type: 'video', fileName: 'clip.webm' });
    const { rerender } = render(
      <DiscoveryCard
        specimen={videoSpecimen}
        activeQuestStep={null}
        ageLevel="10-13"
        hasApiKey={true}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
      />
    );
    expect(screen.getByText(/AI Discovery works on photo captures/i)).toBeInTheDocument();

    // Unanalyzed photo with API key: toggle optional guess form and surface error
    const photo = makeSpecimen();
    mocks.identifySpecimen.mockRejectedValueOnce(new Error('Rate limit reached'));
    rerender(
      <DiscoveryCard
        specimen={photo}
        activeQuestStep={null}
        ageLevel="10-13"
        hasApiKey={true}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Want to guess first/i }));
    expect(screen.getByText(/What do you think this is/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Skip & Identify/i }));
    expect(await screen.findByText(/Rate limit reached/i)).toBeInTheDocument();

    // Internal Re-explain (without onReExplain prop) highlights age mismatch and calls identifySpecimen
    const revealed = makeSpecimen({
      title: 'Salt Cube',
      aiAnalysis: makeAnalysis({ ageLevel: '6-9', revealed: true })
    });
    mocks.identifySpecimen.mockResolvedValueOnce(revealed);
    const onSpecimenUpdated = vi.fn();
    rerender(
      <DiscoveryCard
        specimen={revealed}
        activeQuestStep={null}
        ageLevel="14+"
        hasApiKey={true}
        onOpenSettings={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
      />
    );
    const reExplainBtn = screen.getByRole('button', { name: /Re-explain for 14\+/i });
    expect(reExplainBtn.className).toContain('bg-lab-indigo');
    fireEvent.click(reExplainBtn);
    await waitFor(() => {
      expect(mocks.identifySpecimen).toHaveBeenLastCalledWith(
        expect.objectContaining({
          specimenId: 'spec-1',
          ageLevel: '14+',
          revealImmediately: true
        })
      );
      expect(onSpecimenUpdated).toHaveBeenCalledWith(revealed);
    });
  });
});
