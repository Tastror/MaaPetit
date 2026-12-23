import data from '@/data/handbook/starsea.json';
import { matchesHandbookQuery, type HandbookNames } from './handbook';
import { creatureById } from './handbookCreatures';

export interface Islet {
  id: string;
  names: HandbookNames;
  region: string | null;
  galaxy: string | null;
  type: string;
  plus: boolean;
  creatures: { fish: number[]; shore: number[]; insects: number[] };
  specialties: { itemId: number; kind: string; link?: { kind: string; id: string } }[];
  levels: number[] | null;
  unlockVisits: number | null;
  neighbors: string[];
}

export interface StarMap {
  crop: [number, number, number, number];
  station: [number, number];
  verified: boolean;
  points: Record<string, [number, number]>;
  gates: { to: string; at: [number, number] }[];
}

export const islets: readonly Islet[] = data.islets as readonly Islet[];
// The source includes a few encounter-specific tables and one unverified total.
export function getIsletTiers(islet: Islet): readonly number[] {
  if (islet.levels?.reduce((sum, pct) => sum + pct, 0) === 100) return islet.levels;
  return islet.levels ? [55, 35, 10] : [];
}

/**
 * 有丰饶宝箱的星屿。友邻偶遇的星屿和三星岛「雪栈之屿」没有宝箱（按玩家整理的说法，issue #1471）。
 */
export const chestIsletIds: ReadonlySet<string> = new Set(
  islets.filter((islet) => islet.region && islet.id !== 'boardwalk-maze-luca').map((islet) => islet.id),
);

export const isletById = new Map(islets.map((islet) => [islet.id, islet]));
export const regions = data.regions;
export const galaxies = data.galaxies;
export const starMaps = data.maps.regions as unknown as Readonly<Record<string, StarMap>>;
export const starItems: Readonly<Record<string, HandbookNames>> = data.items;

const creatureGroups = [
  { source: 'fish', kind: 'fish' },
  { source: 'shore', kind: 'shore' },
  { source: 'insects', kind: 'insect' },
] as const;

function getCreatureReference(id: string) {
  const creature = creatureById.get(id);
  return { id, creature, names: creature?.names ?? starItems[id] };
}

export function getIsletCreatureGroups(islet: Islet) {
  return creatureGroups.map(({ source, kind }) => ({
    kind,
    entries: islet.creatures[source].map((id) => getCreatureReference(String(id))),
  }));
}

export function getIsletCreatureCount(islet: Islet) {
  return creatureGroups.reduce((count, { source }) => count + islet.creatures[source].length, 0);
}

export function getIsletCreatureIds(islet: Islet): string[] {
  return [...new Set(Object.values(islet.creatures).flat().map(String))];
}

const creatureIdsByIslet = new Map(islets.map((islet) => [islet.id, new Set(getIsletCreatureIds(islet))]));

export function isletsForCreature(id: string) {
  return islets.filter((islet) => creatureIdsByIslet.get(islet.id)?.has(id));
}

export function filterIslets(region: string, query: string) {
  return islets.filter((islet) => (islet.region ?? 'encounter') === region && (
    matchesHandbookQuery(query, ...Object.values(islet.names)) ||
    getIsletCreatureIds(islet).some((id) => matchesHandbookQuery(query, ...Object.values(getCreatureReference(id).names ?? {}), `#${id}`)) ||
    islet.specialties.some(({ itemId }) => matchesHandbookQuery(query, ...Object.values(starItems[itemId] ?? {})))
  ));
}

export function getSimilarIslets(islet: Islet) {
  const ids = getIsletCreatureIds(islet);
  return islets.filter((candidate) => candidate.id !== islet.id)
    .map((candidate) => ({ islet: candidate, common: ids.filter((id) => creatureIdsByIslet.get(candidate.id)?.has(id)).length }))
    .filter((candidate) => candidate.common > 0)
    .sort((a, b) => b.common - a.common)
    .slice(0, 6);
}
