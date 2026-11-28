<h1 align="center">mood-tone</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" alt="GPL-3.0 License" /></a>
</p>

一个 opencode 插件，让同一个助手每轮带不同心情和口吻。角色不变，说话方式随此刻变化

## 原理

三层引擎：

- 情绪 16 种，有状态、会延续、会到期回落
- 口吻 38 种，按情绪抽签，有互斥和强绑定
- 信号概率触发，久别、连续短句、提别人等

`context` 钩子每轮读最新用户消息，算出心情和口吻注入 system；`ctx.storage` 按会话存状态，`message.id` 去重，同一条消息只 tick 一次

## 安装

在 `~/.config/opencode/opencode.json` 的 `plugins` 数组加本插件目录绝对路径：

```json
{ "plugins": ["/path/to/mood-tone"] }
```

## 调参

数据驱动，改 `data/` 下的 JSON：

- `emotions.json` 情绪
- `tones.json` 口吻
- `signals.json` 信号概率
- `keywords.json` 触发词

`createEngine` 支持 `intensity` 1~5，控制口吻强烈程度

## 日志

钩子每次触发写 `logs/mood-tone.log`，记 tick、dedup、error 三种

## License

GPL-3.0-or-later，见 [LICENSE](LICENSE)
