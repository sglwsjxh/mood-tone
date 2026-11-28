// 概率信号：先掷骰子，中了才改情绪
// 数据驱动，规则写在 data/signals.json

export interface SignalRule {
  id: string
  chance?: number
  when?: {
    minGapHours?: number
    pattern?: string
    shortStreak?: number
    maxLen?: number
    flag?: string
  }
  outcomes?: Record<string, number>
  random?: boolean
  reason?: string
}

export interface SignalData {
  rules?: SignalRule[]
  cooldownMs?: number
  allEmotions?: string[]
}

export interface SignalResult {
  emotion: string
  reason: string
  signal: string
}

function pickWeightedMap(map: Record<string, number>): string {
  const entries = Object.entries(map)
  if (!entries.length) return 'content'
  const total = entries.reduce((a, [, w]) => a + w, 0)
  let r = Math.random() * total
  for (const [k, w] of entries) { r -= w; if (r <= 0) return k }
  return entries[0][0]
}

export function createSignalLayer({ data }: { data: SignalData }) {
  const RULES = data.rules || []
  const COOLDOWN = Number(data.cooldownMs ?? 600000)
  const ALL_EMOTIONS = data.allEmotions || null

  function infer({ text = '', recentTexts = [], gapHours = 0, flags = {}, fired = {}, now = Date.now() }: { text?: string; recentTexts?: string[]; gapHours?: number; flags?: Record<string, boolean>; fired?: Record<string, number>; now?: number }): SignalResult | null {
    const t = String(text || '')
    for (const rule of RULES) {
      const at = Number(fired?.[rule.id] || 0)
      if (at && now - at <= COOLDOWN) continue

      const when = rule.when || {}
      if (typeof when.minGapHours === 'number' && gapHours < when.minGapHours) continue
      if (when.flag && !flags[when.flag]) continue
      if (typeof when.pattern === 'string' && !new RegExp(when.pattern).test(t)) continue
      if (when.shortStreak) {
        const need = when.shortStreak
        const maxLen = Number(when.maxLen ?? 4)
        const tail = (recentTexts || []).slice(-need)
        if (tail.length < need || !tail.every((x) => String(x).trim().length > 0 && String(x).trim().length <= maxLen)) continue
      }

      if (Math.random() >= Number(rule.chance ?? 0)) continue

      let emotion: string
      if (rule.random) {
        const pool = ALL_EMOTIONS || ['curious', 'excited', 'lonely', 'worried', 'proud', 'affectionate', 'bored', 'amused', 'content', 'jealous', 'clingy', 'expectant', 'letdown', 'hungry', 'angry']
        emotion = pool[Math.floor(Math.random() * pool.length)]
      } else {
        emotion = pickWeightedMap(rule.outcomes || { content: 1 })
      }
      const reason = String(rule.reason || '').replace('{gap}', String(Math.round(gapHours)))
      return { emotion, reason, signal: rule.id }
    }
    return null
  }

  return { infer }
}
