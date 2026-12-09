"use strict";

const util = require("util");

// Habitica client methods that change something.
const WRITE_METHODS = new Set([
  "createTask",
  "updateTask",
  "updateTaskAlias",
  "deleteTask",
  "deleteTasks",
  "deleteAllTasks",
  "scoreTask",
  "createChecklistItem",
  "updateChecklistItem",
  "deleteChecklistItem",
  "scoreChecklistItem",
]);

const describe = (args) =>
  args
    .map((a) => util.inspect(a, { depth: 3, breakLength: Infinity }))
    .join(", ");

/**
 * Wraps a Habitica client so reads go through but writes are only logged.
 */
module.exports = (habitica, logger) =>
  new Proxy(habitica, {
    get(target, prop) {
      if (WRITE_METHODS.has(prop)) {
        return async (...args) => {
          logger.info(
            `[DRY RUN] would call habitica.${prop}(${describe(args)})`,
          );
          return prop === "createTask" ? { data: args[0] } : undefined;
        };
      }
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

module.exports.WRITE_METHODS = WRITE_METHODS;
