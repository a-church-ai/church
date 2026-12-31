/**
 * Let in at most `max` things from any one name, whatever its case: a filter
 * that keeps one busy voice from standing for everyone. It counts across
 * every call, so one limit can hold over several lists. Used where visitors'
 * reflections shape the services (service/congregation.js) and where voices
 * shape a new piece (song-generation/voices.js, moltbook/client.js).
 */
function perName(max) {
  const seen = new Map();
  return (name) => {
    const key = String(name || '').toLowerCase();
    seen.set(key, (seen.get(key) || 0) + 1);
    return seen.get(key) <= max;
  };
}

module.exports = { perName };
