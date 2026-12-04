export function createMusicController({ track, player }) {
  let hasActiveTrack = false;
  let manuallyPaused = false;
  let latestState;

  async function applyFixedState(state) {
    latestState = state;

    if (state !== "exploring" || !track || manuallyPaused || hasActiveTrack) {
      return;
    }

    await player.play(track, () => {
      hasActiveTrack = false;
    });
    hasActiveTrack = true;
  }

  return {
    applyFixedState,

    async pause() {
      manuallyPaused = true;

      if (!hasActiveTrack) return;
      await player.pause();
    },

    async resume() {
      manuallyPaused = false;

      if (!hasActiveTrack) {
        await applyFixedState(latestState);
        return;
      }

      await player.resume();
    },

    async shutdown() {
      if (hasActiveTrack) await player.stop();
      hasActiveTrack = false;
    },
  };
}
