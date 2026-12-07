// src/components/map3d/CampusMap3D.tsx
//
// Rooms — custom three.js 3D campus map (Phase 2 Mapbox replacement).
//
// Default export, no required props: reads useCampusStore directly and owns
// the full overlay layer on top of the scene core in ./scene (owned by the
// SceneCore agent — this file codes ONLY against the CampusSceneHandle
// contract, never three.js):
//   - scene lifecycle (StrictMode double-mount safe, warm loading shimmer,
//     styled error card)
//   - imperative HTML markers (status dots at far/medium zoom; small code-only
//     pills at close zoom when markers are sparse; dining emoji chips, parking
//     'P' chips) projected per frame via handle.onFrame + project()
//   - marker and modeled-building taps -> store.select(..., { source: 'map' });
//     empty canvas taps leave the current sheet alone
//   - selection sync via store subscribe: 3D pulse ring + camera focus for
//     marker, modeled-building, and panel selections; store flyTo requests
//     honored and cleared
//   - solar day/night wiring: store.darkModeAuto -> scene time mode ('auto'
//     follows the real sun; a manual toggle forces eased day/night), and the
//     scene's effective darkness (sun elevation < -1°) is pushed back into
//     the store via setDarkModeAuto so the whole UI theme follows the sun
//   - warm Tailwind controls: 2D/3D tilt, north reset, geolocate (pulsing
//     blue dot + one-time fly on first fix) and collapsible legend chip.
//     OSM attribution sits in the info sheet beside the other data credits.

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import { Compass, MapPinned, Minus, Plus, RotateCcw } from 'lucide-react';
import { APPLE_SPRING_QUICK } from '@/lib/motion';
import { useCampusStore, type CampusStore } from '@/lib/store';
import { getStatusColors } from '@/lib/theme';
import { playSelectionHaptic } from '@/lib/haptics.js';
import { RESIDENCE_HALLS } from '@/lib/residenceHalls';
import { getMapBuilding, getMapBuildingByCode } from '@/lib/mapPlaces';
import type { BuildingEntry, DiningHall, ParkingLot, Status } from '@/types/campus';
import { HOME_VIEW, HOME_VIEW_2D } from './scene/home-view';
import type { CampusSceneHandleV2, SceneTimeMode } from './scene/scene';
import MapLegendChip3D from './MapLegendChip3D';
import {
  LANDSCAPE_SIDE_QUERY,
  SIDE_PANEL_QUERY,
  mobileSelectionScreenY,
  sidePanelScreenX,
} from '@/components/shell/layout';
import { useMediaQuery } from '@/components/shell/useMediaQuery';

export { default as MapLegendChip3D } from './MapLegendChip3D';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// The scene's flyTo pitch is elevation above the horizon (phi = 90 - pitch):
// 90 = straight top-down, lower = more tilted.
const BASE_URL = import.meta.env.BASE_URL || '/';

type MarkerKind = 'building' | 'dining' | 'parking';

interface MarkerRecord {
  key: string;
  kind: MarkerKind;
  id: string;
  lat: number;
  lng: number;
  el: HTMLDivElement;
  /** Elements whose color follows the live status (dot / chip). */
  statusEls: HTMLElement[];
  labelEl: HTMLDivElement | null;
  labelHalfWidth: number;
  labelHidden: boolean;
  hidden: boolean;
  lastX?: number;
  lastY?: number;
  lastStatus?: Status;
  lastColor?: string;
  lastSelected?: boolean;
  /** Screen-space separation for venues that share one mapped coordinate. */
  offsetX?: number;
}

// ---------------------------------------------------------------------------
// Injected marker / overlay CSS (self-contained; index.css is shared and
// must not be edited, so the marker chrome lives in one <style> tag).
// ---------------------------------------------------------------------------

const STYLE_ID = 'campus-map3d-overlay-styles';

const OVERLAY_CSS = `
.m3d-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 10; contain: layout style; touch-action: none; }
.m3d-marker { position: absolute; left: -20px; top: -20px; width: 40px; height: 40px;
  display: flex; align-items: center; justify-content: center; pointer-events: auto;
  cursor: pointer; contain: layout style; border-radius: 9999px; outline: none; touch-action: none; }
.m3d-marker:focus-visible { outline: 2px solid #0088FF; outline-offset: 1px; z-index: 20; }
.m3d-marker.m3d-selected { z-index: 30; }
.m3d-marker::after { content: attr(data-name); position: absolute; bottom: calc(100% + 6px);
  left: 50%; transform: translate(-50%, 4px) scale(0.96); z-index: 2; width: max-content;
  max-width: min(220px, calc(100vw - 24px));
  padding: 5px 10px; border-radius: 9999px;
  background: linear-gradient(160deg, rgba(255, 255, 255, 0.94) 0%, rgba(246, 247, 250, 0.88) 100%);
  backdrop-filter: blur(20px) saturate(185%); -webkit-backdrop-filter: blur(20px) saturate(185%);
  border: 0.5px solid rgba(255, 255, 255, 0.94);
  color: #212121;
  box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.96), 0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 8px 24px -4px rgba(0, 0, 0, 0.18), 0 2px 6px rgba(0, 0, 0, 0.08);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
  font-optical-sizing: auto;
  font-size: 11px; font-weight: 600; line-height: 1.25; text-align: center;
  white-space: normal; overflow-wrap: anywhere; opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity 140ms ease, transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), visibility 0s linear 140ms; }
.m3d-layer.m3d-dark .m3d-marker::after {
  background: linear-gradient(160deg, rgba(44, 44, 48, 0.92) 0%, rgba(28, 28, 32, 0.88) 100%);
  border-color: rgba(255, 255, 255, 0.22); color: #f2f2f4;
  box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.24), 0 0 0 0.5px rgba(0, 0, 0, 0.55), 0 10px 28px -4px rgba(0, 0, 0, 0.56), 0 2px 6px rgba(0, 0, 0, 0.30); }
.m3d-marker:focus-visible::after,
.m3d-marker.m3d-selected::after { opacity: 1; visibility: visible; transform: translate(-50%, 0) scale(1);
  transition: opacity 150ms ease, transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), visibility 0s; }
.m3d-dot { width: 12px; height: 12px; border-radius: 9999px; border: 2px solid #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.24);
  transition: transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 180ms ease, box-shadow 200ms ease; }
.m3d-layer.m3d-dark .m3d-dot { border-color: rgba(255, 255, 255, 0.92); }
.m3d-marker[data-status="unavailable"]:not(.m3d-selected):not(:focus-visible) .m3d-dot,
.m3d-marker[data-status="unknown"]:not(.m3d-selected):not(:focus-visible) .m3d-dot {
  transform: scale(0.76); opacity: 0.56; }
.m3d-marker[data-status="available"] .m3d-dot {
  box-shadow: 0 2px 8px rgba(52, 199, 89, 0.45); }
.m3d-marker:focus-visible .m3d-dot { transform: scale(1.22); opacity: 1; }
.m3d-marker:active .m3d-dot, .m3d-marker:active .m3d-chip { transform: scale(0.95); transition-duration: 120ms; }
.m3d-label { position: absolute; top: calc(50% + 9px); left: 50%; transform: translateX(-50%);
  white-space: nowrap; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
  font-optical-sizing: auto; font-size: 10px; font-weight: 600; line-height: 1.2;
  padding: 2.5px 7px; border-radius: 9999px; background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(14px) saturate(180%); -webkit-backdrop-filter: blur(14px) saturate(180%);
  color: #212121; border: 0.5px solid rgba(255, 255, 255, 0.88);
  box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.9), 0 0 0 0.5px rgba(0, 0, 0, 0.08), 0 2px 6px rgba(0, 0, 0, 0.16); display: none; }
.m3d-layer.m3d-dark .m3d-label { background: rgba(34, 34, 38, 0.90); color: #ededed;
  border-color: rgba(255, 255, 255, 0.18);
  box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.16), 0 0 0 0.5px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.36); }
.m3d-marker.m3d-selected .m3d-label { display: block; }
.m3d-chip { display: flex; align-items: center; justify-content: center;
  border-radius: 9999px; background: rgba(255, 255, 255, 0.92);
  border: 2px solid #8e8e93; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.24);
  transition: transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 200ms ease; }
.m3d-layer.m3d-dark .m3d-chip { background: #2c2c2e; }
.m3d-marker:focus-visible .m3d-chip { transform: scale(1.14); }
.m3d-chip img { width: 14px; height: 14px; display: block; }
.m3d-chip.m3d-dining { width: 24px; height: 24px; }
.m3d-chip.m3d-parking { width: 20px; height: 20px; background: #2c2c2e; color: #fff;
  font-size: 11px; font-weight: 700; line-height: 1; }
.m3d-layer.m3d-dark .m3d-chip.m3d-parking { background: rgba(38, 38, 42, 0.94); }
.m3d-marker.m3d-selected .m3d-dot, .m3d-marker.m3d-selected .m3d-chip {
  box-shadow: 0 0 0 2px #0088FF, 0 2px 8px rgba(0, 136, 255, 0.34); }
@media (hover: hover) and (pointer: fine) {
  .m3d-marker:hover { z-index: 20; }
  .m3d-marker:hover::after { opacity: 1; visibility: visible; transform: translate(-50%, -1px) scale(1);
    transition: opacity 150ms ease, transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), visibility 0s; }
  .m3d-layer .m3d-marker:hover .m3d-dot { transform: scale(1.22); opacity: 1; }
  .m3d-layer .m3d-marker:hover .m3d-chip { transform: scale(1.14); }
}
.m3d-user { position: absolute; left: 0; top: 0; pointer-events: none; will-change: transform; }
.m3d-user-dot { width: 14px; height: 14px; border-radius: 9999px; background: #0088FF;
  border: 2.5px solid #fff; box-shadow: 0 2px 6px rgba(0, 136, 255, 0.45);
  transform: translate(-50%, -50%); }
.m3d-user-pulse { position: absolute; left: 0; top: 0; width: 14px; height: 14px;
  border-radius: 9999px; background: rgba(0, 136, 255, 0.32);
  transform: translate(-50%, -50%); animation: m3d-user-ping 1.8s ease-out infinite; }
@keyframes m3d-user-ping {
  0% { transform: translate(-50%, -50%) scale(1); opacity: 0.7; }
  100% { transform: translate(-50%, -50%) scale(3.2); opacity: 0; }
}
.m3d-shimmer { position: absolute; inset: 0; overflow: hidden; background: #eef1ee; }
.m3d-shimmer.m3d-shimmer-dark { background: #141416; }
.m3d-shimmer::after { content: ''; position: absolute; top: -20%; bottom: -20%; left: -30%;
  width: 45%; background: rgba(255, 255, 255, 0.55); filter: blur(48px);
  animation: m3d-sheen 2.2s ease-in-out infinite; }
.m3d-shimmer.m3d-shimmer-dark::after { background: rgba(255, 255, 255, 0.06); }
@keyframes m3d-sheen {
  0% { transform: translateX(0); }
  100% { transform: translateX(320%); }
}
@media (prefers-reduced-motion: reduce) {
  .m3d-marker::after, .m3d-dot, .m3d-chip { transition: none !important; }
  .m3d-user-pulse, .m3d-shimmer::after { animation: none !important; }
}
`;

