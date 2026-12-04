import assert from "node:assert/strict";
import test from "node:test";

import { createMusicController } from "../.pi/extensions/music/controller.js";
import { recordingPlayer } from "./helpers/player.js";

test("an exploring signal plays the configured local track", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    track: "/music/exploring.wav",
    player,
  });

  await controller.applyFixedState("exploring");

  assert.deepEqual(player.calls, [["play", "/music/exploring.wav"]]);
});

test("an exploring signal is silent when no track is configured", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({ player });

  await controller.applyFixedState("exploring");

  assert.deepEqual(player.calls, []);
});

test("pause stops playback and automatic signals do not resume it", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    track: "/music/exploring.wav",
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.applyFixedState("exploring");

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
  ]);
});

test("resume continues the current track without replaying a missed signal", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    track: "/music/exploring.wav",
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.applyFixedState("exploring");
  await controller.resume();

  assert.deepEqual(player.calls, [
    ["play", "/music/exploring.wav"],
    ["pause"],
    ["resume"],
  ]);
});

test("forced takeover resumes an already-active paused track", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: { exploring: { tracks: ["exploring.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.applyFixedState("exploring", { force: true });

  assert.deepEqual(player.calls, [
    ["play", "exploring.wav"],
    ["pause"],
    ["resume"],
  ]);
});

test("a crossfade-capable player replaces state music without stopping between tracks", async () => {
  const player = recordingPlayer();
  player.supportsCrossfade = true;
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["exploring.wav"], mode: "sequence" },
      advancing: { tracks: ["advancing.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.applyFixedState("advancing");

  assert.deepEqual(player.calls, [
    ["play", "exploring.wav"],
    ["play", "advancing.wav"],
  ]);
});

test("an exhausted crossfade candidate stops retained audio", async () => {
  const calls = [];
  const player = {
    supportsCrossfade: true,
    play(file, _onEnd, onError) {
      calls.push(["play", file]);
      if (file === "bad.wav") onError(new Error("cannot play"));
    },
    pause() { calls.push(["pause"]); },
    resume() {},
    stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["good.wav"], mode: "sequence" },
      advancing: { tracks: ["bad.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.applyFixedState("advancing");

  assert.deepEqual(calls, [
    ["play", "good.wav"],
    ["play", "bad.wav"],
    ["stop"],
  ]);
});

test("pause owns retained audio while a crossfade transition is starting", async () => {
  const calls = [];
  const player = {
    supportsCrossfade: true,
    play(file) { calls.push(["play", file]); },
    pause() { calls.push(["pause"]); },
    resume() {},
    stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["good.wav"], mode: "sequence" },
      advancing: { tracks: ["next.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  const changing = controller.applyFixedState("advancing");
  await controller.pause();
  await changing;

  assert.deepEqual(calls, [
    ["play", "good.wav"],
    ["pause"],
  ]);
});

test("an unconfigured state stops retained audio instead of replacing the song", async () => {
  const player = recordingPlayer();
  player.supportsCrossfade = true;
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["exploring.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.applyFixedState("silent");

  assert.deepEqual(player.calls, [
    ["play", "exploring.wav"],
    ["stop"],
  ]);
});

test("next uses the current playlist and a new state uses only its own playlist", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["explore-a.wav", "explore-b.wav"], mode: "sequence" },
      advancing: { tracks: ["advance.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.next();
  await controller.applyFixedState("advancing");

  assert.deepEqual(player.calls, [
    ["play", "explore-a.wav"],
    ["stop"],
    ["play", "explore-b.wav"],
    ["stop"],
    ["play", "advance.wav"],
  ]);
});

test("next stays silent while paused and starts the following track on resume", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["first.wav", "second.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.next();
  await controller.resume();

  assert.deepEqual(player.calls, [
    ["play", "first.wav"],
    ["pause"],
    ["stop"],
    ["play", "second.wav"],
  ]);
});

test("two overlapping next commands each advance one track", async () => {
  let finishStopping;
  const calls = [];
  const player = {
    play(file) { calls.push(["play", file]); },
    pause() {},
    resume() {},
    stop() {
      calls.push(["stop"]);
      return new Promise((resolve) => { finishStopping = resolve; });
    },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["a.wav", "b.wav", "c.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  const first = controller.next();
  const second = controller.next();
  finishStopping();
  await Promise.all([first, second]);

  assert.deepEqual(calls, [
    ["play", "a.wav"],
    ["stop"],
    ["play", "c.wav"],
  ]);
});

test("two next commands while paused advance two tracks", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["a.wav", "b.wav", "c.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.next();
  await controller.next();
  await controller.resume();

  assert.deepEqual(player.calls, [
    ["play", "a.wav"],
    ["pause"],
    ["stop"],
    ["play", "c.wav"],
  ]);
});

test("an exhausted playlist cannot resume an undefined track", async () => {
  const calls = [];
  const player = {
    play(file, _onEnd, onError) {
      calls.push(["play", file]);
      onError(new Error("cannot play"));
    },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["bad.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  await controller.pause();
  await controller.next();
  await controller.resume();

  assert.deepEqual(calls, [["play", "bad.wav"]]);
});

test("a stale transition cannot start after a newer silent state", async () => {
  let finishStopping;
  const calls = [];
  const player = {
    play(file) { calls.push(["play", file]); },
    pause() {},
    resume() {},
    stop() {
      calls.push(["stop"]);
      return new Promise((resolve) => { finishStopping = resolve; });
    },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["exploring.wav"], mode: "sequence" },
      advancing: { tracks: ["advancing.wav"], mode: "sequence" },
    },
    player,
  });

  await controller.applyFixedState("exploring");
  const advancing = controller.applyFixedState("advancing");
  const silent = controller.applyFixedState("silent");
  await Promise.resolve();
  finishStopping(true);
  await Promise.all([advancing, silent]);

  assert.deepEqual(calls, [
    ["play", "exploring.wav"],
    ["stop"],
  ]);
});

test("concurrent silence waits for the same native stop acknowledgement", async () => {
  let resolveStop;
  let stops = 0;
  const player = {
    play() {}, pause() {}, resume() {},
    stop() {
      stops += 1;
      return new Promise((resolve) => { resolveStop = resolve; });
    },
  };
  const controller = createMusicController({
    playlists: { exploring: { tracks: ["one.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("exploring");

  const first = controller.silence();
  const second = controller.silence();
  await Promise.resolve();
  resolveStop(true);

  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(stops, 1);
});

test("a paused continuous wait is discarded when cue mode arrives", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: { waiting: { tracks: ["waiting.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("waiting");
  await controller.pause();
  assert.equal(await controller.applyFixedState("waiting", { oneShot: true, hardStop: true }), false);
  assert.equal(await controller.resume(), false);

  assert.deepEqual(player.calls, [
    ["play", "waiting.wav"],
    ["pause"],
    ["stop"],
  ]);
});

test("resume honors a continuous wait that replaced a paused cue", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: { waiting: { tracks: ["cue.wav", "waiting.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("waiting", { oneShot: true });
  await controller.pause();
  await controller.applyFixedState("waiting");
  await controller.resume();

  assert.deepEqual(player.calls, [
    ["play", "cue.wav"],
    ["pause"],
    ["stop"],
    ["play", "waiting.wav"],
  ]);
});

test("changing waiting from continuous to cue replaces the same-state track", async () => {
  const player = recordingPlayer();
  const controller = createMusicController({
    playlists: { waiting: { tracks: ["one.wav", "cue.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("waiting");
  await controller.applyFixedState("waiting", { oneShot: true, hardStop: true });

  assert.deepEqual(player.calls, [
    ["play", "one.wav"],
    ["stop"],
    ["play", "cue.wav"],
  ]);
});

test("a one-shot cue skips a bad file and rotates no farther than the first playable item", async () => {
  const calls = [];
  let end;
  const player = {
    play(file, onEnd, onError) {
      calls.push(["play", file]);
      end = onEnd;
      if (file === "broken.wav") onError(new Error("bad"));
    },
    pause() {}, resume() {}, stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: { waiting: { tracks: ["broken.wav", "cue.wav", "again.wav"], mode: "sequence" } },
    player,
  });
  await controller.applyFixedState("waiting", { oneShot: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  end();

  assert.deepEqual(calls, [
    ["play", "broken.wav"],
    ["play", "cue.wav"],
  ]);
});

test("a one-shot cue stops rotating after its track ends", async () => {
  const calls = [];
  let ended;
  const player = {
    play(file, onEnd) { calls.push(["play", file]); ended = onEnd; },
    pause() {}, resume() {}, stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: { waiting: { tracks: ["cue.wav"], mode: "sequence" } },
    player,
  });

  await controller.applyFixedState("waiting", { oneShot: true });
  ended();
  assert.equal(await controller.resume(), false);

  assert.deepEqual(calls, [["play", "cue.wav"]]);
});

test("a delivery marker lets a celebration end without starting another track", async () => {
  const calls = [];
  let ended;
  const player = {
    play(file, onEnd) { calls.push(["play", file]); ended = onEnd; },
    pause() {}, resume() {}, stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: { celebrating: { tracks: ["done.wav", "again.wav"], mode: "sequence" } },
    player,
  });

  await controller.applyFixedState("celebrating");
  await controller.finishAfterCurrent();
  ended();

  assert.deepEqual(calls, [["play", "done.wav"]]);
});

test("an unavailable track is skipped and reported once", async () => {
  const calls = [];
  const unavailable = [];
  const player = {
    play(file, _onEnd, onError) {
      calls.push(["play", file]);
      if (file === "bad.wav") onError(new Error("cannot play"));
    },
    pause() {},
    resume() {},
    stop() { calls.push(["stop"]); },
  };
  const controller = createMusicController({
    playlists: {
      exploring: { tracks: ["bad.wav", "good.wav"], mode: "sequence" },
    },
    player,
    onUnavailable(file) { unavailable.push(file); },
  });

  await controller.applyFixedState("exploring");
  await controller.next();

  assert.deepEqual(calls, [
    ["play", "bad.wav"],
    ["play", "good.wav"],
    ["stop"],
    ["play", "good.wav"],
  ]);
  assert.deepEqual(unavailable, ["bad.wav"]);
});

test("a new exploring signal can play again after the configured track ends", async () => {
  let finish;
  const calls = [];
  const player = {
    play(file, onEnd) {
      calls.push(["play", file]);
      finish = onEnd;
    },
    pause() {},
    resume() {},
    stop() {},
  };
  const controller = createMusicController({
    track: "/music/exploring.wav",
    player,
  });

  await controller.applyFixedState("exploring");
  finish();
  await controller.applyFixedState("exploring");

  assert.deepEqual(calls, [
    ["play", "/music/exploring.wav"],
    ["play", "/music/exploring.wav"],
  ]);
});
