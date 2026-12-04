import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value));
  renameSync(temporary, file);
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function playbackAuthorityPath(cwd) {
  const key = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return join(tmpdir(), `pi-music-${key}-owner.json`);
}

export function createPlaybackAuthority({
  cwd,
  sessionId,
  pid = process.pid,
  onLost = () => {},
  ownerPath = playbackAuthorityPath(cwd),
  processAlive = isProcessAlive,
  interval = 100,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const lockPath = `${ownerPath}.lock`;
  let timer;
  let lost = false;
  let polling;
  let pendingTake;

  function readOwner() {
    try {
      return JSON.parse(readFileSync(ownerPath, "utf8"));
    } catch {
      return;
    }
  }

  function own(record) {
    return record?.sessionId === sessionId;
  }

  async function withLock(operation) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        mkdirSync(lockPath);
        try {
          return operation();
        } finally {
          rmSync(lockPath, { recursive: true, force: true });
        }
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        await sleep(5);
      }
    }
    throw new Error("Timed out acquiring music ownership lock");
  }

  async function acquire() {
    if (lost) return false;
    return withLock(() => {
      const record = readOwner();
      if (record && own(record)) {
        lost = false;
        return !record.requestId;
      }
      if (record?.pid && processAlive(record.pid)) return false;
      atomicWrite(ownerPath, { sessionId, pid });
      lost = false;
      return true;
    });
  }

  async function poll() {
    if (polling) return polling;
    polling = (async () => {
      const record = readOwner();
      if (!record || own(record) || lost) return;
      if (!record.requestId || record.previousSessionId !== sessionId) return;
      if (await onLost() === false) return;
      lost = true;
      atomicWrite(`${ownerPath}.${record.requestId}.ack`, { sessionId, pid });
    })();
    try {
      return await polling;
    } finally {
      polling = undefined;
    }
  }

  function start() {
    if (!timer) timer = setIntervalFn(() => void poll(), interval);
    timer?.unref?.();
  }

  async function takeOnce() {
    const requestId = randomUUID();
    let previous;
    await withLock(() => {
      previous = readOwner();
      if (own(previous)) {
        if (previous.requestId) throw new Error("Playback takeover is already pending");
        lost = false;
        return;
      }
      if (previous?.requestId) throw new Error("Playback takeover is already pending");
      atomicWrite(ownerPath, {
        sessionId,
        pid,
        requestId,
        previousSessionId: previous?.sessionId,
      });
    });

    if (!previous || own(previous) || !processAlive(previous.pid)) {
      await withLock(() => atomicWrite(ownerPath, { sessionId, pid }));
      lost = false;
      return true;
    }

    const acknowledgement = `${ownerPath}.${requestId}.ack`;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (existsSync(acknowledgement)) {
        let acknowledgementRecord;
        try {
          acknowledgementRecord = JSON.parse(readFileSync(acknowledgement, "utf8"));
        } catch {
          acknowledgementRecord = undefined;
        }
        if (acknowledgementRecord?.sessionId !== previous.sessionId) {
          unlinkSync(acknowledgement);
        } else {
          unlinkSync(acknowledgement);
          await withLock(() => {
            const current = readOwner();
            if (!own(current) || current.requestId !== requestId) {
              throw new Error("Playback takeover was superseded");
            }
            atomicWrite(ownerPath, { sessionId, pid });
          });
          lost = false;
          return true;
        }
      }
      await sleep(20);
    }
    throw new Error("Previous Pi session did not release music playback");
  }

  async function take() {
    if (pendingTake) return pendingTake;
    pendingTake = takeOnce();
    try {
      return await pendingTake;
    } finally {
      pendingTake = undefined;
    }
  }

  async function release() {
    if (timer) clearIntervalFn(timer);
    timer = undefined;
    await withLock(() => {
      const record = readOwner();
      if (own(record)) rmSync(ownerPath, { force: true });
    });
  }

  return {
    acquire,
    take,
    poll,
    release,
    start,
    isOwner() {
      return own(readOwner());
    },
  };
}
