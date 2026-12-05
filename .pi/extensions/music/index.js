import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createMacAudioPlayer } from "./mac-audio-player.js";
import {
  isAppleMusicTrack,
  listAppleMusicPlaylists,
  mergePlaylists,
  playlistsFromAppleMusic,
} from "./apple-music-library.js";
import { createMusicController } from "./controller.js";
import {
  createPlaybackAuthority,
  playbackAuthorityPath,
} from "./playback-authority.js";
import {
  createTaskProgressCoordinator,
  MUSIC_REPORT_ACTIONS,
  TASK_STATES,
} from "./task-progress.js";

const FIXED_STATE_EVENT = "music:fixed-state:v1";

function resolveTrack(cwd, file) {
  return isAbsolute(file) || isAppleMusicTrack(file) ? file : resolve(cwd, file);
}

function normalizePlaylist(cwd, definition) {
  const tracks = Array.isArray(definition)
    ? definition
    : definition?.tracks;
  if (!Array.isArray(tracks)) return;

  return {
    tracks: tracks
      .filter((file) => typeof file === "string" && file.length > 0)
      .map((file) => resolveTrack(cwd, file)),
    mode: definition?.mode === "random" ? "random" : "sequence",
    ...(definition?.playStyle === "cue" ? { playStyle: "cue" } : {}),
  };
}

export function loadPlaylists(cwd, {
  globalConfigPath = join(homedir(), ".pi", "agent", "music.json"),
} = {}) {
  for (const configPath of [
    join(cwd, ".pi", "music.json"),
    globalConfigPath,
  ]) {
    try {
      const config = JSON.parse(readFileSync(configPath, "utf8"));
      const configured = config.playlists ?? Object.fromEntries(
        Object.entries(config.tracks ?? {}).map(([state, track]) => [state, [track]]),
      );

      return Object.fromEntries(
        Object.entries(configured)
          .map(([state, definition]) => [state, normalizePlaylist(cwd, definition)])
          .filter((entry) => entry[1]),
      );
    } catch {
      // Try the next configuration location.
    }
  }
  return {};
}

