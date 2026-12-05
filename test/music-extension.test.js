import assert from "node:assert/strict";
import test from "node:test";

import { registerMusicExtension } from "../.pi/extensions/music/index.js";
import { recordingPlayer } from "./helpers/player.js";

function fakePi() {
  const handlers = new Map();
  const commands = new Map();
  const tools = new Map();
  const eventHandlers = new Map();
  return {
    handlers,
    commands,
    tools,
    on(name, handler) { handlers.set(name, handler); },
    registerCommand(name, command) { commands.set(name, command); },
    registerTool(tool) { tools.set(tool.name, tool); },
    events: {
      on(name, handler) { eventHandlers.set(name, handler); },
      emit(name, data) { return eventHandlers.get(name)?.(data); },
    },
  };
}

function context(sessionId) {
  const notices = [];
  return {
    cwd: "/project",
    sessionManager: sessionId ? { getSessionId: () => sessionId } : undefined,
    notices,
    ui: {
      notify(message, level) { notices.push([message, level]); },
    },
  };
}

test("the agent report tool starts and buffers task progress", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  const timers = [];
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      blocked: { tracks: ["/music/blocked.wav"], mode: "sequence" },
    }),
    afterMs(callback, delay) {
      timers.push({ callback, delay });
      return timers.length;
    },
    cancel() {},
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  assert.deepEqual(player.calls, []);
  const tool = pi.tools.get("music_report_task");
  await assert.rejects(tool.execute("queued", {
    action: "start", taskId: "queued", state: "exploring", evidence: "not delivered",
  }), /active Pi agent delivery/);
  await pi.handlers.get("agent_start")({});
  assert.ok(Array.isArray(tool.promptGuidelines));
  assert.equal(tool.outputSchema.properties.evidence.type, "string");
  await tool.execute("1", {
    action: "start",
    taskId: "login",
    state: "exploring",
    evidence: "开始调查",
  });
  await tool.execute("2", {
    action: "progress",
    taskId: "login",
    state: "blocked",
    evidence: "同一障碍反复出现且没有新线索",
  });

  assert.deepEqual(player.calls, [["play", "/music/exploring.wav"]]);
  assert.equal(timers[0].delay, 5000);
  await timers[0].callback();
  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/blocked.wav"],
  ]);
});

test("only the agent's active task reports can switch task ownership", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  const timers = [];
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      blocked: { tracks: ["/music/blocked.wav"], mode: "sequence" },
    }),
    afterMs(callback) {
      const timer = { callback, cancelled: false };
      timers.push(timer);
      return timer;
    },
    cancel(timer) { timer.cancelled = true; },
  });
  const ctx = context();
  const flush = async () => {
    const timer = timers.findLast((item) => !item.cancelled);
    timer.cancelled = true;
    await timer.callback();
  };

  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await assert.rejects(
    tool.execute("2", { action: "progress", taskId: "queued", state: "blocked", evidence: "not active" }),
    /inactive task/,
  );
  await tool.execute("3", { action: "progress", taskId: "login", state: "blocked", evidence: "clarified failure" });
  await tool.execute("4", { action: "progress", taskId: "login", state: "exploring", evidence: "clarification restored direction" });
  await tool.execute("5", { action: "start", taskId: "button", state: "exploring", evidence: "button task actually started" });
  await tool.execute("6", { action: "progress", taskId: "button", state: "blocked", evidence: "repeated" });
  await flush();
  await tool.execute("7", { action: "resume", taskId: "login", evidence: "back to login" });
  await flush();

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/blocked.wav"],
    ["stop"],
    ["play", "/music/exploring.wav"],
  ]);
});

test("a real Pi prompt can wait before any task starts", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({ waiting: { tracks: ["/music/waiting.wav"], mode: "sequence" } }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("ui_prompt_start")({});
  await pi.handlers.get("ui_prompt_end")({});

  assert.deepEqual(player.calls, [
    ["play", "/music/waiting.wav"],
    ["stop"],
  ]);
});

test("a Pi prompt restores the task track and a normal answer leaves it playing", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      waiting: { tracks: ["/music/waiting.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });

  await pi.handlers.get("ui_prompt_start")({});
  await pi.handlers.get("ui_prompt_end")({});
  await pi.handlers.get("agent_end")({});
  await pi.handlers.get("agent_settled")({});

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/waiting.wav"],
    ["stop"],
    ["play", "/music/exploring.wav"],
  ]);
});

