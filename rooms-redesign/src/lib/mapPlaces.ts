import places from './map-places.generated.json';

export interface MapBuildingPlace {
  id: string;
  name: string;
  code?: string;
  lat: number;
  lng: number;
}

export const MAP_BUILDINGS: MapBuildingPlace[] = places;
let byId: Map<string, MapBuildingPlace> | null = null;
let byCode: Map<string, MapBuildingPlace> | null = null;

export function getMapBuilding(id: string): MapBuildingPlace | undefined {
  if (!byId) {
    byId = new Map(MAP_BUILDINGS.map((place) => [place.id, place]));
  }
  return byId.get(id);
}

export function getMapBuildingByCode(code: string): MapBuildingPlace | undefined {
  if (!byCode) {
    byCode = new Map<string, MapBuildingPlace>();
    for (const place of MAP_BUILDINGS) {
      if (place.code && !byCode.has(place.code.toUpperCase())) {
        byCode.set(place.code.toUpperCase(), place);
      }
    }
  }
  return byCode.get(code.toUpperCase());
}
