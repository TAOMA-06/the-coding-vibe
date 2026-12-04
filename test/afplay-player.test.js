import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { createAfplayPlayer } from "../.pi/extensions/music/afplay-player.js";

function fakeProcess() {
  const child = new EventEmitter();
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal);
    return true;
  };
  return child;
}

test("the macOS player starts afplay and pauses, resumes, and stops it", async () => {
  const child = fakeProcess();
  const spawns = [];
  const player = createAfplayPlayer({
    spawn(command, args, options) {
      spawns.push([command, args, options]);
      return child;
    },
  });

  await player.play("/music/exploring.wav", () => {});
  await player.pause();
  await player.resume();
  await player.stop();

  assert.deepEqual(spawns, [[
    "/usr/bin/afplay",
    ["/music/exploring.wav"],
    { stdio: ["ignore", "ignore", "ignore"] },
  ]]);
  assert.deepEqual(child.signals, ["SIGSTOP", "SIGCONT", "SIGTERM"]);
});

test("the macOS player reports a synchronous spawn failure", () => {
  const failures = [];
  const player = createAfplayPlayer({
    spawn() { throw new Error("invalid file path"); },
  });

  player.play("/music/bad\0.wav", () => assert.fail("unexpected end"), (error) => {
    failures.push(error);
  });

  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /invalid file path/);
});

test("the macOS player reports an unplayable file", () => {
  const child = fakeProcess();
  const failures = [];
  const player = createAfplayPlayer({ spawn: () => child });

  player.play("/music/bad.wav", () => assert.fail("unexpected end"), (error) => {
    failures.push(error);
  });
  child.emit("close", 1, null);

  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /exit 1/);
});
