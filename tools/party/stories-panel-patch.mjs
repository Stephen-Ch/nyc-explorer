// Code health panel fixes (plan party-panel-fixes, approved by Stephen Dec 22): patches for the party copy of stories.js,
// applied after A2_EDITS. Each [from, to] must match exactly once (build-site.mjs patch() asserts the count).
export const PANEL_EDITS = [
  // Fix 1: pins off the map must not widen the page. 'clip', not 'hidden': hidden lets focus() scroll the pin layer.
  ["'position:absolute; inset:0; z-index:651; pointer-events:none;'", "'position:absolute; inset:0; z-index:651; pointer-events:none; overflow:clip;'"],
  // Fix 3: weak-signal fetch (party-home.js), a way for Go to ask for the stories again, and word when they fail
  ["fetch(storyFileFor(era), { cache: 'no-store' })", 'window.__nycFetch(storyFileFor(era))'],
  ['          setStoryError(`Unable to load ${era} stories.`);\n', "          setStoryError(`Unable to load ${era} stories.`);\n          document.dispatchEvent(new CustomEvent('nyc:stories-failed'));\n"],
  ['  window.__nycCloseStoryCard = () => closeCard(false);\n', '  window.__nycCloseStoryCard = () => closeCard(false);\n  window.__nycLoadStories = loadStories;\n'],
];
