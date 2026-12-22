// Plan NYE-1 amendment A2: Place Card patches for the party copy of stories.js.
// Each [from, to] must match exactly once (build-site.mjs patch() asserts the count).
// All text is set with textContent; the clip is an <img> from the site itself.

const OLD_STORY_BODY = `      const hook = document.createElement('p');
      hook.setAttribute('data-testid', 'story-hook');
      hook.textContent = story.hook || '';
      item.appendChild(hook);

      const text = document.createElement('p');
      text.setAttribute('data-testid', 'story-text');
      text.textContent = story.text && String(story.text).trim().length > 0 ? story.text : 'Full story coming.';
      item.appendChild(text);

      const source = document.createElement('p');
      source.setAttribute('data-testid', 'story-source');
      source.textContent = story.source || '';
      item.appendChild(source);

      if (typeof story.link === 'string' && story.link.startsWith('https://')) {
        const link = document.createElement('a');
        link.setAttribute('data-testid', 'story-link');
        link.href = story.link;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Read the page';
        item.appendChild(link);
      }
`;

const NEW_STORY_BODY = `      // party A2: short hook on the card, everything else behind Learn more (per story, closed by default)
      const shortHook = typeof story.short_hook === 'string' && story.short_hook.trim() ? story.short_hook : '';
      const hook = document.createElement('p');
      hook.setAttribute('data-testid', 'story-hook');
      hook.textContent = shortHook || story.hook || '';
      item.appendChild(hook);

      const panelId = \`story-more-\${group.id}-\${story.id}\`.replace(/[^A-Za-z0-9_-]/g, '-');
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'story-more';
      more.setAttribute('data-testid', 'story-more');
      more.setAttribute('aria-expanded', 'false');
      more.setAttribute('aria-controls', panelId);
      more.textContent = (shortHook || (story.text && String(story.text).trim())) ? 'Learn more \u203a' : 'Source \u203a'; // overnight rec 3
      item.appendChild(more);

      const panel = document.createElement('div');
      panel.id = panelId;
      panel.className = 'story-panel';
      panel.setAttribute('data-testid', 'story-panel');
      panel.hidden = true;

      if (shortHook) {
        const full = document.createElement('p');
        full.setAttribute('data-testid', 'story-full-hook');
        full.textContent = story.hook || '';
        panel.appendChild(full);
      }
      if (story.text && String(story.text).trim().length > 0) {
        const text = document.createElement('p');
        text.setAttribute('data-testid', 'story-text');
        text.textContent = story.text;
        panel.appendChild(text);
      }
      const clipPath = typeof story.clip === 'string' && /^clips\\/[a-z0-9-]+\\.jpg$/.test(story.clip) ? story.clip : '';
      const source = document.createElement('p');
      source.setAttribute('data-testid', 'story-source');
      source.className = 'story-source';
      source.textContent = story.source_label || story.source || '';
      let link = null;
      if (typeof story.link === 'string' && story.link.startsWith('https://')) {
        link = document.createElement('a');
        link.setAttribute('data-testid', 'story-link');
        link.href = story.link;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = \`\${story.link_label || 'See the original'} \\u203a\`;
      }
      more.addEventListener('click', () => {
        const open = more.getAttribute('aria-expanded') !== 'true';
        if (open && clipPath && !panel.querySelector('img')) {
          const img = document.createElement('img');
          img.setAttribute('data-testid', 'story-clip');
          img.className = 'story-clip';
          img.alt = \`Clipping from \${story.source_label || story.source || 'the original newspaper'}\`;
          img.src = '/' + clipPath;
          panel.insertBefore(img, source);
        }
        more.setAttribute('aria-expanded', open ? 'true' : 'false');
        panel.hidden = !open;
      });
      panel.appendChild(source);
      if (link) panel.appendChild(link);
      item.appendChild(panel);
`;

export const A2_EDITS = [
  ['    card.appendChild(title);\n',
    "    card.appendChild(title);\n\n    if (typeof group.address === 'string' && group.address.trim()) {\n      const address = document.createElement('p');\n      address.setAttribute('data-testid', 'story-address');\n      address.className = 'story-address';\n      address.textContent = group.address;\n      card.appendChild(address);\n    }\n"],
  [OLD_STORY_BODY, NEW_STORY_BODY],
  ["return !disabled && !(tabIndex === '-1') && !element.hasAttribute('hidden');",
    "return !disabled && !(tabIndex === '-1') && !element.hasAttribute('hidden') && !element.closest('[hidden]'); // party A2: skip closed panels"],
];