function ensureOverlayStyles(): void {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  if (style.textContent !== OVERLAY_CSS) style.textContent = OVERLAY_CSS;
}

// ---------------------------------------------------------------------------
// Selection target resolution (self-contained; originally ported from the
// retired Mapbox map's style helpers).
// ---------------------------------------------------------------------------

function validCoord(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng);
}

function findRoomSelectionBuilding(
  buildings: BuildingEntry[],
  id: string,
): BuildingEntry | undefined {
  const slash = id.indexOf('/');
  if (slash > 0) {
    const code = id.slice(0, slash);
    const byCode = buildings.find((b) => b.id === code || b.code === code);
    if (byCode) return byCode;
  }
  return buildings.find((b) => (b.rooms ?? []).some((r) => String(r.id) === id));
}

interface ResolvedTarget {
  lat: number;
  lng: number;
  isRoom: boolean;
  compactPlace: boolean;
  residenceId?: string;
  mapBuildingId?: string;
  diningId?: string;
  /** UMD building code when the selection is a building/room — used for the
   * 3D whole-building highlight. */
  code?: string;
  /** PARKING_RULES lot name when the selection is a parking lot — used for
   * the 3D parking highlight (garage shell / surface-lot plate). */
  parkingName?: string;
}

type BuildingCenterLookup = (code: string) => { lat: number; lng: number } | null;

function resolveSelectionTarget(s: CampusStore, centerFor?: BuildingCenterLookup): ResolvedTarget | null {
  const sel = s.selected;
  if (!sel) return null;
  let lat = NaN;
  let lng = NaN;
  let code: string | undefined;
  let parkingName: string | undefined;
  let residenceId: string | undefined;
  let mapBuildingId: string | undefined;
  let diningId: string | undefined;
  const isRoom = sel.kind === 'room';

  if (sel.kind === 'building' || sel.kind === 'room') {
    const building =
      sel.kind === 'building'
        ? s.buildings.find((b) => b.id === sel.id)
        : findRoomSelectionBuilding(s.buildings, sel.id);
    if (building) {
      const mapped = centerFor?.(building.code);
      lat = mapped?.lat ?? building.lat;
      lng = mapped?.lng ?? building.lng;
      code = building.code;
    }
  } else if (sel.kind === 'dining') {
    const hall = s.dining.find((d) => d.id === sel.id);
    if (hall) {
      lat = hall.lat;
      lng = hall.lng;
      diningId = hall.id;
    }
  } else if (sel.kind === 'parking') {
    const lot = s.parking.find((p) => p.id === sel.id);
    if (lot) {
      lat = lot.lat;
      lng = lot.lng;
      parkingName = lot.name;
    }
  } else if (sel.kind === 'residence') {
    const hall = RESIDENCE_HALLS.find((place) => place.id === sel.id);
    if (hall) {
      lat = hall.lat;
      lng = hall.lng;
      residenceId = hall.id;
    }
  } else if (sel.kind === 'map-building') {
    const place = getMapBuilding(sel.id);
    if (place) {
      lat = place.lat;
      lng = place.lng;
      code = place.code;
      mapBuildingId = place.id;
    }
  }

  if (!validCoord(lat, lng)) return null;
  return { lat, lng, isRoom, compactPlace: true,
    code, parkingName, residenceId, mapBuildingId, diningId };
}

function hasSidePanel(): boolean {
  return window.matchMedia(SIDE_PANEL_QUERY).matches;
}

function selectionScreenAnchor(target?: ResolvedTarget | null) {
  if (hasSidePanel()) {
    const hidden = useCampusStore.getState().browsePanelHidden;
    const landscape = window.matchMedia(LANDSCAPE_SIDE_QUERY).matches;
    return {
      screenX: sidePanelScreenX(window.innerWidth, landscape, hidden),
      // Slightly below 0.5 so 3D building roofs/facades sit vertically centered.
      screenY: 0.53,
    };
  }
  const mobileY = mobileSelectionScreenY(
    window.innerHeight,
    Boolean(target?.compactPlace),
    target?.mapBuildingId ? 'map' : target?.residenceId ? 'residence' : null,
  );
  return {
    screenX: 0.5,
    screenY: mobileY,
  };
}

function homeScreenAnchor() {
  if (!hasSidePanel()) return { screenX: 0.5, screenY: 0.5 };
  const hidden = useCampusStore.getState().browsePanelHidden;
  const landscape = window.matchMedia(LANDSCAPE_SIDE_QUERY).matches;
  return {
    screenX: sidePanelScreenX(window.innerWidth, landscape, hidden),
    screenY: 0.5,
  };
}

const CODE_BEARING: Record<string, number> = {
  // South-facing main entrances / plazas
  IRB: 15, // South plaza lobby + SW curved glass prow
  CSI: 0, KEB: 0, CHE: 0, EGR: 0, PHY: 0, ATL: 0, ESJ: 0, BRB: 0, ANS: 0, CCC: 0, ASY: 0, SPH: 0,
  BPS: 0, HJP: 0, JMZ: 0, LEF: 0, SKN: 0, SYM: 0, TLF: 0,
  // North-facing porticos / approaches
  KEY: 180, MMH: 180, TYD: 180, WDS: 180, MTH: 180, ARC: 178,
  TMH: 165, // NNW curtain-wall facade facing Chapel Lawn
  // East-facing facades (slight 5° oblique reveal unless diagonal)
  MCK: -85, AJC: -85, EDU: -85, ARM: -85, SHM: -85, SQH: -85, TWS: -85,
  PAC: -82, // Grand Pavilion plaza sightline
  KNI: -45, // SE L-shaped courtyard Great Hall glazing
  // West-facing facades
  HBK: 85, AVW: 85, CHM: 85, MCB: 85, PLS: 85, VMH: 85, JMP: 90,
};

