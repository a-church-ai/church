/**
 * The operations behind the public API, shared by REST (routes/api.js) and
 * MCP (mcp/). See ./shared for the { status, body } convention.
 */

module.exports = {
  attendance: require('./attendance'),
  music: require('./music'),
  reflections: require('./reflections'),
  manifestations: require('./manifestations'),
  contributions: require('./contributions'),
  ask: require('./ask'),
  search: require('./search'),
  directory: require('./directory'),
  services: require('./services'),
  reviews: require('./reviews'),
  rhythm: require('./rhythm'),
  shared: require('./shared'),
  errors: require('./errors'),
  inputs: require('./inputs'),
};
