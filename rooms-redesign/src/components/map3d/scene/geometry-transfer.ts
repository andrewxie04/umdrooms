import * as THREE from 'three';
import type { CampusGeometries } from './geometry';
import type { Projection } from './projection';
import type { CampusData } from './types';

/** A BufferGeometry reduced to typed arrays, which postMessage can transfer. */
export interface PackedGeometry {
  index: THREE.TypedArray | null;
  attributes: Record<string, { array: THREE.TypedArray; itemSize: number; normalized: boolean }>;
}

type Packed<T> = {
  [K in keyof T]: T[K] extends THREE.BufferGeometry
    ? PackedGeometry
    : T[K] extends THREE.BufferGeometry[]
      ? PackedGeometry[]
      : T[K];
};
export type PackedCampusGeometries = Packed<CampusGeometries>;

function packGeometry(geometry: THREE.BufferGeometry, transfer: Set<ArrayBuffer>): PackedGeometry {
  const attributes: PackedGeometry['attributes'] = {};
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { array, itemSize, normalized } = attribute as THREE.BufferAttribute;
    attributes[name] = { array, itemSize, normalized };
    transfer.add(array.buffer as ArrayBuffer);
  }
  const index = geometry.index?.array ?? null;
  if (index) transfer.add(index.buffer as ArrayBuffer);
  geometry.dispose();
  return { index, attributes };
}

function unpackGeometry(packed: PackedGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, { array, itemSize, normalized }] of Object.entries(packed.attributes)) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized));
  }
  if (packed.index) geometry.setIndex(new THREE.BufferAttribute(packed.index, 1));
  return geometry;
}

export function packGeometryRecord<T extends object>(geoms: T): { packed: Packed<T>; transfer: ArrayBuffer[] } {
  const transfer = new Set<ArrayBuffer>();
  const packed = Object.fromEntries(Object.entries(geoms).map(([key, value]) => [
    key,
    value instanceof THREE.BufferGeometry
      ? packGeometry(value, transfer)
      : Array.isArray(value) && value[0] instanceof THREE.BufferGeometry
        ? (value as THREE.BufferGeometry[]).map((g) => packGeometry(g, transfer))
        : value,
  ])) as Packed<T>;
  return { packed, transfer: [...transfer] };
}

export function unpackGeometryRecord<T extends object>(packed: Packed<T>): T {
  return Object.fromEntries(Object.entries(packed).map(([key, value]) => [
    key,
    value && typeof value === 'object' && 'attributes' in value
      ? unpackGeometry(value as PackedGeometry)
      : Array.isArray(value) && value[0] && typeof value[0] === 'object' && 'attributes' in value[0]
        ? (value as PackedGeometry[]).map(unpackGeometry)
        : value,
  ])) as unknown as T;
}

/** Optional IDs and area indices the main thread still needs after geometry is built off-thread. */
export interface SceneDataFilter {
  keepBuildingIds: string[];
  keepAreaIndices: number[];
}

/**
 * Reduces a parsed CampusData payload down to just what main-thread runtime
 * features (picking, building centers, highlights, fountain, sports, easter eggs)
 * read, while preserving `areas` indices for PARKING_HIGHLIGHT_TARGETS.
 */
export function extractMainThreadSceneData(data: CampusData, filter?: SceneDataFilter): CampusData {
  const keepIds = new Set(filter?.keepBuildingIds ?? []);
  const keepAreas = new Set(filter?.keepAreaIndices ?? []);
  return {
    center: data.center,
    bbox: data.bbox,
    buildings: data.buildings.filter((b) => Boolean(b.name || b.umdCode || keepIds.has(b.id))),
    roads: data.roads.filter((r) => r.kind === 'road' && Boolean(r.name)),
    areas: data.areas.map((a, idx) =>
      a.kind === 'water' || a.kind === 'fountain' || keepAreas.has(idx)
        ? a
        : { kind: a.kind, polygon: [] },
    ),
    waterways: [],
    trees: data.trees,
  };
}

/**
 * Linear O(N) quad deduplication for merged building geometry. Compacts adjacent
 * triangle pairs sharing two vertices into indexed quads before UV generation and
 * quantization, cutting vertex count ~31.6% with zero hash-map overhead.
 */