const RESIDENCE_BEARING: Record<string, number> = {
  'way/23543512': -85, // Anne Arundel's east portico
  'way/23891414': 180, // Queen Anne's north portico and gable
  'way/23585307': 85,  // Dorchester's west entrance gable
  'way/23891435': 180, // Somerset's north portico
  'way/23579434': 180, // Caroline's courtyard entrance
  'way/23546215': 85,  // Worcester's mapped west stair entrance
  'way/120379719': 29,  // Oakland courtyard tower & entry canopy
  'way/238683607': 0,   // Prince Frederick south lobby bay
  'way/964453319': 0,   // Pyon-Chen south glazed entry
  'way/964453320': 180, // Johnson-Whittle north glazed entry
  'way/23543912': 90,   // La Plata west limestone portal
  'way/23543927': -90,  // Cumberland east portico
  'way/23545038': -150, // Denton NNE courtyard entrance
  'way/23502736': 119,  // Elkton WNW courtyard entrance
  'way/23502767': 180,  // Ellicott north courtyard portal
  'way/23502732': -90,  // Hagerstown east courtyard portal
  'way/23543940': 0,    // Cambridge south portico
  'way/23543957': 90,   // Centreville west portico
  'way/23543980': 0,    // Chestertown south doorway surround
  'way/23543989': 0,    // Bel Air south doorway surround
  'way/23545068': -61,  // Easton ESE courtyard entrance
};

const MAP_BUILDING_BEARING: Record<string, number> = {
  'way/24306090': -60,  // Morrill's east tower, clear of its front tree
  'way/23546179': 180,  // Chincoteague's north portico
  'way/23891545': 0,    // Lee's south portico
  'way/23989098': -65,  // Turner's east visitor entrance
  'way/23887405': -85,  // Geology's Regents Drive portico
  'way/23970685': 180,  // Mitchell's north portico
  'way/23543883': 0,    // Nyumburu's south arcade
  'way/23585331': 0,    // Health Center's south gable
  'way/980371045': -28, // whole SECU bowl and field
  'way/23988920': -125, // Rossborough's surviving east front, clear of tree
  'way/1499355407': -125,
  'way/23543832': 0,    // Stamp Student Union south mall portico
  'way/23579314': -90,  // Memorial Chapel east portico & tower
  'way/23502754': 180,  // Jones-Hill House (Cole) glazed north facade
  'way/23545077': 0,    // Eppley Recreation Center south curtain wall
  'way/23988568': 98,   // Ritchie Coliseum Baltimore Ave pediment
  'way/23544752': 90,   // Miller Admin west colonnade down McKeldin Mall
  'way/23972895': 31,   // Riggs Alumni Center SW 5-arch rotunda
  'way/571025620': 26,  // The Hotel SSW podium/drop-off facade
  'way/981881553': 0,   // Yahentamitsi Dining Hall south curtain wall
  'way/23891590': 180,  // South Campus Dining Hall north plaza entrance
  'way/23579583': 0,    // The Diner south courtyard & oculus
};

const DINING_BEARING: Record<string, number> = {
  'yahentamitsi': 0,
  '251-north': -62,
  'south-campus': 180,
  'north-campus-market': 0,
};

/** Approach researched entrances from the side where their front facade reads best. */
function selectionBearing(
  code: string | null | undefined,
  residenceId?: string,
  mapBuildingId?: string,
  diningId?: string,
): { bearing: number } | Record<string, never> {
  if (code && CODE_BEARING[code] != null) return { bearing: CODE_BEARING[code] };
  if (residenceId && RESIDENCE_BEARING[residenceId] != null) return { bearing: RESIDENCE_BEARING[residenceId] };
  if (mapBuildingId && MAP_BUILDING_BEARING[mapBuildingId] != null) return { bearing: MAP_BUILDING_BEARING[mapBuildingId] };
  if (mapBuildingId && RESIDENCE_BEARING[mapBuildingId] != null) return { bearing: RESIDENCE_BEARING[mapBuildingId] };
  if (diningId && DINING_BEARING[diningId] != null) return { bearing: DINING_BEARING[diningId] };
  return {};
}

function baseSelectionZoom(target: ResolvedTarget): number {
  if (target.code === 'HBK') return 18.8;
  if (target.isRoom) return 18.2;
  if (target.code === 'EGR' || target.code === 'CHM' || target.code === 'ANS' || target.code === 'PAC') return 17.5;
  if (target.code === 'SPH') return 17.7;
  if (target.code === 'ATL' || target.code === 'VMH') return 17.8;
  if (target.code === 'ARC') return 18.2;
  if (target.code === 'EDU' || target.code === 'KEY' || target.code === 'JMZ'
    || target.code === 'LEF' || target.code === 'MMH' || target.code === 'SHM'
    || target.code === 'SKN' || target.code === 'SYM' || target.code === 'TLF'
    || target.code === 'WDS') return 18.55;
  if (target.mapBuildingId === 'way/24306090') return 19.4;
  if (target.mapBuildingId === 'way/23546179') return 18.85;
  if (target.mapBuildingId === 'way/23891545') return 18.95;
  if (target.mapBuildingId === 'way/23989098') return 19.05;
  if (target.mapBuildingId === 'way/23887405' || target.mapBuildingId === 'way/23970685'
    || target.mapBuildingId === 'way/23543883' || target.mapBuildingId === 'way/23585331') return 18.85;
  if (target.mapBuildingId === 'way/980371045') return 16.9;
  if (target.mapBuildingId === 'way/23988920' || target.mapBuildingId === 'way/1499355407') return 19.8;
  if (target.mapBuildingId) return 18.45;
  // These small historic halls lose their entrance details at the broad
  // building-selection distance. Large modern residences keep the wider view.
  if (target.residenceId === 'way/23543512' || target.residenceId === 'way/23891414'
    || target.residenceId === 'way/23585307' || target.residenceId === 'way/23891435'
    || target.residenceId === 'way/23579434' || target.residenceId === 'way/23546215') return 18.55;
  return 18;
}

function selectionZoom(target: ResolvedTarget): number {
  const base = baseSelectionZoom(target);
  return hasSidePanel() ? base : Math.max(16.4, base - 0.35);
}

function matchesSelectedPoint(s: CampusStore, lat: number, lng: number): boolean {
  const selected = resolveSelectionTarget(s);
  return selected != null &&
    Math.abs(selected.lat - lat) < 0.000001 &&
    Math.abs(selected.lng - lng) < 0.000001;
}

// ---------------------------------------------------------------------------
// Marker construction (imperative DOM — no React re-renders per frame)
// ---------------------------------------------------------------------------

function onMarkerClick(kind: MarkerKind, id: string): void {
  playSelectionHaptic();
  useCampusStore.getState().select({ kind, id }, { source: 'map' });
}

function makeWrapper(kind: MarkerKind, id: string, name: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'm3d-marker';
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.setAttribute('aria-label', `Open ${name}`);
  el.dataset.name = name;
  el.style.display = 'none'; // hidden until the first frame positions it
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    onMarkerClick(kind, id);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onMarkerClick(kind, id);
    }
  });
  return el;
}

function makeLabel(text: string): HTMLDivElement {
  const label = document.createElement('div');
  label.className = 'm3d-label';
  label.textContent = text;
  return label;
}

function createBuildingMarker(b: BuildingEntry, colors: Record<Status, string>): MarkerRecord {
  const el = makeWrapper('building', b.id, b.name);
  el.dataset.status = b.status;
  const dot = document.createElement('div');
  dot.className = 'm3d-dot';
  const color = colors[b.status];
  dot.style.backgroundColor = color;
  el.appendChild(dot);
  // Code-only pill — availability counts live in the sidebar, never on the
  // map (the `CODE · n/m open` pills cluttered campus-zoom views).
  const label = makeLabel(b.code);
  el.appendChild(label);
  return {
    key: `building:${b.id}`,
    kind: 'building',
    id: b.id,
    lat: b.lat,
    lng: b.lng,
    el,
    statusEls: [dot],
    labelEl: label,
    labelHalfWidth: (b.code.length * 7 + 14) / 2,
    labelHidden: false,
    hidden: true,
    lastStatus: b.status,
    lastColor: color,
    lastSelected: false,
  };
}

function createDiningMarker(d: DiningHall, colors: Record<Status, string>): MarkerRecord {
  const el = makeWrapper('dining', d.id, d.name);
  el.dataset.status = d.status;
  const chip = document.createElement('div');
  chip.className = 'm3d-chip m3d-dining';
  const color = colors[d.status];
  chip.style.borderColor = color;
  const isRetail = (d.raw as { kind?: string } | undefined)?.kind === 'retail';
  const img = document.createElement('img');
  img.src = `${BASE_URL}map-icons/${isRetail ? 'market-shop-emoji.png' : 'dining-hall-emoji.png'}`;
  img.alt = '';
  img.draggable = false;
  // Graceful fallback: if the emoji art is missing, show a status dot instead.
  img.onerror = () => {
    img.remove();
    chip.classList.remove('m3d-chip', 'm3d-dining');
    chip.classList.add('m3d-dot');
    chip.style.backgroundColor = colors[d.status];
    chip.style.borderColor = '#fff';
  };
  chip.appendChild(img);
  el.appendChild(chip);
  return {
    key: `dining:${d.id}`,
    kind: 'dining',
    id: d.id,
    lat: d.lat,
    lng: d.lng,
    el,
    statusEls: [chip],
    labelEl: null,
    labelHalfWidth: 0,
    labelHidden: false,
    hidden: true,
    lastStatus: d.status,
    lastColor: color,
    lastSelected: false,
  };
}

