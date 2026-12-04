export const TASK_STATES = ["exploring", "advancing", "blocked"];
const VALID_STATES = new Set(TASK_STATES);

export function createTaskProgressCoordinator({
  applyState,
  afterMs = setTimeout,
  cancel = clearTimeout,
  settleDelayMs = 5000,
}) {
  const taskStates = new Map();
  let currentTaskId;
  let playbackState;
  let desiredState;
  let pendingTimer;
  let pendingState;

  function clearPending() {
    if (pendingTimer !== undefined) cancel(pendingTimer);
    pendingTimer = undefined;
    pendingState = undefined;
  }

  async function commit(state) {
    const result = applyState(state);
    const applied = result?.then ? await result : result;
    playbackState = applied === false ? null : state;
  }

  async function requestPlayback(state) {
    desiredState = state;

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
    pendingTimer = afterMs(async () => {
      if (desiredState !== state) return;
      pendingTimer = undefined;
      pendingState = undefined;
      await commit(state);
    }, settleDelayMs);
  }

  return {
    async report({ action, taskId, state, evidence }) {
      if (typeof taskId !== "string" || taskId.trim().length === 0) {
        throw new Error("taskId is required");
      }
      if (typeof evidence !== "string" || evidence.trim().length === 0) {
        throw new Error("evidence is required");
      }

      if (action === "resume") {
        const remembered = taskStates.get(taskId);
        if (!remembered) throw new Error(`Cannot resume unknown task: ${taskId}`);
        currentTaskId = taskId;
        await requestPlayback(remembered);
        return { taskId, state: remembered, evidence };
      }

      if (action === "start") {
        if (state !== "exploring") throw new Error("A started task must be exploring");
        if (taskStates.has(taskId)) throw new Error(`Task already exists: ${taskId}`);
        currentTaskId = taskId;
        taskStates.set(taskId, state);
        await requestPlayback(state);
        return { taskId, state, evidence };
      }

      if (action !== "progress") throw new Error(`Unknown task action: ${action}`);
      if (taskId !== currentTaskId) {
        throw new Error(`Cannot report progress for inactive task: ${taskId}`);
      }
      if (!VALID_STATES.has(state)) throw new Error(`Unknown task state: ${state}`);

      taskStates.set(taskId, state);
      await requestPlayback(state);
      return { taskId, state, evidence };
    },

    shutdown() {
      clearPending();
    },
  };
}
