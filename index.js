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
const OpenTodo = require("./opentodo");
const SyncScheduler = require("./scheduler");
const { createServer } = require("./server");

const configDir = resolveConfigDir();
const logger = createLogger(configDir);

const createRunner = () => {
  const config = loadConfig(configDir, logger);
  logger.info(
    "Task sources: " +
      [config.todoist && "Todoist", config.opentodo && "OpenTodo"]
        .filter(Boolean)
        .join(", "),
  );
  return createSyncRunner({
    config,
    habitica: Habitica.from(
      config.habitica.apiUser,
      config.habitica.apiKey,
      logger,
    ),
    todoist: config.todoist && Todoist.from(config.todoist.token, logger),
    openTodo:
      config.opentodo &&
      OpenTodo.from(config.opentodo.url, config.opentodo.token, logger),
    logger,
    configDir,
    initialSyncToken: process.env.INITIAL_SYNC_TOKEN,
  });
};

const runOnceMode = async () => {
  try {
    await createRunner()();
  } catch (err) {
    // Server-side errors at Todoist/OpenTodo are usually temporary; don't
    // fail the run for them (the next scheduled run catches up).
    if (err.transient) {
      logger.error(`[SYNC_SERVER_ERROR] ${err.message}`);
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
    openTodoWebhookSecret: options.openTodoWebhookSecret,
  });
  await listen(server, options.port);

  logger.info(`Daemon listening on port ${options.port}`);
  logger.info(
    options.todoistClientSecret
      ? "Todoist webhook endpoint enabled at POST /webhooks/todoist"
      : "Todoist webhook endpoint disabled (TODOIST_CLIENT_SECRET not set)",
  );
  logger.info(
    options.openTodoWebhookSecret
      ? "OpenTodo webhook endpoint enabled at POST /webhooks/opentodo"
      : "OpenTodo webhook endpoint disabled (OPENTODO_WEBHOOK_SECRET not set)",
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
