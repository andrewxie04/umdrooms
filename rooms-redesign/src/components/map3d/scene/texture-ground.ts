import * as THREE from 'three';

/** A broad tile keeps the lawn from forming a visible grid across campus.
 * 1.25 m texels still show a little grain when the camera is near ground. */
const TILE_METRES = 640;
const SIZE = 512;
const SURFACE_TILE_METRES = 128;
const SURFACE_SIZE = 256;
const BUILDING_TILE_METRES = 24;

function smoothstep(min: number, max: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

function byte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function makeLattice(cells: number, seed: number): Float32Array {
  const values = new Float32Array(cells * cells);
  let state = seed >>> 0;
  for (let i = 0; i < values.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    values[i] = (state / 0xffffffff) * 2 - 1;
  }
  return values;
}

/** Evaluates a periodic lattice across an entire `size x size` grid using
 * precomputed 1D X/Y lookup tables (eliminates per-pixel floor/wrap math). */
function evalLatticeGrid(cells: number, seed: number, size: number): Float32Array {
  const lattice = makeLattice(cells, seed);
  const out = new Float32Array(size * size);
  const ixArr = new Uint16Array(size);
  const nxArr = new Uint16Array(size);
  const fxArr = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const coord = (i / size) * cells;
    const idx = Math.floor(coord);
    const frac = coord - idx;
    ixArr[i] = idx;
    nxArr[i] = idx + 1 === cells ? 0 : idx + 1;
    fxArr[i] = frac * frac * (3 - 2 * frac);
  }
  for (let y = 0; y < size; y++) {
    const row = ixArr[y] * cells;
    const nextRow = nxArr[y] * cells;
    const fy = fxArr[y];
    const outRow = y * size;
    for (let x = 0; x < size; x++) {
      const ix = ixArr[x];
      const nextX = nxArr[x];
      const fx = fxArr[x];
      const a = lattice[row + ix] * (1 - fx) + lattice[row + nextX] * fx;
      const b = lattice[nextRow + ix] * (1 - fx) + lattice[nextRow + nextX] * fx;
      out[outRow + x] = a + (b - a) * fy;
    }
  }
  return out;
}

function makeDataTexture(pixels: Uint8Array, size: number, anisotropy: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, anisotropy);
  texture.needsUpdate = true;
  return texture;
}

let cachedGroundPixels: Uint8Array | null = null;
let cachedSurfacePixels: Uint8Array | null = null;
let cachedBuildingPixels: Uint8Array | null = null;

/** Muted lawn and occasional dry-earth variation multiply the existing
 * season-controlled material color. No geographic imagery is used here. */
export function makeGroundTexture(groundSizeMetres: number, anisotropy: number): THREE.DataTexture {
  if (!cachedGroundPixels) {
    const pixels = new Uint8Array(SIZE * SIZE * 4);
    const broad = evalLatticeGrid(5, 0x125984aa, SIZE); // ~128 m lawn variation
    const medium = evalLatticeGrid(19, 0x6e63a102, SIZE); // ~34 m worn/dry patches
    const detail = evalLatticeGrid(67, 0xa2bd3931, SIZE); // ~10 m mottling
    const grain = evalLatticeGrid(181, 0x7b1e8c45, SIZE); // ~3.5 m fine grain
    for (let y = 0; y < SIZE; y++) {
      const srcRow = y * SIZE;
      // Match CanvasTexture (flipY = true) orientation with DataTexture (flipY = false).
      const dstRow = (SIZE - 1 - y) * SIZE;
      for (let x = 0; x < SIZE; x++) {
        const si = srcRow + x;
        const large = broad[si];
        const mid = medium[si];
        const small = detail[si];
        const fine = grain[si];
        const tone = 239 + large * 8 + mid * 5 + small * 2.5 + fine * 1.5;

        // Warm, thin turf and worn earth are irregular and sparse. Keeping
        // their colour shift modest lets the season palette still lead.
        const dry = smoothstep(0.24, 0.52, large * 0.55 + mid * 0.35 + small * 0.1);
        const earth = smoothstep(0.36, 0.62, large * 0.15 - mid * 0.65 + small * 0.2);
        const index = (dstRow + x) * 4;
        pixels[index] = byte(tone + 4 + dry * 7 + earth * 10);
        pixels[index + 1] = byte(tone + 6 - dry * 8 - earth * 17);
        pixels[index + 2] = byte(tone - 5 - dry * 11 - earth * 23);
        pixels[index + 3] = 255;
      }
    }
    cachedGroundPixels = pixels;
  }
  const texture = makeDataTexture(cachedGroundPixels, SIZE, anisotropy);
  texture.repeat.set(groundSizeMetres / TILE_METRES, groundSizeMetres / TILE_METRES);
  return texture;
}

/** Fine, neutral variation for the mapped lawn, asphalt, and paved polygons.
 * Vertex colors still determine each surface's actual material and season;
 * this tile only breaks up otherwise perfectly flat fills. */
