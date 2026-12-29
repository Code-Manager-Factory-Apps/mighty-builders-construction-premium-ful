/** Local, offline StorageAdapter. A corrupt or future envelope is never overwritten. */
import type { StoredRecord } from './types';

export interface StorageAdapter<T> {
  get(id: string): Promise<StoredRecord<T> | null>;
  upsert(id: string, data: T): Promise<StoredRecord<T>>;
}

const memory = new Map<string, string>();
type Envelope<T> = { schemaVersion: number; records: Record<string, StoredRecord<T>> };

export class Tier1LocalAdapter<T> implements StorageAdapter<T> {
  readonly tier = 1 as const;
  constructor(private readonly key: string, private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {}

  private raw(): string | null {
    try { return this.storage?.getItem(this.key) ?? memory.get(this.key) ?? null; }
    catch (error) { throw new Error(`Could not read local saves: ${message(error)}`); }
  }
  private envelope(): Envelope<T> {
    const raw = this.raw();
    if (raw === null) return { schemaVersion: 1, records: {} };
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Error('Save data is malformed and was preserved.'); }
    if (!isObject(value) || typeof value.schemaVersion !== 'number' || !isObject(value.records)) throw new Error('Save data is malformed and was preserved.');
    if (value.schemaVersion > 1) throw new Error(`Save data version ${value.schemaVersion} is newer than this app and was preserved.`);
    if (value.schemaVersion !== 1) throw new Error('Unsupported save storage version; data was preserved.');
    return value as Envelope<T>;
  }
  async get(id: string): Promise<StoredRecord<T> | null> { return this.envelope().records[id] ?? null; }
  async upsert(id: string, data: T): Promise<StoredRecord<T>> {
    const envelope = this.envelope();
    const record = { id, updatedAt: new Date().toISOString(), data };
    envelope.records[id] = record;
    const serialized = JSON.stringify(envelope);
    try {
      if (this.storage) this.storage.setItem(this.key, serialized);
      else memory.set(this.key, serialized);
    } catch (error) { throw new Error(`Save write failed: ${message(error)}`); }
    return record;
  }
}

function isObject(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
