// Import station: which files are accepted. The reported bug: audio downloaded from websites is called .mpeg and was refused.
import { ACCEPT_ATTR, AUDIO_EXTENSIONS, FORMAT_CHIPS, isAcceptedFile } from '../src/engine/audioFormats'
let pass = 0, fail = 0
const ok = (n: string, c: boolean, d?: unknown) => { if (c) { pass++; console.log('  ok  ', n) } else { fail++; console.log('  FAIL', n, d === undefined ? '' : JSON.stringify(d)) } }
for (const [name, type] of [['song.mp3', 'audio/mpeg'], ['song.mpeg', 'video/mpeg'], ['song.mpeg', ''], ['Song.MPEG', 'audio/mpeg'], ['x.mpga', ''], ['x.mpg', 'video/mpeg'], ['x.mp2', ''], ['x.wav', 'audio/wav'], ['x.flac', ''], ['x.m4a', 'audio/x-m4a'], ['x.ogg', 'audio/ogg'], ['x.opus', ''], ['x.aac', 'audio/aac'], ['x.mp4', 'video/mp4'], ['x.wma', ''], ['weird-name', 'audio/mpeg'], ['x.dat', 'video/mpeg']] as const)
  ok(`accepts ${name} (${type || 'no type'})`, isAcceptedFile(name, type))
for (const [name, type] of [['notes.txt', 'text/plain'], ['photo.png', 'image/png'], ['a.pdf', 'application/pdf'], ['x.exe', 'application/octet-stream'], ['song.mp3.txt', 'text/plain'], ['mpeg', '']] as const)
  ok(`refuses ${name}`, !isAcceptedFile(name, type))
ok('the picker lists MPEG', ACCEPT_ATTR.includes('.mpeg') && ACCEPT_ATTR.includes('video/mpeg') && AUDIO_EXTENSIONS.includes('mpeg'))
ok('MPEG is on the page', (FORMAT_CHIPS as readonly string[]).includes('MPEG'))
console.log(`\n${fail ? `${pass} of ${pass + fail} passed, ${fail} FAILED` : `all ${pass} checks passed`}`); process.exit(fail ? 1 : 0)
