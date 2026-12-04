import { spawn as nodeSpawn } from "node:child_process";

export function createAfplayPlayer({ spawn = nodeSpawn } = {}) {
  let process;

  return {
    play(file, onEnd = () => {}) {
      process?.kill("SIGTERM");
      process = spawn("/usr/bin/afplay", [file], {
        stdio: ["ignore", "ignore", "ignore"],
      });

      const current = process;
      current.once("close", () => {
        if (process === current) process = undefined;
        onEnd();
      });
    },

    pause() {
      process?.kill("SIGSTOP");
    },

    resume() {
      process?.kill("SIGCONT");
    },

    stop() {
      const current = process;
      process = undefined;
      current?.kill("SIGTERM");
    },
  };
}
