/// <reference lib="webworker" />
import { uniqueBuildingFootprints } from './building-footprints';
import { buildSceneGeometries, buildSurroundingsGeometries } from './geometry';
import {
  compactQuadGeometry,
  extractMainThreadSceneData,
  packGeometryRecord,
  quantizeCampusGeometries,
  quantizeSurroundingsGeometries,
  type SceneDataFilter,
} from './geometry-transfer';
import { createProjection } from './projection';
import { addWorldBuildingUV, addWorldSurfaceUV } from './texture-ground';
import { setWaterUVs } from './water-surface';
import type { CampusData } from './types';

type WorkerRequest =
  | CampusData
  | { kind: 'campus'; data: CampusData }
  | { kind: 'campus-raw'; campusBuf: ArrayBuffer; treesBuf: ArrayBuffer | null; filter?: SceneDataFilter }
  | { kind: 'surroundings'; data: CampusData };

// The projection is derived from the data alone, so it matches the main thread's.
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const payload = event.data;
    const isEnvelope = typeof payload === 'object' && payload !== null && 'kind' in payload;
    const kind = isEnvelope ? payload.kind : 'campus';

    let data: CampusData;
    let sceneFilter: SceneDataFilter | undefined;
    if (kind === 'campus-raw') {
      const { campusBuf, treesBuf, filter } = payload as {
        kind: 'campus-raw';
        campusBuf: ArrayBuffer;
        treesBuf: ArrayBuffer | null;
        filter?: SceneDataFilter;
      };
      sceneFilter = filter;
      const decoder = new TextDecoder();
      data = JSON.parse(decoder.decode(campusBuf)) as CampusData;
      data.buildings = uniqueBuildingFootprints(data.buildings);
      if (treesBuf) {
        data.trees = JSON.parse(decoder.decode(treesBuf)) as CampusData['trees'];
      }
    } else {
      data = isEnvelope ? (payload as { data: CampusData }).data : (payload as CampusData);
    }

    const proj = createProjection(data);

    if (kind === 'surroundings') {
      const geoms = buildSurroundingsGeometries(data, proj);
      compactQuadGeometry(geoms.buildings);
      addWorldBuildingUV(geoms.buildings);
      addWorldSurfaceUV(geoms.roads);
      addWorldSurfaceUV(geoms.areas);
      quantizeSurroundingsGeometries(geoms);
      const { packed, transfer } = packGeometryRecord(geoms);
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, packed }, transfer);
      return;
    }

    const geoms = buildSceneGeometries(data, proj);
    compactQuadGeometry(geoms.buildings);
    addWorldBuildingUV(geoms.buildings);
    addWorldSurfaceUV(geoms.roads);
    addWorldSurfaceUV(geoms.areas);
    setWaterUVs(geoms.water);
    quantizeCampusGeometries(geoms);
    const { packed, transfer } = packGeometryRecord(geoms);
    if (kind === 'campus-raw') {
      const sceneData = extractMainThreadSceneData(data, sceneFilter);
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(
        { ok: true, packed, sceneData },
        transfer,
      );
      return;
    }
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, packed }, transfer);
  } catch (error) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: String(error) });
  }
};
