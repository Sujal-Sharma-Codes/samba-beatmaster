import { useSyncExternalStore } from 'react'
import { MENU_FAIL_TEXT, menuStatus, onMenuStatus, retryMenu } from '../../engine/menuEnv'
import type { MenuStatus } from '../../engine/menuEnv'
import { useStore } from '../../store'

export const useMenuStatus = (): MenuStatus => useSyncExternalStore(onMenuStatus, menuStatus)

/**
 * The 3D menu never disappears silently. If the browser cannot create or keep the WebGL context, the interface keeps its CSS backdrop and this chip says so,
 * with the reason and a button to try again. Not shown for "Menu effects: Off" (that was the player's own choice) or during gameplay.
 */
export function MenuStatusChip() {
  const st = useMenuStatus()
  const { page } = useStore()
  if (page === 'play') return null
  if (st.state === 'restoring') return <div className="menu-chip" role="status"><b>3D</b> restoring graphics…</div>
  if (st.state !== 'failed' || !st.code) return null
  return (
    <div className="menu-chip warn" role="status">
      <span><b>3D menu paused</b> · {MENU_FAIL_TEXT[st.code]}</span>
      <button type="button" onClick={() => retryMenu()}>Retry 3D</button>
    </div>
  )
}
