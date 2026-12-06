// src/components/map3d/scene/cars.ts
//
// Parked cars — deterministic, low-poly, vertex-colored, merged into ONE
// BufferGeometry consumed by geometry.ts (`parkedCars`) and rendered by
// scene.ts as a single MeshLambertMaterial({ vertexColors: true }) mesh.
//
// Placement: for every `parking` area polygon, stalls are laid out in loose
// rows aligned to the polygon's LONGEST bbox axis (stall rows perpendicular
// to it), jittered, point-in-polygon tested (center + all four car corners,
// so cars never hang over the lot edge), with a ~20% empty-spot chance so
// lots don't read 100% full. Count is proportional to polygon area (~1 car
// per 60 m², capped at 30/lot; tiny slivers are skipped). Parking polygons
// whose centroid falls inside a building footprint (e.g. the Mowatt Lane
// Garage rooftop deck) get NO cars — garages shouldn't sprout rooftop cars.
//
// Determinism: every choice rides hash01() of the polygon index + stall
// ordinal, so the layout is stable across reloads. Local frame: x = east,
// z = south, y = up; cars sit on the parking tier (y = 0.16 in geometry.ts)
// with their base at PARKED_CAR_BASE_Y.
//
// Also exports buildDrivingCarGeometry(): the small body+cabin merged
// geometry scene.ts uses as the InstancedMesh source for animated traffic.
// Body vertices are WHITE and the cabin is a fixed mid-gray, so the
// per-instance color (setColorAt) tints the body while the cabin always
// reads as darker glass.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Projection } from './projection';
import type { CampusData } from './types';

// -- car dimensions (meters) ----------------------------------------------------
const CAR_LENGTH = 4.4;
const CAR_WIDTH = 1.8;
const BODY_HEIGHT = 0.9;
const CABIN_LENGTH = 2.3;
const CABIN_WIDTH = 1.6;
const CABIN_HEIGHT = 0.55;
/** Base of parked cars — just above the parking-area tier (y = 0.16). */
const PARKED_CAR_BASE_Y = 0.17;

// -- lot layout ------------------------------------------------------------------
/** One car per ~60 m² of parking polygon. */
const SQUARE_METERS_PER_CAR = 60;
/** Hard cap per lot (big lots still read as lots, not carpets). NOTE: this
 * cap — not the divisor — sets the count in every big lot (a 5,000 m² lot
 * blows past any sane per-area target), so the ~30% fleet reduction had to
 * lower it 50 -> 30 alongside the divisor change. */
const LOT_CAR_CAP = 30;
/** Polygons smaller than this (m²) are slivers — skip them. */
const LOT_MIN_AREA = 90;
/** Both bbox dimensions must exceed this (m) — median strips / slivers. */
const LOT_MIN_DIMENSION = 6;
/** Stall grid: stall pitch along the row, stall depth, drive aisle. */
const STALL_WIDTH = 2.7;
const STALL_DEPTH = 5.8;
const AISLE_WIDTH = 6.0;
const ROW_PERIOD = STALL_DEPTH + AISLE_WIDTH; // one stall row per period
/** Edge margin kept between the bbox and the first/last stall. */
const LOT_EDGE_MARGIN = 0.8;
/** Fraction of stalls left empty so lots don't look 100% full. */
const EMPTY_SPOT_CHANCE = 0.2;

// -- palette ---------------------------------------------------------------------
// Muted real-car colors weighted toward white/silver/charcoal/black, with
// occasional blue/red — plus an overrepresented UMD red for fun.
const CAR_COLORS: { hex: number; weight: number }[] = [
  { hex: 0xe8e8e6, weight: 0.24 }, // white
  { hex: 0xb9bcbf, weight: 0.2 }, // silver
  { hex: 0x3a3d40, weight: 0.16 }, // charcoal
  { hex: 0x17181a, weight: 0.12 }, // black
  { hex: 0x7d8185, weight: 0.08 }, // mid gray
  { hex: 0x2f4d7a, weight: 0.06 }, // muted blue
  { hex: 0x8e1f24, weight: 0.04 }, // dark red
  { hex: 0xe21833, weight: 0.1 }, // UMD red (overrepresented on purpose)
];
const GLASS_TINT = new THREE.Color(0x23272b); // cabins lerp toward this
const GLASS_MIX = 0.72;

