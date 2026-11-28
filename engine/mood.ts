// 情绪层：16 种情绪、关键词判定、时间判定、到期回落
// 纯函数，数据由 engine 传入；情绪存英文代码，给人看用中文
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export interface KeywordRule {
  emotion: string
  reason: string
  pattern: string
  flags?: string
  skipIf?: string
}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const KEYWORDS_FILE = path.join(HERE, '..', 'data', 'keywords.json')

function loadKeywordRules(): KeywordRule[] | null {
  try {
    const raw = JSON.parse(readFileSync(KEYWORDS_FILE, 'utf8'))
    const list: KeywordRule[] = Array.isArray(raw?.rules) ? raw.rules : Array.isArray(raw) ? raw : []
    return list.filter((r) => r && r.pattern && r.emotion).length ? list : null
  } catch { return null }
}

// 确定性伪随机，一天内同 key 结果固定，避免情绪每轮横跳
export function stablePick(now: number, key: string): number {
  let h = 2166136261
  const seed = `${Math.floor(now / 86400000)}|${key}`
  for (let i = 0; i < seed.length; i += 1) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  return ((h >>> 0) % 1000) / 1000
}

// 关键词判定，顺序即优先级，前面赢
export function matchKeywords(text: string, rules: KeywordRule[] = loadKeywordRules() ?? DEFAULT_KEYWORD_RULES): { emotion: string; reason: string } | null {
  const t = String(text ?? '').trim()
  if (!t) return null
  for (const rule of rules) {
    if (rule.skipIf && new RegExp(rule.skipIf, rule.flags || '').test(t)) continue
    if (new RegExp(rule.pattern, rule.flags || '').test(t)) return { emotion: rule.emotion, reason: rule.reason }
  }
  return null
}

export const DEFAULT_KEYWORD_RULES: KeywordRule[] = [
  { emotion: 'affectionate', reason: '他刚说了好听的话', pattern: '好看|可爱|漂亮|乖|喜欢你|想你了|宝贝|宝宝|爱你|表白|在一起|嫁给我|亲亲|我的女人' },
  { emotion: 'jealous', reason: '他提到别的女生', pattern: '那个女生|别的女|学姐|女同学|前女友' },
  { emotion: 'letdown', reason: '他回得很敷衍', pattern: '^(嗯|哦|额|啊|随便|都行|还行|不知道|emmm?)[。.!！~～ ]*$', flags: 'i' },
  { emotion: 'worried', reason: '他说他不舒服', pattern: '累|困|加班|没睡|熬夜|不舒服|不太舒服|不太爽|不爽|头疼|难受|没吃', skipIf: '不累|不困|不难受|不疼|没事|好多了|好点(了|儿)?|没说不舒服|没说不累|没说不困|没有不舒服|没不舒服|不难受了' },
  { emotion: 'letdown', reason: '计划泡汤了', pattern: '取消|不去了|改天|算了|不聊了' },
  { emotion: 'curious', reason: '他说了我不懂的事', pattern: '为什么|原理|怎么做到|教我|你懂' },
  { emotion: 'amused', reason: '他把我逗笑了', pattern: '哈哈|笑死|绷不住|乐' },
  { emotion: 'expectant', reason: '他说了约定', pattern: '约好|明天|到点|说好|答应' }
]

// 没命中关键词时，看隔了多久和几点决定心情
export function inferByTime({ now = Date.now(), gapHours = 0, nightHours = [22, 2] }: { now?: number; gapHours?: number; nightHours?: number[] } = {}): { emotion: string; reason: string } {
  const hour = new Date(now).getHours()
  const [start, end] = nightHours
  const isNight = start < end ? (hour >= start && hour < end) : (hour >= start || hour < end)

  if (gapHours >= 24) return stablePick(now, 'd') < 0.7
    ? { emotion: 'letdown', reason: '一整天没怎么聊' }
    : { emotion: 'lonely', reason: '有点想他' }
  if (gapHours >= 8) return stablePick(now, 'c') < 0.65
    ? { emotion: 'clingy', reason: '隔了好久没说话' }
    : { emotion: 'affectionate', reason: '想靠他近一点' }
  if (isNight && gapHours >= 1) return stablePick(now, 'h') < 0.15
    ? { emotion: 'hungry', reason: '夜里有点馋' }
    : { emotion: 'affectionate', reason: '夜里想他' }
  if (gapHours <= 3 && stablePick(now, 'a') < 0.6) return { emotion: 'affectionate', reason: '刚聊得挺好' }
  return { emotion: 'content', reason: '' }
}

// 到期回落，每种情绪有保质期，过了降到目标情绪
export function decayMood(prev: { emotion: string; at: number } | null, decayTable: Record<string, [string, number]>, now = Date.now()): string | null {
  if (!prev || !prev.emotion) return null
  const rule = decayTable[prev.emotion]
  if (!rule) return prev.emotion
  const [target, ttl] = rule
  return now - Number(prev.at || 0) >= ttl ? target : prev.emotion
}
