# the coding vibe

A macOS extension for the Pi coding agent that plays **Apple Music through Music.app** or local audio files according to the agent's verified task state. Apple Music tracks can stream in Music.app; Pi does not download or copy them. Music follows concrete task progress rather than elapsed time or guesses.

[Apple Music quick start](#apple-music-quick-start) · [GitHub Releases](https://github.com/TAOMA-06/the-coding-vibe/releases)

## Features

- Separate playlists for exploring, advancing, blocked, waiting, and celebrating states.
- A structured `music_report_task` tool for evidence-based task updates.
- Automatic waiting music for Pi UI prompts.
- Automatic discovery of non-smart Apple Music playlists, with local task-state matching.
- Sequence and shuffled playlist modes.
- Three-second crossfades between ordinary local tracks on macOS; authorized Apple Music downloads play in Music.app.
- One-command playback start, plus manual pause, resume, skip, and playback ownership controls.
- Shared per-user playback ownership across multiple Pi sessions.
- Automatic removal of unplayable tracks from the current session.
- No music files, cloud service, or third-party audio dependency required by the extension itself.

## Requirements

- Pi coding agent
- macOS
- Node.js with built-in test runner support
- The system Swift toolchain and AVFoundation (`/usr/bin/swift`)

The included player is macOS-specific.

## Installation

Install globally for all Pi projects:

```sh
git clone https://github.com/TAOMA-06/the-coding-vibe.git
cd the-coding-vibe
mkdir -p ~/.pi/agent/extensions
cp -R .pi/extensions/music ~/.pi/agent/extensions/
```

For a project-local installation instead, copy the `music` extension directory into that project's `.pi/extensions/`.

## Apple Music quick start

1. Open **Music.app**, sign in, and make sure you can play the tracks you want. Streaming Apple Music catalog tracks requires Apple Music access and an internet connection; you do not need to download those tracks first.
2. In Music.app, create a **regular playlist** named `exploring` and add at least one playable track. Optionally create `advancing`, `blocked`, `waiting`, and `celebrating` playlists for those task states. An exact name wins over a match based on playlist and track metadata.
3. For automatic discovery, you don't need a `music.json`. If you already have one and want Apple Music to supply every state, remove its per-state entries or use `{ "playlists": {} }` in the active configuration. An explicit entry for a state takes precedence over discovery, even when its track list is empty.
4. Start a new Pi session. If macOS asks to let your terminal or Pi host control Music, choose **Allow**. If you previously denied it, check **System Settings → Privacy & Security → Automation**.
5. In a fresh Pi session, type **`/music`** to play the `exploring` playlist through Music.app. Use `/music pause`, `/music resume`, or `/music next` to control playback from Pi.

If `/music` stays silent, confirm `exploring` is a non-empty regular playlist, its tracks play in Music.app, and no explicit `exploring` entry overrides it. After editing playlists or permissions, start a new Pi session so it discovers the playlists again. Matching happens locally; library metadata is not sent to a cloud model.

## Configuration

For local audio or manual overrides, use `.pi/music.example.json` as a template for `~/.pi/agent/music.json` (global) or `.pi/music.json` (project). If both exist and are valid, Pi reads the project file instead of the global file. Use absolute audio paths in the global file; relative paths are resolved from the project root. Keep real configuration local because it can contain personal file paths; project `.pi/music.json` is ignored by Git.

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
    },
    "blocked": {
      "tracks": ["./media/blocked.wav"],
      "mode": "sequence"
    },
    "waiting": {
      "tracks": ["./media/waiting.wav"],
      "mode": "sequence",
      "playStyle": "cue"
    },
    "celebrating": {
      "tracks": ["./media/celebrating.wav"],
      "mode": "sequence"
    }
  }
}
```

Each playlist accepts:

- `tracks`: an array of local audio paths or `apple-music://PLAYLIST_ID/TRACK_ID` references. These IDs are the Music.app playlist and track persistent IDs, not `music.apple.com` share URLs. Automatic discovery needs no IDs.
- `mode`: `sequence` to repeat tracks in order, or `random` to shuffle each cycle without repeating the previous cycle's last track at the boundary.
- `playStyle`: for `waiting`, use `cue` to play the waiting track once, or omit it / use `continuous` to keep playing the waiting playlist.

