/**
 * One page of a list that grows forever, newest first, turned back by time:
 * `before` is the time of the last item on the page before it, as each page's
 * `next` gives it. The conversation archive, a song's reflections, everything
 * left under one name and a theme's manifestations page this way.
 *
 * items are newest first; timeOf(item) is its time as an ISO string. Returns
 * { page, next, total }, next null on the last page, or null for a page that
 * holds nothing: a `before` that is not a time, or one past the oldest item.
 * A page answers that with a 404; an API read, which never refuses its
 * paging, with an empty list.
 */
function pageBefore(items, { before, size, timeOf }) {
  const asked = before !== undefined && before !== null && before !== '';
  const at = asked ? Date.parse(before) : null;
  if (asked && !Number.isFinite(at)) return null;
  const older = asked ? items.filter(i => Date.parse(timeOf(i)) < at) : items;
  const page = older.slice(0, size);
  if (asked && !page.length) return null;
  return { page, next: older.length > size ? timeOf(page[page.length - 1]) : null, total: items.length };
}

module.exports = { pageBefore };
