import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

import { createAfplayPlayer } from "./afplay-player.js";
import { createMusicController } from "./controller.js";

const FIXED_STATE_EVENT = "music:fixed-state:v1";

export function loadExploringTrack(cwd) {
  try {
    const config = JSON.parse(
      readFileSync(join(cwd, ".pi", "music.json"), "utf8"),
    );
    const configured = config.tracks?.exploring;
    if (typeof configured !== "string" || configured.length === 0) return;
    return isAbsolute(configured) ? configured : resolve(cwd, configured);
  } catch {
    return;
  }
}

export function registerMusicExtension(
  pi,
  {
    createPlayer = createAfplayPlayer,
    loadTrack = loadExploringTrack,
  } = {},
) {
  let runtime;

  function createRuntime(ctx) {
    const track = loadTrack(ctx.cwd);
    return {
      track,
      controller: createMusicController({ track, player: createPlayer() }),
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

  pi.registerCommand("music", {
    description: "Control current-task music",
    getArgumentCompletions(prefix) {
      return ["pause", "resume", "status"]
        .filter((value) => value.startsWith(prefix))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const action = args.trim().toLowerCase();
      const current = await getRuntime(ctx);

      if (action === "pause") {
        await current.controller.pause();
        ctx.ui.notify("Music paused", "info");
        return;
      }

      if (action === "resume") {
        if (!current.track) {
          ctx.ui.notify("No exploring track configured", "warning");
          return;
        }
        await current.controller.resume();
        ctx.ui.notify("Music resumed", "info");
        return;
      }

      const status = current.controller.status();
      const summary = status.manuallyPaused
        ? "paused"
        : status.playing
          ? "playing"
          : "silent";
      ctx.ui.notify(`Music is ${summary}`, "info");
    },
  });
}

export default registerMusicExtension;
