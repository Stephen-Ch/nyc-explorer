// Stephen, Dec 24 2026: no "NYC" on screen (say New York City or Manhattan), and "points of interest" instead of "stories".
// Edits for the party copy of the main app's stories.js; each [from, to] must match exactly once.
export const WORDING_EDITS = [
  ["return count === 1 ? '1 story' : `${count} stories`;", "return count === 1 ? '1 point of interest' : `${count} points of interest`;"],
  ["setStoryError(`Unable to load ${era} stories.`);", "setStoryError(`Unable to load points of interest for ${window.__nycEraLabel ? window.__nycEraLabel(era) : era}.`);"], // b24: range, not the map year
];
