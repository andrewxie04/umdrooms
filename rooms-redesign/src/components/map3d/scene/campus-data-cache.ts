import { uniqueBuildingFootprints } from './building-footprints';
import type { CampusData } from './types';

const BASE_URL = import.meta.env.BASE_URL || '/';

let campusDataPromise: Promise<CampusData> | null = null;
let campusTreesPromise: Promise<CampusData['trees'] | undefined> | null = null;
let pendingCampusBuffer: ArrayBuffer | null = null;
let pendingTreesBuffer: ArrayBuffer | null = null;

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
        const buf = await res.arrayBuffer();
        pendingCampusBuffer = buf;
        const data = JSON.parse(new TextDecoder().decode(buf)) as CampusData;
        data.buildings = uniqueBuildingFootprints(data.buildings);
        return data;
      })
      .catch((error) => {
        campusDataPromise = null;
        pendingCampusBuffer = null;
        throw error;
      });
  }
  return campusDataPromise;
}

/** Fetches and caches campus-trees.json (returns undefined if unavailable). */
export function loadCampusTrees(): Promise<CampusData['trees'] | undefined> {
  if (!campusTreesPromise) {
    campusTreesPromise = fetch(`${BASE_URL}campus-trees.json`)
      .then(async (res) => {
        if (!res.ok) return undefined;
        const buf = await res.arrayBuffer();
        pendingTreesBuffer = buf;
        return JSON.parse(new TextDecoder().decode(buf)) as CampusData['trees'];
      })
      .catch(() => {
        pendingTreesBuffer = null;
        return undefined;
      });
  }
  return campusTreesPromise;
}

/** One-shot claim of the fetched raw ArrayBuffers for zero-copy worker transfer. */
export function consumePendingCampusBuffers(): {
  campus: ArrayBuffer | null;
  trees: ArrayBuffer | null;
} {
  const campus = pendingCampusBuffer;
  const trees = pendingTreesBuffer;
  pendingCampusBuffer = null;
  pendingTreesBuffer = null;
  return { campus, trees };
}