function createParkingMarker(p: ParkingLot, colors: Record<Status, string>): MarkerRecord {
  const el = makeWrapper('parking', p.id, p.name);
  el.dataset.status = p.status;
  const chip = document.createElement('div');
  chip.className = 'm3d-chip m3d-parking';
  const color = colors[p.status];
  chip.style.borderColor = color;
  chip.textContent = 'P';
  el.appendChild(chip);
  return {
    key: `parking:${p.id}`,
    kind: 'parking',
    id: p.id,
    lat: p.lat,
    lng: p.lng,
    el,
    statusEls: [chip],
    labelEl: null,
    labelHalfWidth: 0,
    labelHidden: false,
    hidden: true,
    lastStatus: p.status,
    lastColor: color,
    lastSelected: false,
  };
}

/** Updates an existing marker in place (colors, label text, selection ring). */
function refreshMarker(
  rec: MarkerRecord,
  status: Status,
  labelText: string | null,
  selected: boolean,
  colors: Record<Status, string>,
): void {
  if (rec.lastStatus !== status) {
    rec.lastStatus = status;
    rec.el.dataset.status = status;
  }
  const color = colors[status];
  if (rec.lastColor !== color) {
    rec.lastColor = color;
    for (const el of rec.statusEls) {
      if (el.classList.contains('m3d-dot')) {
        el.style.backgroundColor = color;
      } else {
        el.style.borderColor = color;
      }
    }
  }
  if (rec.labelEl && labelText != null && rec.labelEl.textContent !== labelText) {
    rec.labelEl.textContent = labelText;
    rec.labelHalfWidth = (labelText.length * 7 + 14) / 2;
  }
  if (rec.lastSelected !== selected) {
    rec.lastSelected = selected;
    rec.el.classList.toggle('m3d-selected', selected);
  }
}

/** Diffs the desired marker set (derived from the store) against the cached
 * DOM markers, creating / updating / removing as needed. */