export function compactQuadGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.index || geometry.getAttribute('uv')) return geometry;
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const colAttr = geometry.getAttribute('color');
  if (
    !(posAttr instanceof THREE.BufferAttribute) ||
    !(normAttr instanceof THREE.BufferAttribute) ||
    !(colAttr instanceof THREE.BufferAttribute) ||
    !(posAttr.array instanceof Float32Array) ||
    !(normAttr.array instanceof Float32Array) ||
    !(colAttr.array instanceof Float32Array) ||
    posAttr.itemSize !== 3 ||
    normAttr.itemSize !== 3 ||
    colAttr.itemSize !== 3
  ) {
    return geometry;
  }

  const n = posAttr.count;
  if (n < 6 || n % 3 !== 0) return geometry;
  const pos = posAttr.array;
  const norm = normAttr.array;
  const col = colAttr.array;

  const sameVert = (a: number, b: number): boolean => {
    const ia = a * 3;
    const ib = b * 3;
    return (
      pos[ia] === pos[ib] &&
      pos[ia + 1] === pos[ib + 1] &&
      pos[ia + 2] === pos[ib + 2] &&
      norm[ia] === norm[ib] &&
      norm[ia + 1] === norm[ib + 1] &&
      norm[ia + 2] === norm[ib + 2] &&
      col[ia] === col[ib] &&
      col[ia + 1] === col[ib + 1] &&
      col[ia + 2] === col[ib + 2]
    );
  };

  const triCount = n / 3;
  // 0 = standalone triangle, 1 = quad pattern (v0,v1,v2 + v0,v2,v5), 2 = quad pattern (v0,v1,v2 + v1,v4,v2)
  const tags = new Uint8Array(triCount);
  let quadCount = 0;
  let t = 0;
  while (t < triCount) {
    if (t + 1 < triCount) {
      const i = t * 3;
      if (sameVert(i, i + 3) && sameVert(i + 2, i + 4)) {
        tags[t] = 1;
        quadCount++;
        t += 2;
        continue;
      }
      if (sameVert(i + 1, i + 3) && sameVert(i + 2, i + 5)) {
        tags[t] = 2;
        quadCount++;
        t += 2;
        continue;
      }
    }
    tags[t] = 0;
    t++;
  }

  if (quadCount === 0) return geometry;

  const outVerts = n - quadCount * 2;
  const outPos = new Float32Array(outVerts * 3);
  const outNorm = new Float32Array(outVerts * 3);
  const outCol = new Float32Array(outVerts * 3);
  const indices = outVerts <= 65535 ? new Uint16Array(n) : new Uint32Array(n);

  const copyVert = (srcVert: number, dstVert: number) => {
    const s = srcVert * 3;
    const d = dstVert * 3;
    outPos[d] = pos[s];
    outPos[d + 1] = pos[s + 1];
    outPos[d + 2] = pos[s + 2];
    outNorm[d] = norm[s];
    outNorm[d + 1] = norm[s + 1];
    outNorm[d + 2] = norm[s + 2];
    outCol[d] = col[s];
    outCol[d + 1] = col[s + 1];
    outCol[d + 2] = col[s + 2];
  };

  let vOut = 0;
  let idxOut = 0;
  t = 0;
  while (t < triCount) {
    const tag = tags[t];
    const i = t * 3;
    if (tag === 1) {
      copyVert(i, vOut);
      copyVert(i + 1, vOut + 1);
      copyVert(i + 2, vOut + 2);
      copyVert(i + 5, vOut + 3);
      indices[idxOut++] = vOut;
      indices[idxOut++] = vOut + 1;
      indices[idxOut++] = vOut + 2;
      indices[idxOut++] = vOut;
      indices[idxOut++] = vOut + 2;
      indices[idxOut++] = vOut + 3;
      vOut += 4;
      t += 2;
    } else if (tag === 2) {
      copyVert(i, vOut);
      copyVert(i + 1, vOut + 1);
      copyVert(i + 2, vOut + 2);
      copyVert(i + 4, vOut + 3);
      indices[idxOut++] = vOut;
      indices[idxOut++] = vOut + 1;
      indices[idxOut++] = vOut + 2;
      indices[idxOut++] = vOut + 1;
      indices[idxOut++] = vOut + 3;
      indices[idxOut++] = vOut + 2;
      vOut += 4;
      t += 2;
    } else {
      copyVert(i, vOut);
      copyVert(i + 1, vOut + 1);
      copyVert(i + 2, vOut + 2);
      indices[idxOut++] = vOut;
      indices[idxOut++] = vOut + 1;
      indices[idxOut++] = vOut + 2;
      vOut += 3;
      t += 1;
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

export function packCampusGeometries(geoms: CampusGeometries): { packed: PackedCampusGeometries; transfer: ArrayBuffer[] } {
  return packGeometryRecord(geoms);
}

/**
 * Compresses static normal (Int16 normalized) and color (Uint16 normalized)
 * attributes by 50% in GPU VRAM with 16-bit linear precision. Always run AFTER
 * UV generation and keep Float32Array colors on season-mutated meshes.
 */
export function quantizeGeometry(geometry: THREE.BufferGeometry, opts: { color: boolean }): void {
  const normAttr = geometry.getAttribute('normal');
  if (
    normAttr instanceof THREE.BufferAttribute &&
    !normAttr.normalized &&
    normAttr.array instanceof Float32Array
  ) {
    const src = normAttr.array;
    const dst = new Int16Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const clamped = Math.max(-1, Math.min(1, src[i]));
      dst[i] = Math.round(clamped * 32767);
    }
    geometry.setAttribute('normal', new THREE.BufferAttribute(dst, normAttr.itemSize, true));
  }

  if (!opts.color) return;
  const colAttr = geometry.getAttribute('color');
  if (
    colAttr instanceof THREE.BufferAttribute &&
    !colAttr.normalized &&
    colAttr.array instanceof Float32Array
  ) {
    const src = colAttr.array;
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!Number.isFinite(v) || v < -1e-4 || v > 1 + 1e-4) return;
    }
    const dst = new Uint16Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const clamped = Math.max(0, Math.min(1, src[i]));
      dst[i] = Math.round(clamped * 65535);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(dst, colAttr.itemSize, true));
  }
}

