import assert from "node:assert/strict";
import test from "node:test";

import { createMusicController } from "../.pi/extensions/music/controller.js";

function recordingPlayer() {
  const calls = [];
  return {
    calls,
    play(file) { calls.push(["play", file]); },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
}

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
