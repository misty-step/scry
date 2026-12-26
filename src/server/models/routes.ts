/** The only place models are named. intent/models.md says why each was chosen. */
export interface Route { model: string; effort?: 'none' | 'low' | 'medium' | 'high'; max: number; timeout: number; /** Held against the allowance until the real cost is known, in millionths of a dollar. */ hold: number; kind: 'judge' | 'draft' | 'speech'; /** Dollars for a million tokens in and out: only for calls that may be cut short, which never say what they cost. */ price?: readonly [number, number] }

// The same reader takes documents, pictures, audio and video. Long recordings need more output space.
const READER = 'google/gemini-helium';
export const ROUTES = {
  judge: { model: 'typesafe/jev-1.16', max: 0, timeout: 3_000, hold: 500, kind: 'judge' },
  sort: { model: 'typesafe/jev-1.16', max: 0, timeout: 6_000, hold: 500, kind: 'judge' },
  judge_again: { model: 'anthropic/claude-haiku-5.5', effort: 'none', max: 400, timeout: 8_000, hold: 1_000, kind: 'judge' },
  remark: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 400, timeout: 15_000, hold: 5_000, kind: 'judge' },
  hint: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 400, timeout: 10_000, hold: 5_000, kind: 'judge' },
  outline: { model: 'anthropic/claude-opus-5.6', effort: 'low', max: 16_000, timeout: 170_000, hold: 120_000, kind: 'draft', price: [4, 20] },
  list: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 32_000, timeout: 170_000, hold: 60_000, kind: 'draft', price: [2, 10] },
  write: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 6_000, timeout: 90_000, hold: 25_000, kind: 'draft', price: [2, 10] },
  check: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 5_000, timeout: 60_000, hold: 20_000, kind: 'draft' },
  reword: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 3_000, timeout: 40_000, hold: 12_000, kind: 'draft' },
  skim: { model: 'anthropic/claude-haiku-5.5', effort: 'none', max: 8_000, timeout: 60_000, hold: 8_000, kind: 'draft' },
  cut: { model: 'anthropic/claude-haiku-5.5', effort: 'none', max: 8_000, timeout: 40_000, hold: 4_000, kind: 'draft', price: [0.1, 0.5] },
  steps: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 14_000, timeout: 170_000, hold: 110_000, kind: 'draft', price: [2, 10] },
  scenes: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 4_000, timeout: 90_000, hold: 25_000, kind: 'draft', price: [2, 10] },
  engrave: { model: 'microsoft/mai-image-2.7-flash', max: 0, timeout: 90_000, hold: 20_000, kind: 'draft' },
  look: { model: 'google/gemini-decision-2', max: 0, timeout: 25_000, hold: 2_000, kind: 'judge' },
  steps_shipped: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 16_000, timeout: 280_000, hold: 125_000, kind: 'draft', price: [2, 10] },
  play: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 14_000, timeout: 170_000, hold: 90_000, kind: 'draft', price: [2, 10] },
  help: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 12_000, timeout: 120_000, hold: 70_000, kind: 'draft', price: [2, 10] },
  talk: { model: 'anthropic/claude-sonnet-5.6', effort: 'low', max: 1_500, timeout: 40_000, hold: 25_000, kind: 'draft', price: [2, 10] },
  change: { model: 'anthropic/claude-haiku-5.5', effort: 'low', max: 1_500, timeout: 40_000, hold: 4_000, kind: 'draft', price: [0.1, 0.5] },
  read: { model: READER, effort: 'low', max: 32_000, timeout: 170_000, hold: 90_000, kind: 'draft' },
  watch: { model: READER, effort: 'low', max: 60_000, timeout: 170_000, hold: 120_000, kind: 'draft' },
  see: { model: READER, max: 2_500, timeout: 40_000, hold: 15_000, kind: 'judge' },
  picture: { model: 'google/gemini-nano-banana-3', max: 0, timeout: 120_000, hold: 80_000, kind: 'draft' },
  alike: { model: 'google/gemini-embedding-2', max: 0, timeout: 20_000, hold: 500, kind: 'draft' },
  speak: { model: 'inworld/inworld-tts-2-flash', max: 0, timeout: 30_000, hold: 6_000, kind: 'speech' },
  hear: { model: 'microsoft/mai-transcribe-2.5', max: 0, timeout: 30_000, hold: 3_000, kind: 'speech' },
} as const satisfies Record<string, Route>;
export type RouteName = keyof typeof ROUTES;

/**
 * What a provider may do with what it is sent: never collect it, and forget it as soon as it has answered. Sonnet and Opus only promise
 * the first. With both asked of them, Sonnet starts a second later and Opus does not answer at all (measured in December 2026).
 */
export const privacy = (model: string) => ({ data_collection: 'deny', ...(/claude-(?:sonnet|opus)/.test(model) ? {} : { zdr: true }) });
