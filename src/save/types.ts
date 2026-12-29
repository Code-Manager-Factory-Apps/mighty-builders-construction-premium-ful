import type { CompletionEvent, SaveService, SiteId } from '../contracts';

export const SAVE_VERSION = 2;
export const MAX_PROFILES = 4;
export const SAVE_KEY = 'mighty-builders:saves';
export type StoredRecord<T> = Readonly<{ id: string; updatedAt: string; data: T }>;

export type Certificate = Readonly<{ id: string; siteId: SiteId; playerName: string; earnedAt: string }>;
export type SiteProgress = Readonly<{ done: boolean; count: number; checkpoint?: Readonly<Record<string, string | number | boolean>> }>;
export type Profile = Readonly<{
  id: string;
  name: string;
  progress: Readonly<Record<SiteId, SiteProgress>>;
  certificates: readonly Certificate[];
}>;
export type Settings = Readonly<{ sound: boolean; quality: 'low' | 'medium' | 'high' }>;
export type SaveDocument = Readonly<{ version: number; profiles: readonly Profile[]; settings: Settings; currentProfileId: string }>;
export type CompletionAward = Readonly<{ certificate: Certificate; firstCompletion: boolean }>;

export interface SaveRepository extends SaveService {
  readonly ready: Promise<void>;
  profiles(): readonly Profile[];
  currentProfile(): Profile;
  selectProfile(profileId: string): Promise<void>;
  createProfile(name: string): Promise<Profile>;
  renameProfile(profileId: string, name: string): Promise<void>;
  saveCheckpoint(profileId: string, siteId: SiteId, checkpoint: Readonly<Record<string, string | number | boolean>>, count?: number): Promise<void>;
  award(event: CompletionEvent): Promise<CompletionAward>;
  updateSettings(settings: Partial<Settings>): Promise<void>;
  retryFailedWrite(): Promise<void>;
}
