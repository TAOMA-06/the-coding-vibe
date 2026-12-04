import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { createMacAudioPlayer } from "./mac-audio-player.js";
import { createMusicController } from "./controller.js";
import { createTaskProgressCoordinator, TASK_STATES } from "./task-progress.js";

const FIXED_STATE_EVENT = "music:fixed-state:v1";

function resolveTrack(cwd, file) {
  return isAbsolute(file) ? file : resolve(cwd, file);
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
  };
}

export function loadPlaylists(cwd) {
  try {
    const config = JSON.parse(
      readFileSync(join(cwd, ".pi", "music.json"), "utf8"),
    );
    const configured = config.playlists ?? Object.fromEntries(
      Object.entries(config.tracks ?? {}).map(([state, track]) => [state, [track]]),
    );

    return Object.fromEntries(
      Object.entries(configured)
        .map(([state, definition]) => [state, normalizePlaylist(cwd, definition)])
        .filter((entry) => entry[1]),
    );
  } catch {
    return {};
  }
}

export function registerMusicExtension(
  pi,
  {
    createPlayer = createMacAudioPlayer,
    loadPlaylists: readPlaylists = loadPlaylists,
    afterMs = setTimeout,
    cancel = clearTimeout,
  } = {},
) {
  let runtime;
  let agentActive = false;

  function createRuntime(ctx) {
    const playlists = readPlaylists(ctx.cwd);
    const controller = createMusicController({
      playlists,
      player: createPlayer({
        onActivity: (activity) => pi.events.emit("music:playback:v1", activity),
      }),
      onUnavailable(file) {
        ctx.ui.notify(`Skipped unplayable track: ${file}`, "warning");
      },
    });
    return {
      controller,
      progress: createTaskProgressCoordinator({
        applyState: (state) => controller.applyFixedState(state),
        afterMs,
        cancel,
      }),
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

  pi.on("session_start", async (_event, ctx) => {
    agentActive = false;
    runtime?.progress.shutdown();
    await runtime?.controller.shutdown();
    runtime = createRuntime(ctx);
  });

  pi.on("session_shutdown", async () => {
    agentActive = false;
    runtime?.progress.shutdown();
    await runtime?.controller.shutdown();
    runtime = undefined;
  });

  pi.events.on(FIXED_STATE_EVENT, async (data) => {
    if (data?.state) await runtime?.controller.applyFixedState(data.state);
  });

  pi.events.on("music:task-report:v1", async (data) => {
    if (data) await runtime?.progress.report(data);
  });

  pi.registerTool({
    name: "music_report_task",
    label: "Report task music state",
    description: "Report a real task-state change only when there is evidence.",
    promptGuidelines: [
      "Use music_report_task for the active task when a new work instruction actually starts, verified progress is made, the same obstacle repeatedly appears without new evidence, or a known task resumes.",
      "Do not use music_report_task for one failed test, elapsed time, a guess, a clarification reply, or an unchanged state; blocked requires repeated attempts with no new evidence.",
    ],
    outputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        state: { type: "string", enum: TASK_STATES },
        evidence: { type: "string" },
      },
      required: ["taskId", "state", "evidence"],
      additionalProperties: false,
    },
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "progress", "resume"] },
        taskId: { type: "string", minLength: 1 },
        state: { type: "string", enum: TASK_STATES },
        evidence: { type: "string", minLength: 1 },
      },
      required: ["action", "taskId", "evidence"],
      additionalProperties: false,
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      if (!agentActive) throw new Error("Task reports require an active Pi agent delivery");
      const current = await getRuntime(ctx);
      const report = await current.progress.report(params);
      return {
        content: [{ type: "text", text: `Task music state: ${report.state}` }],
        details: report,
        structuredContent: report,
      };
    },
  });

  const actions = {
    pause: async (current, ctx) => {
      await current.controller.pause();
      ctx.ui.notify("Music paused", "info");
    },
    resume: async (current, ctx) => {
      if (await current.controller.resume()) ctx.ui.notify("Music resumed", "info");
    },
    next: async (current, ctx) => {
      if (await current.controller.next()) ctx.ui.notify("Skipped to next track", "info");
    },
  };

  pi.registerCommand("music", {
    description: "Control current-task music",
    getArgumentCompletions(prefix) {
      return Object.keys(actions)
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const action = actions[args.trim().toLowerCase()];
      if (!action) {
        ctx.ui.notify("Use /music pause, /music resume, or /music next", "warning");
        return;
      }

      await action(await getRuntime(ctx), ctx);
    },
  });
}

export default registerMusicExtension;
