import { useEffect, useReducer } from 'react'
import { glStatus, hasGL3d, loadGL, onGlStatus } from './Gl3dHost'

const WHY: Record<string, string> = {
  'no-webgl': 'WebGL is not available',
  'import-failed': 'the 3D engine could not be loaded',
  'init-error': 'the 3D scene could not be built',
  'context-lost': 'the graphics context was lost',
  'perf-fallback': 'the machine could not keep up',
}

/**
 * Tells the player when the 2D highway is drawing instead of the three.js scene, why, and lets them try 3D again.
 * Shows nothing while 3D is loading or running.
 */
export function GlStatusChip({ theme }: { theme: string }) {
  const [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => onGlStatus(bump), [])
  if (!hasGL3d(theme)) return null
  const st = glStatus(theme)
  if (st.state === 'restoring') return <div className="gl-chip" role="status"><b>3D</b> restoring graphics…</div>
  if (st.state !== 'failed' || !st.failure) return null
  return (
    <div className="gl-chip warn" role="status" title={st.failure.message} onPointerDown={e => e.stopPropagation()}>
      <span><b>2D mode</b> · {WHY[st.failure.code] ?? st.failure.message}</span>
      <button type="button" onClick={e => { e.stopPropagation(); loadGL(theme, 'retry') }}>Retry 3D</button>
    </div>
  )
}
