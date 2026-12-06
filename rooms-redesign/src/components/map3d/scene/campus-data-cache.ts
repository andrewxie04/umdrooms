import { uniqueBuildingFootprints } from './building-footprints';
import type { CampusData } from './types';

const BASE_URL = import.meta.env.BASE_URL || '/';

let campusDataPromise: Promise<CampusData> | null = null;
let campusTreesPromise: Promise<CampusData['trees'] | undefined> | null = null;

/**
 * Fetches and caches the deduplicated campus-data.json payload across scene
 * mounts and the Iribe interior surroundings loader. Callers must treat the
 * returned buildings/roads/areas arrays as read-only.
 */
export function loadCampusData(): Promise<CampusData> {
  if (!campusDataPromise) {
    campusDataPromise = fetch(`${BASE_URL}campus-data.json`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load campus-data.json (HTTP ${res.status})`);
        const data = (await res.json()) as CampusData;
        data.buildings = uniqueBuildingFootprints(data.buildings);
        return data;
      })
      .catch((error) => {
        campusDataPromise = null;
        throw error;
      });
  }
  return campusDataPromise;
}

/** Fetches and caches campus-trees.json (returns undefined if unavailable). */
export function loadCampusTrees(): Promise<CampusData['trees'] | undefined> {
  if (!campusTreesPromise) {
    campusTreesPromise = fetch(`${BASE_URL}campus-trees.json`)
      .then((res) => (res.ok ? (res.json() as Promise<CampusData['trees']>) : undefined))
      .catch(() => undefined);
  }
  return campusTreesPromise;
}
