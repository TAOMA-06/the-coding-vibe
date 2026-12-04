import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createPlaybackAuthority } from "../.pi/extensions/music/playback-authority.js";

function authorityOptions(root, sessionId, onLost = () => {}) {
  return {
    cwd: "/project",
    sessionId,
    pid: sessionId === "first" ? 101 : 202,
    ownerPath: join(root, "owner.json"),
    onLost,
    processAlive: () => true,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 1))),
  };
}

test("only the owner plays until an explicit acknowledged takeover", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-music-authority-"));
  try {
    let firstLost = 0;
    const first = createPlaybackAuthority(authorityOptions(root, "first", () => {
      firstLost += 1;
    }));
    const second = createPlaybackAuthority(authorityOptions(root, "second"));

    assert.equal(await first.acquire(), true);
    assert.equal(await second.acquire(), false);

    const transfer = second.take();
    await new Promise((resolve) => setTimeout(resolve, 2));
    assert.equal(await second.acquire(), false, "no sound until the old session acknowledges");
    const third = createPlaybackAuthority(authorityOptions(root, "third"));
    await assert.rejects(third.take(), /already pending/);
    await first.poll();
    assert.equal(await transfer, true);
    assert.equal(firstLost, 1);
    assert.equal(first.isOwner(), false);
    assert.equal(second.isOwner(), true);
    await second.release();
    assert.equal(await first.acquire(), false, "a displaced session must not automatically reclaim");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("owner shutdown completes an acknowledged takeover", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-music-authority-"));
  try {
    const first = createPlaybackAuthority(authorityOptions(root, "first"));
    const second = createPlaybackAuthority(authorityOptions(root, "second"));
    await first.acquire();
    const transfer = second.take();
    await new Promise((resolve) => setTimeout(resolve, 2));
    await first.release();

    assert.equal(await transfer, true);
    assert.equal(second.isOwner(), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an abandoned acknowledged takeover can be replaced safely", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-music-authority-"));
  let openGate;
  let gate = new Promise((resolve) => { openGate = resolve; });
  try {
    const first = createPlaybackAuthority(authorityOptions(root, "first"));
    const second = createPlaybackAuthority({
      ...authorityOptions(root, "second"),
      sleep: () => gate,
    });
    const third = createPlaybackAuthority(authorityOptions(root, "third"));
    await first.acquire();

    const abandoned = second.take();
    await new Promise((resolve) => setTimeout(resolve, 2));
    await first.poll();
    await second.release();

    const replacement = third.take();
    await new Promise((resolve) => setTimeout(resolve, 2));
    await first.poll();
    assert.equal(await replacement, true);
    openGate();
    await assert.rejects(abandoned, /superseded|did not release/);
    assert.equal(third.isOwner(), true);
  } finally {
    openGate();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a crash-stale lock file is recovered before acquisition", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-music-authority-"));
  try {
    const ownerPath = join(root, "owner.json");
    writeFileSync(`${ownerPath}.lock`, "999999");
    const authority = createPlaybackAuthority({
      ...authorityOptions(root, "first"),
      processAlive: () => false,
    });
    assert.equal(await authority.acquire(), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a stale dead owner is replaced by the next session", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-music-authority-"));
  try {
    const first = createPlaybackAuthority({
      ...authorityOptions(root, "first"),
      processAlive: () => false,
    });
    const second = createPlaybackAuthority({
      ...authorityOptions(root, "second"),
      processAlive: () => false,
    });

    await first.acquire();
    assert.equal(await second.acquire(), true);
    assert.equal(second.isOwner(), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
