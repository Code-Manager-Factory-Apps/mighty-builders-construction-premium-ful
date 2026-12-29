import { SAVE_KEY, type SaveDocument } from './types';
import { Tier1LocalAdapter } from './tier1-local';
import { ProfileSaveRepository } from './repository';
import type { StorageAdapter } from './tier1-local';

export function createSaveRepository(options: { key?: string; storage?: Pick<Storage, 'getItem' | 'setItem'>; adapter?: StorageAdapter<SaveDocument>; now?: () => Date } = {}): ProfileSaveRepository {
  const adapter = options.adapter ?? new Tier1LocalAdapter<SaveDocument>(options.key ?? SAVE_KEY, options.storage);
  return new ProfileSaveRepository(adapter, options.now);
}
