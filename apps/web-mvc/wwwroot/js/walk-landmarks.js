// Well-known names people type into From and To: [pattern, name shown, corner on today's streets]. The name is shown with its
// corner, so nobody is misled about the spot. tests/unit/walk-landmarks.spec.ts checks that every corner is found, once.
(function () {
  const the = (body) => new RegExp(`^(the )?${body}$`);
  const LANDMARKS = [
    [the('flat ?iron( building| district)?'), 'Flatiron Building', '5th Ave & E 23rd St'],
    [the('gramercy( park)?'), 'Gramercy Park', 'Irving Pl & E 19th St'],
    [the('madison (square|sq)( park)?'), 'Madison Square', 'Madison Ave & E 23rd St'],
    [the('union (square|sq)( park)?'), 'Union Square', 'Broadway & E 17th St'],
    [the("ladies'? mile"), "Ladies' Mile", 'Broadway & E 18th St'],
    [the('irving (place|pl)'), 'Irving Place', 'Irving Pl & E 15th St'],
    [the('academy of music'), 'Academy of Music site', 'Irving Pl & E 14th St'],
    [the('grace church'), 'Grace Church', 'Broadway & E 10th St'],
    [the('stuyvesant (square|sq)( park)?'), 'Stuyvesant Square', '2nd Ave & E 17th St'],
    [the('tompkins (square|sq)( park)?'), 'Tompkins Square', 'Avenue A & E 7th St'],
    [the('washington (square|sq)( park| arch)?'), 'Washington Square', '5th Ave & Washington Sq N'],
    [the('astor (place|pl)'), 'Astor Place', 'Lafayette St & Astor Pl'],
    [the('herald (square|sq)'), 'Herald Square', 'Broadway & W 34th St'],
    [the('times (square|sq)'), 'Times Square', '7th Ave & W 44th St'],
    [the('columbus circle'), 'Columbus Circle', 'Broadway & W 60th St'],
    [the('empire state( building)?'), 'Empire State Building', '5th Ave & W 34th St'],
    [the('grand central( station| terminal)?'), 'Grand Central', 'Lexington Ave & E 42nd St'],
    [the('penn(sylvania)? station'), 'Penn Station', '7th Ave & W 32nd St'],
    [the('bryant park'), 'Bryant Park', '5th Ave & W 42nd St'],
    [the('rockefeller (center|centre)'), 'Rockefeller Center', '5th Ave & W 50th St'],
    [the('trinity church'), 'Trinity Church', 'Broadway & Wall St'],
    [the('city hall( park)?'), 'City Hall', 'Broadway & Murray St'],
    [the('chinatown'), 'Chinatown', 'Mott St & Canal St'],
    [the('battery( park)?'), 'Battery Park', 'Broadway & Battery Pl'],
    [the('brooklyn bridge'), 'Brooklyn Bridge', 'Centre St & Chambers St'],
    [the('central park'), 'Central Park', '5th Ave & E 60th St'],
    [the('met(ropolitan)?( museum( of art)?)?'), 'Metropolitan Museum', '5th Ave & E 82nd St'],
    [the('harlem'), 'Harlem', 'Malcolm X Blvd & W 125th St'],
    [the('five points'), 'Five Points', 'Worth St & Baxter St'],
  ];
  if (typeof window !== 'undefined') window.WalkLandmarks = LANDMARKS;
  if (typeof module !== 'undefined') module.exports = LANDMARKS;
})();