/** Deterministic 32-bit hash -> [0, 1). FNV-1a + finalizer (same recipe as
 * geometry.ts so both files agree on the deterministic-aesthetic contract). */
function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function pickCarColor(key: string, out: THREE.Color): THREE.Color {
  const r = hash01(`${key}:col`);
  let acc = 0;
  let hex = CAR_COLORS[0].hex;
  for (const c of CAR_COLORS) {
    acc += c.weight;
    if (r < acc) {
      hex = c.hex;
      break;
    }
  }
  out.setHex(hex);
  // Tiny per-car lightness variance so same-color neighbors still differ.
  out.offsetHSL(0, 0, (hash01(`${key}:lit`) - 0.5) * 0.03);
  return out;
}

/** Ray-cast point-in-polygon on [lng, lat] rings (coarse checks only). */
function pointInLngLatRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Ray-cast point-in-polygon on world-space Vector2s (x = east, y holds world z). */
function pointInPolygon(x: number, z: number, pts: THREE.Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > z !== b.y > z && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

const scratchCarLocal = { x: 0, z: 0 };

/** [lng, lat] ring -> world-space Vector2s (x = east, y = world z = south),
 * closure point removed. Winding is irrelevant for containment tests. */
function ringToWorldPoints(ring: [number, number][], proj: Projection): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (const [lng, lat] of ring) {
    const p = proj.toLocalInto(lng, lat, scratchCarLocal);
    const last = pts[pts.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.05 && Math.abs(last.y - p.z) < 0.05) continue;
    pts.push(new THREE.Vector2(p.x, p.z));
  }
  while (pts.length > 1) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.abs(first.x - last.x) < 0.05 && Math.abs(first.y - last.y) < 0.05) pts.pop();
    else break;
  }
  return pts;
}

