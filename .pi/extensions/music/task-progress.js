export const TASK_STATES = ["exploring", "advancing", "blocked"];
export const MUSIC_REPORT_ACTIONS = [
  "start",
  "progress",
  "resume",
  "wait",
  "continue",
  "celebrate",
  "rebut",
  "deliver",
  "cancel",
];
const VALID_STATES = new Set(TASK_STATES);

export function createTaskProgressCoordinator({
  applyState,
  stop = () => {},
  finishAfterCurrent = () => {},
  afterMs = setTimeout,
  cancel = clearTimeout,
  settleDelayMs = 5000,
}) {
  const taskStates = new Map();
  let currentTaskId;
  let playbackState;
  let desiredTaskState;
  let transientState;
  let transientOptions;
  let waitingTaskId;
  let waitingReturnState;
  let resumeAllowed = true;
  let drainingCelebration = false;
  const verifiedTasks = new Set();
  let pendingTimer;
  let pendingState;
  let transitionGeneration = 0;

  function clearPending() {
    if (pendingTimer !== undefined) cancel(pendingTimer);
    pendingTimer = undefined;
    pendingState = undefined;
  }

  async function commit(state, options, generation = ++transitionGeneration) {
    const result = applyState(state, options, () => generation === transitionGeneration);
    const applied = result?.then ? await result : result;
    if (generation !== transitionGeneration) return false;
    playbackState = applied === false ? null : state;
    if (applied !== false) desiredTaskState = state;
    return applied;
  }

  async function stopPlayback() {
    transitionGeneration += 1;
    clearPending();
    transientState = undefined;
    transientOptions = undefined;
    waitingTaskId = undefined;
    waitingReturnState = undefined;
    playbackState = null;
    drainingCelebration = false;
    await stop();
  }

  async function requestPlayback(state) {
    desiredTaskState = state;

    if (playbackState === undefined || playbackState === null) {
      clearPending();
      await commit(state);
      return;
    }

    if (playbackState === state) {
      clearPending();
      return;
    }

    if (pendingState === state) return;
    clearPending();
    pendingState = state;
    const generation = ++transitionGeneration;
    pendingTimer = afterMs(async () => {
      if (desiredTaskState !== state || generation !== transitionGeneration) return;
      pendingTimer = undefined;
      pendingState = undefined;
      await commit(state, undefined, generation);
    }, settleDelayMs);
  }

  function validateIdentity(action, taskId, evidence) {
    if (typeof taskId !== "string" || taskId.trim().length === 0) {
      throw new Error("taskId is required");
    }
    if (typeof evidence !== "string" || evidence.trim().length === 0) {
      throw new Error("evidence is required");
    }
    if (!MUSIC_REPORT_ACTIONS.includes(action)) {
      throw new Error(`Unknown task action: ${action}`);
    }
  }

  function validateCurrent(taskId) {
    if (taskId !== currentTaskId) {
      throw new Error(`Cannot report progress for inactive task: ${taskId}`);
    }
  }

  return {
    async report({ action, taskId, state, evidence, waitMode = "continuous" }) {
      validateIdentity(action, taskId, evidence);

      if (action === "resume") {
        const remembered = taskStates.get(taskId);
        if (!remembered) throw new Error(`Cannot resume unknown task: ${taskId}`);
        if (drainingCelebration) await stopPlayback();
        clearPending();
        resumeAllowed = true;
        drainingCelebration = false;
        currentTaskId = taskId;
        transientState = undefined;
        transientOptions = undefined;
        waitingTaskId = undefined;
        waitingReturnState = undefined;
        taskStates.set(taskId, remembered);
        await requestPlayback(remembered);
        return { taskId, state: remembered, action, evidence };
      }

      if (action === "start") {
        if (state !== "exploring") throw new Error("A started task must be exploring");
        if (taskStates.has(taskId)) throw new Error(`Task already exists: ${taskId}`);
        if (drainingCelebration) await stopPlayback();
        resumeAllowed = true;
        drainingCelebration = false;
        currentTaskId = taskId;
        transientState = undefined;
        transientOptions = undefined;
        waitingTaskId = undefined;
        waitingReturnState = undefined;
        taskStates.set(taskId, state);
        await requestPlayback(state);
        return { taskId, state, action, evidence };
      }

      validateCurrent(taskId);

      if (action === "progress") {
        if (!VALID_STATES.has(state)) throw new Error(`Unknown task state: ${state}`);
        taskStates.set(taskId, state);
        if (transientState === "waiting") {
          waitingReturnState = state;
          return { taskId, state, action, evidence };
        }
        transientState = undefined;
        transientOptions = undefined;
        await requestPlayback(state);
        return { taskId, state, action, evidence };
      }

      if (action === "wait") {
        if (waitMode !== "cue" && waitMode !== "continuous") {
          throw new Error(`Unknown wait mode: ${waitMode}`);
        }
        clearPending();
        const isSameWait = transientState === "waiting" && waitingTaskId === taskId;
        if (isSameWait && transientOptions?.oneShot === (waitMode === "cue")) {
          return { taskId, state: "waiting", action, evidence, waitMode };
        }
        if (!isSameWait) {
          waitingReturnState = transientState === "celebrating"
            ? "celebrating"
            : taskStates.get(taskId);
          waitingTaskId = taskId;
        }
        transientState = "waiting";
        transientOptions = {
          oneShot: waitMode === "cue",
          hardStop: waitMode === "cue",
        };
        await commit("waiting", transientOptions);
        return { taskId, state: "waiting", action, evidence, waitMode };
      }

      if (action === "continue") {
        const remembered = taskStates.get(taskId);
        if (!remembered) throw new Error(`Cannot continue unknown task: ${taskId}`);
        if (transientState !== "waiting") {
          return {
            taskId,
            state: transientState === "celebrating" ? "celebrating" : remembered,
            action,
            evidence,
          };
        }
        clearPending();
        const restoreState = waitingTaskId === taskId
          ? waitingReturnState ?? remembered
          : remembered;
        waitingTaskId = undefined;
        waitingReturnState = undefined;
        transientState = restoreState === "celebrating" ? "celebrating" : undefined;
        transientOptions = undefined;
        await commit(restoreState);
        return { taskId, state: restoreState, action, evidence };
      }

      if (action === "celebrate") {
        if (verifiedTasks.has(taskId)) {
          return { taskId, state: "celebrating", action, evidence };
        }
        clearPending();
        verifiedTasks.add(taskId);
        transientState = "celebrating";
        transientOptions = undefined;
        waitingTaskId = undefined;
        waitingReturnState = undefined;
        await commit("celebrating");
        return { taskId, state: "celebrating", action, evidence };
      }

      if (action === "rebut") {
        const remembered = taskStates.get(taskId);
        if (!remembered) throw new Error(`Cannot rebut unknown task: ${taskId}`);
        const nextState = state ?? remembered;
        if (!VALID_STATES.has(nextState)) throw new Error(`Unknown task state: ${nextState}`);
        taskStates.set(taskId, nextState);
        verifiedTasks.delete(taskId);
        clearPending();
        transientState = undefined;
        transientOptions = undefined;
        waitingTaskId = undefined;
        waitingReturnState = undefined;
        await commit(nextState, { hardStop: true });
        return { taskId, state: nextState, action, evidence };
      }

      if (action === "deliver") {
        clearPending();
        if (transientState === "celebrating" && await finishAfterCurrent()) {
          drainingCelebration = true;
        } else {
          await stopPlayback();
        }
        taskStates.delete(taskId);
        verifiedTasks.delete(taskId);
        currentTaskId = undefined;
        resumeAllowed = false;
        return { taskId, state: "delivered", action, evidence };
      }

      clearPending();
      await stopPlayback();
      taskStates.delete(taskId);
      verifiedTasks.delete(taskId);
      currentTaskId = undefined;
      resumeAllowed = false;
      return { taskId, state: "cancelled", action, evidence };
    },

    async waitForInput(waitMode = "continuous") {
      if (currentTaskId) {
        await this.report({
          action: "wait",
          taskId: currentTaskId,
          evidence: "Pi is waiting on a blocking UI prompt",
          waitMode,
        });
        return true;
      }
      clearPending();
      transientState = "waiting";
      transientOptions = {
        oneShot: waitMode === "cue",
        hardStop: waitMode === "cue",
      };
      await commit("waiting", transientOptions);
      return true;
    },

    async resumeInput() {
      if (transientState !== "waiting") return false;
      if (!currentTaskId) {
        await stopPlayback();
        return true;
      }
      await this.report({
        action: "continue",
        taskId: currentTaskId,
        evidence: "Pi UI prompt ended",
      });
      return true;
    },

    loseOwnership() {
      clearPending();
      playbackState = null;
    },

    playbackEnded(state, options) {
      if (options.oneShot && transientState === state && transientOptions) {
        transientOptions.consumed = true;
      }
    },

    canResume() {
      return resumeAllowed;
    },

    canSkip() {
      return resumeAllowed && !(transientState === "waiting" && transientOptions?.oneShot);
    },

    enableManualPlayback() {
      resumeAllowed = true;
    },

    async abort() {
      await stopPlayback();
    },

    async reactivate(options = {}) {
      const state = transientState === "waiting" || transientState === "celebrating"
        ? transientState
        : taskStates.get(currentTaskId);
      const tasklessPrompt = !currentTaskId && transientState === "waiting";
      if (!state || (!currentTaskId && !tasklessPrompt) || transientOptions?.consumed) return false;
      clearPending();
      await commit(state, { ...transientOptions, ...options, force: true });
      return playbackState === state;
    },

    async idleSilence() {
      if (transientState === "waiting") return false;
      if (transientState === "celebrating" && drainingCelebration) return false;
      await stopPlayback();
      return true;
    },

    shutdown() {
      clearPending();
    },
  };
}
