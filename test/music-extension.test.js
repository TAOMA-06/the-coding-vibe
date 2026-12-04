import assert from "node:assert/strict";
import test from "node:test";

import { registerMusicExtension } from "../.pi/extensions/music/index.js";

function fakePlayer() {
  const calls = [];
  return {
    calls,
    play(file, onEnd) { calls.push(["play", file]); },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
}

function fakePi() {
  const handlers = new Map();
  const commands = new Map();
  const eventHandlers = new Map();
  return {
    handlers,
    commands,
    on(name, handler) { handlers.set(name, handler); },
    registerCommand(name, command) { commands.set(name, command); },
    events: {
      on(name, handler) { eventHandlers.set(name, handler); },
      emit(name, data) { eventHandlers.get(name)?.(data); },
    },
  };
}

function context() {
  const notices = [];
  return {
    cwd: "/project",
    notices,
    ui: {
      notify(message, level) { notices.push([message, level]); },
    },
  };
}

test("the Pi extension plays on its fixed exploring signal and honors pause and resume", async () => {
  const pi = fakePi();
  const player = fakePlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadTrack: () => "/music/exploring.wav",
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.commands.get("music").handler("pause", ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
  await pi.commands.get("music").handler("resume", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["resume"],
  ]);
});
