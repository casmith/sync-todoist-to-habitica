"use strict";

// Returns a fresh config object for each call. Sync mutates the config it is
// given, so tests must never share one instance.
module.exports = (overrides = {}) => ({
  habitica: { apiUser: "test-user", apiKey: "test-key" },
  todoist: { token: "test-token" },
  ignoreProjects: [],
  ...overrides,
});
