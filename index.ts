// mood-tone 插件入口：context 钩子每轮注入心情与口吻，storage 按会话存状态
import { Plugin } from '@opencode/plugin'
import { appendFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createEngine, type MoodState } from './engine/index.ts'

const LOG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'logs')
function log(line: string) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    appendFileSync(path.join(LOG_DIR, 'mood-tone.log'), `${new Date().toISOString()} ${line}\n`)
  } catch { /* 日志失败不影响注入 */ }
}

interface Saved {
  state: MoodState
  lastMid?: string
  lastPrompt?: string
}

export default Plugin.define({
  id: 'mood-tone',
  async setup(ctx) {
    const engine = createEngine()

    const reg = await ctx.session.hook('context', async (event) => {
      try {
        const lastUser = [...event.messages].reverse().find((m) => m.role === 'user')
        if (!lastUser) return

        const text = lastUser.content
          .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
          .map((p) => p.text)
          .join('\n')
        if (!text) return

        const key = `mood/${event.sessionID}`
        const saved = (await ctx.storage.get(key)) as Saved | undefined
        const prev = saved?.state ?? engine.initialState()
        const mid = lastUser.id ?? `pos:${event.messages.indexOf(lastUser)}`

        // context 对 agent loop 每次模型调用都跑，同一条用户消息只 tick 一次
        if (saved && saved.lastMid === mid && saved.lastPrompt) {
          log(`dedup sid=${event.sessionID} mid=${mid}`)
          event.system.push({ type: 'text', text: saved.lastPrompt })
          return
        }

        const out = engine.tick(prev, { text })
        const prompt = out.prompt || out.moodLine
        const next: Saved = { state: out.state, lastMid: mid, lastPrompt: prompt }
        await ctx.storage.set(key, next as unknown as Parameters<typeof ctx.storage.set>[1])

        log(`tick sid=${event.sessionID} label=${out.label} emotion=${out.emotion} tones=${out.tones.join('+') || '-'} reason=${out.reason} text=${JSON.stringify(text.slice(0, 40))}`)
        if (prompt) event.system.push({ type: 'text', text: prompt })
      } catch (e) {
        log(`error sid=${event.sessionID} msg=${(e as Error).message}`)
      }
    })

    return () => { void reg.dispose() }
  }
})