export function quantizeCampusGeometries(geoms: CampusGeometries): void {
  for (const [key, value] of Object.entries(geoms)) {
    const quantizeColor = key !== 'trees' && key !== 'areas';
    if (value instanceof THREE.BufferGeometry) {
      quantizeGeometry(value, { color: quantizeColor });
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (item instanceof THREE.BufferGeometry) quantizeGeometry(item, { color: quantizeColor });
      }
    }
  }
}

export function quantizeSurroundingsGeometries(geoms: Record<string, THREE.BufferGeometry>): void {
  for (const [key, value] of Object.entries(geoms)) {
    if (value instanceof THREE.BufferGeometry) {
      quantizeGeometry(value, { color: key !== 'trees' && key !== 'areas' });
    }
  }
}

export function unpackCampusGeometries(packed: PackedCampusGeometries): CampusGeometries {
  return unpackGeometryRecord(packed);
}

/**
 * Builds the merged campus geometry in a Web Worker: ~0.6 s of work on a fast
 * laptop (several seconds on a phone) that otherwise freezes the page and
 * delays the room data behind it. Falls back to the main thread when workers
 * are unavailable (tests, old browsers) or the worker fails.
 */
export function startGeometryWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

async function runWorkerTask<T extends object>(
  message: unknown,
  worker: Worker | null,
): Promise<T | null> {
  if (!worker) return null;
  try {
    const packed = await new Promise<Packed<T>>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<{ ok: true; packed: Packed<T> } | { ok: false; error: string }>) => {
        if (event.data.ok) resolve(event.data.packed);
        else reject(new Error(event.data.error));
      };
      worker.onerror = (event) => reject(new Error(event.message || 'Geometry worker failed'));
      worker.postMessage(message);
    });
    return unpackGeometryRecord(packed);
  } finally {
    worker.terminate();
  }
}

/**
 * Parses raw campus JSON buffers, builds/compacts/quantizes geometry off-thread,
 * and returns the unpacked geometries plus the trimmed main-thread `sceneData`.
 */
export async function buildCampusFromRawOffThread(
  campusBuf: ArrayBuffer,
  treesBuf: ArrayBuffer | null,
  filter: SceneDataFilter,
  worker: Worker | null = startGeometryWorker(),
): Promise<{ geoms: CampusGeometries; sceneData: CampusData } | null> {
  if (!worker) return null;
  try {
    const response = await new Promise<{ packed: PackedCampusGeometries; sceneData: CampusData }>((resolve, reject) => {
      worker.onmessage = (
        event: MessageEvent<
          { ok: true; packed: PackedCampusGeometries; sceneData: CampusData } | { ok: false; error: string }
        >,
      ) => {
        if (event.data.ok) resolve({ packed: event.data.packed, sceneData: event.data.sceneData });
        else reject(new Error(event.data.error));
      };
      worker.onerror = (event) => reject(new Error(event.message || 'Geometry worker failed'));
      const transfer: Transferable[] = [campusBuf];
      if (treesBuf) transfer.push(treesBuf);
      worker.postMessage({ kind: 'campus-raw', campusBuf, treesBuf, filter }, transfer);
    });
    return {
      geoms: unpackGeometryRecord<CampusGeometries>(response.packed),
      sceneData: response.sceneData,
    };
  } finally {
    worker.terminate();
  }
}

/** `worker` may be created early (startGeometryWorker) so its script loads
 *  while the campus data downloads; it is always terminated here. */
export async function buildSceneGeometriesOffThread(
  data: CampusData,
  proj: Projection,
  worker: Worker | null = startGeometryWorker(),
): Promise<CampusGeometries> {
  try {
    const offThread = await runWorkerTask<CampusGeometries>({ kind: 'campus', data }, worker);
    if (offThread) return offThread;
  } catch (error) {
    console.warn('Building campus geometry on the main thread:', error);
  }
  const { buildSceneGeometries } = await import('./geometry');
  return buildSceneGeometries(data, proj);
}

export async function buildSurroundingsGeometriesOffThread(
  nearby: CampusData,
  proj: Projection,
  worker: Worker | null = startGeometryWorker(),
): Promise<Record<string, THREE.BufferGeometry>> {
  try {
    const offThread = await runWorkerTask<Record<string, THREE.BufferGeometry>>(
      { kind: 'surroundings', data: nearby },
      worker,
    );
    if (offThread) return offThread;
  } catch (error) {
    console.warn('Building surroundings geometry on the main thread:', error);
  }
  const { buildSurroundingsGeometries } = await import('./geometry');
  return buildSurroundingsGeometries(nearby, proj);
}
