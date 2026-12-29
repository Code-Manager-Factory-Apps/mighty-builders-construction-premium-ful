export const ART_MANIFEST_URL = './art/manifest.json';

export type ArtAssetType =
  | 'illustration'
  | 'border'
  | 'seal'
  | 'atlas'
  | 'texture'
  | 'icon';

export interface ArtAssetEntry {
  readonly path: string;
  readonly type: ArtAssetType;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly mimeType: string;
  readonly tileable?: boolean;
}

export interface AtlasFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface AtlasSpec {
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly frames: Readonly<Record<string, AtlasFrame>>;
}

export interface ArtManifest {
  readonly version: number;
  readonly basePath: string;
  readonly assets: Readonly<Record<string, ArtAssetEntry>>;
  readonly atlas: AtlasSpec;
}

export interface AtlasCropRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface DecodedArtAsset {
  readonly key: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly source: HTMLImageElement | ImageBitmap;
}

export interface ArtBundle {
  readonly manifest: ArtManifest;
  readonly assets: ReadonlyMap<string, DecodedArtAsset>;
  get(key: string): DecodedArtAsset;
  getAtlasFrame(name: string): AtlasCropRect;
  dispose(): void;
}

export type FetchLike = (input: string) => Promise<Response>;
export type ImageDecoder = (url: string) => Promise<{
  width: number;
  height: number;
  source: HTMLImageElement | ImageBitmap;
}>;

const REQUIRED_ASSET_KEYS = [
  'title',
  'splash',
  'quarry',
  'road',
  'skyline',
  'snow',
  'gold',
  'border',
  'seal',
  'icons',
  'gravel',
  'dirt',
  'snow-tile',
  'app-icon',
] as const;

export function isLocalAssetUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed.startsWith('blob:') || trimmed.startsWith('data:');
  }
  return !trimmed.startsWith('//');
}

