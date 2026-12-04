import { createPlaylist } from "./playlist.js";

function createPlaylists({ track, playlists }) {
  const definitions = playlists ?? (
    track ? { exploring: { tracks: [track], mode: "sequence" } } : {}
  );

  return new Map(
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
  onPlaybackEnd = () => {},
}) {
  const playlistByState = createPlaylists({ track, playlists });
  const reportedUnavailable = new Set();
  let activePlayback;
  let pendingPlayback;
  let manuallyPaused = false;
  let latestState;
  let transitionVersion = 0;
  let stopPromise;

  async function stopAudio() {
    if (!stopPromise) stopPromise = Promise.resolve(player.stop());
    const currentStop = stopPromise;
    const stopped = await currentStop;
    if (stopPromise === currentStop) stopPromise = undefined;
    return stopped !== false;
  }

  async function stopActiveTrack({ keepAudioForCrossfade = false } = {}) {
    if (stopPromise && await stopPromise === false) return false;
    if (!activePlayback) return false;
    if (keepAudioForCrossfade) return true;

    activePlayback = undefined;
    return stopAudio();
  }

  function finishPlayback(playback) {
    if (activePlayback !== playback) return false;
    activePlayback = undefined;
    return true;
  }

  async function playTrack(state, trackToPlay, options = {}) {
    const playback = { state, track: trackToPlay, options };
    activePlayback = playback;

    const started = await player.play(
      trackToPlay,
      () => {
        if (!finishPlayback(playback)) return;
        if (options.oneShot && latestState === state) latestState = undefined;
        onPlaybackEnd(state, options);
        if (!options.oneShot && !options.finishAfterCurrent && !manuallyPaused && latestState === state) {
          void playNext(state);
        }
      },
      (error) => {
        if (!finishPlayback(playback)) return;
        playlistByState.get(state)?.removeUnavailable(trackToPlay);
        if (
          !options.suppressUnavailableWarning &&
          !reportedUnavailable.has(trackToPlay)
        ) {
          reportedUnavailable.add(trackToPlay);
          onUnavailable(trackToPlay, error);
        }
        void (async () => {
          if (
            !options.finishAfterCurrent &&
            !manuallyPaused &&
            latestState === state &&
            await playNext(state, options)
          ) return;
          if (options.oneShot && latestState === state) latestState = undefined;
          if (player.supportsCrossfade) await stopAudio();
        })();
      },
    );
    if (started !== false && options.oneShot) onPlaybackEnd(state, options);
    return Boolean(activePlayback);
  }

  async function playNext(state, options = {}) {
    const playlist = playlistByState.get(state);
    if (!playlist) return false;

    const nextTrack = playlist.next();
    if (!nextTrack) return false;
    return playTrack(state, nextTrack, options);
  }

  async function applyFixedState(state, options = {}) {
    if (manuallyPaused && options.oneShot && !options.force) {
      latestState = undefined;
      activePlayback = undefined;
      if (!await stopAudio()) return false;
      return false;
    }
    latestState = state;
    const version = ++transitionVersion;
    const forcedResume = options.force && manuallyPaused;
    if (options.force) manuallyPaused = false;
    if (manuallyPaused) {
      if (
        activePlayback?.state === state &&
        Boolean(activePlayback.options.oneShot) !== Boolean(options.oneShot)
      ) {
        activePlayback = undefined;
        await stopAudio();
      }
      return true;
    }
    if (
      activePlayback?.state === state &&
      Boolean(activePlayback.options.oneShot) === Boolean(options.oneShot)
    ) {
      if (forcedResume) await player.resume();
      return true;
    }
    if (!playlistByState.get(state)?.hasTracks()) {
      await stopActiveTrack();
      return false;
    }

    await stopActiveTrack({
      keepAudioForCrossfade: player.supportsCrossfade && !options.hardStop,
    });
    if (version !== transitionVersion || manuallyPaused || latestState !== state) {
      return false;
    }
    return playNext(state, options);
  }

  return {
    applyFixedState,

    async silence() {
      transitionVersion += 1;
      latestState = undefined;
      pendingPlayback = undefined;
      activePlayback = undefined;
      return stopAudio();
    },

    async finishAfterCurrent() {
      if (activePlayback?.state !== "celebrating") return false;
      activePlayback.options.finishAfterCurrent = true;
      return true;
    },

    async pause() {
      transitionVersion += 1;
      manuallyPaused = true;
      if (activePlayback) await player.pause();
      return true;
    },

    async resume() {
      const version = ++transitionVersion;
      manuallyPaused = false;

      if (pendingPlayback && pendingPlayback.state === latestState) {
        const { state, track: pendingTrack } = pendingPlayback;
        pendingPlayback = undefined;
        await stopActiveTrack();
        if (version !== transitionVersion || manuallyPaused) return false;
        return playTrack(state, pendingTrack);
      }
      pendingPlayback = undefined;

      if (activePlayback?.state !== latestState) {
        await stopActiveTrack();
        if (version !== transitionVersion || manuallyPaused) return false;
        return playNext(latestState);
      }

      if (activePlayback) {
        await player.resume();
        return true;
      }

      if (version !== transitionVersion || manuallyPaused) return false;
      return playNext(latestState);
    },

    async next() {
      const version = ++transitionVersion;
      const state = latestState;
      const playlist = playlistByState.get(state);
      if (!state || !playlist) return false;

      const pendingTrack = playlist.next();
      if (!pendingTrack) {
        await stopActiveTrack();
        return false;
      }
      pendingPlayback = { state, track: pendingTrack };

      await stopActiveTrack({
        keepAudioForCrossfade: !manuallyPaused && player.supportsCrossfade,
      });
      if (manuallyPaused) return true;
      if (version !== transitionVersion || latestState !== state) return false;

      const reservation = pendingPlayback;
      pendingPlayback = undefined;
      return reservation ? playTrack(state, reservation.track) : false;
    },

    async shutdown() {
      transitionVersion += 1;
      await stopActiveTrack();
      await player.destroy?.();
    },
  };
}