function polygonArea(pts: THREE.Vector2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Sets a constant per-vertex color on a geometry (position/normal/color
 * layout, non-indexed, no uv) so parts merge cleanly. */
function withColor(geom: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom;
  g.deleteAttribute('uv');
  const count = g.getAttribute('position').count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/**
 * Low-poly car: body box (CAR_WIDTH x BODY_HEIGHT x CAR_LENGTH) + slightly
 * rearward cabin box, base at y = 0, forward = +z. Body and cabin get their
 * own flat colors (cabin lerped toward dark glass).
 */
function makeCarGeometry(bodyColor: THREE.Color): THREE.BufferGeometry {
  const glass = bodyColor.clone().lerp(GLASS_TINT, GLASS_MIX);
  const body = new THREE.BoxGeometry(CAR_WIDTH, BODY_HEIGHT, CAR_LENGTH);
  body.translate(0, BODY_HEIGHT / 2, 0);
  const cabin = new THREE.BoxGeometry(CABIN_WIDTH, CABIN_HEIGHT, CABIN_LENGTH);
  cabin.translate(0, BODY_HEIGHT + CABIN_HEIGHT / 2, -0.25);
  return mergeGeometries([withColor(body, bodyColor), withColor(cabin, glass)], false) ??
    new THREE.BufferGeometry();
}

export function buildParkedCars(data: CampusData, proj: Projection): THREE.BufferGeometry {
  const buildingBboxes: {
    ring: [number, number][];
    minLng: number;
    maxLng: number;
    minLat: number;
    maxLat: number;
  }[] = [];
  for (const b of data.buildings) {
    if (!b.footprint || b.footprint.length < 3) continue;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of b.footprint) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    buildingBboxes.push({ ring: b.footprint, minLng, maxLng, minLat, maxLat });
  }

  const placed: { x: number; z: number; yaw: number; key: string }[] = [];

  data.areas.forEach((area, ai) => {
    if (area.kind !== 'parking') return;
    if (!area.polygon || area.polygon.length < 3) return;
    const pts = ringToWorldPoints(area.polygon, proj);
    if (pts.length < 3) return;

    const m2 = polygonArea(pts);
    if (m2 < LOT_MIN_AREA) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minZ) minZ = p.y;
      if (p.y > maxZ) maxZ = p.y;
    }
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    if (Math.min(spanX, spanZ) < LOT_MIN_DIMENSION) return; // median strip / sliver

    // Garage guard: a parking polygon whose centroid sits inside a building
    // footprint is a rooftop deck / garage footprint — no cars up there.
    let cLng = 0;
    let cLat = 0;
    for (const [lng, lat] of area.polygon) {
      cLng += lng;
      cLat += lat;
    }
    cLng /= area.polygon.length;
    cLat /= area.polygon.length;
    for (const bb of buildingBboxes) {
      if (cLng < bb.minLng || cLng > bb.maxLng || cLat < bb.minLat || cLat > bb.maxLat) continue;
      if (pointInLngLatRing(cLng, cLat, bb.ring)) return;
    }

    const target = Math.min(LOT_CAR_CAP, Math.max(1, Math.round(m2 / SQUARE_METERS_PER_CAR)));

    // Stall rows aligned to the polygon's LONGEST bbox axis: stalls run along
    // that axis (u), cars face the perpendicular (v), one row per period.
    const longX = spanX >= spanZ;
    const minU = longX ? minX : minZ;
    const maxU = longX ? maxX : maxZ;
    const minV = longX ? minZ : minX;
    const maxV = longX ? maxZ : maxX;
    const halfL = CAR_LENGTH / 2;
    const halfW = CAR_WIDTH / 2;

    interface Candidate {
      x: number;
      z: number;
      heading: number; // rotation.y, car forward = +z
      key: string;
      h: number; // deterministic order key for the over-target spread
    }
    const candidates: Candidate[] = [];
    let row = 0;
    for (
      let vRow = minV + LOT_EDGE_MARGIN + STALL_DEPTH / 2;
      vRow + STALL_DEPTH / 2 <= maxV - LOT_EDGE_MARGIN;
      vRow += ROW_PERIOD, row++
    ) {
      const facing = row % 2 === 0 ? 1 : -1; // alternate stall orientation
      let col = 0;
      for (
        let u = minU + LOT_EDGE_MARGIN + STALL_WIDTH / 2;
        u + STALL_WIDTH / 2 <= maxU - LOT_EDGE_MARGIN;
        u += STALL_WIDTH, col++
      ) {
        const key = `car:${ai}:${row}:${col}`;
        if (hash01(`${key}:empty`) < EMPTY_SPOT_CHANCE) continue; // vacant spot
        const uu = u + (hash01(`${key}:ju`) - 0.5) * 0.5; // ±0.25m along the row
        const vv = vRow + (hash01(`${key}:jv`) - 0.5) * 0.5; // ±0.25m in the stall
        const x = longX ? uu : vv;
        const z = longX ? vv : uu;
        // Heading: car forward points along ±v (perpendicular to the row).
        const fx = longX ? 0 : facing;
        const fz = longX ? facing : 0;
        const heading = Math.atan2(fx, fz);
        // Full-car containment: center + all four corners inside the polygon.
        const cosH = Math.cos(heading);
        const sinH = Math.sin(heading);
        let inside = pointInPolygon(x, z, pts);
        for (let cxi = -1; cxi <= 1 && inside; cxi += 2) {
          for (let czi = -1; czi <= 1 && inside; czi += 2) {
            // car-local (±halfW, ±halfL) rotated by heading into world
            const wx = x + cxi * halfW * cosH + czi * halfL * sinH;
            const wz = z - cxi * halfW * sinH + czi * halfL * cosH;
            inside = pointInPolygon(wx, wz, pts);
          }
        }
        if (!inside) continue;
        candidates.push({ x, z, heading, key, h: hash01(`${key}:ord`) });
      }
    }

    // Over target -> deterministic spread across the lot (hash order).
    candidates.sort((a, b) => a.h - b.h);
    if (candidates.length > target) candidates.length = target;

    for (const c of candidates) {
      placed.push({
        x: c.x,
        z: c.z,
        yaw: c.heading + (hash01(`${c.key}:rot`) - 0.5) * 0.06,
        key: c.key,
      });
    }
  });

  if (placed.length === 0) return new THREE.BufferGeometry();

  // Stamp every car from indexed BoxGeometry templates into preallocated arrays
  // instead of building and merging thousands of unindexed boxes (-33% verts).
  const bodyTpl = new THREE.BoxGeometry(CAR_WIDTH, BODY_HEIGHT, CAR_LENGTH);
  bodyTpl.translate(0, BODY_HEIGHT / 2, 0);
  const cabinTpl = new THREE.BoxGeometry(CABIN_WIDTH, CABIN_HEIGHT, CABIN_LENGTH);
  cabinTpl.translate(0, BODY_HEIGHT + CABIN_HEIGHT / 2, -0.25);

  const bodyPos = bodyTpl.getAttribute('position').array as Float32Array;
  const bodyNorm = bodyTpl.getAttribute('normal').array as Float32Array;
  const bodyIdx = bodyTpl.index!.array;
  const cabinPos = cabinTpl.getAttribute('position').array as Float32Array;
  const cabinNorm = cabinTpl.getAttribute('normal').array as Float32Array;
  const cabinIdx = cabinTpl.index!.array;
  const bodyVerts = bodyPos.length / 3;
  const cabinVerts = cabinPos.length / 3;
  const totalVerts = placed.length * (bodyVerts + cabinVerts);
  const totalIndices = placed.length * (bodyIdx.length + cabinIdx.length);

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = totalVerts > 65535
    ? new Uint32Array(totalIndices)
    : new Uint16Array(totalIndices);
  const bodyColor = new THREE.Color();
  const glassColor = new THREE.Color();

  let offset = 0;
  let vertBase = 0;
  let idxOffset = 0;
  const stampPart = (
    srcPos: Float32Array,
    srcNorm: Float32Array,
    srcIdx: THREE.TypedArray,
    vertCount: number,
    cosY: number,
    sinY: number,
    tx: number,
    tz: number,
    col: THREE.Color,
  ) => {
    for (let v = 0; v < vertCount; v++) {
      const s = v * 3;
      const sx = srcPos[s];
      const sy = srcPos[s + 1];
      const sz = srcPos[s + 2];
      const nx = srcNorm[s];
      const ny = srcNorm[s + 1];
      const nz = srcNorm[s + 2];
      positions[offset] = sx * cosY + sz * sinY + tx;
      positions[offset + 1] = sy + PARKED_CAR_BASE_Y;
      positions[offset + 2] = -sx * sinY + sz * cosY + tz;
      normals[offset] = nx * cosY + nz * sinY;
      normals[offset + 1] = ny;
      normals[offset + 2] = -nx * sinY + nz * cosY;
      colors[offset] = col.r;
      colors[offset + 1] = col.g;
      colors[offset + 2] = col.b;
      offset += 3;
    }
    for (let k = 0; k < srcIdx.length; k++) {
      indices[idxOffset++] = vertBase + srcIdx[k];
    }
    vertBase += vertCount;
  };

  for (let i = 0; i < placed.length; i++) {
    const c = placed[i];
    pickCarColor(c.key, bodyColor);
    glassColor.copy(bodyColor).lerp(GLASS_TINT, GLASS_MIX);
    const cosY = Math.cos(c.yaw);
    const sinY = Math.sin(c.yaw);
    stampPart(bodyPos, bodyNorm, bodyIdx, bodyVerts, cosY, sinY, c.x, c.z, bodyColor);
    stampPart(cabinPos, cabinNorm, cabinIdx, cabinVerts, cosY, sinY, c.x, c.z, glassColor);
  }

  bodyTpl.dispose();
  cabinTpl.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

