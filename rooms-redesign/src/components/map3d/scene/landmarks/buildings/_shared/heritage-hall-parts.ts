import * as THREE from 'three';
import { createColoredBox } from '../../../geom-utils';
import type { LandmarkBuildContext } from '../../types';
import { addFootprint } from './science-parts';

interface HeritageHallProfile {
  entranceDirection: [number, number];
  wall: number;
  accent: number;
}

function facadeBox(
  parts: THREE.BufferGeometry[],
  px: number,
  py: number,
  outX: number,
  outY: number,
  angle: number,
  width: number,
  bottom: number,
  top: number,
  depth: number,
  offset: number,
  color: THREE.Color,
): void {
  parts.push(
    createColoredBox(
      width,
      top - bottom,
      depth,
      px + outX * offset,
      (bottom + top) / 2,
      -(py + outY * offset),
      color,
      angle,
    ),
  );
}

/** Pyon-Chen and Johnson-Whittle: light six-floor wings around a dark public
 * first level. All plan geometry follows the mapped, bent building footprint. */
export function buildHeritageHall(ctx: LandmarkBuildContext, profile: HeritageHallProfile): THREE.BufferGeometry[] {
  const { pts, helpers, baseHeight: height } = ctx;
  const parts: THREE.BufferGeometry[] = [];
  const glow = ctx.spec.nightGlow;
  const glass = 0x3c535c;
  const glassColor = helpers.withGlow(glass, glow);
  const frameColor = helpers.withGlow(0x626b6c, glow);
  const canopyColor = helpers.withGlow(0x3b4142, glow);
  const entryGlassColor = helpers.withGlow(0x2d4147, glow);
  const entryMullionColor = helpers.withGlow(0xb7c2c0, glow);

  addFootprint(parts, ctx, pts, 0.58, 0x8b5948);
  addFootprint(parts, ctx, pts, 3.72, glass, 0.58);
  addFootprint(parts, ctx, pts, height - 0.28, profile.wall, 3.72);
  addFootprint(parts, ctx, helpers.outsetRing(pts, 0.12), height, profile.accent, height - 0.28);
  addFootprint(parts, ctx, helpers.outsetRing(pts, -0.32), height + 0.10, 0x525b5d, height);

  const desiredFace = new THREE.Vector2(...profile.entranceDirection).normalize();
  let entry: { center: THREE.Vector2; tangent: THREE.Vector2; outward: THREE.Vector2; angle: number; length: number } | null = null;
  let entryScore = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const delta = b.clone().sub(a);
    const length = delta.length();
    if (length < 7) continue;
    const tangent = delta.multiplyScalar(1 / length);
    const outward = new THREE.Vector2(tangent.y, -tangent.x);
    const angle = Math.atan2(tangent.y, tangent.x);
    const center = a.clone().add(b).multiplyScalar(0.5);
    const score = outward.dot(desiredFace) * 4
      + (1 - Math.min(1, center.distanceTo(new THREE.Vector2(ctx.cx, ctx.cy)) / 75))
      + Math.min(length, 30) * 0.018;
    if (score > entryScore) {
      entry = { center, tangent, outward, angle, length };
      entryScore = score;
    }

    // Slim dark window slots, five upper rows plus the glazed ground floor.
    // Their floor pitch follows UMD's documented six levels rather than the
    // generic campus-wide window spacing.
    if (length < 9) continue;
    const columns = Math.max(1, Math.floor((length - 2) / 3.05));
    for (let column = 0; column < columns; column++) {
      const distance = (column + 0.5) * length / columns;
      const wx = a.x + tangent.x * distance;
      const wy = a.y + tangent.y * distance;
      for (let floor = 0; floor < 5; floor++) {
        const bottom = 4.20 + floor * 3.14;
        const top = Math.min(bottom + 2.28, height - 0.62);
        facadeBox(parts, wx, wy, outward.x, outward.y, angle, 1.04,
          bottom - 0.07, top + 0.07, 0.045, 0.0225, frameColor);
        facadeBox(parts, wx, wy, outward.x, outward.y, angle, 0.88,
          bottom, top, 0.055, 0.07, glassColor);
      }
    }
  }

  if (entry && entryScore > 2) {
    const { center, tangent, outward, angle } = entry;
    const width = Math.min(10.2, entry.length - 0.5);
    facadeBox(parts, center.x, center.y, outward.x, outward.y, angle, width - 1.4,
      0.56, 3.52, 0.34, 0.34, entryGlassColor);
    for (const side of [-1, 1]) {
      const mx = center.x + tangent.x * side * width * 0.20;
      const my = center.y + tangent.y * side * width * 0.20;
      facadeBox(parts, mx, my, outward.x, outward.y, angle, 0.13,
        0.65, 3.50, 0.38, 0.59, entryMullionColor);
    }
    // The long dark flat canopy is the clearest landmark at walking height.
    facadeBox(parts, center.x, center.y, outward.x, outward.y, angle, width + 1.6,
      3.56, 3.98, 3.3, 1.45, canopyColor);
    for (const side of [-1, 1]) {
      const sx = center.x + tangent.x * side * (width / 2 - 0.8);
      const sy = center.y + tangent.y * side * (width / 2 - 0.8);
      facadeBox(parts, sx, sy, outward.x, outward.y, angle, 0.18,
        0.60, 3.56, 0.18, 2.15, frameColor);
    }
  }
  return parts;
}
