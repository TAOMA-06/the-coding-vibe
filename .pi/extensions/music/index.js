import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { createAfplayPlayer } from "./afplay-player.js";
import { createMusicController } from "./controller.js";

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
    createPlayer = createAfplayPlayer,
    loadPlaylists: readPlaylists = loadPlaylists,
  } = {},
) {
  let runtime;

  function createRuntime(ctx) {
    const playlists = readPlaylists(ctx.cwd);
    return {
      playlists,
      controller: createMusicController({
        playlists,
        player: createPlayer(),
        onUnavailable(file) {
          ctx.ui.notify(`Skipped unplayable track: ${file}`, "warning");
        },
      }),
    };
  }

  async function getRuntime(ctx) {
    runtime ??= createRuntime(ctx);
    return runtime;
  }

  pi.on("session_start", async (_event, ctx) => {
    await runtime?.controller.shutdown();
    runtime = createRuntime(ctx);
    await runtime.controller.applyFixedState("exploring");
  });

  pi.on("session_shutdown", async () => {
    await runtime?.controller.shutdown();
    runtime = undefined;
  });

  pi.events.on(FIXED_STATE_EVENT, async (data) => {
    if (data?.state) await runtime?.controller.applyFixedState(data.state);
  });

  const actions = {
    pause: async (current, ctx) => {
      await current.controller.pause();
      ctx.ui.notify("Music paused", "info");
    },
    resume: async (current, ctx) => {
      if (!current.playlists.exploring) {
        ctx.ui.notify("No exploring playlist configured", "warning");
        return;
      }
      await current.controller.resume();
      ctx.ui.notify("Music resumed", "info");
    },
    next: async (current, ctx) => {
      if (!current.playlists.exploring) {
        ctx.ui.notify("No exploring playlist configured", "warning");
        return;
      }
      await current.controller.next();
      ctx.ui.notify("Skipped to next track", "info");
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
