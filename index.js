"use strict";

const { resolveConfigDir, loadConfig } = require("./config");
const { createSyncRunner } = require("./runner");
const createLogger = require("./logger");
const Habitica = require("./habitica");
const Todoist = require("./todoist");

const configDir = resolveConfigDir();
const logger = createLogger(configDir);

const main = async () => {
  const config = loadConfig(configDir, logger);
  const runOnce = createSyncRunner({
    config,
    todoist: Todoist.from(config.todoist.token, logger),
    habitica: Habitica.from(
      config.habitica.apiUser,
      config.habitica.apiKey,
      logger,
    ),
    logger,
    configDir,
    initialSyncToken: process.env.INITIAL_SYNC_TOKEN,
  });
  await runOnce();
};

main().catch((err) => {
  if (err.statusCode >= 500 && err.statusCode < 600) {
    logger.error(`[TODOIST_SERVER_ERROR] ${err.message}`);
    process.exitCode = 0;
    return;
  }
  logger.error(`[SYNC_FATAL_ERROR] ${err.message}`);
  process.exitCode = 1;
});
