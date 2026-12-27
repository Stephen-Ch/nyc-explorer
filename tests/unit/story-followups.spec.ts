import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// "What happened next": only entries Stephen has approved may ship. Add an id here in the same change that adds its entry.
const APPROVED: string[] = [];

type Entry = { story_id: string; hint: string; next: { head: string; a: string; sources: { label: string; url: string }[] }[]; still_curious: string[] };

test('the shipped follow-ups are the approved ones, as statements with sources', () => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'content', 'story-followups.v2.json'), 'utf8')) as Entry[];
  expect(list.map((e) => e.story_id).sort()).toEqual([...APPROVED].sort());
  for (const e of list) {
    for (const words of [e.hint, ...e.next.map((n) => n.head), ...e.still_curious]) expect(words).not.toContain('?'); // Stephen: no question-and-answer
    for (const n of e.next) {
      expect(n.sources.length).toBeGreaterThan(0);
      for (const s of n.sources) expect(s.url).toMatch(/^https:\/\//);
    }
  }
});
