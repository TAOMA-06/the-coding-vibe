export function createPlaylist({ tracks = [], mode = "sequence", random = Math.random }) {
  let available = [...tracks];
  let sequenceQueue = [];
  let randomBag = [];
  let previous;

  function nextSequence() {
    if (sequenceQueue.length === 0) sequenceQueue = [...available];
    const track = sequenceQueue.shift();
    if (track !== undefined) sequenceQueue.push(track);
    return track;
  }

  function refillRandomBag() {
    randomBag = [...available];
    for (let i = randomBag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [randomBag[i], randomBag[j]] = [randomBag[j], randomBag[i]];
    }
    if (randomBag.length > 1 && randomBag.at(-1) === previous) {
      [randomBag[0], randomBag[randomBag.length - 1]] = [
        randomBag[randomBag.length - 1],
        randomBag[0],
      ];
    }
  }

  return {
    next() {
      if (mode !== "random") return nextSequence();
      if (randomBag.length === 0) refillRandomBag();
      previous = randomBag.pop();
      return previous;
    },

    removeUnavailable(track) {
      available = available.filter((item) => item !== track);
      sequenceQueue = sequenceQueue.filter((item) => item !== track);
      randomBag = randomBag.filter((item) => item !== track);
    },

    hasTracks() {
      return available.length > 0;
    },
  };
}
