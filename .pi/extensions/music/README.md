# Pi 当前任务配乐

该项目本地扩展把 Pi 会话启动时的固定 `exploring` 信号映射到一张本地歌单；其他状态的歌单可通过扩展事件预先配置，真实任务跟随由后续切片接入。

## 配置

复制项目根目录的 `.pi/music.example.json` 为 `.pi/music.json`，按状态配置歌单。绝对路径和相对项目根目录的路径都可以；真实配置文件已被 Git 忽略。每张歌单可使用 `sequence` 顺序循环，或 `random` 随机轮播。

```json
{
  "playlists": {
    "exploring": {
      "tracks": ["./media/exploring-1.wav", "./media/exploring-2.wav"],
      "mode": "random"
    },
    "advancing": {
      "tracks": ["/Users/me/Music/advancing.wav"],
      "mode": "sequence"
    }
  }
}
```

旧版单曲配置 `tracks.exploring` 仍可读取。Pi 信任项目后，重新加载或重启会话。未配置某状态时，该状态保持安静。

## 命令

- `/music pause`：立即暂停，自动状态变化不会恢复。
- `/music resume`：继续当前音频；若暂停时任务状态变了，或已被 `/music next` 跳过，则按最新状态开始下一首。
- `/music next`：跳到当前状态歌单的下一项，不改变状态；暂停时只登记跳过，恢复时才开始新曲。

不可播文件会被从本次会话歌单中移除，并在终端提示一次；仍有可播文件时自动切到下一首。整张歌单不可播时停止出声，不使用其他状态的曲目替代。

macOS 使用系统自带 `/usr/bin/afplay`。暂停和恢复通过进程信号实现，不打开其他播放器。

## 验证

```sh
npm test
npm run check
```

自动测试把固定状态、命令和时间送入公开控制器/扩展边界，用假播放器检查播放行为。

## macOS 试听步骤

用不同的可辨认音频准备三项歌单，并把第一项故意指向不存在的文件：

1. 启动真实 Pi。缺失文件应只提示一次并自动播放第二项。
2. 运行 `/music next`，应立即播放第三项。
3. 运行 `/music pause`，再连续两次运行 `/music next`；暂停期间不得出现新进程。
4. 运行 `/music resume`，应从两次跳过后的曲目继续，不会补播中间曲目。

已用临时 WAV 在 macOS 的真实 Pi/RPC 会话走读：缺失曲目跳到第二项，`/music next` 切到第三项；暂停后的连续跳过保持无 `afplay` 进程，恢复时按两次跳过后的顺序继续。详细环境与结果记录在对应 GitHub 工单。
