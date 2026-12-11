/** The browser's profile, as a tiny observable store for React (useSyncExternalStore). The rules live in profile.ts. */
import { useSyncExternalStore } from 'react'
import type { Profile, Stores } from './profile'
import { createProfile, loadProfile, markWelcomed, renameProfile, resetProfile, welcomedThisSession } from './profile'

const stores = (): Stores => {
  let local: Storage | null = null, session: Storage | null = null
  try { local = window.localStorage } catch { /* blocked */ }
  try { session = window.sessionStorage } catch { /* blocked */ }
  return { local, session }
}

type Snap = { profile: Profile | null; welcomed: boolean }
let memory: Profile | null = null                        // used when the browser refuses to store anything: the profile lasts for this page
let snap: Snap = (() => { const s = stores(); const p = loadProfile(s); return { profile: p, welcomed: welcomedThisSession(s) } })()
const subs = new Set<() => void>()
const emit = (profile: Profile | null, welcomed: boolean) => { snap = { profile, welcomed }; subs.forEach(f => f()) }

export const profileStore = {
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  get: () => snap,
  /** Saved profile, falling back to the in-memory one when storage is unavailable. */
  current: () => snap.profile,
  create(name: string, remember: boolean): Profile | null {
    const s = stores()
    const p = createProfile(s, name, remember)
    if (p) { memory = p; markWelcomed(s); emit(loadProfile(s) ?? p, true) }
    return p
  },
  rename(name: string): Profile | null {
    const s = stores()
    const p = renameProfile(s, name) ?? (memory && name.trim() ? { ...memory, name: name.trim().slice(0, 16) } : null)
    if (p) { memory = p; emit(p, snap.welcomed) }
    return p
  },
  reset() { resetProfile(stores()); memory = null; emit(null, false) },
  welcome() { markWelcomed(stores()); emit(snap.profile, true) },
}

export const useProfile = () => useSyncExternalStore(profileStore.subscribe, profileStore.get)