test("bare /music takes ownership and starts the first available exploring track", async () => {
  const authorityCalls = [];
  const pi = fakePi();
  const player = {
    calls: [],
    play(file, _onEnd, onError) {
      this.calls.push(["play", file]);
      if (file.endsWith("bad.wav")) onError(new Error("cannot play"));
    },
    pause() {},
    resume() {},
    stop() {},
  };
  registerMusicExtension(pi, {
    createAuthority: () => ({
      start() {},
      acquire() { authorityCalls.push("acquire"); return false; },
      take() { authorityCalls.push("take"); return true; },
      release() {},
    }),
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: {
        tracks: ["/music/bad.wav", "/music/exploring.wav"],
        mode: "sequence",
      },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);

  const command = pi.commands.get("music");
  assert.match(command.description, /play/i);
  await command.handler("   ", ctx);

  assert.deepEqual(authorityCalls, ["acquire", "take"]);
  assert.deepEqual(player.calls, [
    ["play", "/music/bad.wav"],
    ["play", "/music/exploring.wav"],
  ]);
  assert.deepEqual(ctx.notices, [["Music playing", "info"]]);
});

test("after an abort, bare /music restores the remembered task instead of exploring", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      advancing: { tracks: ["/music/advancing.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", {
    action: "start", taskId: "login", state: "exploring", evidence: "started",
  });
  await tool.execute("2", {
    action: "progress", taskId: "login", state: "advancing", evidence: "verified progress",
  });
  await pi.handlers.get("agent_settled")({ aborted: true });
  assert.deepEqual(player.calls, [["play", "/music/exploring.wav"], ["stop"]]);
  await pi.commands.get("music").handler("", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/advancing.wav"],
  ]);
});

test("bare /music resumes a manually paused task", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  await pi.tools.get("music_report_task").execute("1", {
    action: "start", taskId: "login", state: "exploring", evidence: "started",
  });
  await pi.commands.get("music").handler("pause", ctx);
  await pi.commands.get("music").handler("", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["resume"],
  ]);
});

test("manual exploring preview keeps pause, resume, and next available after cancellation", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: {
        tracks: ["/music/exploring-a.wav", "/music/exploring-b.wav"],
        mode: "sequence",
      },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", {
    action: "start", taskId: "login", state: "exploring", evidence: "started",
  });
  await tool.execute("2", {
    action: "cancel", taskId: "login", evidence: "cancelled",
  });

  await pi.commands.get("music").handler("", ctx);
  await pi.commands.get("music").handler("pause", ctx);
  await pi.commands.get("music").handler("resume", ctx);
  await pi.commands.get("music").handler("next", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring-a.wav"],
    ["stop"],
    ["play", "/music/exploring-b.wav"],
    ["pause"],
    ["resume"],
    ["stop"],
    ["play", "/music/exploring-a.wav"],
  ]);
});

test("bare /music warns once when exploring is absent or unplayable", async (t) => {
  await t.test("absent", async () => {
    const pi = fakePi();
    const player = recordingPlayer();
    registerMusicExtension(pi, {
      createPlayer: () => player,
      loadPlaylists: () => ({}),
    });
    const ctx = context();
    await pi.handlers.get("session_start")({}, ctx);

    await pi.commands.get("music").handler("", ctx);

    assert.deepEqual(player.calls, []);
    assert.equal(ctx.notices.length, 1);
    assert.equal(ctx.notices[0][1], "warning");
    assert.match(ctx.notices[0][0], /exploring playlist.*missing or has no playable tracks/);
  });

  await t.test("unplayable", async () => {
    const pi = fakePi();
    const player = {
      play(file, _onEnd, onError) {
        this.calls.push(["play", file]);
        onError(new Error("cannot play"));
      },
      pause() {},
      resume() {},
      stop() {},
      calls: [],
    };
    registerMusicExtension(pi, {
      createPlayer: () => player,
      loadPlaylists: () => ({
        exploring: {
          tracks: ["/music/bad-a.wav", "/music/bad-b.wav"],
          mode: "sequence",
        },
      }),
    });
    const ctx = context();
    await pi.handlers.get("session_start")({}, ctx);

    await pi.commands.get("music").handler("", ctx);

    assert.deepEqual(player.calls, [
      ["play", "/music/bad-a.wav"],
      ["play", "/music/bad-b.wav"],
    ]);
    assert.equal(ctx.notices.length, 1);
    assert.equal(ctx.notices[0][1], "warning");
    assert.doesNotMatch(ctx.notices[0][0], /Music playing/);
  });
});

test("manual pause does not replay a missed cue", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      waiting: { tracks: ["/music/cue.wav"], mode: "sequence", playStyle: "cue" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await pi.commands.get("music").handler("pause", ctx);
  await tool.execute("2", { action: "wait", taskId: "login", evidence: "question", waitMode: "cue" });
  await tool.execute("3", { action: "continue", taskId: "login", evidence: "answered" });
  await pi.commands.get("music").handler("resume", ctx);

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["stop"],
    ["play", "/music/exploring.wav"],
  ]);
});

