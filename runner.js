"use strict";

const path = require("path");
const jsonFile = require("jsonfile");
const Sync = require("./sync");
const OpenTodoSync = require("./opentodoSync");
const dryRunHabitica = require("./dryRunHabitica");

const isServerError = (err) => err.statusCode >= 500 && err.statusCode < 600;

/**
 * Thrown when one or more sources failed. `results` has the outcome of every
 * source; `transient` is true when every failure was a server-side (5xx)
 * error, which is usually worth retrying rather than alerting on.
 */
class SyncFailedError extends Error {
  constructor(results) {
    const failures = Object.entries(results).filter(([, r]) => !r.ok);
    super(
      failures
        .map(([source, r]) => `${source} sync failed: ${r.error}`)
        .join("; "),
    );
    this.results = results;
    this.transient = failures.every(([, r]) => r.serverError);
  }
}

/**
 * Creates a function that performs one complete sync of every configured
 * source, in turn: Todoist, then OpenTodo. Running them one after another
 * means only one sync ever changes Habitica at a time.
 *
 * Sync state for all sources is kept in lastRun.json. A source that fails
 * doesn't stop the others, and keeps its previous state so its changes are
 * picked up next time.
 *
 * Each Todoist run works on its own copy of `config`, because Sync stores
 * per-run state on the config object it is given.
 *
 * Resolves to per-source results, or rejects with SyncFailedError.
 */
const createSyncRunner = ({
  config,
  habitica,
  todoist,
  openTodo,
  logger,
  configDir,
  initialSyncToken,
}) => {
  const lastRunFile = path.join(configDir, "lastRun.json");

  const syncTodoist = async (lastRun) => {
    if (!lastRun.syncToken && !!initialSyncToken) {
      logger.info(`Using initial sync token: ${initialSyncToken}`);
      lastRun.syncToken = initialSyncToken;
    } else {
      logger.info(`Using sync token ${lastRun.syncToken}`);
    }
    const sync = new Sync(todoist, habitica, logger, structuredClone(config));
    const result = await sync.sync(lastRun);
    lastRun.syncToken = result.sync.sync_token;
    logger.info(`Todoist sync finished, new syncToken: ${lastRun.syncToken}`);
    return { syncToken: lastRun.syncToken };
  };

  const syncOpenTodo = async (lastRun) => {
    const options = config.opentodo;
    if (options.dryRun) {
      logger.info(
        "OpenTodo dry run: changes to Habitica are logged, not made, " +
          "and sync state is not saved",
      );
    }
    const sync = new OpenTodoSync(
      openTodo,
      options.dryRun ? dryRunHabitica(habitica, logger) : habitica,
      logger,
      {
        ignoreProjects: options.ignoreProjects,
        ignoreProjectIds: options.ignoreProjectIds,
        unmatchedDailyTask: options.unmatchedDailyTask,
        unmatchedHabitTask: options.unmatchedHabitTask,
        dailyGoal: options.dailyGoal,
        dailyGoalTaskName: options.dailyGoalTaskName,
        weeklyGoal: options.weeklyGoal,
        weeklyGoalTaskName: options.weeklyGoalTaskName,
      },
    );
    const { state, summary } = await sync.sync(lastRun.opentodo || {});
    if (!options.dryRun) {
      lastRun.opentodo = state;
    }
    return { summary, dryRun: !!options.dryRun };
  };

  const sources = [
    ["todoist", todoist && syncTodoist],
    ["opentodo", openTodo && syncOpenTodo],
  ].filter(([, run]) => run);

  return async function runOnce() {
    const lastRun = jsonFile.readFileSync(lastRunFile, { throws: false }) || {};
    logger.info("Last run: " + JSON.stringify(lastRun));

    const results = {};
    for (const [source, run] of sources) {
      logger.info(`Sync started: ${source}`);
      try {
        results[source] = { ok: true, ...(await run(lastRun)) };
      } catch (err) {
        logger.error(`${source} sync failed:`, err);
        results[source] = {
          ok: false,
          error: err.message,
          serverError: isServerError(err),
        };
      }
    }

    logger.info("Writing lastRun.json");
    jsonFile.writeFileSync(lastRunFile, lastRun);

    if (Object.values(results).some((r) => !r.ok)) {
      throw new SyncFailedError(results);
    }
    logger.info("done");
    return results;
  };
};

module.exports = { createSyncRunner, SyncFailedError };