/**
 * Instance-source geometry for the animated driving cars (scene.ts): same
 * low-poly body + cabin, base at y = 0, forward = +z. Body vertices are
 * WHITE so InstancedMesh per-instance color tints them; cabin vertices are
 * a fixed mid-gray so the "glass" always multiplies darker than the body.
 */
export function buildDrivingCarGeometry(): THREE.BufferGeometry {
  return makeCarGeometry(new THREE.Color(0xffffff));
}

// -- easter-egg geometry builders -------------------------------------------------
// Appended for the EasterEggs module (eastereggs.ts): a Shuttle-UM bus and a
// low-poly driving turtle. Same conventions as the driving car above — merged
// vertex-colored geometry, base at y = 0, forward = +z.

/**
 * Shuttle-UM bus: ~11 x 2.5 x 3 m white box body with a blue beltline stripe
 * and a dark glass band, forward = +z. Rendered as a plain Mesh (single bus).
 */
export function buildBusGeometry(): THREE.BufferGeometry {
  const white = new THREE.Color(0xf2f3f4);
  const blue = new THREE.Color(0x2456a6); // Shuttle-UM blue
  const glass = new THREE.Color(0x23272b);
  const dark = new THREE.Color(0x3a3d40); // bumper skirt

  const parts: THREE.BufferGeometry[] = [];
  const L = 11;
  const W = 2.5;
  const H = 3.0;

  // Main body slab.
  const body = new THREE.BoxGeometry(W, H - 0.9, L);
  body.translate(0, 0.4 + (H - 0.9) / 2, 0);
  parts.push(withColor(body, white));

  // Blue beltline stripe (thin proud shell around the lower body).
  const stripe = new THREE.BoxGeometry(W + 0.04, 0.5, L + 0.04);
  stripe.translate(0, 1.0, 0);
  parts.push(withColor(stripe, blue));

  // Dark glass band under the roof line.
  const windows = new THREE.BoxGeometry(W + 0.04, 0.8, L * 0.82);
  windows.translate(0, H - 0.75, -0.2);
  parts.push(withColor(windows, glass));

  // Windshield.
  const windshield = new THREE.BoxGeometry(W - 0.3, 0.9, 0.1);
  windshield.translate(0, H - 0.85, L / 2 - 0.02);
  parts.push(withColor(windshield, glass));

  // Bumper skirt.
  const skirt = new THREE.BoxGeometry(W + 0.02, 0.4, L + 0.02);
  skirt.translate(0, 0.2, 0);
  parts.push(withColor(skirt, dark));

  return mergeGeometries(parts, false) ?? new THREE.BufferGeometry();
}

