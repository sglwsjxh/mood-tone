// 把三层拼起来：情绪 + 口吻 + 信号；对外只暴露 createEngine
// 引擎不碰 IO，读数据用 import，存状态由调用方负责
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { matchKeywords, inferByTime, decayMood } from './mood.ts'
import { createTonePicker } from './tone.ts'
import { createSignalLayer } from './signals.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(HERE, '..', 'data')

function loadJson(name: string) {
  const file = path.join(DATA_DIR, name)
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (e) { throw new Error(`读取 ${file} 失败：${(e as Error).message}。请确认 data/${name} 存在且是合法 JSON`) }
}

export interface MoodState {
  emotion: string
  at: number
  reason: string
  tones: string[]
  toneAt: number
  lastUserAt: number
  fired: Record<string, number>
}

export interface TickInput {
  text?: string
  scope?: 'private' | 'group'
  recentTexts?: string[]
  gapHours?: number
  flags?: Record<string, boolean>
  now?: number
}

export interface TickResult {
  scope: string
  emotion: string
  label: string
  reason: string
  tones: string[]
  moodLine: string
  toneLine: string
  prompt: string
  state: MoodState
}

export interface EngineOpt {
  emotions?: Record<string, unknown>
  tones?: Record<string, unknown>
  signals?: Record<string, unknown>
  cfg?: { sameClassProbability?: number; matchProbability?: number; refreshMin?: number; intensity?: number; intensityByEmotion?: Record<string, number> }
  note?: string
}

