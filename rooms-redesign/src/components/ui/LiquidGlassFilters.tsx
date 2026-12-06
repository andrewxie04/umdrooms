// src/components/ui/LiquidGlassFilters.tsx — procedural optical bezel refraction
// filters inspired by liquid-glass-js. Generates Snell's-law rounded-bezel
// displacement maps once via offscreen canvas so centers stay flat and sharp
// while outer edges refract background pixels cleanly.

import { useMemo } from 'react';

function buildBezelDisplacementMap(size: number, bezelFraction: number): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;
  const rCorner = half * bezelFraction * 2.2;

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5 - half) / half; // -1..1
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5 - half) / half; // -1..1

      // Signed distance inside normalized rounded square [-1, 1]^2
      const bx = 1 - rCorner / half;
      const qx = Math.max(Math.abs(nx) - bx, 0);
      const qy = Math.max(Math.abs(ny) - bx, 0);
      const cornerDist = Math.hypot(qx, qy);
      const edgeDist =
        cornerDist > 0
          ? 1 - (cornerDist + bx) // distance from outer edge in normalized coords
          : 1 - Math.max(Math.abs(nx), Math.abs(ny));

      let dispX = 0;
      let dispY = 0;

      if (edgeDist >= 0 && edgeDist < bezelFraction) {
        // Smooth inward surface curvature (0 at interior bezel start -> 1 at rim)
        const u = 1 - edgeDist / bezelFraction;
        const slope = Math.sin(u * Math.PI * 0.5) * u;

        // Outward normal in normalized coords, pointing displacement inward
        let outX = 0;
        let outY = 0;
        if (cornerDist > 0) {
          outX = (qx / cornerDist) * Math.sign(nx);
          outY = (qy / cornerDist) * Math.sign(ny);
        } else if (Math.abs(nx) >= Math.abs(ny)) {
          outX = Math.sign(nx);
        } else {
          outY = Math.sign(ny);
        }

        dispX = -outX * slope;
        dispY = -outY * slope;
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(128 + dispX * 127);
      data[idx + 1] = Math.round(128 + dispY * 127);
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export function LiquidGlassFilters() {
  const hudMap = useMemo(() => buildBezelDisplacementMap(128, 0.18), []);
  const panelMap = useMemo(() => buildBezelDisplacementMap(128, 0.07), []);

  if (!hudMap || !panelMap) return null;

  return (
    <svg
      aria-hidden
      width="0"
      height="0"
      style={{ position: 'fixed', width: 0, height: 0, pointerEvents: 'none', overflow: 'hidden' }}
    >
      <defs>
        <filter
          id="apple-liquid-glass-hud"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={hudMap}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={10}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
        <filter
          id="apple-liquid-glass-panel"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={panelMap}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={5}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
