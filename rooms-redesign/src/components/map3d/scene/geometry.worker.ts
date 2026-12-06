/// <reference lib="webworker" />
import { buildSceneGeometries, buildSurroundingsGeometries } from './geometry';
import { packGeometryRecord } from './geometry-transfer';
import { createProjection } from './projection';
import { addWorldBuildingUV, addWorldSurfaceUV } from './texture-ground';
import { setWaterUVs } from './water-surface';
import type { CampusData } from './types';

type WorkerRequest =
  | CampusData
  | { kind: 'campus'; data: CampusData }
  | { kind: 'surroundings'; data: CampusData };

// The projection is derived from the data alone, so it matches the main thread's.
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const payload = event.data;
    const isEnvelope = typeof payload === 'object' && payload !== null && 'kind' in payload;
    const kind = isEnvelope ? payload.kind : 'campus';
    const data = isEnvelope ? payload.data : payload;
    const proj = createProjection(data);

    if (kind === 'surroundings') {
      const geoms = buildSurroundingsGeometries(data, proj);
      addWorldBuildingUV(geoms.buildings);
      addWorldSurfaceUV(geoms.roads);
      addWorldSurfaceUV(geoms.areas);
      const { packed, transfer } = packGeometryRecord(geoms);
      (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, packed }, transfer);
      return;
    }

    const geoms = buildSceneGeometries(data, proj);
    addWorldBuildingUV(geoms.buildings);
    addWorldSurfaceUV(geoms.roads);
    addWorldSurfaceUV(geoms.areas);
    setWaterUVs(geoms.water);
    const { packed, transfer } = packGeometryRecord(geoms);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, packed }, transfer);
  } catch (error) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: String(error) });
  }
};
