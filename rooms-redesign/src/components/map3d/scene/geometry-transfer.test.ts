import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CampusGeometries } from './geometry';
import { buildingMaxHeight, buildingSolidGeometry } from './geometry';
import { extrudeBuildingSolid } from './building-solid';
import { createProjection } from './projection';
import {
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
});