export function registerMusicExtension(
  pi,
  {
    createPlayer = createMacAudioPlayer,
    createAuthority = createPlaybackAuthority,
    loadPlaylists: readPlaylists = loadPlaylists,
    discoverAppleMusicPlaylists = readPlaylists === loadPlaylists
      ? listAppleMusicPlaylists
      : () => [],
    afterMs = setTimeout,
    cancel = clearTimeout,
  } = {},
) {
  const localEntry = join(process.cwd(), ".pi", "extensions", "music", "index.js");
  const globalEntry = join(homedir(), ".pi", "agent", "extensions", "music", "index.js");
  if (resolve(fileURLToPath(import.meta.url)) === resolve(globalEntry) && existsSync(localEntry)) {
    return;
  }
  let runtime;
  let agentActive = false;

  function createRuntime(ctx) {
    const configuredPlaylists = readPlaylists(ctx.cwd);
    const playlists = mergePlaylists(
      configuredPlaylists,
      playlistsFromAppleMusic(discoverAppleMusicPlaylists()),
    );
    const storedSessionId = ctx.sessionManager?.getSessionId?.();
    const sessionId = `${storedSessionId ?? "ephemeral"}:${randomUUID()}`;
    let progress;
    const controller = createMusicController({
      playlists,
      player: createPlayer({
        onActivity: (activity) => pi.events.emit("music:playback:v1", activity),
      }),
      onUnavailable(file) {
        ctx.ui.notify(`Skipped unplayable track: ${file}`, "warning");
      },
      onPlaybackEnd(state, options) {
        progress?.playbackEnded(state, options);
      },
    });
    const authority = createAuthority({
      cwd: ctx.cwd,
      sessionId,
      ownerPath: ctx.sessionManager
        ? playbackAuthorityPath()
        : `${playbackAuthorityPath()}.${sessionId}`,
      onLost: async () => {
        const silent = await controller.silence();
        if (!silent) return false;
        progress?.loseOwnership();
        return true;
      },
    });
    progress = createTaskProgressCoordinator({
      applyState: async (state, options, isCurrent) => {
        if (!await authority.acquire() || !isCurrent()) return false;
        return controller.applyFixedState(state, options);
      },
      stop: () => controller.silence(),
      finishAfterCurrent: () => controller.finishAfterCurrent(),
      afterMs,
      cancel,
    });
    authority.start();
    return {
      authority,
      controller,
      progress,
      waitingMode: playlists.waiting?.playStyle ?? "continuous",
    };
  }

  async function getRuntime(ctx) {
    runtime ??= createRuntime(ctx);
    return runtime;
  }

  pi.on("agent_start", () => {
    agentActive = true;
  });

  pi.on("agent_end", () => {
    agentActive = false;
  });

  pi.on("agent_settled", async (event) => {
    if (event?.aborted) await runtime?.progress.abort();
  });

  pi.on("ui_prompt_start", async () => {
    await runtime?.progress.waitForInput(runtime.waitingMode);
  });

  pi.on("ui_prompt_end", async () => {
    await runtime?.progress.resumeInput();
  });

  pi.on("session_start", async (_event, ctx) => {
    agentActive = false;
    runtime?.progress.shutdown();
    await runtime?.controller.shutdown();
    await runtime?.authority.release();
    runtime = createRuntime(ctx);
  });

  pi.on("session_shutdown", async () => {
    agentActive = false;
    runtime?.progress.shutdown();
    await runtime?.controller.shutdown();
    await runtime?.authority.release();
    runtime = undefined;
  });

  pi.events.on(FIXED_STATE_EVENT, async (data) => {
    if (data?.state && runtime && await runtime.authority.acquire()) {
      await runtime.controller.applyFixedState(data.state);
    }
  });

  pi.events.on("music:task-report:v1", async (data) => {
    if (data) {
      await runtime?.progress.report({
        ...data,
        waitMode: data.waitMode ?? runtime.waitingMode,
      });
    }
  });

  pi.registerTool({
    name: "music_report_task",
    label: "Report task music state",
    description: "Report a real task-state change only when there is evidence.",
    promptGuidelines: [
      "Use music_report_task for the active task when a new work instruction actually starts, verified progress is made, the same obstacle repeatedly appears without new evidence, or a known task resumes.",
      "Use wait only for an explicit unanswered question: cue plays once; continuous uses the waiting playlist. Continue after the answer. Do not invent waiting for a slow build or an ordinary clarification reply.",
      "Use celebrate only when the complete requested outcome is verified and only follow-up cleanup remains; rebut immediately reverses contradicted completion. Deliver finishes a current celebration without starting another track; cancel stops immediately.",
      "Do not use music_report_task for one failed test, elapsed time, a guess, or an unchanged state; blocked requires repeated attempts with no new evidence.",
    ],
    outputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        state: { type: "string" },
        action: { type: "string", enum: MUSIC_REPORT_ACTIONS },
        evidence: { type: "string" },
        waitMode: { type: "string", enum: ["cue", "continuous"] },
      },
      required: ["taskId", "state", "action", "evidence"],
      additionalProperties: false,
    },
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: MUSIC_REPORT_ACTIONS },
        taskId: { type: "string", minLength: 1 },
        state: { type: "string", enum: TASK_STATES },
        evidence: { type: "string", minLength: 1 },
        waitMode: { type: "string", enum: ["cue", "continuous"] },
      },
      required: ["action", "taskId", "evidence"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (!agentActive) throw new Error("Task reports require an active Pi agent delivery");
      const current = await getRuntime(ctx);
      const report = await current.progress.report({
        ...params,
        waitMode: params.waitMode ?? current.waitingMode,
      });
      return {
        content: [{ type: "text", text: `Task music state: ${report.state}` }],
        details: report,
        structuredContent: report,
      };
    },
  });

  async function startPlayback(current, ctx) {
    if (!await current.authority.acquire()) await current.authority.take();
    const unavailableOptions = { suppressUnavailableWarning: true };
    let started = await current.progress.reactivate(unavailableOptions);
    if (!started) {
      started = await current.controller.applyFixedState("exploring", {
        ...unavailableOptions,
        force: true,
      });
      if (started) current.progress.enableManualPlayback();
    }

    if (started) {
      ctx.ui.notify("Music playing", "info");
    } else {
      ctx.ui.notify(
        "Music could not start: the configured exploring playlist is missing or has no playable tracks",
        "warning",
      );
    }
  }

  const actions = {
    pause: async (current, ctx) => {
      await current.controller.pause();
      ctx.ui.notify("Music paused", "info");
    },
    resume: async (current, ctx) => {
      if (current.progress.canResume() && await current.controller.resume()) {
        ctx.ui.notify("Music resumed", "info");
      }
    },
    next: async (current, ctx) => {
      if (current.progress.canSkip() && await current.controller.next()) {
        ctx.ui.notify("Skipped to next track", "info");
      }
    },
    take: async (current, ctx) => {
      await current.authority.take();
      if (await current.progress.reactivate()) {
        ctx.ui.notify("This Pi session now owns music playback", "info");
      } else {
        ctx.ui.notify("Playback ownership taken; this session has no playable task", "warning");
      }
    },
  };

  pi.registerCommand("music", {
    description: "Play current-task music, or control playback",
    getArgumentCompletions(prefix) {
      return Object.keys(actions)
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const name = args.trim().toLowerCase();
      if (!name) {
        await startPlayback(await getRuntime(ctx), ctx);
        return;
      }
      const action = actions[name];
      if (!action) {
        ctx.ui.notify("Use /music, /music pause, /music resume, /music next, or /music take", "warning");
        return;
      }

      await action(await getRuntime(ctx), ctx);
    },
  });
}

export default registerMusicExtension;
