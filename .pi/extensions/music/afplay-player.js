import { spawn as nodeSpawn } from "node:child_process";

export function createAfplayPlayer({ spawn = nodeSpawn } = {}) {
  let afplayChild;

  return {
    play(file, onEnd = () => {}, onError = () => {}) {
      afplayChild?.kill("SIGTERM");
      let current;
      try {
        current = spawn("/usr/bin/afplay", [file], {
          stdio: ["ignore", "ignore", "ignore"],
        });
      } catch (error) {
        onError(error);
        return;
      }
      afplayChild = current;
      let spawnFailed = false;
      current.once("error", (error) => {
        spawnFailed = true;
        if (afplayChild === current) afplayChild = undefined;
        onError(error);
      });
      current.once("close", (code, signal) => {
        if (afplayChild === current) afplayChild = undefined;
        if (spawnFailed || signal === "SIGTERM") return;
        if (code === 0) onEnd();
        else onError(new Error(`afplay exit ${code ?? signal}`));
      });
    },

    pause() {
      afplayChild?.kill("SIGSTOP");
    },

    resume() {
      afplayChild?.kill("SIGCONT");
    },

    stop() {
      const current = afplayChild;
      afplayChild = undefined;
      current?.kill("SIGTERM");
    },
  };
}
