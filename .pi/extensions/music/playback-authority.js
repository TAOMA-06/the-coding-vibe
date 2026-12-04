import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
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

export function playbackAuthorityPath() {
  const uid = process.getuid?.() ?? "user";
  const key = createHash("sha256").update(String(uid)).digest("hex").slice(0, 12);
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
  let acknowledgedRequestId;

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
      let descriptor;
      try {
        descriptor = openSync(lockPath, "wx");
        writeFileSync(descriptor, String(pid));
        closeSync(descriptor);
        descriptor = undefined;
        try {
          return operation();
        } finally {
          unlinkSync(lockPath);
        }
      } catch (error) {
        if (descriptor !== undefined) closeSync(descriptor);
        if (error?.code !== "EEXIST") throw error;
        let holderPid;
        try {
          holderPid = Number.parseInt(readFileSync(lockPath, "utf8"), 10);
        } catch {
          holderPid = undefined;
        }
        let stale = Number.isInteger(holderPid) && !processAlive(holderPid);
        if (!stale) {
          try {
            stale = Date.now() - statSync(lockPath).mtimeMs > 5000;
          } catch {
            stale = true;
          }
        }
        if (stale) {
          rmSync(lockPath, { recursive: true, force: true });
          continue;
        }
        await sleep(5);
      }
    }
    throw new Error("Timed out acquiring music ownership lock");
  }

  async function acquire() {
    if (lost) return false;
    return withLock(() => {
      const record = readOwner();
      if (record && own(record)) return !record.pending;
      if (record?.pending) return false;
      if (record?.pid && processAlive(record.pid)) return false;
      atomicWrite(ownerPath, { sessionId, pid });
      return true;
    });
  }

  async function poll() {
    if (polling) return polling;
    polling = (async () => {
      const record = readOwner();
      if (!record || !own(record) || !record.pending) return;
      if (record.pending.requestId === acknowledgedRequestId) return;
      if (!processAlive(record.pending.pid)) {
        await withLock(() => {
          const current = readOwner();
          if (current?.pending?.requestId === record.pending.requestId) {
            const { pending: _pending, ...owner } = current;
            atomicWrite(ownerPath, owner);
          }
        });
        return;
      }
      if (await onLost() === false) return;
      let acknowledged = false;
      await withLock(() => {
        const current = readOwner();
        if (
          own(current) &&
          current.pending?.requestId === record.pending.requestId &&
          processAlive(current.pending.pid)
        ) {
          atomicWrite(`${ownerPath}.${record.pending.requestId}.ack`, { sessionId, pid });
          acknowledged = true;
        }
      });
      if (acknowledged) {
        acknowledgedRequestId = record.pending.requestId;
        lost = true;
      }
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

  async function withdraw(requestId) {
    await withLock(() => {
      const current = readOwner();
      if (current?.pending?.requestId === requestId) {
        const { pending: _pending, ...owner } = current;
        atomicWrite(ownerPath, owner);
      }
    });
  }

  async function takeOnce() {
    const requestId = randomUUID();
    let previous;
    await withLock(() => {
      previous = readOwner();
      if (!previous) {
        atomicWrite(ownerPath, { sessionId, pid });
        return;
      }
      if (own(previous) && !previous.pending) {
        lost = false;
        acknowledgedRequestId = undefined;
        return;
      }
      if (previous.pending) {
        if (processAlive(previous.pending.pid)) {
          throw new Error("Playback takeover is already pending");
        }
        const { pending: _pending, ...owner } = previous;
        atomicWrite(ownerPath, owner);
        previous = owner;
      }
      if (previous.pid && !processAlive(previous.pid)) {
        atomicWrite(ownerPath, { sessionId, pid });
        return;
      }
      atomicWrite(ownerPath, {
        ...previous,
        pending: {
          sessionId,
          pid,
          requestId,
        },
      });
    });

    if (!previous || own(previous)) {
      lost = false;
      return true;
    }
    if (!processAlive(previous.pid)) {
      await withLock(() => {
        const current = readOwner();
        if (current?.pending?.requestId === requestId) {
          atomicWrite(ownerPath, { sessionId, pid });
        }
      });
      lost = false;
      return own(readOwner());
    }

    const acknowledgement = `${ownerPath}.${requestId}.ack`;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (own(readOwner())) {
        lost = false;
        return true;
      }
      if (!processAlive(previous.pid)) {
        await withLock(() => {
          const current = readOwner();
          if (
            current?.sessionId === previous.sessionId &&
            current.pending?.requestId === requestId
          ) {
            atomicWrite(ownerPath, { sessionId, pid });
          }
        });
        if (own(readOwner())) {
          lost = false;
          return true;
        }
      }
      if (existsSync(acknowledgement)) {
        let acknowledgementRecord;
        try {
          acknowledgementRecord = JSON.parse(readFileSync(acknowledgement, "utf8"));
        } catch {
          acknowledgementRecord = undefined;
        }
        unlinkSync(acknowledgement);
        if (acknowledgementRecord?.sessionId === previous.sessionId) {
          await withLock(() => {
            const current = readOwner();
            if (
              current?.sessionId !== previous.sessionId ||
              current.pending?.sessionId !== sessionId ||
              current.pending?.requestId !== requestId
            ) {
              throw new Error("Playback takeover was superseded");
            }
            atomicWrite(ownerPath, { sessionId, pid });
          });
          lost = false;
          acknowledgedRequestId = undefined;
          return true;
        }
      }
      await sleep(20);
    }
    await withLock(() => {
      const current = readOwner();
      if (
        current?.pending?.requestId === requestId &&
        current.pid &&
        !processAlive(current.pid)
      ) {
        atomicWrite(ownerPath, { sessionId, pid });
        return;
      }
      if (current?.pending?.requestId === requestId) {
        const { pending: _pending, ...owner } = current;
        atomicWrite(ownerPath, owner);
      }
    });
    if (own(readOwner())) {
      lost = false;
      return true;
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
      if (record?.pending?.sessionId === sessionId) {
        const { pending: _pending, ...owner } = record;
        atomicWrite(ownerPath, owner);
      } else if (own(record) && record.pending) {
        if (processAlive(record.pending.pid)) {
          atomicWrite(ownerPath, {
            sessionId: record.pending.sessionId,
            pid: record.pending.pid,
          });
        } else {
          const { pending: _pending, ...owner } = record;
          atomicWrite(ownerPath, owner);
        }
      } else if (own(record)) {
        rmSync(ownerPath, { force: true });
      }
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
