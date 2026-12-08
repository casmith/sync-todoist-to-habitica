"use strict";

const path = require("path");
const jsonFile = require("jsonfile");
const Sync = require("./sync");

/**
 * Creates a function that performs one complete sync: read the last sync
 * token, sync Todoist -> Habitica, then persist the new sync token.
 *
 * Each call works on its own copy of `config`, because Sync stores per-run
 * state on the config object it is given. This keeps runs independent when
 * the function is called repeatedly in the same process.
 *
 * Errors are thrown to the caller rather than exiting the process.
 */
const createSyncRunner = ({
  config,
  todoist,
  habitica,
  logger,
  configDir,
  initialSyncToken,
}) => {
  const lastRunFile = path.join(configDir, "lastRun.json");

  return async function runOnce() {
    const lastRun = jsonFile.readFileSync(lastRunFile, { throws: false }) || {};
    logger.info("Last run: " + JSON.stringify(lastRun));

    if (!lastRun.syncToken && !!initialSyncToken) {
      logger.info(`Using initial sync token: ${initialSyncToken}`);
      lastRun.syncToken = initialSyncToken;
    } else {
      logger.info(`Using sync token ${lastRun.syncToken}`);
    }

    logger.info("Sync started");
    const sync = new Sync(todoist, habitica, logger, structuredClone(config));
    const result = await sync.sync(lastRun);

    lastRun.syncToken = result.sync.sync_token;
    logger.info(
      `Sync finished, writing lastRun.json with new syncToken: ${lastRun.syncToken}`,
    );
    jsonFile.writeFileSync(lastRunFile, lastRun);
    logger.info("done");
    return { syncToken: lastRun.syncToken };
  };
};

module.exports = { createSyncRunner };
