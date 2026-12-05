import assert from "node:assert/strict";
import test from "node:test";

import {
  appleMusicTrack,
  listAppleMusicPlaylists,
  mergePlaylists,
  playlistsFromAppleMusic,
} from "../.pi/extensions/music/apple-music-library.js";

const library = [
  {
    name: "Focus collection",
    id: "playlist-a",
    tracks: [
      { id: "track-a", name: "One", genre: "Ambient", artist: "A" },
      { id: "track-b", name: "Two", genre: "Classical", artist: "B" },
    ],
  },
  {
    name: "advancing",
    id: "playlist-b",
    tracks: [{ id: "track-c", name: "Drive", genre: "Electronic", artist: "C" }],
  },
  {
    name: "Party archive",
    id: "playlist-c",
    tracks: [{ id: "track-d", name: "Dance", genre: "K-Pop", artist: "D" }],
  },
];

test("library playlists become task playlists using exact names and local metadata", () => {
  const playlists = playlistsFromAppleMusic(library);

  assert.equal(playlists.exploring.source, "apple-music");
  assert.equal(playlists.exploring.playlist, "Focus collection");
  assert.deepEqual(playlists.exploring.tracks, [
    appleMusicTrack("playlist-a", "track-a"),
    appleMusicTrack("playlist-a", "track-b"),
  ]);
  assert.equal(playlists.advancing.playlist, "advancing");
  assert.equal(playlists.celebrating.playlist, "Party archive");
});

test("explicit configuration wins while automatic library playlists fill missing states", () => {
  assert.deepEqual(mergePlaylists(
    { exploring: { tracks: ["/local.wav"], mode: "sequence" } },
    { exploring: { tracks: ["automatic"] }, waiting: { tracks: ["wait"] } },
  ), {
    exploring: { tracks: ["/local.wav"], mode: "sequence" },
    waiting: { tracks: ["wait"] },
  });
});

test("Music library discovery returns no data when automation is unavailable", () => {
  assert.deepEqual(listAppleMusicPlaylists({ run() { throw new Error("not authorized"); } }), []);
  assert.deepEqual(listAppleMusicPlaylists({ run() { return "[]"; } }), []);
});
