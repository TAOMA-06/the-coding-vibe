# Pi 当前任务配乐 · v0 切片 1

该项目本地扩展在 Pi 会话启动时发出一个固定的 `exploring` 信号，播放一首配置的本地音频；当前切片不判断真实任务状态，也不管理歌单或多个会话。

## 配置

复制项目根目录的 `.pi/music.example.json` 为 `.pi/music.json`，把 `tracks.exploring` 改成可播放的本地音频路径。绝对路径和相对项目根目录的路径都可以；真实配置文件已被 Git 忽略。

```json
{
  "tracks": {
    "exploring": "/Users/me/Music/exploring.wav"
  }
}
```

Pi 信任项目后，重新加载或重启会话。扩展会在会话启动时尝试播放；未配置 `tracks.exploring` 时保持安静。

## 命令

- `/music pause`：立即暂停，固定状态信号不会自动恢复。
- `/music resume`：继续当前音频；如果音频已自然结束，则按最近状态重新开始。
- `/music status`：查看当前播放状态。

macOS 使用系统自带 `/usr/bin/afplay`。暂停和恢复通过进程信号实现，不打开其他播放器。

## 验证

```sh
npm test
npm run check
```

自动测试把固定信号和命令送入公开控制器/扩展边界，用假播放器检查播放行为。真实试听另见 GitHub issue #2 的验证记录。
