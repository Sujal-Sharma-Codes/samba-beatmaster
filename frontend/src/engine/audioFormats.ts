/**
 * Which files the Import station accepts. The server reads anything ffmpeg can (it takes the audio of a video too) and checks the file's
 * bytes, not its name: websites serve MP3 as "audio/mpeg", so the file is often called .mpeg / .mpga / .mp2 and is really an MP3.
 */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'mp4', 'mpeg', 'mpg', 'mpga', 'mp2', 'wma', 'weba', 'webm', 'mka'] as const

/** The short list shown on the page. */
export const FORMAT_CHIPS = ['MP3', 'MPEG', 'WAV', 'FLAC', 'OGG', 'M4A'] as const

/** Value for <input accept>: the extensions, plus audio and the MPEG/MP4 video types some systems label these files with. */
export const ACCEPT_ATTR = ['audio/*', 'video/mpeg', 'video/mp4', ...AUDIO_EXTENSIONS.map(e => '.' + e)].join(',')

const EXT = new RegExp(`\\.(${AUDIO_EXTENSIONS.join('|')})$`, 'i')

/** Accept by extension, or by the type the system reports (audio/*, video/mpeg, video/mp4 ...). Anything else is refused before upload. */
export function isAcceptedFile(name: string, type: string): boolean {
  return EXT.test(name) || /^audio\//i.test(type) || /^video\/(mpeg|mp4|x-mpeg|webm)$/i.test(type)
}
