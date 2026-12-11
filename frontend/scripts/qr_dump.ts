import { encodeQr } from '../src/engine/qr'
const texts: string[] = []
for (const n of [1, 10, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213]) texts.push(('http://192.168.1.20:5173/?battleRoom=XYURM#' + 'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(8)).slice(0, n).padEnd(n, 'x'))
texts.push('http://192.168.1.20:5173/?battleRoom=XYURM', 'http://10.0.0.7:5173/?battleRoom=K3M9T', 'http://exhibit-pc.local:5173/?battleRoom=AB5C8', 'Samba — ünïcode ✓')
console.log(JSON.stringify(texts.map(t => { const m = encodeQr(t); return { text: t, version: m.version, rows: m.modules.map(r => r.map(v => (v ? '1' : '0')).join('')) } })))
