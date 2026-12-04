export function recordingPlayer() {
  const calls = [];
  return {
    calls,
    play(file) { calls.push(["play", file]); },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    stop() { calls.push(["stop"]); },
  };
}
