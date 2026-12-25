import { describe, expect, it } from 'vitest';
import { AIProviderError, NotImplementedError, PinRequiredError } from '@shared/errors';
import { CloudStorageProvider } from '@shared/providers/cloud-storage.stub';
import { HostedAIProvider } from '@shared/providers/hosted-ai.stub';

describe('CloudStorageProvider stub', () => {
  const storage = new CloudStorageProvider();

  it('exposes kind "cloud"', () => {
    expect(storage.kind).toBe('cloud');
  });

  it('rejects every method with NotImplementedError', async () => {
    await expect(storage.getWorkspaceInfo()).rejects.toThrow(NotImplementedError);
    await expect(storage.setWorkspaceFolder('/tmp/example')).rejects.toThrow(NotImplementedError);
    await expect(
      storage.savePhoto({
        imageBytes: new Uint8Array([1, 2, 3]),
        width: 1280,
        height: 720
      })
    ).rejects.toThrow(NotImplementedError);
    await expect(
      storage.saveVideo({
        videoBytes: new Uint8Array([1, 2, 3]),
        mimeType: 'video/webm',
        durationMs: 1000,
        width: 1280,
        height: 720
      })
    ).rejects.toThrow(NotImplementedError);
    await expect(storage.listSpecimens()).rejects.toThrow(NotImplementedError);
    await expect(storage.getSpecimen('spec-1')).rejects.toThrow(NotImplementedError);
    await expect(storage.updateSpecimen('spec-1', { title: 'Test' })).rejects.toThrow(
      NotImplementedError
    );
    await expect(storage.deleteSpecimen('spec-1')).rejects.toThrow(NotImplementedError);
    await expect(storage.listQuests()).rejects.toThrow(NotImplementedError);
    await expect(
      storage.saveCustomQuest({
        title: 'Custom',
        description: 'Desc',
        badgeEmoji: '🔬',
        badgeLabel: 'Tester',
        steps: [{ prompt: 'Find a leaf', hint: 'Look outside' }]
      })
    ).rejects.toThrow(NotImplementedError);
    await expect(storage.deleteCustomQuest('quest-1')).rejects.toThrow(NotImplementedError);
    await expect(
      storage.setQuestStepCompletion({
        questId: 'kitchen-lab',
        stepId: 'kitchen-1',
        completed: true
      })
    ).rejects.toThrow(NotImplementedError);
  });
});

describe('HostedAIProvider stub', () => {
  const ai = new HostedAIProvider();

  it('exposes kind "hosted"', () => {
    expect(ai.kind).toBe('hosted');
  });

  it('rejects every method with NotImplementedError', async () => {
    await expect(
      ai.identifySpecimen({
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        ageLevel: '6-9'
      })
    ).rejects.toThrow(NotImplementedError);

    await expect(
      ai.followUpChat({
        specimenTitle: 'Salt',
        analysisSummary: 'Tiny cubic crystals.',
        history: [],
        question: 'Why are they square?',
        ageLevel: '10-13'
      })
    ).rejects.toThrow(NotImplementedError);

    await expect(
      ai.verifyQuestStep({
        imageBase64: 'AAAA',
        mimeType: 'image/jpeg',
        questTitle: 'Kitchen Lab',
        stepPrompt: 'Find salt or sugar crystals',
        ageLevel: '6-9'
      })
    ).rejects.toThrow(NotImplementedError);

    await expect(ai.testConnection()).rejects.toThrow(NotImplementedError);
    await expect(ai.listModels()).rejects.toThrow(NotImplementedError);
  });
});

describe('Shared error classes', () => {
  it('sets proper error names and metadata', () => {
    const notImpl = new NotImplementedError('Not ready');
    expect(notImpl).toBeInstanceOf(Error);
    expect(notImpl.name).toBe('NotImplementedError');
    expect(notImpl.message).toBe('Not ready');

    const aiErr = new AIProviderError('Rate limited', { code: 'RATE_LIMITED', status: 429 });
    expect(aiErr).toBeInstanceOf(Error);
    expect(aiErr.name).toBe('AIProviderError');
    expect(aiErr.code).toBe('RATE_LIMITED');
    expect(aiErr.status).toBe(429);

    const pinErr = new PinRequiredError();
    expect(pinErr).toBeInstanceOf(Error);
    expect(pinErr.name).toBe('PinRequiredError');
  });
});
