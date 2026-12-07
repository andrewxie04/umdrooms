import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CampusGeometries } from './geometry';
import { buildingMaxHeight, buildingSolidGeometry } from './geometry';
import { extrudeBuildingSolid } from './building-solid';
import { createProjection } from './projection';
import {
  compactQuadGeometry,
  extractMainThreadSceneData,
  packCampusGeometries,
  quantizeCampusGeometries,
  unpackCampusGeometries,
} from './geometry-transfer';

describe('campus geometry transfer', () => {
  it('round-trips attributes, indices, geometry arrays and plain values', () => {
    const box = new THREE.BoxGeometry(1, 2, 3);
    const plane = new THREE.PlaneGeometry(4, 4).toNonIndexed();
    const color = new Float32Array(plane.getAttribute('position').count * 3).fill(.5);
    plane.setAttribute('color', new THREE.BufferAttribute(color, 3));
    const expected = { position: Array.from(box.getAttribute('position').array), index: Array.from(box.index!.array), plane: Array.from(plane.getAttribute('position').array) };

    const { packed, transfer } = packCampusGeometries({
      buildings: box,
      lampFlickerHeads: [plane],
      lampFlickerLate: [true, false],
      buildingMaxHeights: { 'way/1': 14.5 },
    } as unknown as CampusGeometries);
    expect(transfer.length).toBeGreaterThan(0);
    expect(new Set(transfer).size).toBe(transfer.length);

    // Structured clone is what postMessage applies between threads.
    const result = unpackCampusGeometries(structuredClone(packed));
    expect(Array.from(result.buildings.getAttribute('position').array)).toEqual(expected.position);
    expect(Array.from(result.buildings.index!.array)).toEqual(expected.index);
    expect(result.buildings.getAttribute('normal').itemSize).toBe(3);
    expect(result.lampFlickerHeads[0].index).toBeNull();
    expect(Array.from(result.lampFlickerHeads[0].getAttribute('position').array)).toEqual(expected.plane);
    expect(result.lampFlickerHeads[0].getAttribute('color').itemSize).toBe(3);
    expect(result.lampFlickerLate).toEqual([true, false]);
    expect(result.buildingMaxHeights).toEqual({ 'way/1': 14.5 });
  });

  it('matches buildingSolidGeometry via extrudeBuildingSolid and precomputed height', () => {
    const building = {
      id: 'way/test-solid',
      name: 'Test Hall',
      height: 16,
      footprint: [
        [-76.9428, 38.9867],
        [-76.9424, 38.9867],
        [-76.9424, 38.9871],
        [-76.9428, 38.9871],
      ] as [number, number][],
    };
    const proj = createProjection({
      center: [-76.9426, 38.9869],
      bbox: [-76.958, 38.976, -76.918, 38.995],
      buildings: [building],
      trees: [],
      roads: [],
      areas: [],
      waterways: [],
    });
    const viaGeometry = buildingSolidGeometry(building, proj)!;
    const viaSolid = extrudeBuildingSolid(building, proj, buildingMaxHeight(building))!;
    expect(Array.from(viaSolid.getAttribute('position').array)).toEqual(
      Array.from(viaGeometry.getAttribute('position').array),
    );
    viaGeometry.dispose();
    viaSolid.dispose();
  });

  it('quantizes static normal/color attributes cleanly while preserving season-mutated colors', () => {
    const box = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const count = box.getAttribute('position').count;
    box.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(0.5), 3));
    const trees = box.clone();
    const areas = box.clone();

    const geoms = {
      buildings: box,
      trees,
      areas,
      lampFlickerHeads: [box.clone()],
      lampFlickerLate: [false],
      buildingMaxHeights: {},
    } as unknown as CampusGeometries;

    quantizeCampusGeometries(geoms);
    const { packed, transfer } = packCampusGeometries(geoms);
    expect(transfer.length).toBeGreaterThan(0);
    const out = unpackCampusGeometries(structuredClone(packed));

    const bNorm = out.buildings.getAttribute('normal');
    const bCol = out.buildings.getAttribute('color');
    expect(bNorm.normalized).toBe(true);
    expect(bNorm.array).toBeInstanceOf(Int16Array);
    expect(bCol.normalized).toBe(true);
    expect(bCol.array).toBeInstanceOf(Uint16Array);
    expect(Math.abs(bCol.getX(0) - 0.5)).toBeLessThan(1e-4);

    // trees and areas keep Float32Array color for seasons.ts, while normals quantize.
    expect(out.trees.getAttribute('normal').array).toBeInstanceOf(Int16Array);
    expect(out.trees.getAttribute('color').array).toBeInstanceOf(Float32Array);
    expect(out.areas.getAttribute('color').array).toBeInstanceOf(Float32Array);
    expect(out.lampFlickerHeads[0].getAttribute('color').array).toBeInstanceOf(Uint16Array);
  });

  it('compacts adjacent quad patterns identically without losing triangle winding', () => {
    // BoxGeometry(2,3,4).toNonIndexed() uses Pattern B (v3===v1, v5===v2) for all 12 faces (6 quads = 36->24 verts)
    const box = new THREE.BoxGeometry(2, 3, 4).toNonIndexed();
    box.deleteAttribute('uv');
    const bCount = box.getAttribute('position').count;
    box.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bCount * 3).fill(0.25), 3));

    // Also include a standalone triangle + Pattern A quad (v3===v0, v4===v2) + mixed triangle
    const pos = new Float32Array([
      // Standalone tri (3 verts)
      0, 0, 0,  1, 0, 0,  0, 1, 0,
      // Pattern A quad (6 verts -> 4 verts): (v0,v1,v2) + (v0,v2,v5)
      10, 0, 0,  11, 0, 0,  11, 1, 0,
      10, 0, 0,  11, 1, 0,  10, 1, 0,
      // Pattern B quad from box copy (copy first 6 verts)
      ...(box.getAttribute('position').array as Float32Array).slice(0, 18),
      // Trailing standalone tri
      20, 0, 0,  21, 0, 0,  20, 1, 0,
    ]);
    const mixedVerts = pos.length / 3;
    const norm = new Float32Array(pos.length);
    for (let i = 0; i < mixedVerts; i++) norm[i * 3 + 2] = 1;
    const col = new Float32Array(pos.length).fill(0.6);

    const mixed = new THREE.BufferGeometry();
    mixed.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    mixed.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    mixed.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const origPos = Array.from(pos);
    const origNorm = Array.from(norm);

    compactQuadGeometry(mixed);
    expect(mixed.index).not.toBeNull();
    expect(mixed.getAttribute('position').count).toBe(mixedVerts - 4); // 2 quads saved 4 verts
    expect(mixed.index!.count).toBe(mixedVerts);

    const compactedPos = mixed.getAttribute('position');
    const compactedNorm = mixed.getAttribute('normal');
    for (let i = 0; i < mixed.index!.count; i++) {
      const j = mixed.index!.getX(i);
      expect(compactedPos.getX(j)).toBeCloseTo(origPos[i * 3], 6);
      expect(compactedPos.getY(j)).toBeCloseTo(origPos[i * 3 + 1], 6);
      expect(compactedPos.getZ(j)).toBeCloseTo(origPos[i * 3 + 2], 6);
      expect(compactedNorm.getZ(j)).toBeCloseTo(origNorm[i * 3 + 2], 6);
    }

    compactQuadGeometry(box);
    expect(box.getAttribute('position').count).toBe(24);
    expect(box.index!.count).toBe(36);
    const { packed } = packCampusGeometries({ buildings: box } as unknown as CampusGeometries);
    const unpacked = unpackCampusGeometries(structuredClone(packed));
    expect(unpacked.buildings.getAttribute('position').count).toBe(24);
    expect(unpacked.buildings.index!.count).toBe(36);
    mixed.dispose();
    unpacked.buildings.dispose();
  });

  it('extracts trimmed main-thread sceneData while preserving keepIds and area indices', () => {
    const sample = {
      center: [-76.9426, 38.9869] as [number, number],
      bbox: [-76.958, 38.976, -76.918, 38.995] as [number, number, number, number],
      buildings: [
        { id: 'way/1', name: 'Named Hall', footprint: [[0, 0], [1, 0], [1, 1]], height: 10 },
        { id: 'way/2', umdCode: 'MCK', footprint: [[0, 0], [1, 0], [1, 1]], height: 20 },
        { id: 'way/980371045', footprint: [[0, 0], [1, 0], [1, 1]], height: 15 },
        { id: 'way/unnamed', footprint: [[0, 0], [1, 0], [1, 1]], height: 8 },
      ],
      roads: [
        { kind: 'road', name: 'Campus Drive', width: 8, line: [[0, 0], [1, 1]] },
        { kind: 'road', width: 8, line: [[0, 0], [1, 1]] },
        { kind: 'path', name: 'Walkway', width: 2.5, line: [[0, 0], [1, 1]] },
      ],
      areas: [
        { kind: 'grass', polygon: [[0, 0], [1, 0], [1, 1]] },
        { kind: 'parking', polygon: [[0, 0], [2, 0], [2, 2]] },
        { kind: 'water', polygon: [[0, 0], [3, 0], [3, 3]] },
        { kind: 'parking', polygon: [[0, 0], [4, 0], [4, 4]] },
      ],
      waterways: [{ kind: 'stream', width: 4, line: [[0, 0], [1, 1]] }],
      trees: [[-76.94, 38.98, 10, 3, 0]],
    } as unknown as import('./types').CampusData;

    const slim = extractMainThreadSceneData(sample, {
      keepBuildingIds: ['way/980371045'],
      keepAreaIndices: [1],
    });
    expect(slim.buildings.map((b) => b.id)).toEqual(['way/1', 'way/2', 'way/980371045']);
    expect(slim.roads).toHaveLength(1);
    expect(slim.roads[0].name).toBe('Campus Drive');
    expect(slim.areas).toHaveLength(4);
    expect(slim.areas[0].polygon).toEqual([]);
    expect(slim.areas[1].polygon).toHaveLength(3);
    expect(slim.areas[2].polygon).toHaveLength(3);
    expect(slim.areas[3].polygon).toEqual([]);
    expect(slim.waterways).toEqual([]);
    expect(slim.trees).toHaveLength(1);
  });
});
