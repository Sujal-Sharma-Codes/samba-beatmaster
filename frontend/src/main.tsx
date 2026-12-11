import React from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/orbitron/600.css'
import '@fontsource/orbitron/800.css'
import '@fontsource/manrope/400.css'
import '@fontsource/manrope/600.css'
import '@fontsource/manrope/800.css'
import '@fontsource/dm-mono/400.css'
import '@fontsource/bungee/400.css'
import '@fontsource/monoton/400.css'
import '@fontsource/rubik-glitch/400.css'
import '@fontsource/audiowide/400.css'
import './styles.css'
import './ember.css'
import './menu.css'
import { App } from './App'
import { applyAppearance, readStoredAppearance } from './engine/appearance'

applyAppearance(readStoredAppearance())      // before the first paint, so Ember Flow never flashes the violet look first

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
