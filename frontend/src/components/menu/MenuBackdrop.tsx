import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../store'
import { ui } from '../../engine/uiAudio'
import { MENU_RULES, POSES, levelFor, lookVars, menuRetryPlan, onMenuFx, readMenuFx, registerMenuRetry, resolveMenuLook, retryOnNavigate, setMenuStatus, stepDown } from '../../engine/menuEnv'
import type { MenuFailCode, MenuFxLevel, MenuFxPref } from '../../engine/menuEnv'
import { MenuStatusChip } from './MenuStatusChip'
import type { MenuScene } from './menuScene'

declare global { interface Window { __sbMenu?: () => ReturnType<MenuScene['stats']> | null } }

/**
 * The single 3D backdrop behind every screen except gameplay. It owns one canvas; the scene is created lazily (Three.js is a separate chunk),
 * follows the resolved LOOK (gameplay environment + application appearance, see menuEnv.resolveMenuLook) and the current page, and is fully disposed when it is
 * switched off, when gameplay starts (the game has its own renderer) or when the browser cannot keep the WebGL context.
 *
 * It is switched off in exactly two cases: the player chose "Menu effects: Off", or WebGL genuinely cannot run. The second is visible (MenuStatusChip),
 * retried by itself where a retry can help (a lost context usually comes back), retried when the player moves to another screen, and can be retried by hand.
 * Changing the environment or the appearance never disables it: the scene just fades into the new look.
 * A CSS gradient layer is always underneath, so without the 3D scene the interface still looks complete.
 */
