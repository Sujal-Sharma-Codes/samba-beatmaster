import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { networkInterfaces } from 'node:os'

// LAN mode (set by run_web.bat / run_web.sh, or `dev:lan`): listen on every network interface so a second device on the
// same Wi-Fi can open the game, and open the browser on this computer's LAN address (not 127.0.0.1) so the
// "copy invitation" link and the QR code work.
const LAN = process.env.SAMBA_MP_LAN === '1'

function lanIp(): string | undefined {
  const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2)
  const found: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family !== 'IPv4' || n.internal) continue
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) found.push(n.address)
    }
  }
  return found.sort((a, b) => rank(a) - rank(b))[0]
}

const ip = LAN ? lanIp() : undefined
if (LAN) console.log(ip ? `\n  LAN mode. Open this on BOTH devices:  http://${ip}:5173\n` : '\n  LAN mode, but no Wi-Fi/LAN address was found. Check that this computer is connected to the network.\n')

export default defineConfig({
  plugins: [react()],
  define: { __SAMBA_LAN_IP__: JSON.stringify(ip ?? '') },   // lets a page opened as localhost on the host use the SAME battle-server address as the other device
  server: {
    port: 5173,
    strictPort: true,
    host: LAN ? '0.0.0.0' : '127.0.0.1',
    allowedHosts: true,                       // Vite 6 rejects unknown Host names (e.g. http://MY-PC:5173); IP addresses were always fine
    open: LAN && ip ? `http://${ip}:5173` : true,
  },
})
