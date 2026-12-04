import assert from "node:assert/strict";
import test from "node:test";

import { registerMusicExtension } from "../.pi/extensions/music/index.js";
import { recordingPlayer } from "./helpers/player.js";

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
      emit(name, data) { return eventHandlers.get(name)?.(data); },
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

test("natural completion rotates at the Pi extension boundary", async () => {
  const pi = fakePi();
  const calls = [];
  const playback = [];
  const player = {
    play(file, onEnd) {
      calls.push(["play", file]);
      playback.push({ file, onEnd });
    },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: {
        tracks: ["/music/exploring-a.wav", "/music/exploring-b.wav"],
        mode: "sequence",
      },
      advancing: { tracks: ["/music/advancing.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  playback[0].onEnd();
  playback[1].onEnd();
  await pi.events.emit("music:fixed-state:v1", { state: "advancing" });

  assert.deepEqual(calls, [
    ["play", "/music/exploring-a.wav"],
    ["play", "/music/exploring-b.wav"],
    ["play", "/music/exploring-a.wav"],
    ["stop"],
    ["play", "/music/advancing.wav"],
  ]);
});

test("unconfigured commands stay silent", async () => {
  const pi = fakePi();
  registerMusicExtension(pi, {
    createPlayer: recordingPlayer,
    loadPlaylists: () => ({}),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.commands.get("music").handler("next", ctx);

  assert.deepEqual(ctx.notices, []);
});

test("the same bad path is reported once across states", async () => {
  const pi = fakePi();
  const player = {
    play(_file, _onEnd, onError) { onError(new Error("cannot play")); },
    pause() {},
    resume() {},
    stop() {},
  };
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/bad.wav"], mode: "sequence" },
      advancing: { tracks: ["/music/bad.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "advancing" });

  assert.equal(ctx.notices.length, 1);
});

test("an all-unplayable current playlist stops old music without fallback", async () => {
  const pi = fakePi();
  const calls = [];
  const player = {
    play(file, _onEnd, onError) {
      calls.push(["play", file]);
      if (file.endsWith("bad.wav")) onError(new Error("cannot play"));
    },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      advancing: { tracks: ["/music/bad.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "advancing" });

  assert.deepEqual(calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/bad.wav"],
  ]);
  assert.match(ctx.notices[0][0], /Skipped unplayable track/);
});

test("commands follow a state other than exploring", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      advancing: {
        tracks: ["/music/advancing-a.wav", "/music/advancing-b.wav"],
        mode: "sequence",
      },
    }),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "advancing" });
  await pi.commands.get("music").handler("next", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/advancing-a.wav"],
    ["stop"],
    ["play", "/music/advancing-b.wav"],
  ]);
});

test("the Pi extension plays on its fixed exploring signal and honors pause and resume", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: {
        tracks: ["/music/exploring.wav", "/music/exploring-next.wav"],
        mode: "sequence",
      },
      advancing: {
        tracks: ["/music/advancing.wav"],
        mode: "sequence",
      },
    }),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.commands.get("music").handler("pause", ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
  await pi.commands.get("music").handler("resume", ctx);
  await pi.commands.get("music").handler("next", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["resume"],
    ["stop"],
    ["play", "/music/exploring-next.wav"],
  ]);
});