export function MenuBackdrop() {
  const { page, theme, appearance } = useStore()
  const [pref, setPref] = useState<MenuFxPref>(readMenuFx)
  const [level, setLevel] = useState<MenuFxLevel | null>(() => levelFor(readMenuFx()))
  const [failure, setFailure] = useState<{ code: MenuFailCode } | null>(null)
  const [nonce, setNonce] = useState(0)                               // bumping it creates a fresh scene
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<MenuScene | null>(null)
  const autoTries = useRef(0), totalFails = useRef(0), autoTimer = useRef(0)
  const look = useMemo(() => resolveMenuLook(appearance, theme), [appearance, theme])
  const live = useRef({ page, look, level })
  live.current = { page, look, level }
  const enabled = level !== null && page !== 'play' && !failure

  // the interface colours follow the same look as the scene (menu.css animates the change)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.env = theme; root.dataset.look = look.key
    for (const [k, v] of Object.entries(lookVars(look))) root.style.setProperty(k, v)
  }, [look, theme])

  const retry = (manual: boolean) => {
    window.clearTimeout(autoTimer.current)
    if (manual) autoTries.current = 0
    setFailure(null); setNonce(n => n + 1)
  }
  const retryRef = useRef(retry); retryRef.current = retry
  useEffect(() => { registerMenuRetry(() => retryRef.current(true)); return () => { registerMenuRetry(null); window.clearTimeout(autoTimer.current) } }, [])
  useEffect(() => onMenuFx(p => { setPref(p); setLevel(levelFor(p)); autoTries.current = 0; retryRef.current(true) }), [])

  // create / dispose with `enabled`
  useEffect(() => {
    if (!enabled || !canvas.current) return
    let dead = false, ro: ResizeObserver | null = null, restoreTimer = 0, stableTimer = 0
    const cv = canvas.current
    const rm = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const fail = (code: MenuFailCode) => {
      if (dead) return
      totalFails.current++
      setFailure({ code })
      setMenuStatus({ state: 'failed', code, tries: totalFails.current })
      if (menuRetryPlan(code, autoTries.current) === 'auto') { autoTries.current++; window.clearTimeout(autoTimer.current); autoTimer.current = window.setTimeout(() => retryRef.current(false), MENU_RULES.autoRetryDelayMs) }
    }
    const move = (e: PointerEvent) => scene.current?.setPointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
    const vis = () => scene.current?.setActive(!document.hidden)
    const rmChange = () => scene.current?.setReduced(!!rm?.matches)
    setMenuStatus({ state: 'loading', level: live.current.level ?? undefined, tries: totalFails.current })
    void import('./menuScene').then(m => {
      if (dead) return
      const { page: p, look: lk, level: l } = live.current
      const s = m.createMenuScene(cv, {
        env: lk.world, palette: lk.scene, level: l ?? 'low', page: p, reduced: !!rm?.matches,
        getAudio: () => ui.menuLevels(),
        onLevels: (b, v) => { const el = document.documentElement; el.style.setProperty('--menu-bass', b.toFixed(3)); el.style.setProperty('--menu-level', v.toFixed(3)) },   // on <html>: the logo and rail glow live outside .menu-bg
        onSlow: () => { if (readMenuFx() === 'auto') { const n = stepDown(live.current.level ?? 'low'); if (n) setLevel(n) } },
        onLost: () => { if (dead) return; setMenuStatus({ state: 'restoring', tries: totalFails.current }); window.clearTimeout(restoreTimer); restoreTimer = window.setTimeout(() => fail('context-lost'), MENU_RULES.restoreWaitMs) },
        onRestored: () => { window.clearTimeout(restoreTimer); if (!dead) setMenuStatus({ state: 'on', level: live.current.level ?? undefined, tries: totalFails.current }) },
      })
      if (!s) { fail('no-webgl'); return }
      scene.current = s
      ro = new ResizeObserver(() => s.resize()); ro.observe(cv)
      setMenuStatus({ state: 'on', level: l ?? 'low', tries: totalFails.current })
      stableTimer = window.setTimeout(() => { autoTries.current = 0 }, MENU_RULES.stableAfterMs)   // a scene that stayed up has earned a fresh retry budget
    }).catch(() => fail('import-failed'))
    window.addEventListener('pointermove', move, { passive: true }); document.addEventListener('visibilitychange', vis); rm?.addEventListener?.('change', rmChange)
    window.__sbMenu = () => scene.current?.stats() ?? null
    return () => {
      dead = true; ro?.disconnect(); window.clearTimeout(restoreTimer); window.clearTimeout(stableTimer)
      window.removeEventListener('pointermove', move); document.removeEventListener('visibilitychange', vis); rm?.removeEventListener?.('change', rmChange)
      scene.current?.dispose(); scene.current = null; window.__sbMenu = undefined
    }
  }, [enabled, nonce])

  // off by choice, or during gameplay: say so (a failure keeps its own status)
  useEffect(() => { if (!failure && (level === null || page === 'play')) setMenuStatus({ state: 'off', tries: totalFails.current }) }, [level, page, failure])
  // a new screen is a natural moment to try again after a failure
  useEffect(() => { if (failure && page !== 'play' && retryOnNavigate(failure.code, totalFails.current)) retryRef.current(false) }, [page])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { scene.current?.setLook(look.world, look.scene) }, [look])
  useEffect(() => { scene.current?.setPage(page) }, [page])
  useEffect(() => { if (level) { scene.current?.setLevel(level); if (scene.current) setMenuStatus({ state: 'on', level, tries: totalFails.current }) } }, [level])

  // Keep the CSS backdrop usable even if a future page is added before its 3D pose.
  const dim = POSES[page]?.dim ?? 0.4
  return (
    <>
      <div className="menu-bg" data-page={page} data-fx={enabled ? level : 'off'} data-pref={pref} data-look={look.key} aria-hidden="true" style={{ ['--menu-dim' as string]: dim }}>
        <div className="menu-bg-css" />
        {enabled && <canvas ref={canvas} className="menu-bg-canvas" />}
        <div className="menu-bg-dim" />
        <div className="menu-bg-vignette" />
      </div>
      <MenuStatusChip />
    </>
  )
}