A state with neither a configured nor an automatically matched playlist stays silent, as does a state explicitly configured with an empty track list. Unavailable tracks are skipped for the current session; playback continues with another track when possible. The legacy top-level `tracks` object, such as `"tracks": { "exploring": "track.wav" }`, is still accepted for single-track configurations.

To play an authorized Apple Music download explicitly, add its absolute `.m4p` path to `tracks`. Pi plays it through Music.app, not the local audio player.

## Task States and Reports

The extension registers the `music_report_task` tool. The agent must include a task ID and concrete evidence for every report.

Core states:

- `exploring`: the task has started and is being investigated.
- `advancing`: implementation or verification has made real progress.
- `blocked`: the same obstacle has repeatedly prevented progress.

Other playback states are driven by task actions or Pi events:

- `waiting`: Pi is waiting for explicit user input.
- `celebrating`: the complete requested outcome has been verified.

Supported report actions:

| Action | Purpose |
| --- | --- |
| `start` | Start a new task in `exploring`. |
| `progress` | Move an active task to `exploring`, `advancing`, or `blocked`. |
| `resume` | Resume a previously known task. |
| `wait` | Enter waiting music, optionally with `waitMode: "cue"`. |
| `continue` | Leave waiting and return to the remembered state. |
| `celebrate` | Play celebration music after full verification. |
| `rebut` | Reverse a celebration when new evidence contradicts completion. |
| `deliver` | Finish the current task; celebration music drains, then stops. |
| `cancel` | Stop immediately and remove the active task. |

Reports are not inferred from build duration, a single failed test, an ordinary error, or an unanswered silence. On an active playback state, ordinary state changes settle for five seconds before switching; returning to the previous state during that window cancels the pending transition.

Pi's `ui_prompt_start` and `ui_prompt_end` events also enter and leave the waiting state automatically. Finishing an answer leaves the current playlist playing without restarting the track. Manually paused music stays paused; aborting a run still stops playback.

## Commands

- `/music`: acquire playback ownership and immediately play. Resume the current or latest remembered playable task when one exists; otherwise start the configured `exploring` playlist as a manual preview. If `exploring` is missing or no track can be played, the command stays silent and shows a warning.
- `/music pause`: pause immediately. Automatic task updates do not resume paused playback.
- `/music resume`: resume the current audio, or start the latest state if playback should have changed while paused.
- `/music next`: skip to the next item in the current playlist. While paused, the skip takes effect on resume.
- `/music take`: explicitly acquire playback ownership for this Pi session, after asking the previous owner to stop.

Only one Pi session per operating-system user controls playback at a time. Background sessions may retain task state, but they stay silent until they own playback.

## Playback Behavior

The JavaScript extension starts a long-lived Swift helper. Ordinary files play through `AVAudioPlayer`. Apple Music library tracks and authorized `.m4p` downloads use Music.app's player; switching to or from those tracks does not crossfade.

Normal track and state changes use approximately three seconds of volume crossfading. Waiting cues, hard stops, and ownership handoffs stop the previous audio before the new event when overlap would be misleading. Playback is stopped and the helper process is shut down when the Pi session exits.

The extension does not control the system volume.

## Project Structure

```text
.pi/
  extensions/music/       Extension, player bridge, playlists, and task coordinator
  music.example.json      Safe configuration template

test/                     Automated tests
package.json              Test and validation scripts
```

## Development

Run the automated test suite:

```sh
npm test
```

Check JavaScript syntax and type-check the Swift helper:

```sh
npm run check
```

The tests cover configuration loading, task transitions, waiting behavior, playlist sequencing, playback ownership, failure handling, and the macOS player protocol. The default suite uses controlled clocks and fake players; no real audio file is needed. To include the opt-in Music.app playback test, set `PI_TEST_M4P` to the absolute path of an authorized download. This test controls Music.app.

## License

[MIT](LICENSE). Music files are not included.
