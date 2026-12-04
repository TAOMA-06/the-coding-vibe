export function createMusicController({ track, player }) {
  let active = false;
  let manuallyPaused = false;
  let latestState;

  return {
    async applyFixedState(state) {
      latestState = state;

      if (state !== "exploring" || !track || manuallyPaused || active) {
        return;
      }

      await player.play(track, () => {
        active = false;
      });
      active = true;
    },

    async pause() {
      manuallyPaused = true;

      if (!active) return;
      await player.pause();
    },

    async resume() {
      manuallyPaused = false;

      if (!active) {
        await this.applyFixedState(latestState);
        return;
      }

      await player.resume();
    },

    status() {
      return { manuallyPaused, playing: active && !manuallyPaused };
    },

    async shutdown() {
      if (active) await player.stop();
      active = false;
    },
  };
}
