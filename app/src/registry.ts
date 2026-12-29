import type { JobDefinition, JobFactory, SiteId } from './contracts';
import { SITE_IDS } from './contracts';

const metadata: Readonly<Record<SiteId, Omit<JobDefinition, 'createJob'>>> = {
  quarry: { id: 'quarry', label: 'Quarry', icon: '🪨', illustration: './assets/quarry.webp', hints: ['Crush rocks with the blade.', 'Haul three loads to the crusher.'] },
  road: { id: 'road', label: 'Road Crew', icon: '🛣️', illustration: './assets/road.webp', hints: ['Flatten each road segment.', 'Lay asphalt, then roll it smooth.'] },
  skyline: { id: 'skyline', label: 'Skyline', icon: '🏗️', illustration: './assets/skyline.webp', hints: ['Pick up a girder from the yard.', 'Place girders carefully, floor by floor.'] },
  snow: { id: 'snow', label: 'Snow Ridge', icon: '❄️', illustration: './assets/snow.webp', hints: ['Lower the blade and clear the road.', 'Reach every checkpoint to free the truck.'] },
  gold: { id: 'gold', label: 'Gold Hill', icon: '⛏️', illustration: './assets/gold.webp', hints: ['Dig at marked spots.', 'Deliver six nuggets to the sorting table.'] },
};

export type JobFactories = Readonly<Record<SiteId, JobFactory>>;

export function createRegistry(factories: JobFactories): readonly JobDefinition[] {
  return SITE_IDS.map((id) => Object.freeze({ ...metadata[id], createJob: factories[id] }));
}

export function findJob(registry: readonly JobDefinition[], id: SiteId): JobDefinition {
  const job = registry.find((entry) => entry.id === id);
  if (!job) throw new Error(`Job is not registered: ${id}`);
  return job;
}
