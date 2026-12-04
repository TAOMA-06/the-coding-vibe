import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { createMacAudioPlayer } from "../.pi/extensions/music/mac-audio-player.js";

// Opt in: this test controls the signed-in user's Music app.
const file = process.env.PI_TEST_M4P;
const music = (expression) => execFileSync("/usr/bin/osascript", ["-e", `tell application "Music" to ${expression}`], { encoding: "utf8" }).trim();

test("protected track plays in Music, obeys controls and yields to local audio", { skip: !file, timeout: 30000 }, async () => {
  const player = createMacAudioPlayer();
  const failures = [];
  const fail = (error) => failures.push(error.message);
  try {
    assert.equal(await player.play(file, undefined, fail), true, failures.join("; "));
    await delay(1100);
    assert.deepEqual(failures, []);
    assert.equal(music("get POSIX path of (location of current track as alias)"), file);
    assert.ok(Number(music("get player position")) > 0);
    player.pause();
    await delay(400);
    assert.equal(music("get player state as text"), "paused");
    player.resume();
    await delay(500);
    assert.equal(music("get player state as text"), "playing");
    let resolveEnd;
    const localEnd = new Promise((resolve) => { resolveEnd = resolve; });
    assert.equal(await player.play("/System/Library/Sounds/Pop.aiff", resolveEnd, fail), true);
    await localEnd;
    assert.notEqual(music("get player state as text"), "playing");

    const protectedEnd = new Promise((resolve) => { resolveEnd = resolve; });
    assert.equal(await player.play(file, resolveEnd, fail), true);
    music("set player position to (duration of current track) - 1");
    await protectedEnd;
    assert.equal(music("get player state as text"), "stopped");
    assert.deepEqual(failures, []);
  } finally {
    await player.stop();
    player.destroy();
  }
});
