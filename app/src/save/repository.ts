import { SITE_IDS, type CompletionEvent, type SiteId } from '../contracts';
import { MAX_PROFILES, SAVE_VERSION, type Certificate, type CompletionAward, type Profile, type SaveDocument, type SaveRepository, type Settings, type SiteProgress } from './types';
import type { StorageAdapter } from './tier1-local';

const RECORD_ID = 'save-document';
const DEFAULT_SETTINGS: Settings = { sound: true, quality: 'high' };
const emptyProgress = (): Record<SiteId, SiteProgress> => Object.fromEntries(SITE_IDS.map((id) => [id, { done: false, count: 0 }])) as Record<SiteId, SiteProgress>;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class ProfileSaveRepository implements SaveRepository {
  readonly ready: Promise<void>;
  private doc?: SaveDocument;
  private tail: Promise<void> = Promise.resolve();
  private pending?: SaveDocument;
  private selectedId = 'family';

  constructor(private readonly adapter: StorageAdapter<SaveDocument>, private readonly now: () => Date = () => new Date()) {
    this.ready = this.initialize();
  }
  private async initialize(): Promise<void> {
    const record = await this.adapter.get(RECORD_ID);
    if (!record) {
      this.doc = { version: SAVE_VERSION, profiles: [makeProfile('family', 'Builder')], settings: DEFAULT_SETTINGS, currentProfileId: 'family' };
      this.selectedId = 'family';
      return;
    }
    this.doc = decodeDocument(record.data);
    this.selectedId = this.doc.currentProfileId;
  }
  private current(): SaveDocument { if (!this.doc) throw new Error('Save repository is not ready.'); return this.doc; }
  private enqueue(change: (doc: SaveDocument) => SaveDocument): Promise<void> {
    const task = this.tail.then(async () => {
      await this.ready;
      // Keep later serialized edits based on an unsaved document after a transient failure.
      const next = change(this.pending ?? this.current());
      this.pending = next;
      await this.adapter.upsert(RECORD_ID, next);
      this.doc = next;
      this.pending = undefined;
      this.selectedId = next.currentProfileId;
    });
    this.tail = task.catch(() => undefined);
    return task;
  }
  profiles(): readonly Profile[] { return this.doc?.profiles ?? []; }
  currentProfile(): Profile { const doc = this.current(); return doc.profiles.find((profile) => profile.id === doc.currentProfileId) ?? doc.profiles[0]!; }
  currentProfileId(): string { return this.doc?.currentProfileId ?? this.selectedId; }
  isComplete(profileId: string, siteId: SiteId): boolean { return this.doc?.profiles.find((profile) => profile.id === profileId)?.progress[siteId].done ?? false; }

  async selectProfile(profileId: string): Promise<void> {
    await this.enqueue((doc) => {
      if (!doc.profiles.some((profile) => profile.id === profileId)) throw new Error('Profile not found.');
      return { ...doc, currentProfileId: profileId };
    });
  }
  async createProfile(name: string): Promise<Profile> {
    let created: Profile | undefined;
    await this.enqueue((doc) => {
      if (doc.profiles.length >= MAX_PROFILES) throw new Error('You can save up to four profiles.');
      const cleanName = name.trim();
      if (!cleanName) throw new Error('Enter a profile name.');
      created = makeProfile(makeId(), cleanName);
      return { ...doc, profiles: [...doc.profiles, created], currentProfileId: created.id };
    });
    return created!;
  }
  async renameProfile(profileId: string, name: string): Promise<void> {
    const cleanName = name.trim();
    if (!cleanName) throw new Error('Enter a profile name.');
    await this.enqueue((doc) => ({ ...doc, profiles: doc.profiles.map((profile) => profile.id === profileId ? { ...profile, name: cleanName } : profile) }));
  }
  async saveCheckpoint(profileId: string, siteId: SiteId, checkpoint: Readonly<Record<string, string | number | boolean>>, count?: number): Promise<void> {
    await this.enqueue((doc) => ({ ...doc, profiles: doc.profiles.map((profile) => profile.id !== profileId ? profile : {
      ...profile, progress: { ...profile.progress, [siteId]: { ...profile.progress[siteId], checkpoint: { ...checkpoint }, ...(count === undefined ? {} : { count: Math.max(0, count) }) } },
    }) }));
  }
  async award(event: CompletionEvent): Promise<CompletionAward> {
    let result: CompletionAward | undefined;
    await this.enqueue((doc) => {
      if (!event.snapshot.complete || event.snapshot.siteId !== event.siteId) throw new Error('Cannot award an incomplete job.');
      const profile = doc.profiles.find((item) => item.id === event.profileId);
      if (!profile) throw new Error('Profile not found.');
      const existing = profile.certificates.find((certificate) => certificate.siteId === event.siteId);
      if (existing) { result = { certificate: existing, firstCompletion: false }; return doc; }
      const certificate: Certificate = { id: `${profile.id}:${event.siteId}`, siteId: event.siteId, playerName: profile.name, earnedAt: this.now().toISOString() };
      result = { certificate, firstCompletion: true };
      const updated: Profile = { ...profile, progress: { ...profile.progress, [event.siteId]: { done: true, count: 1 } }, certificates: [...profile.certificates, certificate] };
      return { ...doc, profiles: doc.profiles.map((item) => item.id === profile.id ? updated : item) };
    });
    return result!;
  }
  async markComplete(event: CompletionEvent): Promise<void> { await this.award(event); }
  async updateSettings(settings: Partial<Settings>): Promise<void> {
    await this.enqueue((doc) => ({ ...doc, settings: { ...doc.settings, ...settings } }));
  }
  async retryFailedWrite(): Promise<void> {
    await this.tail;
    await this.ready;
    if (!this.pending) return;
    const pending = this.pending;
    await this.adapter.upsert(RECORD_ID, pending);
    this.doc = pending;
    this.pending = undefined;
    this.selectedId = pending.currentProfileId;
  }
}

