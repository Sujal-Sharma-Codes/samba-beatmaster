/**
 * Cosmic ground relief. One height function, written twice (GLSL for the displaced shore meshes and the shading, TypeScript for placing props on it) so a mushroom
 * stands on the surface that is really drawn. It is periodic along the road with a period that divides the world's travel span (130 units), so a prop that wraps
 * from the near end to the far end keeps the same ground height, and the road, pool and shore stay perfectly flat (amplitude 0 inside |x| < 15, which covers the pool and the shoreline).
 */
export const TERR_PERIOD = 130
const W = (2 * Math.PI) / TERR_PERIOD
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** Ground height above the flat level at lateral position x and travel coordinate y (world z minus the scroll). */
export function terrH(x: number, y: number): number {
  const ax = Math.abs(x)
  const amp = sstep(15, 32, ax) * (1 - sstep(66, 92, ax)) * 1.8
  const s1 = Math.sin(W * 2 * y + 0.13 * x + 0.7), s2 = Math.sin(W * 3 * y - 0.09 * x + 2.1), s3 = Math.sin(W * 7 * y + 0.31 * x + 4.0)
  const n = 0.55 * s1 * s2 + 0.30 * s3 * Math.sin(0.17 * x + 0.5) + 0.20
  return amp * Math.max(n, 0)
}

export const TERR_GLSL = `
const float TW = ${W.toFixed(6)};
float terrH(float x, float y){
  float ax = abs(x);
  float amp = smoothstep(15.0, 32.0, ax) * (1.0 - smoothstep(66.0, 92.0, ax)) * 1.8;
  float s1 = sin(TW * 2.0 * y + 0.13 * x + 0.7), s2 = sin(TW * 3.0 * y - 0.09 * x + 2.1), s3 = sin(TW * 7.0 * y + 0.31 * x + 4.0);
  float n = 0.55 * s1 * s2 + 0.30 * s3 * sin(0.17 * x + 0.5) + 0.20;
  return amp * max(n, 0.0);
}`
