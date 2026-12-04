import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { createMacAudioPlayer } from "../.pi/extensions/music/mac-audio-player.js";

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { writes: [], write(value) { this.writes.push(value); } };
  child.kill = () => true;
  return child;
}

test("the macOS audio bridge starts once and crossfades the next track", async () => {
  const child = fakeChild();
  const activity = [];
  const player = createMacAudioPlayer({
    helperPath: "/helper.swift",
    onActivity(event) { activity.push(event); },
    spawn: (command, args, options) => {
      assert.equal(command, "/usr/bin/swift");
      assert.deepEqual(args, ["/helper.swift"]);
      assert.deepEqual(options.stdio, ["pipe", "pipe", "pipe"]);
      return child;
    },
  });

  await player.play("first.wav", () => {});
  await player.play("second.wav", () => {});
  child.stdout.emit("data", '{"event":"crossfading","fadeMs":3000}\n');

  const messages = child.stdin.writes.map((line) => JSON.parse(line));
  assert.equal(messages[0].cmd, "play");
  assert.equal(messages[1].cmd, "crossfade");
  assert.equal(messages[1].fadeMs, 3000);
  assert.deepEqual(activity, [{ event: "crossfading", fadeMs: 3000 }]);
});