export function resolveAssetUrl(
  entryOrPath: ArtAssetEntry | string,
  basePath = './art/',
): string {
  const raw = typeof entryOrPath === 'string' ? entryOrPath : entryOrPath.path;
  if (!isLocalAssetUrl(raw)) {
    throw new Error(`Refusing non-local asset URL: ${raw}`);
  }
  if (raw.startsWith('./') || raw.startsWith('/') || raw.startsWith('blob:') || raw.startsWith('data:')) {
    return raw;
  }
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${normalizedBase}${raw.replace(/^\/+/, '')}`;
}

export function validateManifest(data: unknown): ArtManifest {
  if (!data || typeof data !== 'object') {
    throw new Error('Art manifest must be an object');
  }
  const record = data as Record<string, unknown>;
  if (typeof record.version !== 'number' || record.version < 1) {
    throw new Error('Art manifest version must be >= 1');
  }
  if (typeof record.basePath !== 'string' || !isLocalAssetUrl(record.basePath)) {
    throw new Error('Art manifest basePath must be a local path');
  }
  if (!record.assets || typeof record.assets !== 'object') {
    throw new Error('Art manifest assets map is required');
  }
  const assets = record.assets as Record<string, unknown>;
  for (const key of REQUIRED_ASSET_KEYS) {
    if (!(key in assets)) {
      throw new Error(`Art manifest missing required asset: ${key}`);
    }
  }
  for (const [key, value] of Object.entries(assets)) {
    if (!value || typeof value !== 'object') {
      throw new Error(`Invalid asset entry for ${key}`);
    }
    const entry = value as Record<string, unknown>;
    if (typeof entry.path !== 'string' || !isLocalAssetUrl(entry.path)) {
      throw new Error(`Asset ${key} must have a local path`);
    }
    if (typeof entry.width !== 'number' || entry.width <= 0) {
      throw new Error(`Asset ${key} must have positive width`);
    }
    if (typeof entry.height !== 'number' || entry.height <= 0) {
      throw new Error(`Asset ${key} must have positive height`);
    }
    if (typeof entry.bytes !== 'number' || entry.bytes <= 0) {
      throw new Error(`Asset ${key} must have positive byte size`);
    }
    if (typeof entry.mimeType !== 'string' || !entry.mimeType.startsWith('image/')) {
      throw new Error(`Asset ${key} must have an image/* mimeType`);
    }
  }

  const atlas = record.atlas as Record<string, unknown> | undefined;
  if (!atlas || typeof atlas !== 'object') {
    throw new Error('Art manifest atlas specification is required');
  }
  if (typeof atlas.image !== 'string' || !(atlas.image in assets)) {
    throw new Error('Art manifest atlas.image must reference an asset key');
  }
  if (typeof atlas.width !== 'number' || atlas.width <= 0 || typeof atlas.height !== 'number' || atlas.height <= 0) {
    throw new Error('Art manifest atlas dimensions must be positive');
  }
  if (!atlas.frames || typeof atlas.frames !== 'object' || Object.keys(atlas.frames).length === 0) {
    throw new Error('Art manifest atlas.frames must be a non-empty map');
  }

  return data as ArtManifest;
}

export async function loadManifest(
  fetcher: FetchLike = (input) => fetch(input),
  url: string = ART_MANIFEST_URL,
): Promise<ArtManifest> {
  if (!isLocalAssetUrl(url)) {
    throw new Error(`Manifest URL must be local: ${url}`);
  }
  const response = await fetcher(url);
  if (!response.ok) {
    throw new Error(`Failed to load art manifest (${response.status}): ${url}`);
  }
  const json: unknown = await response.json();
  return validateManifest(json);
}

export function getAtlasFrame(manifest: ArtManifest, name: string): AtlasCropRect {
  const frame = manifest.atlas.frames[name];
  if (!frame) {
    throw new Error(`Unknown atlas frame: ${name}`);
  }
  const { width, height } = manifest.atlas;
  if (
    frame.w <= 0 ||
    frame.h <= 0 ||
    frame.x < 0 ||
    frame.y < 0 ||
    frame.x + frame.w > width ||
    frame.y + frame.h > height
  ) {
    throw new Error(`Atlas frame "${name}" is out of bounds (${width}x${height})`);
  }
  return {
    x: frame.x,
    y: frame.y,
    w: frame.w,
    h: frame.h,
    u0: frame.x / width,
    v0: frame.y / height,
    u1: (frame.x + frame.w) / width,
    v1: (frame.y + frame.h) / height,
  };
}

export async function decodeImageElement(url: string): Promise<{
  width: number;
  height: number;
  source: HTMLImageElement;
}> {
  if (typeof Image === 'undefined') {
    throw new Error('HTMLImageElement is unavailable in this environment');
  }
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  if (typeof img.decode === 'function') {
    await img.decode();
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      source: img,
    };
  }
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Failed to decode image: ${url}`));
  });
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    source: img,
  };
}

export async function loadArtBundle(options?: {
  manifest?: ArtManifest;
  manifestUrl?: string;
  fetcher?: FetchLike;
  decodeImage?: ImageDecoder;
}): Promise<ArtBundle> {
  const fetcher = options?.fetcher ?? ((input) => fetch(input));
  const manifest =
    options?.manifest ?? (await loadManifest(fetcher, options?.manifestUrl ?? ART_MANIFEST_URL));
  const decode = options?.decodeImage ?? decodeImageElement;

  const entries = Object.entries(manifest.assets);
  const decodedList = await Promise.all(
    entries.map(async ([key, entry]) => {
      const url = resolveAssetUrl(entry, manifest.basePath);
      const decoded = await decode(url);
      if (decoded.width <= 0 || decoded.height <= 0) {
        throw new Error(`Decoded image for "${key}" has invalid dimensions`);
      }
      return [
        key,
        {
          key,
          url,
          width: decoded.width,
          height: decoded.height,
          source: decoded.source,
        } satisfies DecodedArtAsset,
      ] as const;
    }),
  );

  const assetMap = new Map<string, DecodedArtAsset>(decodedList);

  return {
    manifest,
    assets: assetMap,
    get(key: string): DecodedArtAsset {
      const asset = assetMap.get(key);
      if (!asset) {
        throw new Error(`Asset not found in bundle: ${key}`);
      }
      return asset;
    },
    getAtlasFrame(name: string): AtlasCropRect {
      return getAtlasFrame(manifest, name);
    },
    dispose(): void {
      for (const asset of assetMap.values()) {
        if ('close' in asset.source && typeof asset.source.close === 'function') {
          asset.source.close();
        }
      }
      assetMap.clear();
    },
  };
}
