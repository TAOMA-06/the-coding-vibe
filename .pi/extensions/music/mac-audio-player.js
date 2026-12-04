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
  let resolveStop;
  const callbacks = new Map();
  const replacements = new Map();

  function settleStart(id, started) {
    const callback = callbacks.get(id);
    if (!callback?.resolveStart) return;
    const { resolveStart } = callback;
    callback.resolveStart = undefined;
    resolveStart(started);
  }

  function failHelper(error) {
    const failed = [...callbacks.values()];
    callbacks.clear();
    replacements.clear();
    activeId = undefined;
    helper = undefined;
    resolveStop?.(false);
    resolveStop = undefined;
    for (const callback of failed) {
      callback.resolveStart?.(false);
      callback.resolveStart = undefined;
      callback.onError(error);
    }
  }

  function started(id, event) {
    settleStart(id, true);
    const outgoing = replacements.get(id);
    if (outgoing !== undefined) {
      callbacks.delete(outgoing);
      replacements.delete(id);
    }
    if (event === "crossfading") activeId = id;
  }

  function notify(id, event, message) {
    const callback = callbacks.get(id);
    if (event === "error" && replacements.has(id)) {
      activeId = replacements.get(id);
      replacements.delete(id);
    } else if (id === activeId) {
      activeId = undefined;
    }
    callbacks.delete(id);
    if (!callback) return;

    settleStartForCallback(callback, false);
    if (event === "ended") callback.onEnd();
    else callback.onError(new Error(message || "Audio playback failed"));
  }

  function settleStartForCallback(callback, startedPlaying) {
    callback.resolveStart?.(startedPlaying);
    callback.resolveStart = undefined;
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
        if (event.event === "stopped") {
          resolveStop?.(true);
          resolveStop = undefined;
        } else if (event.event === "started" || event.event === "crossfading") {
          started(event.id, event.event);
        } else if (event.event === "ended" && event.successfully === false) {
          notify(event.id, "error", event.message || "Audio playback ended unsuccessfully");
        } else if (event.event === "ended" || event.event === "error") {
          notify(event.id, event.event, event.message);
        }
      } catch {
        // The helper protocol is line-oriented; ignore malformed output.
      }
    }
  }

  function ensureHelper() {
    if (helper) return helper;
    const child = spawn("/usr/bin/swift", [helperPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    helper = child;
    child.stdout.on("data", receive);
    child.stdin.on?.("error", (error) => {
      if (helper === child) failHelper(error);
    });
    child.on("error", (error) => {
      if (helper === child) failHelper(error);
    });
    child.on("close", () => {
      if (helper === child) failHelper(new Error("Audio helper exited"));
    });
    return child;
  }

  function send(command) {
    ensureHelper().stdin.write(`${JSON.stringify(command)}\n`);
  }

  function tryControl(command) {
    try {
      send(command);
      return true;
    } catch (error) {
      failHelper(error);
      return false;
    }
  }

  return {
    supportsCrossfade: true,

    play(file, onEnd = () => {}, onError = () => {}) {
      sequence += 1;
      const id = String(sequence);
      const outgoing = activeId;
      activeId = id;
      if (outgoing !== undefined) replacements.set(id, outgoing);

      return new Promise((resolveStart) => {
        callbacks.set(id, { onEnd, onError, resolveStart });
        try {
          send({
            id,
            cmd: outgoing !== undefined ? "crossfade" : "play",
            file,
            fadeMs: 3000,
          });
        } catch (error) {
          callbacks.delete(id);
          if (outgoing !== undefined) activeId = outgoing;
          replacements.delete(id);
          onError(error);
          resolveStart(false);
        }
      });
    },

    pause() {
      return tryControl({ cmd: "pause" });
    },

    resume() {
      return tryControl({ cmd: "resume" });
    },

    stop() {
      for (const callback of callbacks.values()) {
        callback.resolveStart?.(false);
        callback.resolveStart = undefined;
      }
      callbacks.clear();
      replacements.clear();
      activeId = undefined;
      if (!helper) return true;
      return new Promise((resolve) => {
        resolveStop = resolve;
        if (!tryControl({ cmd: "stop" })) {
          resolveStop?.(false);
          resolveStop = undefined;
        }
      });
    },

    destroy() {
      if (!helper) return;
      const child = helper;
      helper = undefined;
      for (const callback of callbacks.values()) callback.resolveStart?.(false);
      callbacks.clear();
      replacements.clear();
      activeId = undefined;
      // The helper must stop the external Music app before it exits. EOF also
      // runs its cleanup if the parent process disappears without this command.
      child.stdin.end('{"cmd":"shutdown"}\n');
    },
  };
}