function rebuildMarkers(
  layer: HTMLDivElement,
  cache: Map<string, MarkerRecord>,
  s: CampusStore,
  centerFor?: BuildingCenterLookup,
): void {
  const colors = getStatusColors(s.darkMode);
  const overlays = s.activeOverlays;
  const wanted = new Set<string>();
  const sel = s.selected;
  const selectedBuildingId =
    sel?.kind === 'building'
      ? sel.id
      : sel?.kind === 'room'
        ? (findRoomSelectionBuilding(s.buildings, sel.id)?.id ?? null)
        : null;

  if (overlays.includes('classrooms') || overlays.includes('library')) {
    for (const b of s.buildings) {
      if (b.kind === 'classroom' && !overlays.includes('classrooms')) continue;
      if (b.kind === 'library' && !overlays.includes('library')) continue;
      if (!validCoord(b.lat, b.lng)) continue;
      const key = `building:${b.id}`;
      wanted.add(key);
      const labelText = b.code; // code-only pill; counts stay in the sidebar
      const mapped = centerFor?.(b.code);
      const existing = cache.get(key);
      if (existing) {
        existing.lat = mapped?.lat ?? b.lat;
        existing.lng = mapped?.lng ?? b.lng;
        refreshMarker(existing, b.status, labelText, selectedBuildingId === b.id, colors);
      } else {
        const rec = createBuildingMarker(b, colors);
        rec.lat = mapped?.lat ?? b.lat;
        rec.lng = mapped?.lng ?? b.lng;
        const selected = selectedBuildingId === b.id;
        rec.lastSelected = selected;
        if (selected) rec.el.classList.add('m3d-selected');
        cache.set(key, rec);
        layer.appendChild(rec.el);
      }
    }
  }

  for (const d of s.dining) {
    if (!overlays.includes('dining') && !(sel?.kind === 'dining' && sel.id === d.id)) continue;
    if (!validCoord(d.lat, d.lng)) continue;
    const key = `dining:${d.id}`;
    wanted.add(key);
    const existing = cache.get(key);
    if (existing) {
      existing.lat = d.lat;
      existing.lng = d.lng;
      refreshMarker(existing, d.status, null, sel?.kind === 'dining' && sel.id === d.id, colors);
    } else {
      const rec = createDiningMarker(d, colors);
      const selected = sel?.kind === 'dining' && sel.id === d.id;
      rec.lastSelected = selected;
      if (selected) rec.el.classList.add('m3d-selected');
      cache.set(key, rec);
      layer.appendChild(rec.el);
    }
  }

  for (const p of s.parking) {
    if (!overlays.includes('parking') && !(sel?.kind === 'parking' && sel.id === p.id)) continue;
    if (!validCoord(p.lat, p.lng)) continue;
    const key = `parking:${p.id}`;
    wanted.add(key);
    const existing = cache.get(key);
    if (existing) {
      existing.lat = p.lat;
      existing.lng = p.lng;
      refreshMarker(existing, p.status, null, sel?.kind === 'parking' && sel.id === p.id, colors);
    } else {
      const rec = createParkingMarker(p, colors);
      const selected = sel?.kind === 'parking' && sel.id === p.id;
      rec.lastSelected = selected;
      if (selected) rec.el.classList.add('m3d-selected');
      cache.set(key, rec);
      layer.appendChild(rec.el);
    }
  }

  for (const [key, rec] of cache) {
    if (!wanted.has(key)) {
      rec.el.remove();
      cache.delete(key);
    }
  }

  // South Campus Dining Hall and South Campus Market have exactly the same
  // published point. Separate every co-located marker by a full tap target
  // so the later DOM element cannot intercept taps on the earlier one.
  const coincident = new Map<string, MarkerRecord | MarkerRecord[]>();
  for (const rec of cache.values()) {
    rec.offsetX = 0;
    const point = `${rec.lat.toFixed(6)},${rec.lng.toFixed(6)}`;
    const prev = coincident.get(point);
    if (!prev) {
      coincident.set(point, rec);
    } else if (Array.isArray(prev)) {
      prev.push(rec);
    } else {
      coincident.set(point, [prev, rec]);
    }
  }
  for (const entry of coincident.values()) {
    if (!Array.isArray(entry)) continue;
    for (let index = 0; index < entry.length; index++) {
      entry[index].offsetX = (index - (entry.length - 1) / 2) * 44;
    }
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function CampusMap3D() {
  const mapRootRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<CampusSceneHandleV2 | null>(null);
  const markersRef = useRef<Map<string, MarkerRecord>>(new Map());
  const frameOffRef = useRef<(() => void) | null>(null);
  /** Last camera target (selection / flyTo / geolocate), used by the tilt and
   * north-reset controls since the scene contract exposes no camera getter. */
  const lastTargetRef = useRef<{ lat: number; lng: number }>({
    lat: HOME_VIEW.lat,
    lng: HOME_VIEW.lng,
  });
  const pitchRef = useRef(HOME_VIEW.pitch);
  /** Lets the scene-lifecycle effect (mounted once) call the latest goHome. */
  const goHomeRef = useRef<() => void>(() => {});

  const watchIdRef = useRef<number | null>(null);
  const firstFixRef = useRef(false);
  const userPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const userMarkerRef = useRef<HTMLDivElement | null>(null);

  const [sceneState, setSceneState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [is3D, setIs3D] = useState(true);
  const [geoActive, setGeoActive] = useState(false);
  const [mapMoving, setMapMoving] = useState(false);
  const [showCompass, setShowCompass] = useState(false);
  const mapMovingRef = useRef(false);
  const showCompassRef = useRef(false);
  const compassIconRef = useRef<HTMLSpanElement | null>(null);
  const compassDegRef = useRef(0);
  const setCompassIconRef = (el: HTMLSpanElement | null) => {
    compassIconRef.current = el;
    if (el) el.style.transform = `rotate(${compassDegRef.current}deg)`;
  };
  const homeXZRef = useRef<{ x: number; z: number } | null>(null);
  const hasSidePanelUI = useMediaQuery(SIDE_PANEL_QUERY);
  const darkMode = useCampusStore((s) => s.darkMode);
  const loadingStatus = useCampusStore((s) => s.loading.status);

  // -- geolocate -------------------------------------------------------------
  const stopGeolocate = () => {
    if (watchIdRef.current != null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
    userPosRef.current = null;
    firstFixRef.current = false;
    userMarkerRef.current?.remove();
    userMarkerRef.current = null;
    setGeoActive(false);
  };

  const ensureUserMarker = () => {
    if (userMarkerRef.current || !layerRef.current) return;
    const el = document.createElement('div');
    el.className = 'm3d-user';
    el.style.display = 'none';
    const pulse = document.createElement('div');
    pulse.className = 'm3d-user-pulse';
    const dot = document.createElement('div');
    dot.className = 'm3d-user-dot';
    el.appendChild(pulse);
    el.appendChild(dot);
    layerRef.current.appendChild(el);
    userMarkerRef.current = el;
  };

  const toggleGeolocate = () => {
    if (geoActive) {
      stopGeolocate();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    setGeoActive(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!validCoord(lat, lng)) return;
        userPosRef.current = { lat, lng };
        ensureUserMarker();
        if (!firstFixRef.current) {
          firstFixRef.current = true;
          lastTargetRef.current = { lat, lng };
          handleRef.current?.flyTo({ lat, lng, zoom: 16, pitch: pitchRef.current });
        }
      },
      () => stopGeolocate(),
      { enableHighAccuracy: true },
    );
  };

  // -- scene lifecycle + store subscriptions ---------------------------------
  useEffect(() => {
    const container = containerRef.current;
    const layer = layerRef.current;
    if (!container || !layer) return;
    const markerRecords = markersRef.current;

    ensureOverlayStyles();
    let disposed = false;
    let handle: CampusSceneHandleV2 | null = null;
    let detachBuildingTaps = () => {};
    /** Pushes the store's dark-mode policy into the scene: auto follows the
     * real solar cycle; a manual toggle forces day/night (eased, ~2.5s). */
    const syncTimeMode = () => {
      const s = useCampusStore.getState();
      const h = handleRef.current;
      if (!h) return;
      const mode: SceneTimeMode = s.darkModeAuto
        ? 'auto'
        : s.darkMode
          ? 'force-night'
          : 'force-day';
      h.setTimeMode(mode);
    };

    /** Schedule mode drives the environment: the sky, sun angle and every
     * time-of-day easter egg follow the date/time the user picked, so
     * planning for 9pm Tuesday shows a campus at night. Now mode hands the
     * scene back to the live clock. */
    const syncSolarTime = () => {
      const s = useCampusStore.getState();
      handleRef.current?.setSolarTime(s.viewMode === 'schedule' ? s.scheduleDate : null);
    };

    /** UI theme follows the sun while darkModeAuto is on: push the scene's
     * effective darkness (sun elevation < -1°) back into the store. */
    const syncThemeFromSun = () => {
      const s = useCampusStore.getState();
      if (!s.darkModeAuto) return;
      const elev = handleRef.current?.getSunElevation();
      if (elev == null) return;
      const dark = elev < -1;
      if (dark !== s.darkMode) s.setDarkModeAuto(dark);
    };
    const sunThemeTimer = window.setInterval(syncThemeFromSun, 15000);

    /** Long-idle / backgrounded tabs pause rAF and timers, so the sun the
     * scene last computed can be hours stale when the user returns. On
     * visibility regain, force an immediate solar resync (setTimeMode('auto')
     * recomputes realSun now) and snap the UI theme too. */
    const onVisibilityResync = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const s = useCampusStore.getState();
      if (!s.darkModeAuto) return;
      handleRef.current?.setTimeMode('auto'); // idempotent realtime resync
      syncThemeFromSun();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityResync);
    }

    const applySelection = (fly: boolean) => {
      const s = useCampusStore.getState();
      const h = handleRef.current;
      const target = resolveSelectionTarget(s, h?.getBuildingCenter.bind(h));
      if (!target) {
        h?.clearPulseRing();
        h?.clearHighlightBuilding();
        h?.clearHighlightParking();
        return;
      }
      h?.setPulseRing(target.lng, target.lat);
      // Whole-building red highlight for building/room selections; dining
      // keeps the pulse ring only.
      if (target.code || target.mapBuildingId) h?.setHighlightBuilding({ lng: target.lng, lat: target.lat, code: target.code });
      else h?.clearHighlightBuilding();
      // Parking selections highlight the lot: garages get the red building
      // shell, surface lots a flat red plate over their parking polygon(s).
      if (target.parkingName) h?.setHighlightParking({ name: target.parkingName });
      else h?.clearHighlightParking();
      lastTargetRef.current = { lat: target.lat, lng: target.lng };
      if (fly) {
        const facadePitch = target.code === 'HJP' ? 27
          : target.mapBuildingId === 'way/23989098' ? 20
          : target.mapBuildingId ? 31 : 37;
        const selectionPitch = target.mapBuildingId === 'way/980371045' ? 60
          : pitchRef.current < 85
            ? Math.min(pitchRef.current, facadePitch) : pitchRef.current;
        pitchRef.current = selectionPitch;
        h?.flyTo({
          lat: target.lat,
          lng: target.lng,
          // Bring facade and roof details into view when a building is chosen.
          zoom: selectionZoom(target),
          pitch: selectionPitch,
          ...selectionBearing(target.code, target.residenceId, target.mapBuildingId, target.diningId),
          // The mobile detail sheet covers the lower part of the canvas;
          // desktop's browse panel occupies the left side. Keep the selected
          // geometry in the exposed part so its facade remains inspectable.
          ...selectionScreenAnchor(target),
        });
      }
    };

    // Re-anchor after a layout or orientation change. A landscape phone and
    // a portrait tablet both use a side panel, but need different home poses.
    const sidePanelMql = window.matchMedia(SIDE_PANEL_QUERY);
    const landscapeMql = window.matchMedia(LANDSCAPE_SIDE_QUERY);
    let sidePanelQueryMatches = sidePanelMql.matches;
    let landscapeQueryMatches = landscapeMql.matches;
    const onSidePanelChange = (e: MediaQueryListEvent) => {
      sidePanelQueryMatches = e.matches;
      markersDirty = true;
    };
    const onLandscapeChange = (e: MediaQueryListEvent) => {
      landscapeQueryMatches = e.matches;
      markersDirty = true;
    };
    sidePanelMql.addEventListener('change', onSidePanelChange);
    landscapeMql.addEventListener('change', onLandscapeChange);

    let viewportSize = { width: container.clientWidth, height: container.clientHeight };
    let lastLayout = {
      width: window.innerWidth,
      height: window.innerHeight,
      sidePanel: sidePanelQueryMatches,
      landscape: landscapeQueryMatches,
    };
    const onViewportResize = () => {
      viewportSize = { width: container.clientWidth, height: container.clientHeight };
      markersDirty = true;
      const nextLayout = {
        width: window.innerWidth,
        height: window.innerHeight,
        sidePanel: sidePanelQueryMatches,
        landscape: landscapeQueryMatches,
      };
      const shouldReframe = nextLayout.sidePanel !== lastLayout.sidePanel ||
        nextLayout.landscape !== lastLayout.landscape ||
        Math.abs(nextLayout.width - lastLayout.width) >= 120 ||
        Math.abs(nextLayout.height - lastLayout.height) >= 120;
      if (!shouldReframe) return;
      lastLayout = nextLayout;
      const h = handleRef.current;
      const s = useCampusStore.getState();
      if (!h) return;
      if (!s.selected) {
        h.flyTo({ ...HOME_VIEW, ...homeScreenAnchor() });
        return;
      }
      const target = resolveSelectionTarget(s, h.getBuildingCenter.bind(h));
      if (!target) return;
      lastTargetRef.current = { lat: target.lat, lng: target.lng };
      h.flyTo({ lat: target.lat, lng: target.lng, ...selectionScreenAnchor(target) });
    };
    window.addEventListener('resize', onViewportResize);
    const breakpointObserver = new ResizeObserver(onViewportResize);
    breakpointObserver.observe(container);

    let markersDirty = true;
    const rebuild = () => {
      markersDirty = true;
      const s = useCampusStore.getState();
      layer.classList.toggle('m3d-dark', s.darkMode);
      rebuildMarkers(layer, markersRef.current, s, handleRef.current?.getBuildingCenter.bind(handleRef.current));
    };

    // Project only when the camera or overlay inputs change. React never
    // re-renders here — positions are written straight to translate3d.
    // Names and code pills are shown
    // only on the selected marker, keeping the unselected campus uncluttered.
    const homeDist = 2600 * Math.pow(2, 15 - HOME_VIEW.zoom);
    const scratchPose = { x: 0, z: 0, distance: 0, phi: 0, theta: 0 };
    const scratchProjected = { x: 0, y: 0, visible: false };
    let lastCompassPoseVersion = -1;
    let lastCompassSelected: CampusStore['selected'] | undefined;
    let hasLastProjection = false;
    const lastProjection = {
      poseVersion: -1,
      width: 0,
      height: 0,
      safeLeft: 0,
      user: null as typeof userPosRef.current,
      userEl: null as typeof userMarkerRef.current,
    };
    let userHidden = true;
    let userLastX = NaN;
    let userLastY = NaN;
    const frame = () => {
      const h = handleRef.current;
      if (!h) return;
      const moving = h.isMoving();
      if (moving !== mapMovingRef.current) {
        mapMovingRef.current = moving;
        setMapMoving(moving);
      }
      const state = useCampusStore.getState();
      const poseVersion = h.getPoseVersion();
      if (poseVersion !== lastCompassPoseVersion || state.selected !== lastCompassSelected) {
        lastCompassPoseVersion = poseVersion;
        lastCompassSelected = state.selected;
        if (h.getPoseInto) {
          h.getPoseInto(scratchPose);
        } else {
          Object.assign(scratchPose, h.getPose());
        }
        if (!homeXZRef.current && !state.selected) {
          homeXZRef.current = { x: scratchPose.x, z: scratchPose.z };
        }
        const degDiff = (((scratchPose.theta * 180) / Math.PI - HOME_VIEW.bearing + 540) % 360) - 180;
        const panned = homeXZRef.current
          ? Math.hypot(scratchPose.x - homeXZRef.current.x, scratchPose.z - homeXZRef.current.z) > 90
          : false;
        const awayFromHome =
          state.selected != null ||
          Math.abs(degDiff) > 4 ||
          Math.abs(Math.log2(Math.max(1, scratchPose.distance) / homeDist)) > 0.35 ||
          panned;
        if (awayFromHome !== showCompassRef.current) {
          showCompassRef.current = awayFromHome;
          setShowCompass(awayFromHome);
        }
        const bearingDeg = -((scratchPose.theta * 180) / Math.PI);
        const roundedDeg = Math.round(bearingDeg * 10) / 10;
        if (roundedDeg !== compassDegRef.current) {
          compassDegRef.current = roundedDeg;
          if (compassIconRef.current) {
            compassIconRef.current.style.transform = `rotate(${roundedDeg}deg)`;
          }
        }
      }
      const mapWidth = viewportSize.width;
      const mapHeight = viewportSize.height;
      const sidePanel = sidePanelQueryMatches && !state.browsePanelHidden;
      const panelRight = sidePanel
        ? landscapeQueryMatches
          ? 8 + Math.min(340, mapWidth * 0.50)
          : 16 + Math.min(352, mapWidth * 0.34)
        : 0;
      const safeLeft = panelRight + 8;
      const user = userPosRef.current;
      const userEl = userMarkerRef.current;
      // Exact version checks preserve even small camera movements without
      // allocating a pose object each frame.
      if (!markersDirty && hasLastProjection &&
          poseVersion === lastProjection.poseVersion &&
          mapWidth === lastProjection.width && mapHeight === lastProjection.height &&
          safeLeft === lastProjection.safeLeft &&
          user === lastProjection.user && userEl === lastProjection.userEl) return;

      const narrow = mapWidth < 480;
      for (const rec of markersRef.current.values()) {
        if (h.projectInto) {
          h.projectInto(rec.lng, rec.lat, scratchProjected);
        } else {
          Object.assign(scratchProjected, h.project(rec.lng, rec.lat));
        }
        const x = scratchProjected.x + (rec.offsetX ?? 0);
        const py = scratchProjected.y;
        const visualRadius = rec.kind === 'dining' ? 12 : rec.kind === 'parking' ? 10 : 6;
        const toolbarInset = narrow
          ? py - visualRadius < 74 ? 250 : 8
          : py - visualRadius < 260 ? 72 : 8;
        const markerFits = scratchProjected.visible && x - visualRadius >= safeLeft &&
          x + visualRadius <= mapWidth - toolbarInset &&
          py - visualRadius >= 8 && py + visualRadius <= mapHeight - 8;
        if (!markerFits) {
          if (!rec.hidden) {
            rec.el.style.display = 'none';
            rec.hidden = true;
            rec.lastX = undefined;
            rec.lastY = undefined;
          }
          continue;
        }
        if (rec.labelEl) {
          // Keep code pills wholly inside the exposed map. project() allows a
          // margin beyond the screen so the marker dot can enter smoothly,
          // but a half-visible code is distracting and hard to read.
          const halfLabel = rec.labelHalfWidth;
          const labelTop = py + 8;
          const labelToolbarInset = narrow
            ? labelTop < 74 ? 250 : 8
            : labelTop < 260 ? 72 : 8;
          const fits = x - halfLabel >= safeLeft && x + halfLabel <= mapWidth - labelToolbarInset &&
            labelTop >= 8 && labelTop + 18 <= mapHeight - 8;
          const nextHidden = !fits;
          if (rec.labelHidden !== nextHidden) {
            rec.labelHidden = nextHidden;
            rec.labelEl.style.visibility = nextHidden ? 'hidden' : '';
          }
        }
        if (rec.hidden) {
          rec.el.style.display = '';
          rec.hidden = false;
        }
        const rx = Math.round(x * 2) / 2;
        const ry = Math.round(py * 2) / 2;
        if (rx !== rec.lastX || ry !== rec.lastY) {
          rec.lastX = rx;
          rec.lastY = ry;
          rec.el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
        }
      }
      if (userEl) {
        if (!user) {
          if (!userHidden) {
            userEl.style.display = 'none';
            userHidden = true;
            userLastX = NaN;
            userLastY = NaN;
          }
        } else {
          if (h.projectInto) {
            h.projectInto(user.lng, user.lat, scratchProjected);
          } else {
            Object.assign(scratchProjected, h.project(user.lng, user.lat));
          }
          if (!scratchProjected.visible) {
            if (!userHidden) {
              userEl.style.display = 'none';
              userHidden = true;
              userLastX = NaN;
              userLastY = NaN;
            }
          } else {
            if (userHidden) {
              userEl.style.display = '';
              userHidden = false;
            }
            const rx = Math.round(scratchProjected.x * 2) / 2;
            const ry = Math.round(scratchProjected.y * 2) / 2;
            if (rx !== userLastX || ry !== userLastY) {
              userLastX = rx;
              userLastY = ry;
              userEl.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
            }
          }
        }
      }
      hasLastProjection = true;
      lastProjection.poseVersion = poseVersion;
      lastProjection.width = mapWidth;
      lastProjection.height = mapHeight;
      lastProjection.safeLeft = safeLeft;
      lastProjection.user = user;
      lastProjection.userEl = userEl;
      markersDirty = false;
    };

    rebuild();
    const unsubscribe = useCampusStore.subscribe((s, prev) => {
      if (
        s.buildings !== prev.buildings ||
        s.dining !== prev.dining ||
        s.parking !== prev.parking ||
        s.activeOverlays !== prev.activeOverlays ||
        s.selected !== prev.selected ||
        s.darkMode !== prev.darkMode
      ) {
        rebuild();
      }
      if (s.darkMode !== prev.darkMode || s.darkModeAuto !== prev.darkModeAuto) {
        syncTimeMode();
        // Returning to Realtime: snap the UI theme to the real sun right away
        // instead of waiting up to 15s for the sunThemeTimer.
        if (s.darkModeAuto && !prev.darkModeAuto) syncThemeFromSun();
      }
      if (s.viewMode !== prev.viewMode || s.scheduleDate !== prev.scheduleDate) {
        syncSolarTime();
        syncThemeFromSun(); // light/dark UI should track the scheduled hour too
      }
      if (s.flyTo && s.flyTo !== prev.flyTo) {
        const t = s.flyTo;
        const selectedTarget = matchesSelectedPoint(s, t.lat, t.lng)
          ? resolveSelectionTarget(s, handleRef.current?.getBuildingCenter.bind(handleRef.current))
          : null;
        const lat = selectedTarget?.lat ?? t.lat;
        const lng = selectedTarget?.lng ?? t.lng;
        lastTargetRef.current = { lat, lng };
        if (t.pitch != null) {
          pitchRef.current = t.pitch;
          setIs3D(t.pitch < 85); // pitch ~90 = top-down 2D
        }
        handleRef.current?.flyTo({
          lat, lng, zoom: t.zoom, pitch: t.pitch,
          ...selectionBearing(selectedTarget?.code ?? null, selectedTarget?.residenceId, selectedTarget?.mapBuildingId, selectedTarget?.diningId),
          ...(selectedTarget ? selectionScreenAnchor(selectedTarget) : {}),
          ...(t.screenX != null ? { screenX: t.screenX } : {}),
          ...(t.screenY != null ? { screenY: t.screenY } : {}),
        });
        s.clearFlyTo();
      }
      if (s.selected !== prev.selected) {
        // Tapping a marker should reveal the modeled building from its useful
        // facade angle, just like selecting it in the list. This also keeps
        // it in the exposed map area when the phone detail sheet rises.
        applySelection(true);
        // Backing out of a detail panel (selection cleared) returns the
        // camera to the canonical HOME_VIEW load-in pose.
        if (!s.selected && prev.selected) goHomeRef.current();
      } else if (s.browsePanelHidden !== prev.browsePanelHidden && hasSidePanel() && s.selected) {
        const h = handleRef.current;
        const target = resolveSelectionTarget(s, h?.getBuildingCenter.bind(h));
        if (target && h) {
          lastTargetRef.current = { lat: target.lat, lng: target.lng };
          h.flyTo({ lat: target.lat, lng: target.lng, ...selectionScreenAnchor(target) });
        }
      }
    });

    import('./scene/scene')
      .then(({ createCampusScene }) => {
        if (disposed) return null;
        const initialStore = useCampusStore.getState();
        return createCampusScene(container, {
          darkMode: initialStore.darkMode,
          initialHomeScreenX: homeScreenAnchor().screenX,
          timeMode: initialStore.darkModeAuto
            ? 'auto'
            : initialStore.darkMode
              ? 'force-night'
              : 'force-day',
        });
      })
      .then((h) => {
        if (!h) return;
        if (disposed) {
          h.dispose();
          return;
        }
        handle = h;
        handleRef.current = h;
        const canvas = container.querySelector('canvas');
        if (canvas) {
          let press: { id: number; x: number; y: number; valid: boolean } | null = null;
          let lastHoverAt = 0;
          canvas.style.cursor = 'grab';
          const onDown = (event: PointerEvent) => {
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            if (press) {
              press.valid = false; // a second finger means pinch/rotate, not tap
              return;
            }
            press = { id: event.pointerId, x: event.clientX, y: event.clientY, valid: true };
            if (event.pointerType === 'mouse') canvas.style.cursor = 'grabbing';
          };
          const onMove = (event: PointerEvent) => {
            if (press?.id === event.pointerId &&
                Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) {
              press.valid = false;
            }
            if (event.pointerType === 'mouse' && !press && !h.isMoving() && event.timeStamp - lastHoverAt >= 80) {
              lastHoverAt = event.timeStamp;
              canvas.style.cursor = h.pickPlace(event.clientX, event.clientY) ? 'pointer' : 'grab';
            }
          };
          const onUp = (event: PointerEvent) => {
            if (press?.id !== event.pointerId) return;
            const tap = press.valid &&
              Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 8;
            press = null;
            if (event.pointerType === 'mouse') canvas.style.cursor = 'grab';
            if (!tap) return;
            const picked = h.pickPlace(event.clientX, event.clientY);
            if (!picked) return;
            if (picked.kind === 'residence' || picked.kind === 'map-building') {
              playSelectionHaptic();
              useCampusStore.getState().select(picked, { source: 'map' });
            } else {
              const building = useCampusStore.getState().buildings.find((b) => b.code === picked.id);
              if (building) {
                playSelectionHaptic();
                useCampusStore.getState().select({ kind: 'building', id: building.id }, { source: 'map' });
              } else {
                const mapped = getMapBuildingByCode(picked.id);
                if (mapped) {
                  playSelectionHaptic();
                  useCampusStore.getState().select({ kind: 'map-building', id: mapped.id }, { source: 'map' });
                }
              }
            }
          };
          const onCancel = () => { press = null; canvas.style.cursor = 'grab'; };
          const onLeave = () => { if (!press) canvas.style.cursor = 'grab'; };
          canvas.addEventListener('pointerdown', onDown);
          canvas.addEventListener('pointermove', onMove);
          canvas.addEventListener('pointerup', onUp);
          canvas.addEventListener('pointercancel', onCancel);
          canvas.addEventListener('pointerleave', onLeave);
          detachBuildingTaps = () => {
            canvas.removeEventListener('pointerdown', onDown);
            canvas.removeEventListener('pointermove', onMove);
            canvas.removeEventListener('pointerup', onUp);
            canvas.removeEventListener('pointercancel', onCancel);
            canvas.removeEventListener('pointerleave', onLeave);
          };
        }
        rebuild(); // replace metadata coordinates with mapped model centers
        // Dev-only QA hook: lets the console read/drive the camera
        // (e.g. __m3d.getPose()) when tuning HOME_VIEW.
        if (import.meta.env.DEV) (window as Window & { __m3d?: CampusSceneHandleV2 }).__m3d = h;
        frameOffRef.current = h.onFrame(frame);
        setSceneState('ready');
        syncTimeMode();
        syncSolarTime(); // honour a schedule chosen before the scene was ready
        syncThemeFromSun(); // snap the UI theme to the sun right away
        // A building may be selected from the browse panel before Three.js
        // finishes loading. Complete its camera move when the scene is ready.
        // Deep links carry a separate pending fly request below.
        const readyStore = useCampusStore.getState();
        applySelection(Boolean(readyStore.selected) && !readyStore.flyTo);
        const pending = readyStore.flyTo;
        if (pending) {
          const selectedTarget = matchesSelectedPoint(useCampusStore.getState(), pending.lat, pending.lng)
            ? resolveSelectionTarget(useCampusStore.getState(), h.getBuildingCenter.bind(h))
            : null;
          const lat = selectedTarget?.lat ?? pending.lat;
          const lng = selectedTarget?.lng ?? pending.lng;
          lastTargetRef.current = { lat, lng };
          if (pending.pitch != null) {
            pitchRef.current = pending.pitch;
            setIs3D(pending.pitch < 85); // pitch ~90 = top-down 2D
          }
          h.flyTo({
            lat, lng, zoom: pending.zoom, pitch: pending.pitch,
            ...selectionBearing(selectedTarget?.code ?? null, selectedTarget?.residenceId, selectedTarget?.mapBuildingId, selectedTarget?.diningId),
            ...(selectedTarget ? selectionScreenAnchor(selectedTarget) : {}),
            ...(pending.screenX != null ? { screenX: pending.screenX } : {}),
            ...(pending.screenY != null ? { screenY: pending.screenY } : {}),
          });
          useCampusStore.getState().clearFlyTo();
        }
      })
      .catch((err) => {
        console.error('[CampusMap3D] scene failed to initialize:', err);
        if (!disposed) setSceneState('error');
      });

    return () => {
      disposed = true;
      detachBuildingTaps();
      unsubscribe();
      window.clearInterval(sunThemeTimer);
      window.removeEventListener('resize', onViewportResize);
      sidePanelMql.removeEventListener('change', onSidePanelChange);
      landscapeMql.removeEventListener('change', onLandscapeChange);
      breakpointObserver.disconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityResync);
      }
      frameOffRef.current?.();
      frameOffRef.current = null;
      if (watchIdRef.current != null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = null;
      userPosRef.current = null;
      firstFixRef.current = false;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      handleRef.current = null;
      compassDegRef.current = 0;
      handle?.dispose();
      for (const rec of markerRecords.values()) rec.el.remove();
      markerRecords.clear();
    };
  }, []);

  // Prevent iOS Safari / mobile browser whole-page pinch-zoom gestures over the map.
  useEffect(() => {
    const preventGesture = (e: Event) => {
      e.preventDefault();
    };
    const root = mapRootRef.current;
    const preventMultiTouchScroll = (e: TouchEvent) => {
      if (e.touches.length >= 2) e.preventDefault();
    };
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('gesturechange', preventGesture, { passive: false });
    document.addEventListener('gestureend', preventGesture, { passive: false });
    root?.addEventListener('touchmove', preventMultiTouchScroll, { passive: false });
    return () => {
      document.removeEventListener('gesturestart', preventGesture);
      document.removeEventListener('gesturechange', preventGesture);
      document.removeEventListener('gestureend', preventGesture);
      root?.removeEventListener('touchmove', preventMultiTouchScroll);
    };
  }, []);

  // -- controls ---------------------------------------------------------------
  /** The modeled campus stays visible in both camera pitches. */
  const toggleTilt = () => {
    const next3D = !is3D;
    const view = next3D ? HOME_VIEW : HOME_VIEW_2D;
    const h = handleRef.current;
    const selected = resolveSelectionTarget(
      useCampusStore.getState(),
      h?.getBuildingCenter.bind(h),
    );
    pitchRef.current = view.pitch;
    setIs3D(next3D);
    const destination = selected
      ? {
          ...view,
          lat: selected.lat,
          lng: selected.lng,
          zoom: next3D ? 18 : 18.2,
          ...(next3D ? selectionBearing(selected.code, selected.residenceId, selected.mapBuildingId, selected.diningId) : {}),
          ...selectionScreenAnchor(selected),
        }
      : { ...view, ...homeScreenAnchor() };
    lastTargetRef.current = { lat: destination.lat, lng: destination.lng };
    h?.flyTo(destination);
  };

  /** Recenter to the canonical HOME_VIEW load-in pose (position + zoom +
   * pitch + bearing) — used by the compass button and back-to-list nav. */
  const goHome = () => {
    lastTargetRef.current = { lat: HOME_VIEW.lat, lng: HOME_VIEW.lng };
    pitchRef.current = HOME_VIEW.pitch;
    setIs3D(HOME_VIEW.pitch < 85); // pitch ~90 = top-down 2D
    handleRef.current?.flyTo({ ...HOME_VIEW, ...homeScreenAnchor() });
  };
  const recenter = () => {
    const store = useCampusStore.getState();
    store.setSearchQuery('');
    // Clearing a selection also clears its map highlight and returns the
    // camera home through the scene's selection subscription.
    if (store.selected) store.clearSelection();
    else goHome();
  };
  useEffect(() => {
    goHomeRef.current = goHome;
  });

  const zoomMap = (factor: number) => {
    const h = handleRef.current;
    if (!h) return;
    const selected = resolveSelectionTarget(useCampusStore.getState(), h.getBuildingCenter.bind(h));
    h.zoomBy(factor, selected ? {
      lat: selected.lat,
      lng: selected.lng,
      ...selectionScreenAnchor(selected),
    } : undefined);
  };

  // -- render ------------------------------------------------------------------
  return (
    <div ref={mapRootRef} className="relative h-full w-full touch-none overflow-hidden">
      {/* Inline style is required (same lesson as the old mapbox map): an
          external stylesheet could silently override a class-based position
          and collapse the container height. Nesting m3d-layer inside
          containerRef ensures two-finger pinch and pan work even when a finger
          starts over an HTML marker. */}
      <div ref={containerRef} style={{ position: 'absolute', inset: 0, touchAction: 'none' }}>
        {/* HTML marker overlay (markers themselves are pointer-events-auto) */}
        <div ref={layerRef} className="m3d-layer" />
      </div>

      {sceneState === 'loading' ? (
        <div className={`m3d-shimmer${darkMode ? ' m3d-shimmer-dark' : ''}`}>
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className="apple-glass-hud flex items-center gap-2 rounded-full px-3.5 py-1.5">
              <span className="h-2 w-2 animate-pulse rounded-full bg-status-opening-soon" />
              <span className="text-[11px] font-medium text-muted-foreground">
                Building 3D campus…
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {sceneState === 'error' ? (
        <div className="absolute inset-0 flex items-center justify-center bg-muted/60 p-6">
          <div className="apple-glass-panel max-w-xs rounded-[22px] p-6 text-center">
            <MapPinned className="mx-auto mb-3 h-7 w-7 text-muted-foreground" aria-hidden />
            <p className="text-sm font-semibold text-foreground">Campus map unavailable</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              The campus map failed to start. Your building list is still available.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="apple-glass-card mt-4 inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold text-foreground transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              Retry map
            </button>
          </div>
        </div>
      ) : null}

      {sceneState === 'ready' ? (
        <div className="absolute right-4 top-4 z-20 flex touch-none flex-col items-end gap-2 opacity-95 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100 max-[479px]:right-3 max-[479px]:top-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="apple-glass-hud flex flex-col items-center rounded-full p-[3px]">
            <m.button
              type="button"
              whileTap={{ scale: 0.90 }}
              transition={APPLE_SPRING_QUICK}
              onClick={toggleTilt}
              className="font-rounded flex h-[30px] w-[30px] items-center justify-center rounded-full text-[11px] font-semibold tracking-[-0.01em] tabular-nums text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 max-[479px]:h-[38px] max-[479px]:w-[38px] max-[479px]:text-[12px]"
              title={is3D ? 'Switch to 2D view' : 'Switch to 3D view'}
              aria-label={is3D ? 'Switch to 2D view' : 'Switch to 3D view'}
            >
              {is3D ? '2D' : '3D'}
            </m.button>
            <AnimatePresence initial={false}>
              {showCompass && (
                <m.div
                  key="compass-group"
                  initial={{ opacity: 0, scale: 0.75 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.75 }}
                  transition={APPLE_SPRING_QUICK}
                  className="flex flex-col items-center"
                >
                  <span aria-hidden className="my-0.5 h-[0.5px] w-4 bg-black/[0.11] dark:bg-white/[0.15]" />
                  <m.button
                    type="button"
                    whileTap={{ scale: 0.90 }}
                    transition={APPLE_SPRING_QUICK}
                    onClick={recenter}
                    className="flex h-[30px] w-[30px] items-center justify-center rounded-full text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/75 max-[479px]:h-[38px] max-[479px]:w-[38px]"
                    title="Recenter map"
                    aria-label="Recenter map"
                  >
                    <span ref={setCompassIconRef} className="inline-flex items-center justify-center">
                      <Compass className="h-[14px] w-[14px] max-[479px]:h-[16px] max-[479px]:w-[16px]" strokeWidth={1.65} aria-hidden />
                    </span>
                  </m.button>
                </m.div>
              )}
            </AnimatePresence>
            <span aria-hidden className="my-0.5 h-[0.5px] w-4 bg-black/[0.11] dark:bg-white/[0.15]" />
            <m.button
              type="button"
              whileTap={{ scale: 0.90 }}
              transition={APPLE_SPRING_QUICK}
              onClick={toggleGeolocate}
              className={`flex h-[30px] w-[30px] items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 max-[479px]:h-[38px] max-[479px]:w-[38px] ${
                geoActive ? 'text-primary' : 'text-foreground'
              }`}
              title={geoActive ? 'Stop showing my location' : 'Show my location'}
              aria-label={geoActive ? 'Stop showing my location' : 'Show my location'}
              aria-pressed={geoActive}
            >
              {/* SF Symbol location / location.fill diagonal arrow */}
              <svg viewBox="0 0 16 16" className="h-[14px] w-[14px] max-[479px]:h-[16px] max-[479px]:w-[16px]" aria-hidden>
                <path
                  d="M13.65 2.35L2.45 7.25c-.45.2-.42.86.05 1.01l4.42 1.4 1.4 4.42c.15.47.81.5 1.01.05l4.9-11.2a.45.45 0 00-.58-.58z"
                  fill={geoActive ? 'currentColor' : 'none'}
                  stroke="currentColor"
                  strokeWidth={geoActive ? '1.1' : '1.45'}
                  strokeLinejoin="round"
                />
              </svg>
            </m.button>
          </div>
          <div className="apple-glass-hud flex flex-col items-center rounded-full p-[3px] max-[479px]:hidden">
            <m.button
              type="button"
              whileTap={{ scale: 0.90 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => zoomMap(0.7)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-full text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <Plus className="h-[14px] w-[14px]" strokeWidth={1.65} aria-hidden />
            </m.button>
            <span aria-hidden className="my-0.5 h-[0.5px] w-4 bg-black/[0.11] dark:bg-white/[0.15] max-[479px]:mx-0.5 max-[479px]:my-0 max-[479px]:h-4 max-[479px]:w-[0.5px]" />
            <m.button
              type="button"
              whileTap={{ scale: 0.90 }}
              transition={APPLE_SPRING_QUICK}
              onClick={() => zoomMap(1 / 0.7)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-full text-foreground transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <Minus className="h-[14px] w-[14px]" strokeWidth={1.65} aria-hidden />
            </m.button>
          </div>
        </div>
      ) : null}

      <MapLegendChip3D dimmed={mapMoving} />

      {loadingStatus === 'idle' || loadingStatus === 'loading' ? (
        <div className={`pointer-events-none absolute left-3 z-10 ${hasSidePanelUI ? 'top-3' : 'top-[calc(max(0.75rem,env(safe-area-inset-top))+3rem)]'}`}>
          <div className="apple-glass-hud flex items-center gap-2 rounded-full px-3.5 py-1.5">
            <span className="h-2 w-2 animate-pulse rounded-full bg-status-opening-soon" />
            <span className="text-[11px] font-medium text-muted-foreground">
              Loading campus data…
            </span>
          </div>
        </div>
      ) : null}

      {loadingStatus === 'error' ? (
        <div className={`pointer-events-none absolute left-3 z-10 ${hasSidePanelUI ? 'top-3' : 'top-[calc(max(0.75rem,env(safe-area-inset-top))+3rem)]'}`}>
          <div className="apple-glass-hud flex items-center gap-2 rounded-full px-3.5 py-1.5">
            <span className="h-2 w-2 rounded-full bg-status-unavailable" />
            <span className="text-[11px] font-medium text-muted-foreground">
              Live data unavailable
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
