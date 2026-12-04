import { spawn as nodeSpawn } from "node:child_process";

export function createAfplayPlayer({ spawn = nodeSpawn } = {}) {
  let afplayChild;

  return {
    play(file, onEnd = () => {}) {
      afplayChild?.kill("SIGTERM");
      afplayChild = spawn("/usr/bin/afplay", [file], {
        stdio: ["ignore", "ignore", "ignore"],
      });

      const current = afplayChild;
      current.once("close", () => {
        if (afplayChild === current) afplayChild = undefined;
        onEnd();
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