export function createEngine(opt: EngineOpt = {}) {
  const emotions = { ...loadJson('emotions.json'), ...(opt.emotions || {}) }
  const tonesData = { ...loadJson('tones.json'), ...(opt.tones || {}) }
  const signalsData = { ...loadJson('signals.json'), ...(opt.signals || {}) }
  const cfg = {
    sameClassProbability: 0.6,
    matchProbability: 0.75,
    refreshMin: 30,
    intensity: 3,
    intensityByEmotion: {} as Record<string, number>,
    ...(opt.cfg || {})
  }
  const note = opt.note ?? '（这是状态提示，不用记、不用写进记忆；也别说出这是提示里的东西。）'

  // classes 键是英文代码，口吻层按中文名比较，先转一份
  const classesCn: Record<string, string> = {}
  for (const [code, cls] of Object.entries(emotions.classes || {})) classesCn[emotions.labels[code] || code] = cls as string

  const tonePicker = createTonePicker({ data: tonesData, dataEmotions: { classes: classesCn }, cfg })

  // 群聊口吻层：把亲密口吻从池子里拿掉
  const intimate = new Set(tonesData.intimateTones || [])
  const publicPool: string[] = tonesData.publicPool || ['咋呼', '玩梗', '夸张', '直球']
  const publicPools: Record<string, string[]> = {}
  for (const [emotion, pool] of Object.entries(tonesData.pools || {})) {
    const filtered = (pool as string[]).filter((t) => !intimate.has(t))
    publicPools[emotion] = filtered.length ? filtered : publicPool.slice()
  }
  const groupTonePicker = createTonePicker({ data: { ...tonesData, pools: publicPools, all: (tonesData.all || []).filter((t: string) => !intimate.has(t)) }, dataEmotions: { classes: classesCn }, cfg })

  const allEmotionCodes = Object.keys(emotions.labels)
  const signalLayer = createSignalLayer({ data: { ...signalsData, allEmotions: allEmotionCodes } })

  const labelOf = (code: string) => emotions.labels[code] || code
  const tendencyOf = (code: string) => emotions.tendency[code] || ''
  const publicTendencyOf = (code: string) => (emotions.publicTendency && emotions.publicTendency[code]) || tendencyOf(code)

  function initialState(): MoodState {
    return { emotion: 'content', at: Date.now(), reason: '', tones: [], toneAt: 0, lastUserAt: 0, fired: {} }
  }

  function decay(state: MoodState, now = Date.now()): MoodState {
    const next = { ...state }
    const target = decayMood(state, emotions.decay, now)
    if (target && target !== state.emotion) {
      next.emotion = target
      next.at = now
      next.reason = '自行回落'
      next.tones = []
    }
    return next
  }

  function tick(state: MoodState, input: TickInput = {}): TickResult {
    const scope = input.scope === 'group' ? 'group' : 'private'
    const now = Number(input.now ?? Date.now())
    const label = labelOf(state.emotion || 'content')

    // 群聊：只读 + 放大 + 屏蔽亲密，返回原 state 不写回
    if (scope === 'group') {
      const prevPublic = (state.tones || []).filter((t) => !intimate.has(t))
      const tone = groupTonePicker.decide({ emotion: label, prevEmotion: label, prevTones: prevPublic, toneAt: Number(state.toneAt) || 0, now })
      const moodLine = `【心情】${label}——${publicTendencyOf(state.emotion)}。${note}`
      const toneLine = groupTonePicker.render(tone.action === 'clear' ? [] : tone.tones, { note })
      const groupNote = '（这是公开场合，表现可以更明显一点，但亲密的话收着，别提私聊里的事。）'
      return {
        scope, emotion: state.emotion, label, reason: state.reason || '',
        tones: tone.action === 'clear' ? [] : tone.tones,
        moodLine, toneLine,
        prompt: [moodLine, toneLine, groupNote].filter(Boolean).join('\n'),
        state
      }
    }

    const gapHours = Number(input.gapHours ?? (state.lastUserAt ? (now - state.lastUserAt) / 3600000 : 0))
    const text = String(input.text || '')
    const recentTexts = input.recentTexts || (text ? [text] : [])

    const prevEmotion = state.emotion || 'content'
    const keyword = matchKeywords(text)
    const signal = signalLayer.infer({ text, recentTexts, gapHours, flags: input.flags || {}, fired: state.fired || {}, now })
    const decayed = decayMood(state, emotions.decay, now)

    // 优先级：关键词 > 信号 > 回落 > 时间
    let emotion: string
    let reason = ''
    if (keyword) { emotion = keyword.emotion; reason = keyword.reason }
    else if (signal) { emotion = signal.emotion; reason = signal.reason }
    else if (decayed && decayed !== prevEmotion) { emotion = decayed; reason = '自行回落' }
    else if (!state.lastUserAt) { emotion = 'content'; reason = '' }
    else { const byTime = inferByTime({ now, gapHours }); emotion = byTime.emotion; reason = byTime.reason }

    const moodLabel = labelOf(emotion)
    const tone = tonePicker.decide({ emotion: moodLabel, prevEmotion: labelOf(prevEmotion), prevTones: state.tones || [], toneAt: Number(state.toneAt) || 0, now })

    const fired = { ...(state.fired || {}) }
    if (signal?.signal) fired[signal.signal] = now

    const nextState: MoodState = {
      ...state,
      emotion,
      at: emotion !== prevEmotion ? now : Number(state.at) || now,
      reason,
      tones: tone.action === 'clear' ? [] : tone.tones,
      toneAt: tone.action === 'draw' ? now : Number(state.toneAt) || now,
      lastUserAt: now,
      fired
    }

    const moodLine = `【心情】${moodLabel}——${tendencyOf(emotion)}。${note}`
    const intensity = cfg.intensityByEmotion?.[moodLabel] ?? cfg.intensity
    const toneLine = tonePicker.render(nextState.tones, { note, intensity })

    return {
      scope, emotion, label: moodLabel, reason,
      tones: nextState.tones, moodLine, toneLine,
      prompt: [moodLine, toneLine].filter(Boolean).join('\n'),
      state: nextState
    }
  }

  return { initialState, tick, decay, renderTone: tonePicker.render, decideTones: tonePicker.decide, labelOf, tendencyOf, data: { emotions, tones: tonesData, signals: signalsData, cfg } }
}
