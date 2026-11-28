// 口吻层：38 个表达变量、按情绪抽签、互斥/强绑定/反差
// 纯函数，数据由 engine 传入

export interface ToneData {
  all: string[]
  hints: Record<string, string>
  pools: Record<string, string[]>
  conflicts?: [string, string][]
  bindings?: { emotion: string; tone: string }[]
  intimateTones?: string[]
  publicPool?: string[]
}

export interface ToneCfg {
  sameClassProbability?: number
  matchProbability?: number
  refreshMin?: number
  intensity?: number
}

export interface ToneDecision {
  action: 'keep' | 'draw' | 'clear'
  tones: string[]
  mismatched: boolean
  reason: string
}

const INTENSITY: Record<number, { lead: string; extra: string; particles: number }> = {
  1: { lead: '轻轻带一点', extra: '几乎不用刻意，能感觉到就够了', particles: 1 },
  2: { lead: '带一点', extra: '能让人听出来，但别整段都在演', particles: 2 },
  3: { lead: '带着', extra: '要让人明显感觉到，一两处夸张点也没关系，但别整段都在演', particles: 3 },
  4: { lead: '明显带着', extra: '要让人一眼看出来，可以多带一点，别怕过', particles: 4 },
  5: { lead: '放开带着', extra: '味道要重，怎么明显怎么来，偶尔过一点也不收', particles: 5 }
}

export function createTonePicker({ data, dataEmotions, cfg = {} }: { data: ToneData; dataEmotions?: { classes?: Record<string, string> }; cfg?: ToneCfg }) {
  const ALL = data.all
  const HINTS = data.hints
  const POOLS = data.pools
  const CONFLICTS = data.conflicts || []
  const BINDINGS = data.bindings || []
  const CLASSES = dataEmotions?.classes || {}

  const conflict = (a: string, b: string) => CONFLICTS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
  const pickOne = (pool: string[]) => (pool.length ? pool[Math.floor(Math.random() * pool.length)] : null)
  const pickNew = (pool: string[], existing: string[]) => pickOne(pool.filter((t) => !existing.includes(t) && !existing.some((k) => conflict(k, t))))

  // 抽 count 个，matchProbability 决定本情绪池还是全池反差
  function drawFrom(pool: string[], matchP: number, count: number): { tones: string[]; mismatched: boolean } {
    const useMatch = Math.random() < matchP
    const source = useMatch ? pool : ALL.filter((t) => t !== '平静')
    const tones: string[] = []
    for (let i = 0; i < count; i += 1) {
      const t = pickNew(source, tones)
      if (!t) break
      tones.push(t)
    }
    return { tones, mismatched: !useMatch }
  }

  // 情绪强绑定，例如吃醋必须有占有欲
  function bind(emotion: string, arr: string[]): string[] {
    const rule = BINDINGS.find((b) => b.emotion === emotion)
    if (!rule) return arr
    if (arr.includes(rule.tone)) return arr
    if (arr.length >= 2) return [arr[0], rule.tone]
    return [...arr, rule.tone]
  }

  function decide({ emotion, prevEmotion = '', prevTones = [], toneAt = 0, now = Date.now() }: { emotion: string; prevEmotion?: string; prevTones?: string[]; toneAt?: number; now?: number }): ToneDecision {
    const sameClassP = Number(cfg.sameClassProbability ?? 0.6)
    const matchP = Number(cfg.matchProbability ?? 0.75)
    const refreshMin = Number(cfg.refreshMin ?? 30)
    const old = (prevTones || []).filter(Boolean)

    if (!emotion || emotion === '平静') return { action: 'clear', tones: [], mismatched: false, reason: '情绪回到平静' }

    const pool = POOLS[emotion]
    if (!pool || !pool.length) return { action: old.length ? 'keep' : 'clear', tones: bind(emotion, old), mismatched: false, reason: '这个情绪没有候选' }

    const stale = toneAt && now - toneAt >= refreshMin * 60e3

    if (!prevEmotion || prevEmotion === emotion) {
      if (!old.length) {
        const d = drawFrom(pool, matchP, 2)
        return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '首次进入该情绪，抽 2 个' }
      }
      if (stale) {
        const kept = [old[old.length - 1]]
        const fresh = pickNew(pool.filter((t) => !kept.includes(t)), kept)
        return { action: 'draw', tones: bind(emotion, fresh ? [...kept, fresh] : kept), mismatched: false, reason: `情绪没变但超过 ${refreshMin} 分钟，换一个` }
      }
      return { action: 'keep', tones: bind(emotion, old), mismatched: false, reason: '情绪没变，保留口吻' }
    }

    const sameClass = CLASSES[prevEmotion] === CLASSES[emotion]

    if (!sameClass) {
      const d = drawFrom(pool, matchP, 2)
      return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '跨大类，重抽 2 个' }
    }

    if (!old.length) {
      const d = drawFrom(pool, matchP, 2)
      return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '口吻为空，补抽' }
    }

    if (Math.random() >= sameClassP) return { action: 'keep', tones: bind(emotion, old), mismatched: false, reason: `同类变化未抽中（${(sameClassP * 100).toFixed(0)}%）` }

    const dropIdx = Math.floor(Math.random() * old.length)
    const kept = old.filter((_, i) => i !== dropIdx)
    const fresh = pickNew(pool.filter((t) => !kept.includes(t)), kept)
    return { action: 'draw', tones: bind(emotion, fresh ? [...kept, fresh] : kept), mismatched: false, reason: `同类变化，替换掉「${old[dropIdx]}」` }
  }

  // 生成注入文本，空字符串表示不注入
  function render(tones: string[], opt: { note?: string; intensity?: number } = {}): string {
    if (!tones || !tones.length) return ''
    const note = opt.note ?? '（这是状态提示，不用记、不用写进记忆；也别说出这是提示里的东西。）'
    const lv = Number(opt.intensity ?? cfg.intensity ?? 3)
    const it = INTENSITY[lv] || INTENSITY[3]
    const names = tones.map((x) => `「${x}」`).join('')
    const hints = tones.map((x) => `· ${x}：${HINTS[x] || '按这个味道说话'}`).join('\n')
    return `【口吻】这轮说话${it.lead}${names}的味道——${it.extra}：
${hints}
· 情绪写在脸上：用词、标点、语气都能外露，别只放在心里
· 语气词别堆：一句话里最多一个呀啊吧嘛，整轮别超过${it.particles}处
` + note
  }

  return { decide, render }
}
