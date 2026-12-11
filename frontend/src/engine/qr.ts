/**
 * A small, dependency-free QR Code encoder, bundled locally: nothing is sent anywhere, and it works offline.
 * Scope on purpose: byte mode (UTF-8), error-correction level M, versions 1 to 10 (up to 213 bytes), which is far more than a
 * join link needs. Returns the module matrix; the caller draws it. Tested by decoding the output with an independent decoder.
 */

// ---- Reed-Solomon over GF(256), primitive polynomial 0x11D ----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256)
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] }
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]])

function rsGenerator(degree: number): number[] {
  let g = [1]
  for (let i = 0; i < degree; i++) {
    const next = new Array(g.length + 1).fill(0)
    for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]) }
    g = next
  }
  return g
}
function rsRemainder(data: number[], degree: number): number[] {
  const gen = rsGenerator(degree)
  const rem = new Array(degree).fill(0)
  for (const d of data) {
    const factor = d ^ rem.shift()!
    rem.push(0)
    for (let i = 0; i < degree; i++) rem[i] ^= mul(gen[i + 1], factor)
  }
  return rem
}

// ---- version tables, level M: [ec codewords per block, blocks with `short` data codewords, blocks with `short+1`] ----
const M_TABLE: Record<number, { ec: number; short: number; nShort: number; nLong: number }> = {
  1: { ec: 10, short: 16, nShort: 1, nLong: 0 }, 2: { ec: 16, short: 28, nShort: 1, nLong: 0 }, 3: { ec: 26, short: 44, nShort: 1, nLong: 0 },
  4: { ec: 18, short: 32, nShort: 2, nLong: 0 }, 5: { ec: 24, short: 43, nShort: 2, nLong: 0 }, 6: { ec: 16, short: 27, nShort: 4, nLong: 0 },
  7: { ec: 18, short: 31, nShort: 4, nLong: 0 }, 8: { ec: 22, short: 38, nShort: 2, nLong: 2 }, 9: { ec: 22, short: 36, nShort: 3, nLong: 2 },
  10: { ec: 26, short: 43, nShort: 4, nLong: 1 },
}
const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] }
const dataCapacity = (v: number) => { const t = M_TABLE[v]; return t.short * t.nShort + (t.short + 1) * t.nLong }
/** The most bytes encodeQr() accepts: version 10 holds 216 data codewords = 1728 bits, minus the 4-bit mode and the 16-bit length = 1704 bits = 213 bytes. */
export const QR_MAX_BYTES = Math.floor((dataCapacity(10) * 8 - 4 - 16) / 8)

function utf8(text: string): number[] { return Array.from(new TextEncoder().encode(text)) }

export type QrMatrix = { size: number; version: number; modules: boolean[][] }

