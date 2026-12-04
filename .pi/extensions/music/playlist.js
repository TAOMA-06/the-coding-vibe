export function createPlaylist({ tracks = [], mode = "sequence", random = Math.random }) {
  const available = [...tracks];
  let index = 0;
  let randomBag = [];
  let previous;

  function nextSequence() {
    if (available.length === 0) return;
    const track = available[index % available.length];
    index += 1;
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
      const position = available.indexOf(track);
      if (position === -1) return;
      available.splice(position, 1);
      randomBag = randomBag.filter((item) => item !== track);
      if (index > position) index -= 1;
    },

    hasTracks() {
      return available.length > 0;
    },
  };
}
