import assert from "node:assert/strict";
import test from "node:test";

import { createTaskProgressCoordinator } from "../.pi/extensions/music/task-progress.js";

function fakeClock() {
  const timers = new Map();
  let id = 0;
  return {
    after(callback, ms) {
      id += 1;
      timers.set(id, { callback, ms });
      return id;
    },
    cancel(timer) { timers.delete(timer); },
    runAll() {
      const ready = [...timers.values()];
      timers.clear();
      for (const timer of ready) timer.callback();
    },
    delays() { return [...timers.values()].map((timer) => timer.ms); },
  };
}

test("the first task starts immediately, and a short blocked state does not switch", async () => {
  const clock = fakeClock();
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state) => playback.push(state),
    afterMs: (callback, delay) => clock.after(callback, delay),
    cancel: (timer) => clock.cancel(timer),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "progress", taskId: "login", state: "blocked", evidence: "stuck" });
  await progress.report({ action: "progress", taskId: "login", state: "advancing", evidence: "cause verified" });
  clock.runAll();

  assert.deepEqual(playback, ["exploring", "advancing"]);
  assert.deepEqual(clock.delays(), []);
});

test("a task that stays blocked switches after five seconds and another task restores its own state", async () => {
  const clock = fakeClock();
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state) => playback.push(state),
    afterMs: (callback, delay) => clock.after(callback, delay),
    cancel: (timer) => clock.cancel(timer),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "progress", taskId: "login", state: "advancing", evidence: "verified" });
  assert.deepEqual(clock.delays(), [5000]);
  clock.runAll();

  await progress.report({ action: "start", taskId: "button", state: "exploring", evidence: "started button" });
  clock.runAll();
  await progress.report({ action: "progress", taskId: "button", state: "blocked", evidence: "repeated" });
  clock.runAll();
  await progress.report({ action: "resume", taskId: "login", evidence: "back to login" });
  clock.runAll();

  assert.deepEqual(playback, ["exploring", "advancing", "exploring", "blocked", "advancing"]);
});

test("the first playable state does not wait five seconds after a silent state", async () => {
  const clock = fakeClock();
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState(state) {
      playback.push(state);
      return state !== "exploring";
    },
    afterMs: (callback, delay) => clock.after(callback, delay),
    cancel: (timer) => clock.cancel(timer),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "progress", taskId: "login", state: "advancing", evidence: "verified" });

  assert.deepEqual(playback, ["exploring", "advancing"]);
  assert.deepEqual(clock.delays(), []);
});

test("queued progress and a non-exploring start cannot replace the active task", async () => {
  const progress = createTaskProgressCoordinator({
    applyState: () => {},
  });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });

  await assert.rejects(
    progress.report({ action: "progress", taskId: "button", state: "blocked", evidence: "queued" }),
    /inactive task/,
  );
  await assert.rejects(
    progress.report({ action: "start", taskId: "button", state: "blocked", evidence: "not started" }),
    /started task must be exploring/,
  );
});

test("returning to the current state cancels a short-lived switch", async () => {
  const clock = fakeClock();
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state) => playback.push(state),
    afterMs: (callback, delay) => clock.after(callback, delay),
    cancel: (timer) => clock.cancel(timer),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "progress", taskId: "login", state: "blocked", evidence: "repeated" });
  await progress.report({ action: "progress", taskId: "login", state: "exploring", evidence: "restored" });
  clock.runAll();

  assert.deepEqual(playback, ["exploring"]);
});
