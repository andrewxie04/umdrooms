import * as THREE from 'three';

// Phase 3 de-beige pass: clearly separated hues, still warm + low saturation.
export const COLORS = {
  building: new THREE.Color(0xf8f4ea), // bright warm off-white (per-building hue+lightness jitter)
  road: new THREE.Color(0x9d9c96), // cooler grays, less tan
  service: new THREE.Color(0xb1b0a8),
  path: new THREE.Color(0xbdbcb5), // concrete walks; quieter against the lawns
  grass: new THREE.Color(0x79ad6b), // Maryland lawn green
  water: new THREE.Color(0x527873), // muted green-blue for inland water
  fountain: new THREE.Color(0x729c9b), // shallow stone-lined basin
  pool: new THREE.Color(0x659faf), // brighter managed swimming pools
  parking: new THREE.Color(0x84837b), // neutral dark gray
  sport: new THREE.Color(0x689553), // deeper green than grass
  tree: new THREE.Color(0x567b4f),
  treeTop: new THREE.Color(0x78a567),
};