export function makeSurfaceTexture(anisotropy: number): THREE.DataTexture {
  if (!cachedSurfacePixels) {
    const pixels = new Uint8Array(SURFACE_SIZE * SURFACE_SIZE * 4);
    const broad = evalLatticeGrid(8, 0x62e5b941, SURFACE_SIZE);
    const fine = evalLatticeGrid(48, 0x39a7f2c4, SURFACE_SIZE);
    for (let y = 0; y < SURFACE_SIZE; y++) {
      const srcRow = y * SURFACE_SIZE;
      const dstRow = (SURFACE_SIZE - 1 - y) * SURFACE_SIZE;
      for (let x = 0; x < SURFACE_SIZE; x++) {
        const si = srcRow + x;
        const tone = byte(248 + broad[si] * 7 + fine[si] * 4);
        const index = (dstRow + x) * 4;
        pixels[index] = tone;
        pixels[index + 1] = tone;
        pixels[index + 2] = tone;
        pixels[index + 3] = 255;
      }
    }
    cachedSurfacePixels = pixels;
  }
  return makeDataTexture(cachedSurfacePixels, SURFACE_SIZE, anisotropy);
}

/** All map geometry is already in campus metres, so shared x/z UVs line up
 * across separate polygons and roads without a visible seam at their edges. */
export function addWorldSurfaceUV(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  if (!position) return;
  const count = position.count;
  const uv = new Float32Array(count * 2);
  if ('isInterleavedBufferAttribute' in position && position.isInterleavedBufferAttribute) {
    for (let i = 0; i < count; i++) {
      uv[i * 2] = position.getX(i) / SURFACE_TILE_METRES;
      uv[i * 2 + 1] = position.getZ(i) / SURFACE_TILE_METRES;
    }
  } else {
    const arr = position.array as Float32Array;
    for (let i = 0, p = 0, u = 0; i < count; i++, p += 3, u += 2) {
      uv[u] = arr[p] / SURFACE_TILE_METRES;
      uv[u + 1] = arr[p + 2] / SURFACE_TILE_METRES;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Fine, neutral masonry and roof grain. The researched vertex colours keep
 * each building's brick, glass, stone and slate identity; this near-white
 * texture only prevents large walls and roofs from looking like flat paint. */
export function makeBuildingTexture(anisotropy: number): THREE.DataTexture {
  if (!cachedBuildingPixels) {
    const pixels = new Uint8Array(SURFACE_SIZE * SURFACE_SIZE * 4);
    const broad = evalLatticeGrid(7, 0x40f4c821, SURFACE_SIZE);
    const fine = evalLatticeGrid(43, 0x98a7e112, SURFACE_SIZE);
    for (let y = 0; y < SURFACE_SIZE; y++) {
      const srcRow = y * SURFACE_SIZE;
      const dstRow = (SURFACE_SIZE - 1 - y) * SURFACE_SIZE;
      for (let x = 0; x < SURFACE_SIZE; x++) {
        const si = srcRow + x;
        const tone = byte(247 + broad[si] * 5 + fine[si] * 4);
        const index = (dstRow + x) * 4;
        pixels[index] = tone;
        pixels[index + 1] = tone;
        pixels[index + 2] = tone;
        pixels[index + 3] = 255;
      }
    }
    cachedBuildingPixels = pixels;
  }
  return makeDataTexture(cachedBuildingPixels, SURFACE_SIZE, anisotropy);
}

/** Project the same tile across merged geometry without per-building UV data.
 * Vertical facades use their dominant horizontal axis; roofs use the map's
 * x/z plane. This keeps the grain at a stable real-world scale while zooming. */
export function addWorldBuildingUV(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  if (!position || !normal) return;
  const count = position.count;
  const uv = new Float32Array(count * 2);
  if (
    ('isInterleavedBufferAttribute' in position && position.isInterleavedBufferAttribute) ||
    ('isInterleavedBufferAttribute' in normal && normal.isInterleavedBufferAttribute) ||
    normal.normalized
  ) {
    for (let i = 0; i < count; i++) {
      const nx = normal.getX(i);
      const ny = normal.getY(i);
      const nz = normal.getZ(i);
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      uv[i * 2] = (Math.abs(ny) > 0.65 ? x : Math.abs(nx) > Math.abs(nz) ? z : x)
        / BUILDING_TILE_METRES;
      uv[i * 2 + 1] = (Math.abs(ny) > 0.65 ? z : y) / BUILDING_TILE_METRES;
    }
  } else {
    const posArr = position.array as Float32Array;
    const normArr = normal.array as Float32Array;
    for (let i = 0, p = 0, u = 0; i < count; i++, p += 3, u += 2) {
      const nx = normArr[p];
      const ny = normArr[p + 1];
      const nz = normArr[p + 2];
      const x = posArr[p];
      const y = posArr[p + 1];
      const z = posArr[p + 2];
      uv[u] = (Math.abs(ny) > 0.65 ? x : Math.abs(nx) > Math.abs(nz) ? z : x)
        / BUILDING_TILE_METRES;
      uv[u + 1] = (Math.abs(ny) > 0.65 ? z : y) / BUILDING_TILE_METRES;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
