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

  const first = player.play("first.wav", () => {});
  child.stdout.emit("data", '{"event":"started","id":"1"}\n');
  await first;
  const second = player.play("second.wav", () => {});
  child.stdout.emit("data", '{"id":"2","event":"crossfading","fadeMs":3000}\n');
  await second;

  const messages = child.stdin.writes.map((line) => JSON.parse(line));
  assert.equal(messages[0].cmd, "play");
  assert.equal(messages[1].cmd, "crossfade");
  assert.equal(messages[1].fadeMs, 3000);
  assert.deepEqual(activity, [
    { event: "started", id: "1" },
    { id: "2", event: "crossfading", fadeMs: 3000 },
  ]);
});

test("stop resolves only after the native helper confirms silence", async () => {
  const child = fakeChild();
  const player = createMacAudioPlayer({
    helperPath: "/helper.swift",
    spawn: () => child,
  });
  const started = player.play("one.wav", () => {});
  child.stdout.emit("data", '{"id":"1","event":"started"}\n');
  await started;

  let resolved = false;
  const stopped = player.stop().then((value) => { resolved = true; return value; });
  await Promise.resolve();
  assert.equal(resolved, false);
  child.stdout.emit("data", '{"event":"stopped"}\n');
  assert.equal(await stopped, true);
});

test("the macOS audio bridge settles native failures and helper exits", async () => {
  const child = fakeChild();
  const failures = [];
  const player = createMacAudioPlayer({
    helperPath: "/helper.swift",
    spawn: () => child,
  });

  const started = player.play("bad.wav", () => {}, (error) => failures.push(error.message));
  child.stdout.emit("data", '{"id":"1","event":"ended","successfully":false}\n');
  assert.equal(await started, false);

  const stranded = player.play("next.wav", () => {}, (error) => failures.push(error.message));
  child.emit("close", 1);
  assert.equal(await stranded, false);
  assert.match(failures[0], /unsuccessfully/);
  assert.match(failures[1], /helper exited/i);
});
