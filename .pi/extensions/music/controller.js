import { createPlaylist } from "./playlist.js";

function createPlaylists({ track, playlists }) {
  const definitions = playlists ?? (
    track ? { exploring: { tracks: [track], mode: "sequence" } } : {}
  );

  return Object.fromEntries(
    Object.entries(definitions).map(([state, definition]) => [
      state,
      createPlaylist(definition),
    ]),
  );
}

export function createMusicController({
  track,
  playlists,
  player,
  onUnavailable = () => {},
}) {
  const playlistByState = createPlaylists({ track, playlists });
  let activeState;
  let activeTrack;
  let manuallyPaused = false;
  let latestState;
  let needsStartOnResume = false;

  async function stopActiveTrack() {
    if (!activeTrack) return;
    const stoppedTrack = activeTrack;
    activeState = undefined;
    activeTrack = undefined;
    await player.stop();
    return stoppedTrack;
  }

  async function playNext(state) {
    const playlist = playlistByState[state];
    if (!playlist) return;

    const nextTrack = playlist.next();
    if (!nextTrack) return;

    activeState = state;
    activeTrack = nextTrack;
    await player.play(
      nextTrack,
      () => {
        if (activeTrack !== nextTrack || activeState !== state) return;
        activeState = undefined;
        activeTrack = undefined;
        if (!manuallyPaused && latestState === state) void playNext(state);
      },
      (error) => {
        if (activeTrack !== nextTrack || activeState !== state) return;
        activeState = undefined;
        activeTrack = undefined;
        playlist.removeUnavailable(nextTrack);
        onUnavailable(nextTrack, error);
        if (!manuallyPaused && latestState === state) void playNext(state);
      },
    );
  }

  async function applyFixedState(state) {
    latestState = state;
    if (manuallyPaused) return;
    if (activeState === state && activeTrack) return;

    await stopActiveTrack();
    await playNext(state);
  }

  return {
    applyFixedState,

    async pause() {
      manuallyPaused = true;
      if (activeTrack) await player.pause();
    },

    async resume() {
      manuallyPaused = false;

      if (needsStartOnResume || activeState !== latestState) {
        needsStartOnResume = false;
        await stopActiveTrack();
        await playNext(latestState);
        return;
      }

      if (activeTrack) {
        await player.resume();
        return;
      }

      await playNext(latestState);
    },

    async next() {
      if (!latestState) return;

      if (manuallyPaused) {
        needsStartOnResume = true;
        await stopActiveTrack();
        return;
      }

      await stopActiveTrack();
      await playNext(latestState);
    },

    async shutdown() {
      await stopActiveTrack();
    },
  };
}