/** Encode `text`; throws if it does not fit (more than 213 bytes). */
export function encodeQr(text: string): QrMatrix {
  const bytes = utf8(text)
  let version = 0
  for (let v = 1; v <= 10; v++) { const lenBits = v < 10 ? 8 : 16; if (4 + lenBits + bytes.length * 8 <= dataCapacity(v) * 8) { version = v; break } }
  if (!version) throw new Error('QR: text too long')
  const size = version * 4 + 17

  // ---- bit stream: mode 0100, length, data, terminator, padding ----
  const bits: number[] = []
  const put = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1) }
  put(0b0100, 4); put(bytes.length, version < 10 ? 8 : 16); bytes.forEach(b => put(b, 8))
  const cap = dataCapacity(version) * 8
  put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0)
  const data: number[] = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  for (let pad = 0xec; data.length < dataCapacity(version); pad ^= 0xec ^ 0x11) data.push(pad)

  // ---- split into blocks, add error correction, interleave ----
  const t = M_TABLE[version]
  const blocks: { d: number[]; e: number[] }[] = []
  let pos = 0
  for (let i = 0; i < t.nShort + t.nLong; i++) {
    const len = i < t.nShort ? t.short : t.short + 1
    const d = data.slice(pos, pos + len); pos += len
    blocks.push({ d, e: rsRemainder(d, t.ec) })
  }
  const out: number[] = []
  for (let i = 0; i < t.short + 1; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i])
  for (let i = 0; i < t.ec; i++) for (const b of blocks) out.push(b.e[i])

  // ---- function patterns ----
  const mod: (boolean | null)[][] = Array.from({ length: size }, () => new Array(size).fill(null))
  const fn: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false))
  const setFn = (r: number, c: number, v: boolean) => { mod[r][c] = v; fn[r][c] = true }
  const finder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr, c = c0 + dc; if (r < 0 || c < 0 || r >= size || c >= size) continue
      const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
      setFn(r, c, inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)))
    }
  }
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0)
  for (let i = 8; i < size - 8; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0) }
  const al = ALIGN[version]
  for (const r of al) for (const c of al) {
    if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setFn(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1)
  }
  setFn(size - 8, 8, true)                                                  // the dark module
  // reserve format areas (filled per mask below) and version areas
  const formatCells: [number, number][][] = [[], []]
  for (let i = 0; i < 15; i++) {
    formatCells[0].push(i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i])
    formatCells[1].push(i < 8 ? [8, size - 1 - i] : [size - 15 + i, 8])
  }
  for (const list of formatCells) for (const [r, c] of list) setFn(r, c, false)
  if (version >= 7) {
    let rem = version; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const vbits = (version << 12) | rem
    for (let i = 0; i < 18; i++) { const bit = ((vbits >>> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3); setFn(a, b, bit); setFn(b, a, bit) }
  }

  // ---- place data bits in the zig-zag ----
  const allBits: number[] = []; out.forEach(b => put2(allBits, b, 8))
  for (let i = 0; i < (version === 1 ? 0 : version <= 6 ? 7 : 0); i++) allBits.push(0)       // remainder bits
  let k = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const c = right - j, up = ((right + 1) & 2) === 0, r = up ? size - 1 - vert : vert
      if (!fn[r][c]) { mod[r][c] = k < allBits.length ? allBits[k] === 1 : false; k++ }
    }
  }

  // ---- choose the mask with the lowest penalty ----
  const MASKS = [(r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0, (_: number, c: number) => c % 3 === 0, (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0]
  const build = (mask: number): boolean[][] => {
    const g = mod.map((row, r) => row.map((v, c) => (fn[r][c] ? !!v : !!v !== MASKS[mask](r, c))))
    const fbits = formatBits(mask)
    for (let i = 0; i < 15; i++) { const bit = ((fbits >>> i) & 1) === 1; for (const list of formatCells) { const [r, c] = list[i]; g[r][c] = bit } }
    return g
  }
  let best = build(0), bestScore = penalty(best), bestMask = 0
  for (let m = 1; m < 8; m++) { const g = build(m), s = penalty(g); if (s < bestScore) { best = g; bestScore = s; bestMask = m } }
  void bestMask
  return { size, version, modules: best }
}

function put2(arr: number[], val: number, n: number) { for (let i = n - 1; i >= 0; i--) arr.push((val >>> i) & 1) }

/** 15-bit format information for level M (bits 00) and the mask */
function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask
  let rem = data; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

function penalty(g: boolean[][]): number {
  const n = g.length; let p = 0
  const runs = (get: (i: number, j: number) => boolean) => {
    for (let i = 0; i < n; i++) {
      let run = 1
      for (let j = 1; j < n; j++) { if (get(i, j) === get(i, j - 1)) run++; else { if (run >= 5) p += 3 + (run - 5); run = 1 } }
      if (run >= 5) p += 3 + (run - 5)
    }
  }
  runs((i, j) => g[i][j]); runs((i, j) => g[j][i])
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = g[r][c]; if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) p += 3 }
  const pat = [true, false, true, true, true, false, true, false, false, false, false], rpat = [...pat].reverse()
  const match = (get: (k: number) => boolean, start: number, q: boolean[]) => q.every((v, k) => get(start + k) === v)
  for (let i = 0; i < n; i++) for (let j = 0; j <= n - 11; j++) {
    if (match(k => g[i][k], j, pat) || match(k => g[i][k], j, rpat)) p += 40
    if (match(k => g[k][i], j, pat) || match(k => g[k][i], j, rpat)) p += 40
  }
  let dark = 0; for (const row of g) for (const v of row) if (v) dark++
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10
  return p
}

/** SVG path data for the dark modules (one path, no gaps), with a 4-module quiet zone. */
export function qrSvgPath(m: QrMatrix, quiet = 4): { d: string; view: number } {
  let d = ''
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.modules[r][c]) d += `M${c + quiet} ${r + quiet}h1v1h-1z`
  return { d, view: m.size + quiet * 2 }
}
