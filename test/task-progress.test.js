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

test("a cancellation invalidates a state transition waiting to acquire playback", async () => {
  const playback = [];
  let delayed;
  let release;
  const timers = [];
  const progress = createTaskProgressCoordinator({
    applyState: async (state, _options, isCurrent) => {
      if (state === "blocked") {
        await new Promise((resolve) => { release = resolve; });
        if (isCurrent()) delayed = state;
        return true;
      }
      playback.push(state);
      return true;
    },
    afterMs(callback) { timers.push(callback); return callback; },
    cancel() {},
  });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "progress", taskId: "login", state: "blocked", evidence: "repeated" });
  const pending = timers[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await progress.report({ action: "cancel", taskId: "login", evidence: "cancel" });
  release();
  await pending;

  assert.equal(delayed, undefined);
  assert.deepEqual(playback, ["exploring"]);
});

test("a consumed taskless cue is not replayed by takeover", async () => {
  const progress = createTaskProgressCoordinator({ applyState: () => true });
  await progress.waitForInput("cue");
  progress.playbackEnded("waiting", { oneShot: true });
  progress.loseOwnership();
  assert.equal(await progress.reactivate(), false);
});

test("a taskless prompt can be taken and reactivated", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.waitForInput("continuous");
  progress.loseOwnership();

  assert.equal(await progress.reactivate(), true);
  assert.deepEqual(playback, ["waiting", "waiting"]);
});

test("waiting can cue once or persist, then restores the task without making a new task", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state, options) => playback.push([state, options]),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "wait", taskId: "login", evidence: "question", waitMode: "cue" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered" });
  await progress.report({ action: "wait", taskId: "login", evidence: "blocking dialog" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered again" });

  assert.deepEqual(playback, [
    ["exploring", undefined],
    ["waiting", { oneShot: true, hardStop: true }],
    ["exploring", undefined],
    ["waiting", { oneShot: false, hardStop: false }],
    ["exploring", undefined],
  ]);
});

test("completion is immediate, deduplicated, reversible, and delivered without a new track", async () => {
  const playback = [];
  let finished = 0;
  const progress = createTaskProgressCoordinator({
    applyState: (state, options) => playback.push([state, options]),
    finishAfterCurrent: () => { finished += 1; return true; },
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "full target verified" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "same verification" });
  await progress.report({ action: "rebut", taskId: "login", state: "blocked", evidence: "regression found" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "fully verified again" });
  await progress.report({ action: "deliver", taskId: "login", evidence: "done" });

  assert.equal(finished, 1);
  assert.deepEqual(playback, [
    ["exploring", undefined],
    ["celebrating", undefined],
    ["blocked", { hardStop: true }],
    ["celebrating", undefined],
  ]);
});

test("a new task cannot inherit another task's waiting restoration", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.report({ action: "start", taskId: "one", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "one", evidence: "verified" });
  await progress.report({ action: "wait", taskId: "one", evidence: "question" });
  await progress.report({ action: "start", taskId: "two", state: "exploring", evidence: "new task" });
  await progress.report({ action: "wait", taskId: "two", evidence: "new question" });
  await progress.report({ action: "continue", taskId: "two", evidence: "answered" });

  assert.equal(playback.at(-1), "exploring");
});

test("an answer restores progress reported while the prompt was open", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "wait", taskId: "login", evidence: "question" });
  await progress.report({ action: "progress", taskId: "login", state: "advancing", evidence: "new proof" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered" });

  assert.deepEqual(playback, ["exploring", "waiting", "advancing"]);
});

test("a verified task keeps its deduplication after another task and resume", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.report({ action: "start", taskId: "one", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "one", evidence: "verified" });
  await progress.report({ action: "start", taskId: "two", state: "exploring", evidence: "interruption" });
  await progress.report({ action: "resume", taskId: "one", evidence: "back" });
  await progress.report({ action: "celebrate", taskId: "one", evidence: "same verification" });

  assert.equal(playback.filter((state) => state === "celebrating").length, 1);
});

test("progress reported during a prompt overrides the pre-wait celebration", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "verified" });
  await progress.report({ action: "wait", taskId: "login", evidence: "question" });
  await progress.report({ action: "progress", taskId: "login", state: "blocked", evidence: "new blocker" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered" });

  assert.deepEqual(playback, ["exploring", "celebrating", "waiting", "blocked"]);
});

test("repeated answers cannot undo a restored celebration", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({ applyState: (state) => playback.push(state) });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "verified" });
  await progress.report({ action: "wait", taskId: "login", evidence: "question" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered" });
  await progress.report({ action: "continue", taskId: "login", evidence: "same answer" });

  assert.equal(playback.at(-1), "celebrating");
  assert.equal(playback.filter((state) => state === "exploring").length, 1);
});

test("ordinary idle silence does not forget the verified celebration result", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state) => playback.push(state),
  });
  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "verified" });
  await progress.idleSilence();
  await progress.report({ action: "progress", taskId: "login", state: "advancing", evidence: "cleanup only" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "same verification" });

  assert.deepEqual(playback, ["exploring", "celebrating", "advancing"]);
});

test("a waiting prompt restores an existing celebration without replaying it", async () => {
  const playback = [];
  const progress = createTaskProgressCoordinator({
    applyState: (state) => playback.push(state),
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "verified" });
  await progress.report({ action: "wait", taskId: "login", evidence: "question", waitMode: "cue" });
  await progress.report({ action: "continue", taskId: "login", evidence: "answered" });
  await progress.report({ action: "celebrate", taskId: "login", evidence: "same verification" });

  assert.deepEqual(playback, ["exploring", "celebrating", "waiting", "celebrating"]);
});

test("cancel and an idle stop silence playback without completing a task", async () => {
  let stops = 0;
  const progress = createTaskProgressCoordinator({
    applyState: () => true,
    stop: () => { stops += 1; },
  });

  await progress.report({ action: "start", taskId: "login", state: "exploring", evidence: "started" });
  await progress.idleSilence();
  await progress.report({ action: "cancel", taskId: "login", evidence: "cancelled" });

  assert.equal(stops, 2);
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
