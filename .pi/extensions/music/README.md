# Pi 当前任务配乐

该项目本地扩展让当前 agent 在有证据时上报任务进度，插件再根据任务状态播放独立的本地歌单。扩展本身不从耗时、普通报错、聊天问句或关键词推测进展。

## 配置

复制项目根目录的 `.pi/music.example.json` 为 `.pi/music.json`。绝对路径和相对项目根目录的路径都可以；真实配置文件已被 Git 忽略。

```json
{
  "playlists": {
    "exploring": { "tracks": ["./media/exploring.wav"], "mode": "random" },
    "advancing": { "tracks": ["/Users/me/Music/advancing.wav"], "mode": "sequence" },
    "blocked": { "tracks": ["./media/blocked.wav"], "mode": "sequence" },
    "waiting": {
      "tracks": ["./media/waiting.wav"],
      "mode": "sequence",
      "playStyle": "cue"
    },
    "celebrating": { "tracks": ["./media/celebrating.wav"], "mode": "sequence" }
  }
}
```

每张歌单可用 `sequence` 顺序循环或 `random` 随机轮播。`waiting.playStyle` 可设为 `cue`（只响一次并先立即停旧曲）或省略/设为 `continuous`（持续等待）。未配置的状态保持安静。旧版 `tracks.exploring` 单曲配置仍可读取。

## Agent 上报

扩展注册 `music_report_task`。Agent 只在真实任务开始、获得可验证进展、反复受阻、进入或离开等待回复、验证临近完成、交付或取消时调用，并附上任务 ID 和简短依据。`progress` 改变当前任务；`start` 建立新工作指令；`resume` 只恢复已经知道的任务；`wait`/`continue` 表示等待回复及恢复；`celebrate`/`rebut` 表示临近完成及其反证；`deliver`/`cancel` 明确结束任务。一次测试失败、慢构建、没有新证据的等待和猜想都不会自动改变配乐。

首次有效上报立即播放。已经播放时，普通状态至少保持 5 秒才切歌；中途恢复原状态会取消切换。任务 ID 的状态独立保存，因此插单结束后能接续原任务，而不会串用插单进度。

## 命令

- `/music pause`：立即暂停，自动状态变化不会恢复。
- `/music resume`：继续当前音频；若暂停时任务状态变了，或已跳过，则按最新状态开始。
- `/music next`：跳过当前状态歌单的一项；暂停时只登记跳过，恢复时才出声。
- `/music take`：显式取得这个项目的跨 Pi 会话播放权。旧会话先确认停声，目标即使曾暂停也按最新状态恢复。

Pi 的 `ui_prompt_start/end` 会立即切入/退出 `waiting`；结构化 `waitMode: "cue"` 只播放一次。没有等待事件的普通停顿在 agent 运行结束后静音并保留任务。`celebrate` 只由完整目标验证触发，`rebut` 立即撤回；`deliver` 让当前庆祝曲播完但不续播，`cancel` 立即止声。

不可播文件会在本次会话移除并提示一次，仍有可播项时自动继续。整张歌单不可播时停声，不回退其他状态的曲目。后台会话继续记录状态，但只有共享播放权持有者出声。

## macOS 播放

普通换歌使用一个长驻的 Swift/AVFoundation 辅助进程：新旧曲同时做约 3 秒真实音量渐变，旧曲淡完后停止。暂停、恢复通过辅助进程完成；Pi 会话结束时会关闭它自己的辅助进程。项目不接管系统音量，也不需要第三方音频依赖。

## 验证

```sh
npm test
npm run check
```

自动测试通过 Pi 扩展边界，使用可控时钟验证 5 秒缓冲和任务恢复，用可控播放器验证随机/顺序轮播、自然结束、连续跳过、失败降级与约 3 秒的渐变命令。`npm run check` 还编译检查 Swift 辅助进程。真实 macOS 试听记录写在对应 GitHub 工单。
