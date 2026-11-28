import { expect, test } from 'bun:test'
import { createEngine } from '../engine/index.ts'
import { matchKeywords, stablePick, inferByTime } from '../engine/mood.ts'

test('关键词命中担心', () => {
  expect(matchKeywords('今天好累啊')?.emotion).toBe('worried')
})

test('否定说法不误判担心', () => {
  expect(matchKeywords('我不累')?.emotion).not.toBe('worried')
})

test('敷衍短句判失落', () => {
  expect(matchKeywords('嗯')?.emotion).toBe('letdown')
})

test('稳定随机同种子一致', () => {
  expect(stablePick(1700000000000, 'a')).toBe(stablePick(1700000000000, 'a'))
})

test('久别无聊回落时间判定', () => {
  expect(inferByTime({ now: 1700000000000, gapHours: 30 }).emotion).toBeDefined()
})

test('tick 返回心情口吻与状态', () => {
  const e = createEngine()
  const out = e.tick(e.initialState(), { text: '我喜欢你', now: 1700000000000 })
  expect(out.label).toBe('亲近')
  expect(out.state.emotion).toBe('affectionate')
  expect(out.moodLine).toContain('心情')
})

test('口吻为空时不注入', () => {
  const e = createEngine()
  expect(e.renderTone([])).toBe('')
})

test('群聊返回原 state 不写回', () => {
  const e = createEngine()
  const s = e.initialState()
  const out = e.tick(s, { scope: 'group', text: '哈哈', now: 1700000000000 })
  expect(out.state).toBe(s)
  expect(out.prompt).toContain('公开场合')
})

test('新会话首轮默认平静', () => {
  const e = createEngine()
  const out = e.tick(e.initialState(), { text: '你好', now: 1700000000000 })
  expect(out.label).toBe('平静')
})
