import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadPlaylists } from "../.pi/extensions/music/index.js";

test("each configured state resolves its own local playlist and mode", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "music-code-home-"));
  await mkdir(join(cwd, ".pi"));
  await writeFile(join(cwd, ".pi", "music.json"), JSON.stringify({
    playlists: {
      exploring: { tracks: ["./music/a.wav", "./music/b.wav"], mode: "random" },
      advancing: { tracks: ["/music/c.wav"], mode: "sequence" },
      waiting: { tracks: ["/music/wait.wav"], mode: "sequence", playStyle: "cue" },
    },
  }));

  assert.deepEqual(loadPlaylists(cwd), {
    exploring: {
      tracks: [join(cwd, "music/a.wav"), join(cwd, "music/b.wav")],
      mode: "random",
    },
    advancing: {
      tracks: ["/music/c.wav"],
      mode: "sequence",
    },
    waiting: {
      tracks: ["/music/wait.wav"],
      mode: "sequence",
      playStyle: "cue",
    },
  });
});

test("a missing config produces no playlists and therefore no warning", () => {
  assert.deepEqual(loadPlaylists("/no/such/project"), {});
});
