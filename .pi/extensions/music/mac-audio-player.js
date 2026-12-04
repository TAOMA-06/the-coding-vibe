import { spawn as nodeSpawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const DEFAULT_HELPER_PATH = fileURLToPath(new URL("./mac-audio-player.swift", import.meta.url));

export function createMacAudioPlayer({
  spawn = nodeSpawn,
  helperPath = DEFAULT_HELPER_PATH,
  onActivity = () => {},
} = {}) {
  let helper;
  let output = "";
  let sequence = 0;
  let activeId;
  const callbacks = new Map();

  function notify(id, event, message) {
    const callback = callbacks.get(id);
    if (!callback) return;
    callbacks.delete(id);
    if (id === activeId) activeId = undefined;
    if (event === "ended") callback.onEnd();
    else callback.onError(new Error(message || "Audio playback failed"));
  }

  function receive(chunk) {
    output += chunk.toString();
    let newline;
    while ((newline = output.indexOf("\n")) !== -1) {
      const line = output.slice(0, newline);
      output = output.slice(newline + 1);
      if (!line) continue;
      try {
        const event = JSON.parse(line);
        onActivity(event);
        if (event.event === "ended" || event.event === "error") {
          notify(event.id, event.event, event.message);
        }
      } catch {
        // The helper writes protocol data to stdout only; ignore malformed lines.
      }
    }
  }

  function ensureHelper() {
    if (helper) return helper;
    helper = spawn("/usr/bin/swift", [helperPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    helper.stdout.on("data", receive);
    helper.on("error", (error) => {
      for (const callback of callbacks.values()) callback.onError(error);
      callbacks.clear();
      activeId = undefined;
      helper = undefined;
    });
    helper.on("close", () => {
      helper = undefined;
      activeId = undefined;
    });
    return helper;
  }

  function send(command) {
    ensureHelper().stdin.write(`${JSON.stringify(command)}\n`);
  }

  return {
    supportsCrossfade: true,

    play(file, onEnd = () => {}, onError = () => {}) {
      sequence += 1;
      const id = String(sequence);
      const crossfading = Boolean(activeId);
      callbacks.set(id, { onEnd, onError });
      if (crossfading) callbacks.delete(activeId);
      send({
        id,
        cmd: crossfading ? "crossfade" : "play",
        file,
        fadeMs: 3000,
      });
      activeId = id;
    },

    pause() {
      send({ cmd: "pause" });
    },

    resume() {
      send({ cmd: "resume" });
    },

    stop() {
      send({ cmd: "stop" });
      callbacks.clear();
      activeId = undefined;
    },

    destroy() {
      if (!helper) return;
      try {
        helper.stdin.write('{"cmd":"shutdown"}\n');
        helper.stdin.end?.();
      } finally {
        helper.kill?.("SIGTERM");
        helper = undefined;
        callbacks.clear();
        activeId = undefined;
      }
    },
  };
}
