import { describe, expect, it } from 'vitest';
import { createSaveRepository } from './factory';
import { SAVE_KEY, type SaveDocument } from './types';
import { Tier1LocalAdapter } from './tier1-local';

class MemoryStorage {
  values = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { if (this.failWrites) throw new Error('disk full'); this.values.set(key, value); }
}
const event = (profileId: string) => ({ siteId: 'quarry' as const, profileId, generation: 1, snapshot: { siteId: 'quarry' as const, counters: [], machine: '', availableActions: [], hint: '', complete: true } });

describe('profile save repository', () => {
  it('keeps four profiles independent after reload and rejects a fifth', async () => {
    const storage = new MemoryStorage();
    const repo = createSaveRepository({ storage, now: () => new Date('2026-01-02T03:04:05.000Z') });
    await repo.ready;
    const first = repo.currentProfile();
    const second = await repo.createProfile('Ari');
    const third = await repo.createProfile('Bo');
    const fourth = await repo.createProfile('Cam');
    await expect(repo.createProfile('Dee')).rejects.toThrow('four profiles');
    await repo.award(event(first.id));
    await repo.award(event(second.id));
    await repo.saveCheckpoint(third.id, 'gold', { spot: 4 }, 2);
    const reloaded = createSaveRepository({ storage });
    await reloaded.ready;
    expect(reloaded.profiles()).toHaveLength(4);
    expect(reloaded.isComplete(first.id, 'quarry')).toBe(true);
    expect(reloaded.isComplete(second.id, 'quarry')).toBe(true);
    expect(reloaded.isComplete(fourth.id, 'quarry')).toBe(false);
    expect(reloaded.profiles().find((profile) => profile.id === third.id)?.progress.gold).toMatchObject({ count: 2, checkpoint: { spot: 4 } });
  });

  it('migrates version one and preserves malformed and newer storage without overwriting it', async () => {
    const storage = new MemoryStorage();
    const legacy = { version: 1, profiles: [{ name: 'Old builder', progress: { quarry: { done: true, count: 7 } }, certificates: [] }], settings: { sound: false, quality: 'low' } };
    storage.values.set(SAVE_KEY, JSON.stringify({ schemaVersion: 1, records: { 'save-document': { id: 'save-document', updatedAt: '', data: legacy } } }));
    const migrated = createSaveRepository({ storage });
    await migrated.ready;
    expect(migrated.currentProfile().progress.quarry).toMatchObject({ done: true, count: 7 });
    const badRaw = '{broken';
    storage.values.set(SAVE_KEY, badRaw);
    const malformed = new Tier1LocalAdapter<SaveDocument>(SAVE_KEY, storage);
    await expect(malformed.upsert('x', {} as SaveDocument)).rejects.toThrow('malformed');
    expect(storage.getItem(SAVE_KEY)).toBe(badRaw);
    const newer = JSON.stringify({ schemaVersion: 2, records: {} });
    storage.values.set(SAVE_KEY, newer);
    await expect(malformed.upsert('x', {} as SaveDocument)).rejects.toThrow('newer');
    expect(storage.getItem(SAVE_KEY)).toBe(newer);
  });

  it('reports failed writes and retries the pending change', async () => {
    const storage = new MemoryStorage();
    const repo = createSaveRepository({ storage });
    await repo.ready;
    storage.failWrites = true;
    await expect(repo.createProfile('Retry me')).rejects.toThrow('disk full');
    expect(repo.profiles()).toHaveLength(1);
    storage.failWrites = false;
    await repo.retryFailedWrite();
    const reloaded = createSaveRepository({ storage });
    await reloaded.ready;
    expect(reloaded.profiles().map((profile) => profile.name)).toContain('Retry me');
  });

  it('keeps the original award and completion count at one on duplicate completion and replay', async () => {
    const storage = new MemoryStorage();
    let tick = 0;
    const repo = createSaveRepository({ storage, now: () => new Date(1_700_000_000_000 + tick++ * 1000) });
    await repo.ready;
    const profileId = repo.currentProfileId();
    const original = await repo.award(event(profileId));
    const duplicate = await repo.award(event(profileId));
    const reloaded = createSaveRepository({ storage });
    await reloaded.ready;
    const replay = await reloaded.award(event(profileId));
    const profile = reloaded.currentProfile();
    expect(duplicate).toEqual({ certificate: original.certificate, firstCompletion: false });
    expect(replay.certificate).toEqual(original.certificate);
    expect(profile.certificates).toHaveLength(1);
    expect(profile.progress.quarry).toMatchObject({ done: true, count: 1 });
  });
});
