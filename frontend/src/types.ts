export type TimelineRow = {
  timestamp: number
  energy: number
  low_energy: number
  low_mid_energy: number
  high_mid_energy: number
  high_energy: number
  spectral_centroid: number
  spectral_flux: number
  onset_strength: number
  is_beat: boolean
  intensity?: string | null
}

export type Segment = { start: number; end: number; label: string }

export type Visuals = {
  spectrogram: {
    n_mels: number
    columns: number
    fmax: number
    seconds_per_column: number
    db_range: number
    freqs: number[]
    data: string
  }
  waveform: { duration: number; bins: number; peaks: number[] }
}

export type Analysis = {
  contract_version: string
  library_id?: string
  song: { name: string; duration: number; trim_offset_sec?: number; truncated?: boolean; full_duration?: number }
  tempo: { bpm: number | null; confidence: number | null; reliable: boolean; method: string; pulse_strength?: number | null }
  beats: number[]
  onsets: { times: number[]; reliable: boolean; method: string }
  features: Record<string, number[]>
  intensity: {
    method: string
    reliable: boolean
    reason?: string | null
    silhouette?: number | null
    segments: Segment[]
    cluster_summary?: Record<string, { share_of_song: number; mean_energy: number; mean_centroid_hz: number }>
  }
  timeline: TimelineRow[]
  metadata: { sr: number; hop_length: number; analysis_time_sec: number; cache_hit?: boolean }
  visuals?: Visuals
}

export type LibraryMeta = {
  id: string
  name: string
  bpm: number | null
  duration: number
  beats: number
  analysed_at: string
  builtin: boolean
  best_score: number | null
  best_accuracy: number | null
  best_grade: string | null
  tap_bpm: number | null
}

export type Track = { meta: LibraryMeta; analysis: Analysis }

export type Page = 'home' | 'analyse' | 'play' | 'results' | 'library' | 'settings' | 'battle' | 'leaderboard'
export type ChartMode = 'half' | 'normal' | 'double'
export type Difficulty = 'easy' | 'normal' | 'hard'
export type Variety = 'fresh' | 'fixed' | 'replay'
export type Grade = 'ANOMALY' | 'EXCEPTIONAL' | 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS'

export type Note = { id: number; time: number; lane: number; kind: 'beat' | 'onset'; tier?: number }
export type Judgement = { id: number; lane: number; noteTime: number; offsetMs: number | null; grade: Grade }

export type RunResult = {
  trackId: string
  name: string
  difficulty: Difficulty
  mode: ChartMode
  auto: boolean
  seed: number | null
  judgements: Judgement[]
  score: number
  maxCombo: number
  accuracy: number
  grade: string
  duration: number
  segments: Segment[]
  highlight?: { start: number; end: number }   // Highlight Mode run: a section of the song, rebased to 0
  runId?: string                               // one id per completed run: the leaderboard server ignores a repeated id
}