/**
 * Low-poly turtle — the Turtle Mode stand-in for the driving cars. Dome shell
 * + head + tail nub + four stubby legs, dark greens, base at y = 0, forward =
 * +z, footprint roughly car-sized (~2.4 x 3.6 m) so the existing car matrices
 * read correctly. All vertex colors are fully saturated so an all-white
 * per-instance tint (set while turtle mode is active) shows them as-is.
 */
export function buildDrivingTurtleGeometry(): THREE.BufferGeometry {
  const shell = new THREE.Color(0x2f4f2a); // dark moss green
  const shellRim = new THREE.Color(0x243d20);
  const skin = new THREE.Color(0x4a6b3a); // lighter olive

  const parts: THREE.BufferGeometry[] = [];

  // Dome shell: sphere squashed flat, lower half clipped by the ground.
  const dome = new THREE.SphereGeometry(1.35, 10, 7);
  dome.scale(0.95, 0.62, 1.3);
  dome.translate(0, 0.55, -0.2);
  parts.push(withColor(dome, shell));

  // Shell rim skirt.
  const rim = new THREE.CylinderGeometry(1.42, 1.5, 0.28, 12);
  rim.scale(0.95, 1, 1.3);
  rim.translate(0, 0.42, -0.2);
  parts.push(withColor(rim, shellRim));

  // Head poking forward.
  const head = new THREE.SphereGeometry(0.42, 8, 6);
  head.translate(0, 0.55, 1.85);
  parts.push(withColor(head, skin));

  // Tail nub.
  const tail = new THREE.ConeGeometry(0.18, 0.5, 6);
  tail.rotateX(Math.PI / 2);
  tail.translate(0, 0.35, -2.05);
  parts.push(withColor(tail, skin));

  // Four stubby legs.
  for (const [lx, lz] of [
    [-0.95, 0.95],
    [0.95, 0.95],
    [-0.95, -1.35],
    [0.95, -1.35],
  ] as const) {
    const leg = new THREE.BoxGeometry(0.45, 0.4, 0.6);
    leg.translate(lx, 0.2, lz);
    parts.push(withColor(leg, skin));
  }

  return mergeGeometries(parts, false) ?? new THREE.BufferGeometry();
}

