# the coding vibe

A project-local Pi extension that plays local music according to the agent's current, verified task state. Music follows concrete task progress rather than elapsed time, keywords, ordinary errors, or guesses.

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

Install globally for all Pi projects by copying the extension directory into the global extension location:

```sh
cp -R /path/to/the-coding-vibe/.pi/extensions/music ~/.pi/agent/extensions/music
cp /path/to/the-coding-vibe/.pi/music.example.json ~/.pi/agent/music.example.json
cp ~/.pi/agent/music.example.json ~/.pi/agent/music.json
```

For a project-local installation instead, copy the extension to `.pi/extensions/music` and the example to `.pi/music.example.json`.

Edit `~/.pi/agent/music.json` for global playlists. A project can override the global configuration with `.pi/music.json`. Relative paths in a project configuration are resolved from the project root. The global configuration should use absolute audio paths. Keep real configuration local because it can contain personal file paths; project `.pi/music.json` is ignored by Git.

## Configuration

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

- `tracks`: an array of local audio paths or `apple-music://PLAYLIST_ID/TRACK_ID` references.
- `mode`: `sequence` to repeat tracks in order, or `random` to shuffle each cycle without repeating the previous cycle's last track at the boundary.
- `playStyle`: for `waiting`, use `cue` to play the waiting track once, or omit it / use `continuous` to keep playing the waiting playlist.

A missing or empty playlist remains silent. Invalid or unavailable files are removed from the active session and reported once; playback continues with another available track when possible. The legacy top-level `tracks` object, such as `"tracks": { "exploring": "track.wav" }`, is still accepted for single-track configurations.

### Automatic Apple Music playlists

On macOS, the extension asks Music.app for ordinary, non-empty user playlists at session start. Playlist names, genres, track names, and artists are matched locally to the task states; nothing from the library is sent to a cloud model. A playlist with a state name such as `exploring` or `waiting` is an exact match. Streaming tracks are passed to Music.app and play without being downloaded or copied by Pi.

A playlist explicitly configured for a state takes precedence. Otherwise, Pi uses the automatically matched playlist. To start using automatic discovery, leave the project and global `music.json` playlists empty:

```json
{ "playlists": {} }
```

Music.app must be signed in and authorized. If it is not running, Pi opens it for playback. macOS may ask for Automation permission; allow Pi's terminal to control Music in **System Settings → Privacy & Security → Automation**. If discovery or a track fails, Pi keeps the next available task playlist or track instead.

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

The JavaScript extension starts a long-lived Swift helper. Ordinary files play through `AVAudioPlayer`. For protected `.m4p` downloads, the helper asks Music.app to play the configured file once and waits for its playback position to advance. Use a signed-in, authorized Music app and allow the terminal or Pi host to control Music when macOS prompts (System Settings → Privacy & Security → Automation). This uses Music's current player; switching to or from these tracks does not crossfade.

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
