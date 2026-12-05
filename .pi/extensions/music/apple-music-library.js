import { execFileSync } from "node:child_process";

const PREFIX = "apple-music://";
export const APPLE_MUSIC_PREFIX = PREFIX;

const SCRIPT = String.raw`
const Music = Application("Music");
const playlists = Music.userPlaylists().filter((playlist) => playlist.specialKind() === "none" && playlist.tracks().length);
JSON.stringify(playlists.map((playlist) => {
  const tracks = playlist.tracks();
  return {
    name: playlist.name(),
    id: playlist.persistentID(),
    tracks: tracks.map((track) => ({
      id: track.persistentID(),
      name: track.name(),
      artist: track.artist(),
      genre: track.genre(),
    })),
  };
}));`;

export function appleMusicTrack(playlistId, trackId) {
  return `${PREFIX}${playlistId}/${trackId}`;
}

export function isAppleMusicTrack(track) {
  return typeof track === "string" && track.startsWith(PREFIX);
}

export function listAppleMusicPlaylists({
  run = execFileSync,
} = {}) {
  try {
    const output = run("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? parsed.filter((playlist) => (
      playlist && typeof playlist.name === "string" &&
      typeof playlist.id === "string" && Array.isArray(playlist.tracks)
    )) : [];
  } catch {
    return [];
  }
}

const STATE_WORDS = {
  exploring: ["exploring", "explore", "focus", "concentrat", "study", "专注", "探索", "学习", "soundtrack", "ambient", "classical"],
  advancing: ["advancing", "advance", "progress", "drive", "flow", "racing", "推进", "前进", "运动", "electronic", "techno", "upbeat", "instrumental"],
  blocked: ["blocked", "block", "reset", "calm", "recovery", "受阻", "卡住", "冷静", "舒缓", "soundtrack", "ambient"],
  waiting: ["waiting", "wait", "pause", "relax", "idle", "等待", "休息", "放松", "ambient", "classical"],
  celebrating: ["celebrating", "celebrate", "celebration", "party", "victory", "庆祝", "胜利", "派对", "dance", "pop", "k-pop", "rock", "electronic"],
};

function textFor(playlist) {
  return [playlist.name, ...playlist.tracks.slice(0, 24).flatMap((track) => [track.genre, track.name, track.artist])]
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLowerCase();
}

function scorePlaylist(state, playlist) {
  const name = playlist.name.toLowerCase();
  if (name.trim() === state) return 10000;
  const words = STATE_WORDS[state];
  const text = textFor(playlist);
  return words.reduce((score, word) => (
    score + (name.includes(word) ? 100 : 0) + (text.includes(word) ? 1 : 0)
  ), 0);
}

export function playlistsFromAppleMusic(playlists, { states = Object.keys(STATE_WORDS) } = {}) {
  return Object.fromEntries(states.map((state) => {
    const candidates = playlists
      .map((playlist) => ({ playlist, score: scorePlaylist(state, playlist) }))
      .sort((left, right) => right.score - left.score || left.playlist.name.localeCompare(right.playlist.name));
    const match = candidates[0];
    if (!match || match.score <= 0) return [state, undefined];
    const tracks = match.playlist.tracks
      .filter((track) => typeof track.id === "string" && track.id)
      .map((track) => appleMusicTrack(match.playlist.id, track.id));
    return tracks.length ? [state, { tracks, mode: "sequence", source: "apple-music", playlist: match.playlist.name }] : [state, undefined];
  }).filter((entry) => entry[1]));
}

export function mergePlaylists(configured, automatic) {
  return { ...automatic, ...configured };
}
