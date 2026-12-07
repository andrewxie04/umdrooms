import { initSports } from './sports';
import { createWaterNormalMap, setWaterUVs } from './water-surface';
// src/components/map3d/scene/scene.ts
//
// createCampusScene — self-contained three.js campus renderer implementing
// the plan.md Phase 2 scene contract. Loads campus-data.json, builds merged
// geometry (few draw calls), a real solar day/night cycle (NOAA-style sun
// elevation/azimuth for College Park, continuous 3-stop palette, light
// direction following the sun so shadows sweep across campus), custom map
// controls with flyTo tweens, a selection pulse ring, and a dirty-checked
// render loop: renderer.render only runs when something changed, while
// onFrame callbacks fire every tick (cheap) so HTML overlay markers stay in
// sync.

import * as THREE from 'three';
import { MapControls } from './controls';
import { campusFrameInterval, campusPixelRatio, deferAmbientFrame } from './render-budget';
import type { CameraPose } from './controls';
import {
  buildCampusFromRawOffThread,
  compactQuadGeometry,
  extractMainThreadSceneData,
  quantizeCampusGeometries,
  startGeometryWorker,
  type SceneDataFilter,
} from './geometry-transfer';
import { extrudeBuildingSolid, HIGHLIGHT_MARGIN, HIGHLIGHT_OUTSET } from './building-solid';
import { fetchCampusRawBuffers, loadCampusData, loadCampusTrees } from './campus-data-cache';
import { uniqueBuildingFootprints } from './building-footprints';
import { RESIDENCE_HALLS } from '@/lib/residenceHalls';
import { extrudeFootprint, mergeAll, outsetRing, ringToShapePoints } from './geom-utils';
import { buildDrivingCarGeometry } from './cars';
import { initEasterEggs } from './eastereggs';
import { createSeasons } from './seasons';
import { PaletteController } from './palette';
import { createProjection } from './projection';
import { addWorldBuildingUV, addWorldSurfaceUV, makeBuildingTexture, makeGroundTexture, makeSurfaceTexture } from './texture-ground';
import { buildMallFountain } from './mall-fountain';
import { HOME_VIEW } from './home-view';
import type { CampusData, CampusSceneHandle } from './types';
import { PARKING_HIGHLIGHT_TARGETS } from '../../../lib/parkingData.js';
import { computeSunPosition } from '../../../lib/solar';

const FOV = 45;
const MIN_DISTANCE = 80;
const MAX_DISTANCE = 4000;
const MAX_PHI = 1.15; // rad from +y — min pitch ~24 deg above horizon
const PAN_BOUND = 2300; // meters around the campus center — covers Paint Branch + Lake Artemesia at the bbox east/south edges
const INITIAL_DISTANCE = 2600 * Math.pow(2, 15 - HOME_VIEW.zoom);
const INITIAL_PHI = THREE.MathUtils.degToRad(90 - HOME_VIEW.pitch);
const INITIAL_THETA = THREE.MathUtils.degToRad(HOME_VIEW.bearing);
const PULSE_PERIOD_MS = 1600;
const PULSE_COLOR = 0x0088ff; // macOS System Blue
const PULSE_Y = 0.7;
/** Parking-lot highlight plates float above the road tier (roads sit at 0.4)
 * so road-covered parking lanes still show their highlight. */
const PARKING_PLATE_Y = 0.45;
/** Cap the brief focus cue close to the building at street-level zoom. */
const PULSE_MAX_RADIUS = 20;
const VISIBILITY_MARGIN = 40; // css px beyond the canvas rect

// -- campus lamp glow ------------------------------------------------------------
/** Lamp heads are unlit fixtures at/above this sun elevation (degrees)… */
const LAMP_GLOW_OFF_ELEV = 6;
/** …and reach full warm glow at/below this one (just past golden hour). */
const LAMP_GLOW_FULL_ELEV = -3;
/** Peak emissiveIntensity for the #ffd9a0 head material at night. */
const LAMP_GLOW_MAX = 2.6;
/** Fraction of each flicker lamp's cycle spent stuttering; the rest is steady.
 * Small on purpose — a lamp that flickers constantly reads as broken chrome
 * rather than a detail you notice once and enjoy. */
const FLICKER_BURST_FRACTION = 0.09;
/** How much of the head's dip the ground pool follows (0 = steady pool). */
const FLICKER_POOL_RESPONSE = 0.5;
/** Peak opacity for the warm ground-glow pools under each lamp at night. */
const LAMP_POOL_MAX_OPACITY = 0.3;
/** Min visible change before the material is touched (dirty-check friendly). */
const LAMP_GLOW_EPS = 0.004;

// -- lit windows (cozy night mode) ------------------------------------------------
/** Window glow is invisible at/above this sun elevation (degrees)… */
const WINDOW_GLOW_OFF_ELEV = 4;
/** …and reaches full warm glow at/below this one (ramping up through dusk). */
const WINDOW_GLOW_FULL_ELEV = -6;
/** Peak opacity for the #ffd9a0 window quads at night. */
const WINDOW_GLOW_MAX = 0.92;

// -- solar cycle ---------------------------------------------------------------
/** How often the real sun position is recomputed in auto mode. */
const SOLAR_RECOMPUTE_SECONDS = 1;
/** Fixed distance of the directional light from campus center along the sun
 * vector — shadow ortho stays fitted to campus regardless of sun angle. */
const SUN_DISTANCE = 4200;
/** Min elevation used for the light direction while the sun is up, so golden
 * hour shadows get long but never degenerate/infinitely stretched. */
const MIN_LIGHT_ELEV = 4;
/** Synthetic elevations eased toward in the forced modes. */
const FORCE_DAY_ELEV = 35;
const FORCE_NIGHT_ELEV = -20;
/** Fixed light angles: forced day uses the classic warm southeast sun; night
 * (real or forced) uses a fixed cool moonlight from the northwest. */
const FORCE_DAY_AZ = 155;
const NIGHT_AZ = 320;
const NIGHT_LIGHT_ELEV = 42;
/** Convergence rate for eased transitions (elevation + forced azimuth).
 * lambda 2 reaches >99% of the target in ~2.5s — forced day/night eases in
 * smoothly, never snaps. */
const TRANSITION_LAMBDA = 2;

export type SceneTimeMode = 'auto' | 'force-day' | 'force-night';

/** Extended scene handle: the solar time-of-day API. `setDarkMode` is kept
 * from the base contract and delegates to the forced modes. */
export interface CampusSceneHandleV2 extends CampusSceneHandle {
  /** 'auto' follows the real solar cycle; the forced modes ease into a fixed
   * day/night look over ~2.5s. */
  setTimeMode(mode: SceneTimeMode): void;
  /** Current REAL solar elevation in degrees at the campus (negative = sun
   * below the horizon), independent of the active time mode. */
  getSunElevation(): number;
  /** Drive the sky, sun angle and time-of-day eggs from a specific instant
   * instead of the live clock — schedule mode shows the campus as it will
   * look at the time the user picked. Pass null to follow the real clock
   * again. Only affects 'auto' time mode; an explicit day/night toggle still
   * wins, since that is a deliberate user choice. */
  setSolarTime(date: Date | null): void;
  /** QA/telemetry snapshot of the current (post-damping) camera pose:
   * target offsets x/z in meters (east/south of campus center), distance in
   * meters, phi = polar angle from +y (radians), theta = bearing of the view
   * direction (radians, clockwise from north). */
  getPose(): { x: number; z: number; distance: number; phi: number; theta: number };
  /** Allocation-free copy of the current pose into `out`. */
  getPoseInto?(out: { x: number; z: number; distance: number; phi: number; theta: number }): void;
  /** Allocation-free projection into `out`. */
  projectInto?(lng: number, lat: number, out: { x: number; y: number; visible: boolean }): void;
  /** Allocation-free counter incremented whenever the camera pose changes. */
  getPoseVersion(): number;
  /** True while the camera is actively panning, zooming, or flying. */
  isMoving(): boolean;
  /** Zoom step; an optional geographic anchor stays at the given screen point. */
  zoomBy(factor: number, anchor?: { lat: number; lng: number; screenX: number; screenY: number }): void;
  /** Selectable room building or residence hall under a screen tap. */
  pickPlace(clientX: number, clientY: number): { kind: 'building' | 'residence' | 'map-building'; id: string } | null;
  /** Easter egg: Turtle Mode — swaps the driving fleet to crawling turtles
   * for 60s (auto-restores). Optional so older handles stay assignable. */
  setTurtleMode?(active: boolean): void;
}

/** Soft radial glow texture (white core -> transparent edge) shared by every
 * lamplight pool disc. Generated once on a tiny canvas — no asset fetch. */
function makeRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(cv);
}

function buildMainThreadSceneFilter(): SceneDataFilter {
  const targets = PARKING_HIGHLIGHT_TARGETS as unknown as Record<
    string,
    { buildingId?: string; areaIndices?: number[] }
  >;
  const keepBuildingIds = new Set<string>(['way/980371045']); // SECU Stadium (unnamed in OSM)
  for (const hall of RESIDENCE_HALLS) keepBuildingIds.add(hall.id);
  const keepAreaIndices = new Set<number>();
  for (const target of Object.values(targets)) {
    if (target.buildingId) keepBuildingIds.add(target.buildingId);
    for (const idx of target.areaIndices ?? []) keepAreaIndices.add(idx);
  }
  return {
    keepBuildingIds: [...keepBuildingIds],
    keepAreaIndices: [...keepAreaIndices],
  };
}

