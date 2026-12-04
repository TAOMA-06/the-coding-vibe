import assert from "node:assert/strict";
import test from "node:test";

import { createPlaylist } from "../.pi/extensions/music/playlist.js";

test("a sequential playlist cycles through the configured order", () => {
  const playlist = createPlaylist({ tracks: ["a.wav", "b.wav"], mode: "sequence" });

  assert.equal(playlist.next(), "a.wav");
  assert.equal(playlist.next(), "b.wav");
  assert.equal(playlist.next(), "a.wav");
});

test("a random playlist plays one shuffled cycle without a boundary repeat", () => {
  const playlist = createPlaylist({
    tracks: ["a.wav", "b.wav", "c.wav"],
    mode: "random",
    random: () => 0,
  });

  const tracks = Array.from({ length: 6 }, () => playlist.next());

  assert.deepEqual(new Set(tracks.slice(0, 3)), new Set(["a.wav", "b.wav", "c.wav"]));
  assert.deepEqual(new Set(tracks.slice(3)), new Set(["a.wav", "b.wav", "c.wav"]));
  assert.notEqual(tracks[2], tracks[3]);
});

test("a failed track on a later lap preserves the next configured item", () => {
  const playlist = createPlaylist({ tracks: ["a.wav", "b.wav", "c.wav"], mode: "sequence" });

  for (const expected of ["a.wav", "b.wav", "c.wav", "a.wav"]) {
    assert.equal(playlist.next(), expected);
  }
  playlist.removeUnavailable("a.wav");

  assert.equal(playlist.next(), "b.wav");
});

test("removing an unavailable path removes every duplicate entry", () => {
  const playlist = createPlaylist({ tracks: ["bad.wav", "good.wav", "bad.wav"], mode: "sequence" });

  playlist.removeUnavailable("bad.wav");

  assert.equal(playlist.next(), "good.wav");
  assert.equal(playlist.next(), "good.wav");
});

test("an unavailable track is removed from later cycles", () => {
  const playlist = createPlaylist({ tracks: ["bad.wav", "good.wav"], mode: "sequence" });

  assert.equal(playlist.next(), "bad.wav");
  playlist.removeUnavailable("bad.wav");

  assert.equal(playlist.next(), "good.wav");
  assert.equal(playlist.next(), "good.wav");
});