test("manual pause covers wait and celebration reports", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      waiting: { tracks: ["/music/waiting.wav"], mode: "sequence" },
      celebrating: { tracks: ["/music/done.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await pi.commands.get("music").handler("pause", ctx);
  await tool.execute("2", { action: "wait", taskId: "login", evidence: "question", waitMode: "cue" });
  await tool.execute("3", { action: "celebrate", taskId: "login", evidence: "verified" });

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["stop"],
  ]);
});

test("two Pi sessions keep one owner and take replays only the target's latest state", async () => {
  const authorities = new Map();
  let owner;
  const createAuthority = ({ sessionId, onLost }) => {
    authorities.set(sessionId, { onLost });
    return {
      start() {},
      acquire() {
        owner ??= sessionId;
        return owner === sessionId;
      },
      async take() {
        const previous = authorities.get(owner);
        owner = sessionId;
        if (previous) await previous.onLost();
      },
      async release() {},
    };
  };
  const firstPi = fakePi();
  const secondPi = fakePi();
  const firstPlayer = recordingPlayer();
  const secondPlayer = recordingPlayer();
  const playlists = () => ({
    exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
    advancing: { tracks: ["/music/advancing.wav"], mode: "sequence" },
  });
  const options = (player) => ({
    createPlayer: () => player,
    createAuthority,
    loadPlaylists: playlists,
  });
  registerMusicExtension(firstPi, options(firstPlayer));
  registerMusicExtension(secondPi, options(secondPlayer));
  const firstCtx = context("first");
  const secondCtx = context("second");
  await firstPi.handlers.get("session_start")({}, firstCtx);
  await secondPi.handlers.get("session_start")({}, secondCtx);
  await firstPi.handlers.get("agent_start")({});
  await secondPi.handlers.get("agent_start")({});

  await firstPi.tools.get("music_report_task").execute("1", {
    action: "start", taskId: "one", state: "exploring", evidence: "started",
  });
  await secondPi.tools.get("music_report_task").execute("2", {
    action: "start", taskId: "two", state: "exploring", evidence: "started",
  });
  await secondPi.tools.get("music_report_task").execute("3", {
    action: "progress", taskId: "two", state: "advancing", evidence: "verified",
  });
  await secondPi.commands.get("music").handler("pause", secondCtx);
  await secondPi.commands.get("music").handler("take", secondCtx);
  await firstPi.commands.get("music").handler("take", firstCtx);

  assert.deepEqual(firstPlayer.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/exploring.wav"],
  ]);
  assert.deepEqual(secondPlayer.calls, [
    ["play", "/music/advancing.wav"],
    ["stop"],
  ]);
});

test("taking ownership with no playable target stops both sessions", async () => {
  const peers = new Map();
  let owner;
  const createAuthority = ({ sessionId, onLost }) => {
    peers.set(sessionId, { onLost });
    return {
      start() {},
      acquire() { owner ??= sessionId; return owner === sessionId; },
      async take() { const previous = peers.get(owner); owner = sessionId; if (previous) await previous.onLost(); },
      async release() {},
    };
  };
  const firstPi = fakePi();
  const secondPi = fakePi();
  const firstPlayer = recordingPlayer();
  const secondPlayer = recordingPlayer();
  registerMusicExtension(firstPi, {
    createAuthority,
    createPlayer: () => firstPlayer,
    loadPlaylists: () => ({ exploring: { tracks: ["/music/first.wav"], mode: "sequence" } }),
  });
  registerMusicExtension(secondPi, {
    createAuthority,
    createPlayer: () => secondPlayer,
    loadPlaylists: () => ({}),
  });
  const firstCtx = context("first");
  const secondCtx = context("second");
  await firstPi.handlers.get("session_start")({}, firstCtx);
  await secondPi.handlers.get("session_start")({}, secondCtx);
  await firstPi.handlers.get("agent_start")({});
  await secondPi.handlers.get("agent_start")({});
  await firstPi.tools.get("music_report_task").execute("1", {
    action: "start", taskId: "one", state: "exploring", evidence: "started",
  });
  await secondPi.tools.get("music_report_task").execute("2", {
    action: "start", taskId: "two", state: "exploring", evidence: "started",
  });
  await secondPi.commands.get("music").handler("take", secondCtx);

  assert.deepEqual(firstPlayer.calls, [["play", "/music/first.wav"], ["stop"]]);
  assert.deepEqual(secondPlayer.calls, []);
  assert.match(secondCtx.notices[0][0], /no playable task/);
});

