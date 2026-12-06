import * as THREE from 'three';

/** World-aligned UVs keep ripples the same physical size on every water body. */
export function setWaterUVs(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute('position');
  if (!positions) return;
  const count = positions.count;
  const uv = new Float32Array(count * 2);
  if ('isInterleavedBufferAttribute' in positions && positions.isInterleavedBufferAttribute) {
    for (let i = 0; i < count; i++) {
      uv[i * 2] = positions.getX(i) / 12;
      uv[i * 2 + 1] = positions.getZ(i) / 12;
    }
  } else {
    const arr = positions.array as Float32Array;
    for (let i = 0, p = 0, u = 0; i < count; i++, p += 3, u += 2) {
      uv[u] = arr[p] / 12;
      uv[u + 1] = arr[p + 2] / 12;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

let cachedWaterPixels: Uint8Array | null = null;

/** Small, seamless, mipmapped wind ripples; generated once, no frame work. */
export function createWaterNormalMap(): THREE.DataTexture {
  const size = 128;
  if (!cachedWaterPixels) {
    const pixels = new Uint8Array(size * size * 4);
    const twoPiOverSize = (Math.PI * 2) / size;
    for (let y = 0; y < size; y++) {
      const v = y * twoPiOverSize;
      for (let x = 0; x < size; x++) {
        const u = x * twoPiOverSize;
        const a = 3 * u + 7 * v + 0.8 * Math.sin(2 * u - v);
        const b = 9 * u - 4 * v + 0.6 * Math.sin(u + 3 * v);
        const c = 15 * u + 11 * v;
        const dx = 0.11 * Math.cos(a) + 0.07 * Math.cos(b) + 0.025 * Math.cos(c);
        const dy = 0.24 * Math.cos(a) - 0.03 * Math.cos(b) + 0.02 * Math.cos(c);
        const invLen = 1 / Math.hypot(dx, dy, 1);
        const offset = (y * size + x) * 4;
        pixels[offset] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
        pixels[offset + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
        pixels[offset + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        pixels[offset + 3] = 255;
      }
    }
    cachedWaterPixels = pixels;
  }
  const texture = new THREE.DataTexture(cachedWaterPixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