/**
 * Instance-source geometry for the campus squirrels (eastereggs.ts): an
 * eastern gray sitting up on its haunches — the pose they hold while frozen
 * mid-stare. Forward = +z, base at y = 0, same convention as the cars.
 *
 * Deliberately upscaled like the driving cars: a real squirrel is ~25cm and
 * would be sub-pixel at browsing zooms. This one is ~1.1m nose to tail, which
 * still reads as small next to a 4.4m car.
 */
export function buildSquirrelGeometry(): THREE.BufferGeometry {
  const fur = new THREE.Color(0x8f8a80); // eastern gray
  const belly = new THREE.Color(0xbdb7ad);
  const tailFur = new THREE.Color(0x9c968b); // a shade lighter so it catches sun
  const eye = new THREE.Color(0x17161a);

  const parts: THREE.BufferGeometry[] = [];

  // Haunched body: an egg leaning back on its hind legs.
  const body = new THREE.SphereGeometry(0.26, 9, 7);
  body.scale(0.82, 1.12, 0.92);
  body.translate(0, 0.28, 0);
  parts.push(withColor(body, fur));

  // Pale chest patch, proud of the body so it still reads at a distance.
  const chest = new THREE.SphereGeometry(0.17, 8, 6);
  chest.scale(0.72, 0.98, 0.6);
  chest.translate(0, 0.29, 0.17);
  parts.push(withColor(chest, belly));

  // Head + muzzle.
  const head = new THREE.SphereGeometry(0.17, 9, 7);
  head.scale(0.92, 0.94, 1);
  head.translate(0, 0.56, 0.09);
  parts.push(withColor(head, fur));
  const muzzle = new THREE.SphereGeometry(0.09, 7, 5);
  muzzle.scale(0.85, 0.7, 1.05);
  muzzle.translate(0, 0.52, 0.22);
  parts.push(withColor(muzzle, belly));

  // Ears + eyes.
  for (const sx of [-1, 1]) {
    const ear = new THREE.ConeGeometry(0.055, 0.13, 5);
    ear.translate(sx * 0.095, 0.7, 0.05);
    parts.push(withColor(ear, fur));
    const e = new THREE.SphereGeometry(0.035, 5, 4);
    e.translate(sx * 0.085, 0.58, 0.2);
    parts.push(withColor(e, eye));
  }

  // The tail carries the whole silhouette: a question-mark plume that starts
  // tucked into the hip, bulges backward, then curls up and forward over the
  // back. Explicit centers (not a circle) so it reads as a real squirrel S —
  // and every consecutive pair OVERLAPS, otherwise the plume renders as a
  // string of detached orbs floating behind the body.
  for (const { y, z, r } of [
    { y: 0.22, z: -0.18, r: 0.11 }, // buried in the rump
    { y: 0.38, z: -0.33, r: 0.14 },
    { y: 0.56, z: -0.42, r: 0.17 }, // widest part of the bulge
    { y: 0.75, z: -0.4, r: 0.18 },
    { y: 0.9, z: -0.26, r: 0.16 },
    { y: 0.97, z: -0.08, r: 0.12 }, // tip, curled over the shoulders
  ]) {
    const seg = new THREE.SphereGeometry(r, 8, 6);
    seg.scale(0.7, 1, 1); // flattened side-to-side, like a real brush tail
    seg.translate(0, y, z);
    parts.push(withColor(seg, tailFur));
  }

  // Hind feet + tucked forepaws.
  for (const sx of [-1, 1]) {
    const foot = new THREE.BoxGeometry(0.09, 0.06, 0.19);
    foot.translate(sx * 0.11, 0.03, 0.05);
    parts.push(withColor(foot, fur));
    const paw = new THREE.SphereGeometry(0.05, 5, 4);
    paw.translate(sx * 0.07, 0.34, 0.21);
    parts.push(withColor(paw, belly));
  }

  return mergeGeometries(parts, false) ?? new THREE.BufferGeometry();
}
