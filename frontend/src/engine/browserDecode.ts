/**
 * Last-resort decoding in the BROWSER. Some computers block the small decoder program (ffmpeg) the server uses for unusual or damaged MP3 / MPEG files
 * ("an application control policy has blocked this file"). The browser can already decode every format it can play, so when the server cannot read a
 * file we decode it here and send plain WAV instead. WAV needs no helper program on the server.
 */
const MAX_SECONDS = 20 * 60

export function wavFromChannel(samples: Float32Array, sampleRate: number): Blob {
  const n = samples.length
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) {
    const x = samples[i]
    const c = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0          // damaged samples become silence, never noise
    v.setInt16(44 + i * 2, c < 0 ? c * 0x8000 : c * 0x7fff, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

export async function decodeToWavFile(file: File): Promise<File> {
  const AC = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)
  if (!AC) throw new Error('This browser cannot decode audio.')
  const ctx = new AC()
  let decoded: AudioBuffer
  try { decoded = await ctx.decodeAudioData(await file.arrayBuffer()) }
  catch { throw new Error('The browser could not read this file either.') }
  finally { try { await ctx.close() } catch { /* already closed */ } }
  if (decoded.duration > MAX_SECONDS) throw new Error('This file is longer than 20 minutes.')
  // mono, 44.1 kHz for songs up to 6 minutes (good for playing), 22.05 kHz for longer ones (keeps the upload small)
  const rate = decoded.duration <= 360 ? 44100 : 22050
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate)   // mixing down and resampling both happen here
  const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start()
  const rendered = await off.startRendering()
  const base = file.name.replace(/\.[^.]+$/, '').replace(/\.(mp3|mpeg|mpga|mp2)$/i, '')
  return new File([wavFromChannel(rendered.getChannelData(0), rate)], `${base}.wav`, { type: 'audio/wav' })
}