function makeProfile(id: string, name: string): Profile { return { id, name, progress: emptyProgress(), certificates: [] }; }
function makeId(): string { return globalThis.crypto?.randomUUID?.() ?? `profile-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; }

function decodeDocument(value: unknown): SaveDocument {
  if (!isObject(value) || typeof value.version !== 'number') throw new Error('Save document is malformed and was preserved.');
  if (value.version > SAVE_VERSION) throw new Error(`Save document version ${value.version} is newer than this app and was preserved.`);
  if (value.version === SAVE_VERSION) return validateCurrent(value);
  if (value.version === 1) return migrateV1(value);
  throw new Error('Unsupported save document version; data was preserved.');
}
function validateCurrent(value: Record<string, unknown>): SaveDocument {
  if (!Array.isArray(value.profiles) || value.profiles.length < 1 || value.profiles.length > MAX_PROFILES || !isObject(value.settings) || typeof value.currentProfileId !== 'string') throw new Error('Save document is malformed and was preserved.');
  const profiles = value.profiles.map((item) => validateProfile(item));
  if (!profiles.some((profile) => profile.id === value.currentProfileId)) throw new Error('Save document has no selected profile and was preserved.');
  const settings = value.settings;
  if (typeof settings.sound !== 'boolean' || !['low', 'medium', 'high'].includes(String(settings.quality))) throw new Error('Save settings are malformed and were preserved.');
  return { version: SAVE_VERSION, profiles, settings: { sound: settings.sound, quality: settings.quality as Settings['quality'] }, currentProfileId: value.currentProfileId };
}
function validateProfile(value: unknown): Profile {
  if (!isObject(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || !value.name.trim() || !isObject(value.progress) || !Array.isArray(value.certificates)) throw new Error('Profile data is malformed and was preserved.');
  const progress = emptyProgress();
  for (const id of SITE_IDS) {
    const item = value.progress[id];
    if (!isObject(item) || typeof item.done !== 'boolean' || typeof item.count !== 'number' || !Number.isFinite(item.count) || item.count < 0) throw new Error('Profile progress is malformed and was preserved.');
    progress[id] = { done: item.done, count: item.count, ...(isObject(item.checkpoint) ? { checkpoint: item.checkpoint as SiteProgress['checkpoint'] } : {}) };
  }
  const certificates = value.certificates.map((item): Certificate => {
    if (!isObject(item) || typeof item.id !== 'string' || typeof item.siteId !== 'string' || !SITE_IDS.includes(item.siteId as SiteId) || typeof item.playerName !== 'string' || typeof item.earnedAt !== 'string') throw new Error('Certificate data is malformed and was preserved.');
    return { id: item.id, siteId: item.siteId as SiteId, playerName: item.playerName, earnedAt: item.earnedAt };
  });
  if (new Set(certificates.map((item) => item.siteId)).size !== certificates.length) throw new Error('Duplicate certificates are malformed and were preserved.');
  return { id: value.id, name: value.name, progress, certificates };
}
function migrateV1(value: Record<string, unknown>): SaveDocument {
  if (!Array.isArray(value.profiles) || value.profiles.length < 1 || value.profiles.length > MAX_PROFILES) throw new Error('Version 1 save is malformed and was preserved.');
  const profiles = value.profiles.map((raw, index) => {
    if (!isObject(raw) || typeof raw.name !== 'string') throw new Error('Version 1 profile is malformed and was preserved.');
    const progress = emptyProgress();
    if (isObject(raw.progress)) for (const id of SITE_IDS) {
      const item = raw.progress[id];
      if (item === undefined) continue;
      if (!isObject(item) || typeof item.done !== 'boolean' || typeof item.count !== 'number' || !Number.isFinite(item.count)) throw new Error('Version 1 progress is malformed and was preserved.');
      progress[id] = { done: item.done, count: item.count };
    }
    const certificates: Certificate[] = Array.isArray(raw.certificates) ? raw.certificates.map((item) => {
      if (!isObject(item) || typeof item.siteId !== 'string' || !SITE_IDS.includes(item.siteId as SiteId) || typeof item.earnedAt !== 'string') throw new Error('Version 1 certificate is malformed and was preserved.');
      return { id: `${index}-${item.siteId}`, siteId: item.siteId as SiteId, playerName: raw.name as string, earnedAt: item.earnedAt };
    }) : [];
    return { id: `profile-${index + 1}`, name: raw.name, progress, certificates };
  });
  const settings = isObject(value.settings) ? value.settings : DEFAULT_SETTINGS;
  const currentProfileId = typeof value.currentProfileId === 'string' && profiles.some((profile) => profile.id === value.currentProfileId) ? value.currentProfileId : profiles[0]!.id;
  return validateCurrent({ version: SAVE_VERSION, profiles, settings: { sound: settings.sound === false ? false : true, quality: ['low', 'medium', 'high'].includes(String(settings.quality)) ? settings.quality : 'high' }, currentProfileId });
}
