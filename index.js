"use strict";

const {
  resolveConfigDir,
  loadConfig,
  resolveMode,
  loadDaemonOptions,
} = require("./config");
const { createSyncRunner } = require("./runner");
const createLogger = require("./logger");
const Habitica = require("./habitica");
const Todoist = require("./todoist");
const SyncScheduler = require("./scheduler");
const { createServer } = require("./server");

const configDir = resolveConfigDir();
const logger = createLogger(configDir);

const createRunner = () => {
  const config = loadConfig(configDir, logger);
  return createSyncRunner({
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
};

const runOnceMode = async () => {
  try {
    await createRunner()();
  } catch (err) {
    if (err.statusCode >= 500 && err.statusCode < 600) {
      logger.error(`[TODOIST_SERVER_ERROR] ${err.message}`);
      process.exitCode = 0;
      return;
    }
    throw err;
  }
};

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      resolve();
    });
  });

const runDaemonMode = async () => {
  const options = loadDaemonOptions();
  const runOnce = createRunner();

  const scheduler = new SyncScheduler({
    runOnce,
    logger,
    intervalMs: options.syncIntervalMs,
  });
  const server = createServer({
    scheduler,
    logger,
    triggerToken: options.triggerToken,
    todoistClientSecret: options.todoistClientSecret,
  });
  await listen(server, options.port);

  logger.info(`Daemon listening on port ${options.port}`);
  logger.info(
    options.todoistClientSecret
      ? "Todoist webhook endpoint enabled at POST /webhooks/todoist"
      : "Todoist webhook endpoint disabled (TODOIST_CLIENT_SECRET not set)",
  );
  logger.info(
    options.syncIntervalMs
      ? `Interval sync enabled: every ${options.syncIntervalMs / 60000} minute(s) after the last sync`
      : "Interval sync disabled (SYNC_INTERVAL_MINUTES not set)",
  );

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) {
      logger.warn(`Received ${signal} again, exiting immediately`);
      process.exit(1);
    }
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down`);
    server.close();
    server.closeIdleConnections();
    await scheduler.stop();
    logger.info("Shutdown complete");
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  scheduler.start({ syncOnStart: options.syncOnStart });
};

const main = async () => {
  if (resolveMode() === "daemon") {
    await runDaemonMode();
  } else {
    await runOnceMode();
  }
};

main().catch((err) => {
  logger.error(`[SYNC_FATAL_ERROR] ${err.message}`);
  process.exitCode = 1;
});
