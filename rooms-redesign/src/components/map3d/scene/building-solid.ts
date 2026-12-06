import * as THREE from 'three';
import {
  extrudeFootprint,
  extrudeWithHoles,
  outsetRing,
  ringToShapePoints,
} from './geom-utils';
import type { Projection } from './projection';
import type { CampusBuilding } from './types';

export const HIGHLIGHT_OUTSET = 0.5; // meters outward from every wall
export const HIGHLIGHT_MARGIN = 1.0; // extra meters above the tallest part

/**
 * Single-building solid used by the selection highlight and lazy pick meshes.
 * The shell fully envelops the real building so the translucent overlay never
 * z-fights it: outset 0.5m from every wall, rising 1.0m above `maxHeight`.
 */
export function extrudeBuildingSolid(
  b: CampusBuilding,
  proj: Projection,
  maxHeight: number,
): THREE.BufferGeometry | null {
  if (!b.footprint || b.footprint.length < 3) return null;
  const pts = ringToShapePoints(b.footprint, proj);
  if (pts.length < 3) return null;
  const shell = outsetRing(pts, HIGHLIGHT_OUTSET);
  const depth = maxHeight + HIGHLIGHT_MARGIN;
  // Courtyards stay punched out, but each hole is INSET by the same 0.5m
  // (negative outset shrinks it) so the shell still clears the courtyard-
  // facing facade instead of z-fighting it.
  const holes = (b.holes ?? [])
    .filter((hole) => hole && hole.length >= 3)
    .map((hole) => ringToShapePoints(hole, proj))
    .filter((ptsHole) => ptsHole.length >= 3)
    .map((ptsHole) => outsetRing(ptsHole, -HIGHLIGHT_OUTSET));
  return holes.length > 0
    ? extrudeWithHoles(shell, holes, depth)
    : extrudeFootprint(shell, depth);
}
