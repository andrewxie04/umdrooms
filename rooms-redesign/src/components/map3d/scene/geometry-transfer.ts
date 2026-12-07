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
  transfer?: Transferable[],
): Promise<T | null> {
  if (!worker) return null;
  try {
    const packed = await new Promise<Packed<T>>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<{ ok: true; packed: Packed<T> } | { ok: false; error: string }>) => {
        if (event.data.ok) resolve(event.data.packed);
        else reject(new Error(event.data.error));
      };
      worker.onerror = (event) => reject(new Error(event.message || 'Geometry worker failed'));
      worker.postMessage(message, transfer ?? []);
    });
    return unpackGeometryRecord(packed);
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
  rawBuffers?: { campus?: ArrayBuffer | null; trees?: ArrayBuffer | null },
): Promise<CampusGeometries> {
  try {
    if (rawBuffers?.campus) {
      const transfer: Transferable[] = [rawBuffers.campus];
      if (rawBuffers.trees) transfer.push(rawBuffers.trees);
      const offThread = await runWorkerTask<CampusGeometries>(
        { kind: 'campus-raw', campusBuf: rawBuffers.campus, treesBuf: rawBuffers.trees ?? null },
        worker,
        transfer,
      );
      if (offThread) return offThread;
    } else {
      const offThread = await runWorkerTask<CampusGeometries>({ kind: 'campus', data }, worker);
      if (offThread) return offThread;
    }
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