test("configured cue mode applies to explicit waits and cannot be skipped into a loop", async () => {
  const pi = fakePi();
  const calls = [];
  let cueEnd;
  const player = {
    play(file, onEnd) { calls.push(["play", file]); if (file.endsWith("cue.wav")) cueEnd = onEnd; },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      waiting: { tracks: ["/music/cue.wav"], mode: "sequence", playStyle: "cue" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await tool.execute("2", { action: "wait", taskId: "login", evidence: "question" });
  cueEnd();
  await pi.commands.get("music").handler("next", ctx);

  assert.deepEqual(calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/cue.wav"],
  ]);
});

test("a delivered celebration cannot be resumed or replayed", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  let deliveredEnd;
  player.play = (file, onEnd) => {
    player.calls.push(["play", file]);
    deliveredEnd = onEnd;
  };
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({
      exploring: { tracks: ["/music/exploring.wav"], mode: "sequence" },
      celebrating: { tracks: ["/music/done.wav"], mode: "sequence" },
    }),
  });
  const ctx = context();
  await pi.handlers.get("session_start")({}, ctx);
  await pi.handlers.get("agent_start")({});
  const tool = pi.tools.get("music_report_task");
  await tool.execute("1", { action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await tool.execute("2", { action: "celebrate", taskId: "login", evidence: "verified" });
  await pi.commands.get("music").handler("pause", ctx);
  await tool.execute("3", { action: "deliver", taskId: "login", evidence: "done" });
  await pi.commands.get("music").handler("resume", ctx);
  await pi.commands.get("music").handler("next", ctx);
  deliveredEnd();

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/done.wav"],
    ["pause"],
  ]);
});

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
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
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

test("different playback modes, recovery, and pause skip work through Pi events", async () => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const pi = fakePi();
    const calls = [];
    const playback = [];
    const player = {
      play(file, onEnd, onError) {
        calls.push(["play", file]);
        playback.push({ file, onEnd });
        if (file.endsWith("bad.wav")) onError(new Error("cannot play"));
      },
      pause() { calls.push(["pause"]); },
      resume() { calls.push(["resume"]); },
      stop() { calls.push(["stop"]); },
    };
    registerMusicExtension(pi, {
      createPlayer: () => player,
      loadPlaylists: () => ({
        exploring: {
          tracks: ["/music/explore-a.wav", "/music/explore-b.wav"],
          mode: "random",
        },
        advancing: {
          tracks: ["/music/bad.wav", "/music/advance-a.wav", "/music/advance-b.wav"],
          mode: "sequence",
        },
      }),
    });
    const ctx = context();

    await pi.handlers.get("session_start")({}, ctx);
    await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
    playback[0].onEnd();
    await pi.events.emit("music:fixed-state:v1", { state: "advancing" });
    await pi.commands.get("music").handler("pause", ctx);
    await pi.commands.get("music").handler("next", ctx);
    await pi.commands.get("music").handler("resume", ctx);

    assert.deepEqual(calls, [
      ["play", "/music/explore-a.wav"],
      ["play", "/music/explore-b.wav"],
      ["stop"],
      ["play", "/music/bad.wav"],
      ["play", "/music/advance-a.wav"],
      ["pause"],
      ["stop"],
      ["play", "/music/advance-b.wav"],
    ]);
  } finally {
    Math.random = originalRandom;
  }
});

test("unconfigured commands and event states stay silent", async () => {
  const pi = fakePi();
  registerMusicExtension(pi, {
    createPlayer: recordingPlayer,
    loadPlaylists: () => ({}),
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "constructor" });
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
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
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
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
  await pi.events.emit("music:fixed-state:v1", { state: "advancing" });

  assert.deepEqual(calls, [
    ["play", "/music/exploring.wav"],
    ["stop"],
    ["play", "/music/bad.wav"],
  ]);
  assert.match(ctx.notices[0][0], /Skipped unplayable track/);
});

test("Apple Music playlists automatically fill missing task states", async () => {
  const pi = fakePi();
  const player = recordingPlayer();
  registerMusicExtension(pi, {
    createPlayer: () => player,
    loadPlaylists: () => ({}),
    discoverAppleMusicPlaylists: () => [{
      name: "exploring",
      id: "library-playlist",
      tracks: [{ id: "library-track", name: "Focus", genre: "Ambient", artist: "Artist" }],
    }],
  });
  const ctx = context();

  await pi.handlers.get("session_start")({}, ctx);
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });

  assert.deepEqual(player.calls, [["play", "apple-music://library-playlist/library-track"]]);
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
  await pi.events.emit("music:fixed-state:v1", { state: "exploring" });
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
