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
  let activePlayback;
  let pendingPlayback;
  let manuallyPaused = false;
  let latestState;

  async function stopActiveTrack() {
    if (!activePlayback) return false;
    activePlayback = undefined;
    await player.stop();
    return true;
  }

  async function playTrack(state, trackToPlay) {
    const playback = { state, track: trackToPlay };
    activePlayback = playback;

    await player.play(
      trackToPlay,
      () => {
        if (activePlayback !== playback) return;
        activePlayback = undefined;
        if (!manuallyPaused && latestState === state) void playNext(state);
      },
      (error) => {
        if (activePlayback !== playback) return;
        activePlayback = undefined;
        playlistByState[state].removeUnavailable(trackToPlay);
        onUnavailable(trackToPlay, error);
        if (!manuallyPaused && latestState === state) void playNext(state);
      },
    );
    return true;
  }

  async function playNext(state, reservedTrack) {
    const playlist = playlistByState[state];
    if (!playlist) return false;

    const nextTrack = reservedTrack ?? playlist.next();
    if (!nextTrack) return false;
    return playTrack(state, nextTrack);
  }

  async function applyFixedState(state) {
    latestState = state;
    if (manuallyPaused) return false;
    if (activePlayback?.state === state) return true;

    await stopActiveTrack();
    return playNext(state);
  }

  return {
    applyFixedState,

    async pause() {
      manuallyPaused = true;
      if (activePlayback) await player.pause();
      return true;
    },

    async resume() {
      manuallyPaused = false;

      if (pendingPlayback && pendingPlayback.state === latestState) {
        const { state, track: pendingTrack } = pendingPlayback;
        pendingPlayback = undefined;
        await stopActiveTrack();
        return playTrack(state, pendingTrack);
      }
      pendingPlayback = undefined;

      if (activePlayback?.state !== latestState) {
        await stopActiveTrack();
        return playNext(latestState);
      }

      if (activePlayback) {
        await player.resume();
        return true;
      }

      return playNext(latestState);
    },

    async next() {
      const playlist = playlistByState[latestState];
      if (!latestState || !playlist) return false;

      if (manuallyPaused) {
        pendingPlayback = { state: latestState, track: playlist.next() };
        await stopActiveTrack();
        return Boolean(pendingPlayback.track);
      }

      await stopActiveTrack();
      return playNext(latestState);
    },

    async shutdown() {
      await stopActiveTrack();
    },
  };
}