export async function createCampusScene(
  container: HTMLElement,
  opts: { darkMode: boolean; timeMode?: SceneTimeMode; initialHomeScreenX?: number },
): Promise<CampusSceneHandleV2> {
  // Fetch raw bytes + spin up the worker together; parse JSON once inside the
  // worker so the main thread avoids parsing/retaining the full 1.74 MB dump.
  const rawPromise = fetchCampusRawBuffers();
  const geometryWorker = startGeometryWorker();
  let campusBuf: ArrayBuffer;
  let treesBuf: ArrayBuffer | null;
  try {
    ({ campusBuf, treesBuf } = await rawPromise);
  } catch (err) {
    geometryWorker?.terminate();
    throw err;
  }

  const sceneFilter = buildMainThreadSceneFilter();
  const workerPromise = buildCampusFromRawOffThread(campusBuf, treesBuf, sceneFilter, geometryWorker);

  // -- renderer ---------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  // Filmic highlight rolloff keeps pale roofs and limestone detail visible in
  // direct sun, while the standard sRGB output keeps UI-adjacent colors sane.
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9; // the solar palette adjusts this at dusk/night
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const canvas = renderer.domElement;
  container.style.touchAction = 'none';
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  canvas.style.userSelect = 'none';
  canvas.style.outline = 'none';
  container.appendChild(canvas);

  // -- scene / camera -----------------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xffffff); // driven by the palette
  const fog = new THREE.Fog(0xffffff, 2700, 8500);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 30, 11000);

  // Generate procedural textures while the worker parses JSON and builds geometry.
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const groundTexture = makeGroundTexture(9000, maxAnisotropy);
  const surfaceTexture = makeSurfaceTexture(maxAnisotropy);
  const buildingTexture = makeBuildingTexture(maxAnisotropy);
  const waterNormalMap = createWaterNormalMap();
  const lampPoolTexture = makeRadialGlowTexture();

  // -- merged campus geometry + trimmed sceneData --------------------------------
  let workerResult: { geoms: Awaited<ReturnType<typeof import('./geometry').buildSceneGeometries>>; sceneData: CampusData } | null = null;
  try {
    workerResult = await workerPromise;
  } catch (error) {
    console.warn('Building campus geometry on the main thread:', error);
  }

  let data: CampusData;
  let proj: ReturnType<typeof createProjection>;
  let geoms: Awaited<ReturnType<typeof import('./geometry').buildSceneGeometries>>;
  if (workerResult) {
    geoms = workerResult.geoms;
    data = workerResult.sceneData;
    proj = createProjection(data);
  } else {
    // Fallback when Workers are unavailable or the worker errored after transfer.
    let fullData: CampusData;
    if (campusBuf.byteLength > 0) {
      const decoder = new TextDecoder();
      fullData = JSON.parse(decoder.decode(campusBuf)) as CampusData;
      fullData.buildings = uniqueBuildingFootprints(fullData.buildings);
      if (treesBuf && treesBuf.byteLength > 0) {
        fullData.trees = JSON.parse(decoder.decode(treesBuf)) as CampusData['trees'];
      }
    } else {
      const [loadedCampus, loadedTrees] = await Promise.all([loadCampusData(), loadCampusTrees()]);
      fullData = loadedTrees ? { ...loadedCampus, trees: loadedTrees } : loadedCampus;
    }
    proj = createProjection(fullData);
    const { buildSceneGeometries } = await import('./geometry');
    geoms = buildSceneGeometries(fullData, proj);
    data = extractMainThreadSceneData(fullData, sceneFilter);
  }

  if (!geoms.buildings.index && !geoms.buildings.getAttribute('uv')) compactQuadGeometry(geoms.buildings);
  if (!geoms.buildings.getAttribute('uv')) addWorldBuildingUV(geoms.buildings);
  if (!geoms.roads.getAttribute('uv')) addWorldSurfaceUV(geoms.roads);
  if (!geoms.areas.getAttribute('uv')) addWorldSurfaceUV(geoms.areas);
  if (!geoms.water.getAttribute('uv')) setWaterUVs(geoms.water);
  if (!geoms.buildings.getAttribute('normal')?.normalized) quantizeCampusGeometries(geoms);

  // Room metadata points can sit tens of meters away from the visible model.
  // Use the largest mapped footprint for each code as the marker/fly target.
  const buildingCenters = new Map<string, { area: number; lat: number; lng: number }>();
  for (const building of data.buildings) {
    if (!building.umdCode || building.footprint.length < 3) continue;
    const ring = building.footprint;
    const [baseLng, baseLat] = ring[0];
    let twiceArea = 0;
    let weightedLng = 0;
    let weightedLat = 0;
    for (let i = 0; i < ring.length; i++) {
      const [lngA, latA] = ring[i];
      const [lngB, latB] = ring[(i + 1) % ring.length];
      const ax = lngA - baseLng, ay = latA - baseLat;
      const bx = lngB - baseLng, by = latB - baseLat;
      const cross = ax * by - bx * ay;
      twiceArea += cross;
      weightedLng += (ax + bx) * cross;
      weightedLat += (ay + by) * cross;
    }
    const area = Math.abs(twiceArea);
    if (area < 1e-12 || area <= (buildingCenters.get(building.umdCode)?.area ?? 0)) continue;
    buildingCenters.set(building.umdCode, {
      area,
      lng: baseLng + weightedLng / (3 * twiceArea),
      lat: baseLat + weightedLat / (3 * twiceArea),
    });
  }

  const fountainGeometry = buildMallFountain(data, proj);
  if (fountainGeometry) setWaterUVs(fountainGeometry.water);

  // Lightweight 2D AABB broad-phase + lazy extruded pick meshes keep startup
  // and hover picking cheap without importing landmark builders on the main thread.
  type PickTag = { kind: 'building' | 'residence' | 'map-building'; id: string };
  interface PickCandidate {
    box: THREE.Box3;
    pick: PickTag;
    building: CampusData['buildings'][number];
    maxHeight: number;
    mesh: THREE.Mesh | null | undefined;
  }
  const pickMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const pickCandidates: PickCandidate[] = [];
  const residenceIds = new Set(RESIDENCE_HALLS.map((hall) => hall.id));
  const scratchPickP = { x: 0, z: 0 };
  for (const building of data.buildings) {
    if (!building.umdCode && !residenceIds.has(building.id) && !building.name) continue;
    if (!building.footprint || building.footprint.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [lng, lat] of building.footprint) {
      const p = proj.toLocalInto(lng, lat, scratchPickP);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const maxHeight = geoms.buildingMaxHeights[building.id] ?? building.height ?? 12;
    pickCandidates.push({
      box: new THREE.Box3(
        new THREE.Vector3(minX - HIGHLIGHT_OUTSET, 0, minZ - HIGHLIGHT_OUTSET),
        new THREE.Vector3(maxX + HIGHLIGHT_OUTSET, maxHeight + HIGHLIGHT_MARGIN, maxZ + HIGHLIGHT_OUTSET),
      ),
      pick: building.umdCode
        ? { kind: 'building', id: building.umdCode }
        : residenceIds.has(building.id)
          ? { kind: 'residence', id: building.id }
          : { kind: 'map-building', id: building.id },
      building,
      maxHeight,
      mesh: undefined,
    });
  }
  const pickingRaycaster = new THREE.Raycaster();
  const pickPointer = new THREE.Vector2();
  // Season and easter-egg controllers own the ground and lamp materials, so
  // retain their existing material contract while upgrading visible surfaces.
  const groundMat = new THREE.MeshLambertMaterial({ color: 0xafc49b, map: groundTexture });
  const buildingMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: buildingTexture, roughness: 0.88 });
  const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: surfaceTexture, roughness: 0.96 });
  const foliageMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });

  const ground = new THREE.Mesh(geoms.ground, groundMat);
  ground.receiveShadow = true;
  const buildings = new THREE.Mesh(geoms.buildings, buildingMat);
  buildings.castShadow = true;
  // Shallow rooftop and window geometry self-shadows into diagonal acne.
  buildings.receiveShadow = false;
  const roads = new THREE.Mesh(geoms.roads, flatMat);
  roads.receiveShadow = true;
  const areas = new THREE.Mesh(geoms.areas, flatMat);
  areas.receiveShadow = true;
  // -- lights -------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1250, 2100, 950); // warm sun from the southeast
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 2; // soften the texels without a post-process pass
  sun.shadow.camera.left = -1800;
  sun.shadow.camera.right = 1800;
  sun.shadow.camera.top = 1800;
  sun.shadow.camera.bottom = -1800;
  sun.shadow.camera.near = 200;
  sun.shadow.camera.far = 6500;
  sun.shadow.bias = -0.00015;
  // Map units are metres. A multi-metre normal bias made trees and buildings
  // appear to float above their shadows, especially at low sun angles.
  sun.shadow.normalBias = 0.09;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  // One surface per mapped polygon, with subtle world-scale wind ripples.
  const waterMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.14,
    normalMap: waterNormalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
  });
  const water = new THREE.Mesh(geoms.water, waterMat);
  water.receiveShadow = true;
  const fountainWater = fountainGeometry
    ? new THREE.Mesh(fountainGeometry.water, waterMat) : null;
  const fountainStone = fountainGeometry
    ? new THREE.Mesh(fountainGeometry.stone, new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.91,
    })) : null;
  if (fountainStone) {
    fountainStone.castShadow = true;
    fountainStone.receiveShadow = true;
  }
  const trees = new THREE.Mesh(geoms.trees, foliageMat);
  trees.castShadow = true;
  // Lying snow: flat blobs over the lawns, hidden outside winter. Sits above
  // grass/sport but below paths, so walkways read as cleared.
  const snowPatchMat = new THREE.MeshLambertMaterial({
    color: 0xf7fbff, // faintly blue-white; pure white reads as paper
    transparent: true,
    opacity: 0,
    depthWrite: false,
    // RGBA vertex colours carry per-drift brightness AND the rim feather
    // (alpha 0 at the edge), so drifts blend into the lawn instead of
    // stamping hard-edged circles on it.
    vertexColors: true,
  });
  const snowPatches = new THREE.Mesh(geoms.snowPatches, snowPatchMat);
  snowPatches.receiveShadow = true;
  snowPatches.visible = false; // seasons drives this
  scene.add(ground, buildings, roads, areas, water, trees, snowPatches);
  if (fountainWater && fountainStone) scene.add(fountainWater, fountainStone);

  // Campus lamps: ONE merged dark-pole mesh + ONE merged head mesh. The head
  // material carries the warm #ffd9a0 glow — its emissiveIntensity is driven
  // by the sun elevation in updateTimeOfDay (unlit fixture by day, glowing at
  // dusk/night). Two extra draw calls, no per-frame work.
  const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x3d3a34, roughness: 0.58, metalness: 0.28 });
  const lampHeadMat = new THREE.MeshLambertMaterial({
    color: 0x6b675e, // unlit fixture gray by day
    emissive: new THREE.Color(0xffd9a0),
    emissiveIntensity: 0,
  });
  const lampPoles = new THREE.Mesh(geoms.lampPoles, lampPoleMat);
  const lampHeads = new THREE.Mesh(geoms.lampHeads, lampHeadMat);
  scene.add(lampPoles, lampHeads);

  // Warm lamplight pools: ONE merged mesh of flat discs under every lamp,
  // softened by a shared radial-gradient texture. Opacity follows sun
  // elevation alongside the lamp heads — invisible by day, warm pools at
  // night. One extra draw call, no per-frame work.
  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: lampPoolTexture,
    color: 0xffc07a, // warm amber pool
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const lampPools = new THREE.Mesh(geoms.lampGlow, lampPoolMat);
  lampPools.renderOrder = 1; // over the flat fills, with the contact shadows
  lampPools.visible = false; // until the first dusk ramp
  scene.add(lampPools);

  // -- flickering lamps ------------------------------------------------------
  // A handful of lamps with a bad ballast. geometry.ts held these out of the
  // merged head/pool meshes so each can own its material: the shared material
  // would blink all ~820 lamps in lockstep, reading as a power cut. Driven in
  // updateLampFlicker AFTER the easter eggs, so 2AM dimming still applies.
  interface FlickerLamp {
    head: THREE.Mesh;
    pool: THREE.Mesh;
    headMat: THREE.MeshLambertMaterial;
    poolMat: THREE.MeshBasicMaterial;
    /** Only stutters during the 2AM window (the Mall-heavy late set). */
    lateOnly: boolean;
    /** Per-lamp constants so no two stutter together. */
    period: number;
    phase: number;
    rate: number;
    depth: number;
  }
  const flickerLamps: FlickerLamp[] = geoms.lampFlickerHeads.map((headGeom, i) => {
    const headMat = lampHeadMat.clone();
    const poolMat = lampPoolMat.clone();
    poolMat.map = lampPoolTexture; // clone() keeps the ref, but be explicit
    const head = new THREE.Mesh(headGeom, headMat);
    const pool = new THREE.Mesh(geoms.lampFlickerGlow[i], poolMat);
    pool.renderOrder = 1;
    pool.visible = false;
    scene.add(head, pool);
    const h = (s: string): number => {
      let x = 2166136261;
      const id = `flick:${i}:${s}`;
      for (let k = 0; k < id.length; k++) {
        x ^= id.charCodeAt(k);
        x = Math.imul(x, 16777619);
      }
      x ^= x >>> 13;
      x = Math.imul(x, 0x5bd1e995);
      x ^= x >>> 15;
      return (x >>> 0) / 4294967296;
    };
    return {
      head,
      pool,
      headMat,
      poolMat,
      lateOnly: geoms.lampFlickerLate[i] === true,
      period: 8 + h('p') * 10, // a burst every 8–18s
      phase: h('ph'),
      // Stutter speed. Kept at 5–9 Hz deliberately: fast enough to read as a
      // failing ballast, slow enough to stay clear of strobe territory, and
      // comfortably sampled at 60fps (a 20Hz+ wave aliased into a different
      // pattern at every framerate).
      rate: 5 + h('r') * 4,
      depth: 0.1 + h('d') * 0.15, // how dark the low part of the stutter goes
    };
  });

  // Lit windows: ONE merged mesh of facade quads (geometry.ts bakes only the
  // deterministic 25–45% lit subset per building). The unlit warm material
  // IS the glow — its opacity follows sun elevation in updateTimeOfDay
  // (0 by day, full at night), so day mode is completely untouched.
  const windowMat = new THREE.MeshBasicMaterial({
    color: 0xffd9a0, // warm incandescent
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const windows = new THREE.Mesh(geoms.windows, windowMat);
  windows.renderOrder = 1;
  windows.visible = false; // zero cost by day
  const dayWindowMat = new THREE.MeshBasicMaterial({
    color: 0x435b62,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dayWindows = new THREE.Mesh(geoms.dayWindows, dayWindowMat);
  dayWindows.renderOrder = 0;
  scene.add(dayWindows, windows);

  // Shrubs: ONE merged vertex-colored mesh (muted deep greens) — one draw call.
  const shrubMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const shrubs = new THREE.Mesh(geoms.shrubs, shrubMat);
  shrubs.receiveShadow = true;
  scene.add(shrubs);

  // Parked cars: ONE merged vertex-colored mesh (cars.ts bakes deterministic
  // stalls into every parking lot) — one draw call, real shadows by day.
  const parkedCarMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0.12 });
  const parkedCars = new THREE.Mesh(geoms.parkedCars, parkedCarMat);
  parkedCars.castShadow = true;
  parkedCars.receiveShadow = true;
  scene.add(parkedCars);

  // Fake-AO contact-shadow blobs (geometry.ts contract — wrapped defensively):
  // a soft dark skirt around every building footprint for stronger grounding.
  if (geoms.contactShadows) {
    const contactShadowMat = new THREE.MeshBasicMaterial({
      color: 0x1a1410,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    const contactShadows = new THREE.Mesh(geoms.contactShadows, contactShadowMat);
    contactShadows.renderOrder = 1; // over the flat fills, under the pulse ring
    scene.add(contactShadows);
  }

  // -- driving cars (animated campus traffic) --------------------------------------
  // A handful of low-poly cars circulating on the named campus loop roads.
  // ONE InstancedMesh (merged body+cabin, per-instance color) + ONE
  // InstancedMesh of warm headlight quads that fade in with the same
  // sun-elevation curve as the lamp heads. Matrices update every frame in the
  // render loop; while any car is moving the frame is marked dirty (same
  // pattern as the selection pulse ring). Cars ride the right lane, ping-pong
  // at polyline ends, and pause briefly at random intervals (traffic feel).
  const DRIVE_ROAD_Y = 0.42; // just above the road ribbon tier (ROAD_Y.road = .4)
  const DRIVE_CAR_COUNT = 30; // ~4 per named loop road
  /** US-1 (Baltimore Avenue) — the big arterial along the east edge. It gets
   * its own dedicated fleet: denser, faster, and no stop-and-go pauses. */
  const HIGHWAY_ROAD_NAME = 'Baltimore Avenue';
  const HIGHWAY_CAR_COUNT = 18;
  /** Stylized upscaling so moving cars stay legible at browsing zooms — at
   * real scale a 4.4 m car is a handful of px from a few hundred meters up,
   * which read as "no cars" even though they were driving. */
  const DRIVE_CAR_SCALE = 1.8;
  /** Preferred circulation roads, in priority order. The data fragments named
   * roads into many short polylines; same-name fragments whose endpoints meet
   * (within STITCH_EPS) are stitched into one long route. */
  const DRIVE_ROAD_NAMES = [
    'Campus Drive',
    'Regents Drive',
    'Stadium Drive',
    'Paint Branch Drive',
    'Union Lane',
    'Mowatt Lane',
    'Preinkert Drive',
    'Valley Drive',
  ];
  const DRIVE_MIN_ROUTE_LEN = 220; // meters — shorter fragments aren't drivable
  /** Warm headlight quads: opacity peak at full night (same curve as lamps). */
  const HEADLIGHT_MAX_OPACITY = 0.95;

  /** Deterministic 32-bit hash -> [0, 1). Same recipe as geometry.ts/cars.ts. */
  const driveHash01 = (id: string): number => {
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  };

  interface DriveRoute {
    name: string;
    pts: { x: number; z: number }[];
    /** Cumulative arc length, cum[0] = 0. */
    cum: number[];
    length: number;
  }

  interface DriveCar {
    route: DriveRoute;
    /** Arc-length position along the route. */
    s: number;
    dir: 1 | -1;
    speed: number; // m/s
    lane: number; // right-lane offset, meters
    pauseUntil: number; // perf-clock seconds
    nextPauseAt: number; // perf-clock seconds
  }

  /** Same-name road fragments whose endpoints sit within this (meters) are
   * considered contiguous and stitched into one chain. */
  const STITCH_EPS = 14;

  const driveRoutes: DriveRoute[] = [];
  let highwayRoute: DriveRoute | null = null;
  {
    type Pt = { x: number; z: number };
    const routeNames = [...DRIVE_ROAD_NAMES, HIGHWAY_ROAD_NAME];
    const fragsByName = new Map<string, Pt[][]>();
    for (const road of data.roads) {
      if (road.kind !== 'road' || !road.name) continue;
      if (!routeNames.includes(road.name)) continue;
      if (!road.line || road.line.length < 2) continue;
      const pts: Pt[] = [];
      for (const [lng, lat] of road.line) {
        const p = proj.toLocal(lng, lat);
        const last = pts[pts.length - 1];
        if (last && Math.hypot(last.x - p.x, last.z - p.z) < 0.2) continue;
        pts.push(p);
      }
      if (pts.length < 2) continue;
      const frags = fragsByName.get(road.name);
      if (frags) frags.push(pts);
      else fragsByName.set(road.name, [pts]);
    }

    const fragLen = (f: Pt[]): number => {
      let len = 0;
      for (let i = 1; i < f.length; i++) len += Math.hypot(f[i].x - f[i - 1].x, f[i].z - f[i - 1].z);
      return len;
    };
    const near = (a: Pt, b: Pt): boolean => Math.hypot(a.x - b.x, a.z - b.z) < STITCH_EPS;

    /** Greedily grows the longest fragment by attaching same-name fragments
     * at either end (reversed as needed) until nothing else connects. */
    const stitchRoute = (name: string): DriveRoute | null => {
      const frags = fragsByName.get(name);
      if (!frags || frags.length === 0) return null;
      const remaining = [...frags].sort((a, b) => fragLen(b) - fragLen(a));
      const chain = remaining.shift()!.slice();
      let grew = true;
      while (grew && remaining.length > 0) {
        grew = false;
        for (let i = 0; i < remaining.length; i++) {
          const f = remaining[i];
          const head = chain[0];
          const tail = chain[chain.length - 1];
          const fs = f[0];
          const fe = f[f.length - 1];
          if (near(tail, fs)) chain.push(...f.slice(1));
          else if (near(tail, fe)) chain.push(...f.slice(0, -1).reverse());
          else if (near(head, fe)) chain.unshift(...f.slice(0, -1));
          else if (near(head, fs)) chain.unshift(...f.slice(1).reverse());
          else continue;
          remaining.splice(i, 1);
          grew = true;
          break;
        }
      }
      const cum: number[] = [0];
      for (let i = 1; i < chain.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(chain[i].x - chain[i - 1].x, chain[i].z - chain[i - 1].z));
      }
      const length = cum[cum.length - 1];
      if (length < DRIVE_MIN_ROUTE_LEN) return null;
      return { name, pts: chain, cum, length };
    };

    for (const name of DRIVE_ROAD_NAMES) {
      const route = stitchRoute(name);
      if (route) driveRoutes.push(route);
    }
    highwayRoute = stitchRoute(HIGHWAY_ROAD_NAME);
    // One-time diagnostic: if a data bake ever renames/fragments the loop
    // roads the cars silently vanish — say so loudly instead.
    if (driveRoutes.length === 0 && !highwayRoute) {
      console.warn('[map3d] driving cars disabled: no named road matched DRIVE_ROAD_NAMES');
    } else {
      const all = [...driveRoutes, ...(highwayRoute ? [highwayRoute] : [])];
      console.info(
        `[map3d] driving routes: ${all.map((r) => `${r.name} (${Math.round(r.length)}m)`).join(', ')}`,
      );
    }
  }

  /** Muted real-car palette for the driving cars (UMD red included). */
  const DRIVE_CAR_COLORS = [
    0xe8e8e6, // white
    0xb9bcbf, // silver
    0x3a3d40, // charcoal
    0x17181a, // black
    0x2f4d7a, // muted blue
    0xe21833, // UMD red
    0x8e1f24, // dark red
    0x7d8185, // mid gray
  ];

  const driveCars: DriveCar[] = [];
  let carBodies: THREE.InstancedMesh | null = null;
  let carHeadlights: THREE.InstancedMesh | null = null;
  let headlightMat: THREE.MeshBasicMaterial | null = null;

  const campusCarCount = driveRoutes.length > 0 ? DRIVE_CAR_COUNT : 0;
  const highwayCarCount = highwayRoute ? HIGHWAY_CAR_COUNT : 0;
  const totalCarCount = campusCarCount + highwayCarCount;

  if (totalCarCount > 0) {
    carBodies = new THREE.InstancedMesh(
      buildDrivingCarGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.43, metalness: 0.14 }),
      totalCarCount,
    );
    carBodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < totalCarCount; i++) {
      const onHighway = i >= campusCarCount;
      const route = onHighway ? highwayRoute! : driveRoutes[i % driveRoutes.length];
      driveCars.push({
        route,
        s: driveHash01(`drive:${i}:s`) * route.length,
        dir: driveHash01(`drive:${i}:dir`) < 0.5 ? 1 : -1,
        // Campus streets cruise 7–9 m/s; US-1 traffic moves 12–17 m/s and
        // never does the stop-and-go pauses (nextPauseAt: Infinity).
        speed: onHighway
          ? 12 + driveHash01(`drive:${i}:spd`) * 5
          : 7 + driveHash01(`drive:${i}:spd`) * 2,
        lane: onHighway
          ? 2.4 + driveHash01(`drive:${i}:lane`) * 1.4 // wide divided arterial
          : 1.1 + driveHash01(`drive:${i}:lane`) * 0.5,
        pauseUntil: 0,
        nextPauseAt: onHighway ? Infinity : 5 + driveHash01(`drive:${i}:pause`) * 12,
      });
      // Hash the color pick — with count > route count, an `i % colors` cycle
      // would put identical-color twins on the same road (route also cycles).
      carBodies.setColorAt(
        i,
        new THREE.Color(
          DRIVE_CAR_COLORS[Math.floor(driveHash01(`drive:${i}:col`) * DRIVE_CAR_COLORS.length)],
        ),
      );
    }
    scene.add(carBodies);

    // Headlight glow: one small warm pool of light thrown on the pavement
    // just ahead of every car, sharing the car matrix times a fixed local
    // offset (flat quad — a vertical bumper quad foreshortens to ~1px from
    // the map's typical high-pitch view). Invisible by day (opacity follows
    // the lamp-glow curve in updateTimeOfDay).
    headlightMat = new THREE.MeshBasicMaterial({
      color: 0xffdca8, // warm halogen
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    carHeadlights = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.7, 2.6), headlightMat, totalCarCount);
    carHeadlights.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    carHeadlights.visible = false; // until the first dusk ramp
    carHeadlights.renderOrder = 2;
    scene.add(carHeadlights);
  }

  // Per-frame scratch objects (allocation-free updates).
  const drivePos = new THREE.Vector3();
  const driveQuat = new THREE.Quaternion();
  const driveScale = new THREE.Vector3(DRIVE_CAR_SCALE, DRIVE_CAR_SCALE, DRIVE_CAR_SCALE);
  const driveYAxis = new THREE.Vector3(0, 1, 0);
  const driveM = new THREE.Matrix4();
  const driveHlM = new THREE.Matrix4();
  // Pool lies flat (rotation.x = -90deg) just ahead of the nose, floating a
  // hair above the road ribbon so it never z-fights the pavement.
  const driveHlOffset = new THREE.Matrix4()
    .makeTranslation(0, 0.16, 3.0)
    .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));

  /** Advances every driving car and rewrites its instance matrix. Returns
   * true while any car is moving (caller marks the frame dirty). */
  const updateDrivingCars = (dt: number, nowSec: number): boolean => {
    if (!carBodies || driveCars.length === 0) return false;
    let anyMoved = false;
    for (let i = 0; i < driveCars.length; i++) {
      const car = driveCars[i];
      const { route } = car;
      // Traffic feel: brief random pauses, then back to cruising.
      if (nowSec >= car.nextPauseAt) {
        const tick = Math.floor(nowSec);
        car.pauseUntil = nowSec + 1 + driveHash01(`drive:${i}:pd:${tick}`) * 2;
        car.nextPauseAt = car.pauseUntil + 8 + driveHash01(`drive:${i}:pn:${tick}`) * 14;
      }
      if (nowSec >= car.pauseUntil) {
        car.s += car.speed * dt * car.dir;
        anyMoved = true;
        if (car.s >= route.length) {
          car.s = route.length - 0.01;
          car.dir = -1;
        } else if (car.s <= 0) {
          car.s = 0.01;
          car.dir = 1;
        }
      }
      // Sample position + segment tangent at arc length s (binary search).
      const { pts, cum } = route;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= car.s) lo = mid;
        else hi = mid;
      }
      const segLen = cum[lo + 1] - cum[lo] || 1;
      const t = THREE.MathUtils.clamp((car.s - cum[lo]) / segLen, 0, 1);
      const a = pts[lo];
      const b = pts[lo + 1];
      const tx = (b.x - a.x) / segLen;
      const tz = (b.z - a.z) / segLen;
      const fx = tx * car.dir; // travel direction (ping-pong flips it)
      const fz = tz * car.dir;
      // Right lane of the travel direction: right = (-fz, fx) in x-east/z-south.
      drivePos.set(a.x + (b.x - a.x) * t - fz * car.lane, DRIVE_ROAD_Y, a.z + (b.z - a.z) * t + fx * car.lane);
      driveQuat.setFromAxisAngle(driveYAxis, Math.atan2(fx, fz)); // car forward = +z
      driveM.compose(drivePos, driveQuat, driveScale);
      carBodies.setMatrixAt(i, driveM);
      if (carHeadlights) {
        driveHlM.multiplyMatrices(driveM, driveHlOffset);
        carHeadlights.setMatrixAt(i, driveHlM);
      }
    }
    carBodies.instanceMatrix.needsUpdate = true;
    if (carHeadlights) carHeadlights.instanceMatrix.needsUpdate = true;
    return anyMoved;
  };

  updateDrivingCars(0, 0); // place every car before the first render

  // -- selection pulse ring (UMD red) ------------------------------------------------
  const ringMat = new THREE.MeshBasicMaterial({
    color: PULSE_COLOR,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = PULSE_Y;
  ring.visible = false;
  ring.renderOrder = 10;
  scene.add(ring);

  // -- whole-building selection highlight (UMD red translucent shell) ---------
  // One-off extruded footprint mesh swapped on selection change. Possible
  // because we own the geometry now — mapbox fill-extrusion could never do
  // per-building 3D highlighting.
  const highlightMat = new THREE.MeshLambertMaterial({
    color: 0x0088ff, // macOS System Blue
    emissive: new THREE.Color(0x0088ff),
    emissiveIntensity: 0.2,
    transparent: true,
    // The translucent selection shell should never write a solid depth
    // silhouette over neighboring roof/facade details during a zoom flight.
    depthWrite: false,
    // Keep the selected shape legible without washing the researched facade
    // and roof colors in red; the status marker and pulse ring carry focus.
    opacity: 0.07,
    // Belt-and-braces on top of the geometric fix: buildingSolidGeometry now
    // outsets the shell 0.5m past the facade and 1m above the tallest part,
    // and this nudges the shell's depth toward the camera as a final guard
    // against z-fighting at any pitch/zoom.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  let highlightMesh: THREE.Mesh | null = null;

  const clearHighlight = (): void => {
    if (!highlightMesh) return;
    scene.remove(highlightMesh);
    highlightMesh.geometry.dispose();
    highlightMesh = null;
    needsRender = true;
  };

  const setHighlight = (t: { lng: number; lat: number; code?: string }): void => {
    // Match by UMD code first — ALL footprints carrying the code, since some
    // buildings are mapped as several OSM ways (e.g. AJC = main mass + the
    // angled prow) — then fall back to the nearest footprint centroid.
    let matches: CampusData['buildings'][number][] = [];
    if (t.code) {
      const code = t.code.toUpperCase();
      matches = data.buildings.filter((b) => b.umdCode?.toUpperCase() === code);
    }
    let match: CampusData['buildings'][number] | undefined;
    if (matches.length === 0) {
      const p = proj.toLocal(t.lng, t.lat);
      let best = Infinity;
      for (const b of data.buildings) {
        if (!b.footprint || b.footprint.length < 3) continue;
        let cx = 0;
        let cz = 0;
        for (const [lng, lat] of b.footprint) {
          const q = proj.toLocal(lng, lat);
          cx += q.x;
          cz += q.z;
        }
        cx /= b.footprint.length;
        cz /= b.footprint.length;
        const d = Math.hypot(cx - p.x, cz - p.z);
        if (d < best) {
          best = d;
          match = b;
        }
      }
      if (best > 80) match = undefined; // nothing plausibly at this point
      if (match) matches = [match];
    }
    clearHighlight();
    if (matches.length === 0) return;
    const parts = matches
      .map((m) => extrudeBuildingSolid(m, proj, geoms.buildingMaxHeights[m.id] ?? m.height ?? 12))
      .filter((g): g is NonNullable<typeof g> => Boolean(g));
    if (parts.length === 0) return;
    const geom = parts.length === 1 ? parts[0] : mergeAll(parts);
    if (!geom) return;
    highlightMesh = new THREE.Mesh(geom, highlightMat);
    highlightMesh.renderOrder = 2; // over contact shadows, under the pulse ring
    scene.add(highlightMesh);
    needsRender = true;
  };

  // -- parking lot selection highlight -------------------------------------------
  // Parking equivalent of the building shell above, driven by the curated
  // PARKING_HIGHLIGHT_TARGETS map (parkingData.js): garages reuse their real
  // building footprint (same red shell as buildings); surface lots get a flat
  // ~0.3m-tall red plate over their campus-data parking polygon(s), outset
  // 0.3m so it clears the lot edge paint. Shares highlightMat; separate mesh
  // state so building and parking highlights never fight over one slot.
  let parkingHighlightMesh: THREE.Mesh | null = null;

  const clearParkingHighlight = (): void => {
    if (!parkingHighlightMesh) return;
    scene.remove(parkingHighlightMesh);
    parkingHighlightMesh.geometry.dispose();
    parkingHighlightMesh = null;
    needsRender = true;
  };

  const setParkingHighlight = ({ name }: { name: string }): void => {
    clearParkingHighlight();
    const targets = PARKING_HIGHLIGHT_TARGETS as unknown as Record<
      string,
      { buildingId?: string; areaIndices?: number[]; connectors?: [number, number][][] }
    >;
    const target = targets[name];
    if (!target) return;
    let geom: THREE.BufferGeometry | null = null;
    if (target.buildingId) {
      const building = data.buildings.find((b) => b.id === target.buildingId);
      if (building) {
        geom = extrudeBuildingSolid(building, proj, geoms.buildingMaxHeights[building.id] ?? building.height ?? 12);
      }
    } else if (target.areaIndices && target.areaIndices.length > 0) {
      const parts: THREE.BufferGeometry[] = [];
      for (const idx of target.areaIndices) {
        const area = data.areas[idx];
        if (!area || area.kind !== 'parking' || area.polygon.length < 3) continue;
        const pts = ringToShapePoints(area.polygon, proj);
        if (pts.length < 3) continue;
        // Lift the plate above ROAD_Y (0.4): lots mapped as road-side lanes
        // (e.g. Lot 16's Fraternity Row inner crescent) have the road ribbon
        // drawn OVER the parking polygon — a ground-level plate is hidden.
        const plate = extrudeFootprint(outsetRing(pts, 0.3), 0.3);
        plate.translate(0, PARKING_PLATE_Y, 0);
        parts.push(plate);
      }
      // Hand-drawn connector rings that visually join fragmented polygons
      // (driveway/intersection cuts). +0.02m avoids coplanar z-fighting
      // with the main plates where they kiss.
      for (const ring of target.connectors ?? []) {
        const pts = ringToShapePoints(ring, proj);
        if (pts.length < 3) continue;
        const plate = extrudeFootprint(pts, 0.32);
        plate.translate(0, PARKING_PLATE_Y + 0.02, 0);
        parts.push(plate);
      }
      if (parts.length === 1) geom = parts[0];
      else if (parts.length > 1) geom = mergeAll(parts);
    }
    if (!geom) return;
    parkingHighlightMesh = new THREE.Mesh(geom, highlightMat);
    parkingHighlightMesh.renderOrder = 2; // over contact shadows, under the pulse ring
    scene.add(parkingHighlightMesh);
    needsRender = true;
  };

  // -- controls --------------------------------------------------------------------
  const controls = new MapControls(camera, container, {
    minDistance: MIN_DISTANCE,
    maxDistance: MAX_DISTANCE,
    minPhi: 0,
    maxPhi: MAX_PHI,
    panBound: PAN_BOUND,
  });
  const homeTarget = proj.toLocal(HOME_VIEW.lng, HOME_VIEW.lat);
  // The left browser covers part of the map on tablets and desktops. Start
  // with the campus center in the visible map area, without an arrival pan.
  const homeNdcX = 2 * THREE.MathUtils.clamp(opts.initialHomeScreenX ?? 0.5, 0.05, 0.95) - 1;
  const homeRight = homeNdcX * INITIAL_DISTANCE * Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    * container.clientWidth / Math.max(1, container.clientHeight);
  controls.setPose({
    x: homeTarget.x - Math.cos(INITIAL_THETA) * homeRight,
    z: homeTarget.z - Math.sin(INITIAL_THETA) * homeRight,
    distance: INITIAL_DISTANCE,
    phi: INITIAL_PHI,
    theta: INITIAL_THETA,
  });
  controls.applyToCamera();

  // -- palette + solar time-of-day ---------------------------------------------------
  const palette = new PaletteController({
    scene,
    fog,
    hemi,
    sun,
    renderer,
    buildingMaterial: buildingMat,
    surfaceMaterial: flatMat,
    foliageMaterial: foliageMat,
  });

  // Backward compat: callers that only pass darkMode get the equivalent
  // forced mode; CampusMap3D passes timeMode explicitly.
  let timeMode: SceneTimeMode =
    opts.timeMode ?? (opts.darkMode ? 'force-night' : 'force-day');

  /** When set, the sun (and every time-of-day easter egg) reads this instant
   * instead of the wall clock. Schedule mode points it at the selected
   * date/time so the environment matches what the user is planning for. */
  let solarOverride: Date | null = null;
  const solarNow = (): Date => solarOverride ?? new Date();

  let realSun = computeSunPosition(solarNow());
  let solarTimer = SOLAR_RECOMPUTE_SECONDS; // recompute on the first frame too
  /** Effective elevation the palette/light actually follow: the real sun in
   * auto mode, an eased synthetic value in the forced modes. */
  let effectiveElev =
    timeMode === 'auto'
      ? realSun.elevation
      : timeMode === 'force-day'
        ? FORCE_DAY_ELEV
        : FORCE_NIGHT_ELEV;
  /** Light azimuth is damped separately so direction changes (including the
   * day->moonlight handoff) sweep smoothly instead of snapping. */
  let lightAz = NaN;
  let lightElev = NaN;
  const sunOffset = new THREE.Vector3(1250, 2100, 950);
  let shadowHalfExtent = 1800;
  let lastShadowX = NaN;
  let lastShadowZ = NaN;
  let lastSunOffX = NaN;
  let lastSunOffY = NaN;
  let lastSunOffZ = NaN;
  let shadowDirtyFromMotion = false;

  // Keep the shadow-map pixels concentrated around the current view while
  // freezing the 2048x2048 shadow pass during active pan/zoom/fly gestures.
  const scratchShadowPose: CameraPose = { x: 0, z: 0, distance: 0, phi: 0, theta: 0 };
  const updateShadowCoverage = (moving: boolean): void => {
    const pose = controls.getPoseInto(scratchShadowPose);
    const desiredHalfExtent = Math.min(1800, Math.ceil(Math.max(
      320,
      pose.distance * (1.5 + 0.85 * Math.sin(pose.phi)),
    ) / 32) * 32);
    // Avoid full 2048x2048 shadow re-renders on tiny sub-texel solar drift.
    const sunChanged = !Number.isFinite(lastSunOffX) ||
      Math.abs(sunOffset.x - lastSunOffX) > 0.35 ||
      Math.abs(sunOffset.y - lastSunOffY) > 0.35 ||
      Math.abs(sunOffset.z - lastSunOffZ) > 0.35;
    const outOfSafeBounds = !Number.isFinite(lastShadowX) ||
      Math.max(Math.abs(pose.x - lastShadowX), Math.abs(pose.z - lastShadowZ)) > shadowHalfExtent * 0.38 ||
      desiredHalfExtent > shadowHalfExtent * 1.45;
    if (moving && !sunChanged && !outOfSafeBounds) {
      shadowDirtyFromMotion = true;
      return;
    }
    if (!moving && !sunChanged && !outOfSafeBounds) {
      if (!shadowDirtyFromMotion) return;
      if (
        Math.abs(desiredHalfExtent - shadowHalfExtent) <= shadowHalfExtent * 0.15 &&
        Math.hypot(pose.x - lastShadowX, pose.z - lastShadowZ) <= shadowHalfExtent * 0.12
      ) {
        shadowDirtyFromMotion = false;
        return;
      }
    }
    if (desiredHalfExtent !== shadowHalfExtent) {
      shadowHalfExtent = desiredHalfExtent;
      sun.shadow.camera.left = -desiredHalfExtent;
      sun.shadow.camera.right = desiredHalfExtent;
      sun.shadow.camera.top = desiredHalfExtent;
      sun.shadow.camera.bottom = -desiredHalfExtent;
      sun.shadow.camera.updateProjectionMatrix();
    }
    lastShadowX = pose.x;
    lastShadowZ = pose.z;
    lastSunOffX = sunOffset.x;
    lastSunOffY = sunOffset.y;
    lastSunOffZ = sunOffset.z;
    sun.target.position.set(pose.x, 0, pose.z);
    sun.position.copy(sun.target.position).add(sunOffset);
    shadowDirtyFromMotion = false;
    renderer.shadowMap.needsUpdate = true;
  };

  const sunTargets = (): { az: number; elev: number } => {
    if (timeMode === 'auto') return { az: 0, elev: realSun.elevation }; // az unused in auto
    return timeMode === 'force-day'
      ? { az: FORCE_DAY_AZ, elev: FORCE_DAY_ELEV }
      : { az: NIGHT_AZ, elev: FORCE_NIGHT_ELEV };
  };

  /** Advances the solar state. Returns true when a re-render is needed. */
  const updateTimeOfDay = (dt: number): boolean => {
    solarTimer += dt;
    if (timeMode === 'auto' && solarTimer >= SOLAR_RECOMPUTE_SECONDS) {
      solarTimer %= SOLAR_RECOMPUTE_SECONDS;
      realSun = computeSunPosition(solarNow());
    }

    // Ease the effective elevation toward its target. In auto mode the real
    // sun moves <= ~0.004 deg/s, so the same damp also absorbs 1s recompute
    // steps and any tab-sleep jumps — continuous, never snappy.
    const { elev: targetElev } = sunTargets();
    effectiveElev = THREE.MathUtils.damp(effectiveElev, targetElev, TRANSITION_LAMBDA, dt);

    // Light direction: real sun above the horizon follows the computed
    // azimuth (elevation clamped so shadows stay sane); forced day uses the
    // fixed warm angle; anything below the horizon is fixed moonlight.
    const aboveHorizon = effectiveElev > 0;
    let targetAz: number;
    let targetLightElev: number;
    if (aboveHorizon && timeMode !== 'force-night') {
      targetAz = timeMode === 'auto' ? realSun.azimuth : FORCE_DAY_AZ;
      targetLightElev = Math.max(MIN_LIGHT_ELEV, effectiveElev);
    } else if (aboveHorizon) {
      // force-night still easing down through the last daylight degrees
      targetAz = NIGHT_AZ;
      targetLightElev = Math.max(MIN_LIGHT_ELEV, effectiveElev);
    } else {
      targetAz = NIGHT_AZ;
      targetLightElev = NIGHT_LIGHT_ELEV;
    }

    let changed = false;
    if (!Number.isFinite(lightAz)) {
      lightAz = targetAz; // no sweep on load — start correct
      lightElev = targetLightElev;
      changed = true;
    } else {
      const dAz = ((((targetAz - lightAz) % 360) + 540) % 360) - 180;
      const nextAz = lightAz + dAz * (1 - Math.exp(-TRANSITION_LAMBDA * dt));
      const nextElev = THREE.MathUtils.damp(lightElev, targetLightElev, TRANSITION_LAMBDA, dt);
      if (Math.abs(nextAz - lightAz) > 0.0005 || Math.abs(nextElev - lightElev) > 0.0005) {
        lightAz = nextAz;
        lightElev = nextElev;
        changed = true;
      }
    }
    if (changed) {
      // Local frame: x = east, z = south (north = -z), azimuth clockwise
      // from north. The light follows the view target at a fixed distance.
      const azRad = THREE.MathUtils.degToRad(lightAz);
      const elRad = THREE.MathUtils.degToRad(lightElev);
      sunOffset.set(
        SUN_DISTANCE * Math.cos(elRad) * Math.sin(azRad),
        SUN_DISTANCE * Math.sin(elRad),
        -SUN_DISTANCE * Math.cos(elRad) * Math.cos(azRad),
      );
    }

    if (palette.setElevation(effectiveElev)) changed = true;

    // Lamp glow follows the same elevation as the palette: smoothstep from
    // fully off (day) to a warm dusk/night glow. Scalar-only, allocation-free;
    // the material is touched only when the change is visible.
    const glowT = THREE.MathUtils.clamp(
      (LAMP_GLOW_OFF_ELEV - effectiveElev) / (LAMP_GLOW_OFF_ELEV - LAMP_GLOW_FULL_ELEV),
      0,
      1,
    );
    const glow = glowT * glowT * (3 - 2 * glowT); // smoothstep
    const lampIntensity = glow * LAMP_GLOW_MAX;
    if (Math.abs(lampIntensity - lampHeadMat.emissiveIntensity) > LAMP_GLOW_EPS) {
      lampHeadMat.emissiveIntensity = lampIntensity;
      changed = true;
    }

    // Lamplight pools ride the same elevation curve as the heads — a scalar
    // opacity ramp plus a visibility gate so the mesh costs nothing by day.
    const poolOpacity = glow * LAMP_POOL_MAX_OPACITY;
    if (Math.abs(poolOpacity - lampPoolMat.opacity) > LAMP_GLOW_EPS) {
      lampPoolMat.opacity = poolOpacity;
      changed = true;
    }
    const poolsVisible = poolOpacity > LAMP_GLOW_EPS;
    if (lampPools.visible !== poolsVisible) {
      lampPools.visible = poolsVisible;
      changed = true;
    }

    // Car headlights ride the same dusk curve as the lamp heads — a scalar
    // opacity ramp plus a visibility gate so the quads cost nothing by day.
    if (headlightMat && carHeadlights) {
      const hlOpacity = glow * HEADLIGHT_MAX_OPACITY;
      if (Math.abs(hlOpacity - headlightMat.opacity) > LAMP_GLOW_EPS) {
        headlightMat.opacity = hlOpacity;
        changed = true;
      }
      const hlVisible = hlOpacity > LAMP_GLOW_EPS;
      if (carHeadlights.visible !== hlVisible) {
        carHeadlights.visible = hlVisible;
        changed = true;
      }
    }

    // Lit windows come on a touch earlier than the lamps and reach full warm
    // glow once twilight deepens — same smoothstep, same dirty-check pattern.
    const winT = THREE.MathUtils.clamp(
      (WINDOW_GLOW_OFF_ELEV - effectiveElev) / (WINDOW_GLOW_OFF_ELEV - WINDOW_GLOW_FULL_ELEV),
      0,
      1,
    );
    const winGlow = winT * winT * (3 - 2 * winT);
    const dayOpacity = 0.68 - 0.42 * winGlow;
    if (Math.abs(dayOpacity - dayWindowMat.opacity) > LAMP_GLOW_EPS) {
      dayWindowMat.opacity = dayOpacity;
      changed = true;
    }
    const winOpacity = winGlow * WINDOW_GLOW_MAX;
    if (Math.abs(winOpacity - windowMat.opacity) > LAMP_GLOW_EPS) {
      windowMat.opacity = winOpacity;
      changed = true;
    }
    const windowsVisible = winOpacity > LAMP_GLOW_EPS;
    if (windows.visible !== windowsVisible) {
      windows.visible = windowsVisible;
      changed = true;
    }
    return changed;
  };

  /**
   * Drives the bad-ballast lamps. Baseline is whatever the SHARED lamp
   * materials ended up at this frame (sun ramp, then any 2AM dimming), so a
   * flicker lamp is never brighter than its steady neighbours — it only ever
   * drops below them.
   *
   * Shape: mostly steady, with a short stutter burst every 6–15s. Inside a
   * burst a fast square-ish wave drops the lamp to `depth`, which is what a
   * failing fixture actually looks like — not a sine wave.
   */
  let flickerSettledOff = false;
  const updateLampFlicker = (nowSec: number, stillness: number): boolean => {
    if (flickerLamps.length === 0) return false;
    const baseIntensity = lampHeadMat.emissiveIntensity;
    const basePool = lampPoolMat.opacity;
    const lit = baseIntensity > LAMP_GLOW_EPS;
    if (!lit && flickerSettledOff) return false;
    let changed = false;
    let allOff = true;
    for (const f of flickerLamps) {
      // Late-set lamps fade their stutter in with the 2AM ramp, so the
      // campus gets visibly more decrepit in the small hours and is perfectly
      // steady by day. Always-on lamps ignore it.
      const amount = f.lateOnly ? stillness : 1;
      let factor = 1;
      if (lit && amount > 0.01) {
        const t = (nowSec / f.period + f.phase) % 1;
        if (t < FLICKER_BURST_FRACTION) {
          const bt = t / FLICKER_BURST_FRACTION; // 0..1 through the burst
          // Envelope so the burst fades in/out instead of starting mid-stutter.
          const env = Math.sin(bt * Math.PI);
          const wave = Math.sin(bt * f.rate * Math.PI * 2);
          if (wave < 0) factor = 1 - (1 - f.depth) * env * amount;
        }
      }
      const wantIntensity = baseIntensity * factor;
      // The ground pool is a ~13m disc — a lot of screen area up close — and
      // real spill light is diffuse anyway, so it only follows part of the
      // way down. Keeps the effect on the bulb, not the whole street.
      const wantPool = basePool * (1 - (1 - factor) * FLICKER_POOL_RESPONSE);
      if (Math.abs(f.headMat.emissiveIntensity - wantIntensity) > LAMP_GLOW_EPS) {
        f.headMat.emissiveIntensity = wantIntensity;
        changed = true;
      }
      if (Math.abs(f.poolMat.opacity - wantPool) > LAMP_GLOW_EPS) {
        f.poolMat.opacity = wantPool;
        changed = true;
      }
      // Match the shared pool's visibility gate so day frames cost nothing.
      const poolVisible = wantPool > LAMP_GLOW_EPS;
      if (f.pool.visible !== poolVisible) {
        f.pool.visible = poolVisible;
        changed = true;
      }
      if (wantIntensity > LAMP_GLOW_EPS || poolVisible) allOff = false;
      if (!f.headMat.color.equals(lampHeadMat.color)) f.headMat.color.copy(lampHeadMat.color);
    }
    flickerSettledOff = !lit && allOff;
    return changed;
  };

  updateTimeOfDay(0); // apply the initial palette + light before first render
  updateLampFlicker(0, 0);

  // -- sizing ---------------------------------------------------------------------------
  let needsRender = true;
  let viewportW = Math.max(1, container.clientWidth);
  let viewportH = Math.max(1, container.clientHeight);
  const viewProjMatrix = new THREE.Matrix4();
  const updateViewProj = (): void => {
    camera.updateMatrixWorld();
    viewProjMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  };
  const applySize = (): void => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    viewportW = w;
    viewportH = h;
    renderer.setPixelRatio(campusPixelRatio(w, h, window.devicePixelRatio));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    updateViewProj();
    needsRender = true;
  };
  const resizeObserver = new ResizeObserver(applySize);
  resizeObserver.observe(container);
  applySize();

  // -- easter eggs (hook region) ---------------------------------------------------
  // Self-contained module (scene/eastereggs.ts): Testudo statue + click
  // raycast, Lake Artemesia duck, Shuttle-UM bus, turtle mode, 2AM stillness.
  // Initialized after every dependency above exists; updated in the render
  // loop AFTER updateTimeOfDay; disposed with the scene.
  const sports = initSports(scene, camera, data, proj);
  const easterEggs = initEasterEggs({
    scene,
    camera,
    canvas,
    proj,
    data,
    carBodies,
    carHeadlights,
    headlightMat,
    driveCars,
    windowMat,
    lampHeadMat,
    lampPoolMat,
    initialTimeMode: timeMode,
    now: solarNow,
    markDirty: () => {
      needsRender = true;
    },
  });

  // Seasons: repaints foliage + lawns from the solar clock. Owns the tree and
  // area colour attributes outright (cherry blossom used to be an egg writing
  // the same buffer — two writers would have fought every frame).
  const seasons = createSeasons({
    treesGeometry: geoms.trees,
    areasGeometry: geoms.areas,
    groundMaterial: groundMat,
    snowPatchMesh: snowPatches,
    snowPatchMaterial: snowPatchMat,
    now: solarNow,
  });

  // -- render loop ------------------------------------------------------------------------
  let disposed = false;
  let rafId = 0;
  let lastTime = performance.now();
  const frameCallbacks = new Set<() => void>();
  const pulse = { active: false, startMs: 0 };

  let browseUntil = 0;
  const onBrowseScroll = (event: Event): void => {
    // Capture catches native scroll (including touch/keyboard momentum), which
    // does not bubble. Map wheel gestures remain entirely with camera controls.
    if (!(event.target instanceof Element) || container.contains(event.target)) return;
    browseUntil = performance.now() + 180;
  };
  document.addEventListener('scroll', onBrowseScroll, { capture: true, passive: true });
  document.addEventListener('wheel', onBrowseScroll, { capture: true, passive: true });

  let ambientAccum = 0;

  const renderFrame = (nowMs: number): void => {
    if (disposed || document.hidden) return;
    rafId = requestAnimationFrame(renderFrame);
    const preMoving = controls.isMoving();
    if (deferAmbientFrame(nowMs, browseUntil, preMoving, needsRender)) {
      lastTime = nowMs; // resume animations smoothly, without catching up elapsed motion
      return;
    }
    // Render camera motion at native display refresh (60/90/120 Hz); cap idle
    // ambient ticks at 30 Hz so cars/sports stay smooth without wasting GPU.
    if (!preMoving && !needsRender && nowMs - lastTime < campusFrameInterval(false) - 0.75) return;
    const dt = Math.min(0.05, Math.max(0, (nowMs - lastTime) / 1000));
    lastTime = nowMs;

    if (controls.update(dt)) {
      controls.applyToCamera();
      updateViewProj();
      needsRender = true;
    }
    const moving = controls.isMoving();
    ambientAccum += dt;
    if (!moving || ambientAccum >= 1 / 30) {
      const ambientDt = ambientAccum;
      ambientAccum = 0;
      if (updateTimeOfDay(ambientDt)) needsRender = true;
      // Driving cars: per-frame matrix updates; mark dirty while anything moves.
      if (updateDrivingCars(ambientDt, nowMs / 1000)) needsRender = true;
      // Easter eggs: runs after updateTimeOfDay so 2AM dimming post-multiplies
      // the freshly-written lamp/window values.
      if (easterEggs.update(ambientDt)) needsRender = true;
      if (sports.update(ambientDt)) needsRender = true;
      // Flicker last: it reads the FINAL shared-lamp values as its baseline, so
      // the bad ballasts dim with everything else at 2AM instead of blazing on.
      if (updateLampFlicker(nowMs / 1000, easterEggs.getStillness())) needsRender = true;
      if (seasons.update(ambientDt)) needsRender = true;
    }

    if (pulse.active) {
      const elapsed = nowMs - pulse.startMs;
      if (elapsed >= PULSE_PERIOD_MS) {
        pulse.active = false;
        ring.visible = false;
      } else {
        const phase = elapsed / PULSE_PERIOD_MS;
        const radius = Math.min(3 + phase * 20, PULSE_MAX_RADIUS);
        ring.scale.set(radius, radius, 1);
        ringMat.opacity = 0.55 * Math.pow(1 - phase, 1.3);
      }
      needsRender = true;
    }

    for (const cb of frameCallbacks) {
      try {
        cb();
      } catch (err) {
        console.error('[map3d] onFrame callback failed', err);
      }
    }

    if (needsRender) {
      updateShadowCoverage(moving);
      renderer.render(scene, camera);
      needsRender = false;
    } else if (shadowDirtyFromMotion && !moving) {
      updateShadowCoverage(false);
      if (renderer.shadowMap.needsUpdate) {
        renderer.render(scene, camera);
      }
    }
  };

  const onVisibilityChange = (): void => {
    cancelAnimationFrame(rafId);
    if (disposed || document.hidden) return;
    lastTime = performance.now();
    solarTimer = SOLAR_RECOMPUTE_SECONDS;
    needsRender = true;
    rafId = requestAnimationFrame(renderFrame);
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Keep a geographic point at the same screen position when the camera
  // changes distance. Shared by selection flights and the zoom buttons.
  const targetForScreenAnchor = (
    point: { x: number; z: number },
    distance: number,
    phi: number,
    theta: number,
    screenX: number,
    screenY: number,
  ): { x: number; z: number } => {
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const ndcY = 1 - 2 * THREE.MathUtils.clamp(screenY, 0.05, 0.95);
    const denominator = Math.max(0.05, Math.cos(phi) - ndcY * Math.sin(phi) * tanHalfFov);
    const forward = ndcY * distance * tanHalfFov / denominator;
    const depth = distance + forward * Math.sin(phi);
    const ndcX = 2 * THREE.MathUtils.clamp(screenX, 0.05, 0.95) - 1;
    const right = ndcX * depth * tanHalfFov * viewportW / viewportH;
    return {
      x: point.x - Math.sin(theta) * forward - Math.cos(theta) * right,
      z: point.z + Math.cos(theta) * forward - Math.sin(theta) * right,
    };
  };

  // -- handle -------------------------------------------------------------------------------
  const handle: CampusSceneHandleV2 = {
    setDarkMode(dark: boolean): void {
      // Backward-compatible shim over the time-mode API.
      timeMode = dark ? 'force-night' : 'force-day';
    },

    setTimeMode(mode: SceneTimeMode): void {
      timeMode = mode;
      if (mode === 'auto') {
        // Resync with the active solar clock right away; the damp eases any
        // difference.
        realSun = computeSunPosition(solarNow());
        solarTimer = 0;
      }
    },

    setSolarTime(date: Date | null): void {
      const next = date && Number.isFinite(date.getTime()) ? date : null;
      // Same instant to the minute? Nothing to do — schedule-mode pickers
      // fire on every keystroke and this runs on each one.
      const same =
        (next === null && solarOverride === null) ||
        (next !== null &&
          solarOverride !== null &&
          Math.floor(next.getTime() / 60000) === Math.floor(solarOverride.getTime() / 60000));
      if (same) return;
      solarOverride = next;
      // Recompute immediately rather than waiting out the recompute interval,
      // so the sky starts moving the moment the user changes the time.
      realSun = computeSunPosition(solarNow());
      solarTimer = 0;
      needsRender = true;
    },

    getSunElevation(): number {
      return realSun.elevation;
    },

    getPose(): { x: number; z: number; distance: number; phi: number; theta: number } {
      return controls.getPose();
    },

    getPoseInto(out: { x: number; z: number; distance: number; phi: number; theta: number }): void {
      controls.getPoseInto(out);
    },

    projectInto(lng: number, lat: number, out: { x: number; y: number; visible: boolean }): void {
      const localX = (lng - proj.centerLng) * proj.metersPerDegLng;
      const localZ = -(lat - proj.centerLat) * 111320;
      const inv = camera.matrixWorldInverse.elements;
      const vz = inv[2] * localX + inv[10] * localZ + inv[14];
      if (vz >= -0.1) {
        out.x = 0;
        out.y = 0;
        out.visible = false;
        return;
      }
      const vp = viewProjMatrix.elements;
      const clipX = vp[0] * localX + vp[8] * localZ + vp[12];
      const clipY = vp[1] * localX + vp[9] * localZ + vp[13];
      const clipZ = vp[2] * localX + vp[10] * localZ + vp[14];
      const clipW = vp[3] * localX + vp[11] * localZ + vp[15];
      if (clipW <= 0) {
        out.x = 0;
        out.y = 0;
        out.visible = false;
        return;
      }
      const invW = 1 / clipW;
      const ndcX = clipX * invW;
      const ndcY = clipY * invW;
      const ndcZ = clipZ * invW;
      const w = viewportW;
      const h = viewportH;
      const x = ((ndcX + 1) * 0.5) * w;
      const y = ((1 - ndcY) * 0.5) * h;
      out.x = x;
      out.y = y;
      out.visible =
        ndcZ > -1 &&
        ndcZ < 1 &&
        x >= -VISIBILITY_MARGIN &&
        x <= w + VISIBILITY_MARGIN &&
        y >= -VISIBILITY_MARGIN &&
        y <= h + VISIBILITY_MARGIN;
    },

    getPoseVersion(): number {
      return controls.getPoseVersion();
    },

    isMoving(): boolean {
      return controls.isMoving();
    },

    zoomBy(factor, anchor): void {
      if (!Number.isFinite(factor) || factor <= 0) return;
      if (!anchor) {
        controls.zoomBy(factor);
        return;
      }
      const goal = controls.getGoalPose();
      const distance = controls.zoomDistance(factor);
      const point = proj.toLocal(anchor.lng, anchor.lat);
      const centered = targetForScreenAnchor(
        point, distance, goal.phi, goal.theta, anchor.screenX, anchor.screenY,
      );
      controls.flyTo({ ...centered, distance }, 380);
    },

    flyTo(t): void {
      const pose: Partial<CameraPose> = {};
      const p = proj.toLocal(t.lng, t.lat);
      pose.x = p.x;
      pose.z = p.z;
      if (t.zoom != null) {
        pose.distance = THREE.MathUtils.clamp(
          2600 * Math.pow(2, 15 - t.zoom),
          MIN_DISTANCE,
          MAX_DISTANCE,
        );
      }
      if (t.pitch != null) {
        pose.phi = THREE.MathUtils.clamp(THREE.MathUtils.degToRad(90 - t.pitch), 0, MAX_PHI);
      }
      if (t.bearing != null) {
        pose.theta = THREE.MathUtils.degToRad(t.bearing);
      }
      if (t.screenX != null || t.screenY != null) {
        const current = controls.getPose();
        const distance = pose.distance ?? current.distance;
        const phi = pose.phi ?? current.phi;
        const theta = pose.theta ?? current.theta;
        const centered = targetForScreenAnchor(
          p, distance, phi, theta, t.screenX ?? 0.5, t.screenY ?? 0.5,
        );
        pose.x = centered.x;
        pose.z = centered.z;
      }
      controls.flyTo(pose);
    },

    project(lng: number, lat: number) {
      const out = { x: 0, y: 0, visible: false };
      handle.projectInto!(lng, lat, out);
      return out;
    },

    getBuildingCenter(code: string) {
      const center = buildingCenters.get(code);
      return center ? { lat: center.lat, lng: center.lng } : null;
    },

    pickPlace(clientX: number, clientY: number): { kind: 'building' | 'residence' | 'map-building'; id: string } | null {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height ||
          clientX < rect.left || clientX > rect.right ||
          clientY < rect.top || clientY > rect.bottom) return null;
      pickPointer.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((clientY - rect.top) / rect.height) * 2,
      );
      camera.updateMatrixWorld();
      pickingRaycaster.setFromCamera(pickPointer, camera);
      const hitMeshes: THREE.Mesh[] = [];
      for (const candidate of pickCandidates) {
        if (!pickingRaycaster.ray.intersectsBox(candidate.box)) continue;
        if (candidate.mesh === undefined) {
          const geometry = extrudeBuildingSolid(candidate.building, proj, candidate.maxHeight);
          if (geometry) {
            const mesh = new THREE.Mesh(geometry, pickMaterial);
            mesh.userData.pick = candidate.pick;
            candidate.mesh = mesh;
          } else {
            candidate.mesh = null;
          }
        }
        if (candidate.mesh) hitMeshes.push(candidate.mesh);
      }
      if (hitMeshes.length === 0) return null;
      const hit = pickingRaycaster.intersectObjects(hitMeshes, false)[0];
      return (hit?.object.userData.pick as PickTag | undefined) ?? null;
    },

    onFrame(cb: () => void): () => void {
      frameCallbacks.add(cb);
      return () => {
        frameCallbacks.delete(cb);
      };
    },

    setPulseRing(lng: number, lat: number): void {
      const p = proj.toLocal(lng, lat);
      ring.position.set(p.x, PULSE_Y, p.z);
      ring.visible = true;
      pulse.active = true;
      pulse.startMs = performance.now();
      needsRender = true;
    },

    clearPulseRing(): void {
      pulse.active = false;
      ring.visible = false;
      needsRender = true;
    },

    setHighlightBuilding(t: { lng: number; lat: number; code?: string }): void {
      setHighlight(t);
    },

    clearHighlightBuilding(): void {
      clearHighlight();
    },

    setHighlightParking(t: { name: string }): void {
      setParkingHighlight(t);
    },

    clearHighlightParking(): void {
      clearParkingHighlight();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('scroll', onBrowseScroll, true);
      document.removeEventListener('wheel', onBrowseScroll, true);
      resizeObserver.disconnect();
      controls.dispose();
      frameCallbacks.clear();
      sports.dispose();
      easterEggs.dispose(); // restores car geometry/count before disposal below
      seasons.dispose(); // hands the baked foliage/lawn colours back
      delete (window as unknown as Record<string, unknown>).__campusScene;
      delete (window as unknown as Record<string, unknown>).__campusEggs;
      // InstancedMesh instance buffers aren't covered by geometry/material
      // disposal in the traverse below.
      if (carBodies) carBodies.dispose();
      if (carHeadlights) carHeadlights.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const material = obj.material as THREE.Material | THREE.Material[];
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material.dispose();
        }
      });
      for (const candidate of pickCandidates) candidate.mesh?.geometry.dispose();
      pickMaterial.dispose();
      lampPoolTexture.dispose(); // canvas texture — not covered by material.dispose()
      groundTexture.dispose();
      waterNormalMap.dispose();
      surfaceTexture.dispose();
      buildingTexture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };

  // -- easter-egg handle wiring ---------------------------------------------------
  // Wrap (never edit) the time-mode setter so the eggs track the active mode
  // without touching the time-mode region; expose turtle mode + a dev handle.
  const baseSetTimeMode = handle.setTimeMode.bind(handle);
  handle.setTimeMode = (mode: SceneTimeMode): void => {
    baseSetTimeMode(mode);
    easterEggs.setTimeMode(mode);
  };
  handle.setTurtleMode = easterEggs.setTurtleMode;
  (window as unknown as Record<string, unknown>).__campusScene = handle;
  (window as unknown as Record<string, unknown>).__campusEggs = {
    debug: easterEggs.debug,
  };

  // Compile shaders before the first frame. With KHR_parallel_shader_compile
  // the driver works in the background instead of stalling that frame.
  try {
    await renderer.compileAsync(scene, camera);
  } catch {
    // The first render compiles synchronously, as before.
  }
  if (!document.hidden) rafId = requestAnimationFrame(renderFrame);
  return handle;
}
