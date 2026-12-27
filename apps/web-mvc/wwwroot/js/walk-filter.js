(function () {
  // The filter's rules, without a screen: which points of interest match, what each line of the panel says and counts.
  // Every count is of different places. A place matches when ONE of its points fits both the years and the interests.
  const YEAR_RANGES = Object.freeze([
    { id: 'before-1815', label: 'Before 1815', from: -Infinity, to: 1814 },
    { id: '1815-1864', label: '1815 to 1864', from: 1815, to: 1864 },
    { id: '1865-1889', label: '1865 to 1889', from: 1865, to: 1889 },
    { id: '1890-1913', label: '1890 to 1913', from: 1890, to: 1913 },
    { id: 'after-1913', label: 'After 1913', from: 1914, to: Infinity },
  ].map(Object.freeze));

  const HEADINGS = Object.freeze([
    ['people', 'People and communities', [
      ['african-american-history', 'African American'], ['lgbtq-history', 'LGBTQ'], ['womens-history', 'Women'],
      ['immigration', 'Immigration'], ['irish-history', 'Irish'], ['italian-history', 'Italian'],
      ['jewish-history', 'Jewish'], ['chinese-history', 'Chinese'], ['native-american-history', 'Native American']]],
    ['work', 'Work, rights and politics', [
      ['civil-rights', 'Civil rights'], ['labor-history', 'Labor'], ['protest-activism', 'Protest'], ['politics-civic', 'Politics']]],
    ['buildings', 'Buildings, parks and art', [
      ['architecture', 'Architecture'], ['public-art', 'Public art'], ['parks-public-space', 'Parks']]],
    ['shops', 'Shops, food and trade', [
      ['commerce-industry', 'Shops and trade'], ['food-drink', 'Food'], ['waterfront-maritime', 'Waterfront'], ['transit', 'Transit']]],
    ['arts', 'Arts and nightlife', [
      ['theater-entertainment', 'Theater'], ['music-nightlife', 'Music'], ['arts-bohemia', 'Artists and writers']]],
    ['faith', 'Faith, health and charity', [
      ['religion', 'Faith'], ['health-medicine', 'Health'], ['charity-welfare', 'Charity']]],
    ['crime', 'Crime and scandal', [['crime-scandal', 'Crime']]],
  ].map(([id, label, interests]) => Object.freeze({
    id, label, interests: Object.freeze(interests.map(([slug, name]) => Object.freeze({ id: slug, label: name }))),
  })));

  const rangeById = new Map(YEAR_RANGES.map((range) => [range.id, range]));
  const headingById = new Map(HEADINGS.map((heading) => [heading.id, heading]));
  const interestLabel = new Map(HEADINGS.flatMap((heading) => heading.interests.map((i) => [i.id, i.label])));

  // Unknown ids (an old link, a renamed interest) are dropped, so they can never hide everything.
  const selection = (years, interests) => ({
    years: new Set([...(years || [])].filter((id) => rangeById.has(id))),
    interests: new Set([...(interests || [])].filter((id) => interestLabel.has(id))),
  });

  const toggled = (set, id) => {
    const next = new Set(set);
    if (!next.delete(id)) {
      next.add(id);
    }
    return next;
  };
  const toggleYear = (chosen, id) => selection(toggled(chosen.years, id), chosen.interests);
  const toggleInterest = (chosen, id) => selection(chosen.years, toggled(chosen.interests, id));

  const headingState = (chosen, heading) => {
    const n = heading.interests.filter((interest) => chosen.interests.has(interest.id)).length;
    if (!n) {
      return 'none';
    }
    return n === heading.interests.length ? 'all' : 'some';
  };
  // A heading means all of its interests, also those this route lacks, so the choice means the same on the next route.
  const toggleHeading = (chosen, id) => {
    const heading = headingById.get(id);
    if (!heading) {
      return selection(chosen.years, chosen.interests);
    }
    const next = new Set(chosen.interests);
    const remove = headingState(chosen, heading) === 'all';
    heading.interests.forEach((interest) => (remove ? next.delete(interest.id) : next.add(interest.id)));
    return selection(chosen.years, next);
  };

  const pointsOf = (place) => (place && Array.isArray(place.stories) ? place.stories : []);
  const tagsOf = (point) => (Array.isArray(point.interests) ? point.interests : []);
  const spansOf = (point) => (Array.isArray(point.years) ? point.years : []);
  const inRange = (point, range) => spansOf(point).some(([from, to]) => from <= range.to && to >= range.from);
  const fitsYears = (point, years) => !years.size || [...years].some((id) => inRange(point, rangeById.get(id)));
  const fitsInterests = (point, interests) => !interests.size || tagsOf(point).some((tag) => interests.has(tag));
  const pointMatches = (point, chosen) => fitsYears(point, chosen.years) && fitsInterests(point, chosen.interests);

  // One entry per place, whatever the caller passes twice.
  const uniquePlaces = (places) => [...new Map((places || []).filter(Boolean).map((place) => [place.id, place])).values()];
  const countPlaces = (places, test) => places.filter((place) => pointsOf(place).some(test)).length;

  const firstYear = (point) => Math.min(Infinity, ...spansOf(point).map(([from]) => from));
  const byDate = (a, b) => {
    const ya = firstYear(a);
    const yb = firstYear(b);
    if (ya !== yb) {
      return ya < yb ? -1 : 1;
    }
    return a.id < b.id ? -1 : Number(a.id > b.id);
  };

  // Matching places in the order given, each with its matching points first in date order, then the places left over.
  const split = (places, chosen) => {
    const matching = [];
    const rest = [];
    uniquePlaces(places).forEach((place) => {
      const points = pointsOf(place).slice().sort(byDate);
      const hits = points.filter((point) => pointMatches(point, chosen));
      if (hits.length) {
        matching.push({ place, points: hits, others: points.filter((point) => !hits.includes(point)) });
      } else {
        rest.push({ place, points: [], others: points });
      }
    });
    return { matching, rest };
  };

  const panel = (places, chosen) => {
    const all = uniquePlaces(places);
    const years = YEAR_RANGES
      .filter((range) => chosen.years.has(range.id) || countPlaces(all, (point) => inRange(point, range)))
      .map((range) => {
        const count = countPlaces(all, (point) => inRange(point, range) && fitsInterests(point, chosen.interests));
        const picked = chosen.years.has(range.id);
        return { id: range.id, label: range.label, count, chosen: picked, disabled: !count && !picked };
      });

    const headings = HEADINGS.map((heading) => {
      const state = headingState(chosen, heading);
      const rows = heading.interests.map((interest) => ({
        id: interest.id,
        label: interest.label,
        count: countPlaces(all, (point) => fitsYears(point, chosen.years) && tagsOf(point).includes(interest.id)),
        chosen: chosen.interests.has(interest.id),
      }));
      // An interest with nothing here is listed only while it is chosen by itself, after the others, so it can be unticked.
      const listed = rows.filter((row) => row.count).concat(state === 'some' ? rows.filter((row) => !row.count && row.chosen) : []);
      const ids = new Set(heading.interests.map((interest) => interest.id));
      const count = countPlaces(all, (point) => fitsYears(point, chosen.years) && tagsOf(point).some((tag) => ids.has(tag)));
      return { id: heading.id, label: heading.label, count, state, interests: listed };
    }).filter((heading) => heading.count || heading.state !== 'none');

    return { total: all.length, count: countPlaces(all, (point) => pointMatches(point, chosen)), years, headings };
  };

  // "1865 to 1889 · LGBTQ, Theater": a heading is named only when all of it is chosen; three or more become a number.
  const summary = (chosen) => {
    const years = YEAR_RANGES.filter((range) => chosen.years.has(range.id)).map((range) => range.label);
    const names = HEADINGS.flatMap((heading) => (headingState(chosen, heading) === 'all'
      ? [heading.label]
      : heading.interests.filter((interest) => chosen.interests.has(interest.id)).map((interest) => interest.label)));
    const say = (list, none, many) => {
      if (!list.length) {
        return none;
      }
      return list.length > 2 ? many : list.join(', ');
    };
    return {
      years: say(years, 'All years', `${years.length} year ranges`),
      interests: say(names, 'All interests', `${chosen.interests.size} interests`),
      filtered: Boolean(chosen.years.size || chosen.interests.size),
    };
  };

  // The ranges these points fall in: "1815 to 1864, 1890 to 1913".
  const yearsLabel = (points) => YEAR_RANGES.filter((range) => points.some((point) => inRange(point, range)))
    .map((range) => range.label).join(', ') || 'Year not known';

  const api = {
    YEAR_RANGES, HEADINGS, selection, toggleYear, toggleInterest, toggleHeading, pointMatches, split, panel, summary, yearsLabel,
  };
  if (typeof window !== 'undefined') {
    window.WalkFilter = api;
  }
  if (typeof module !== 'undefined') {
    module.exports = api;
  }
})();
