"use strict";

const fs = require("fs");
const path = require("path");
const jsonFile = require("jsonfile");

const resolveConfigDir = (env = process.env) => {
  const configDir = env.CONFIG_DIR || "./";
  return configDir.endsWith("/") ? configDir : configDir + "/";
};

const fromEnvironment = (env) => {
  const apiUser = env.HABITICA_API_USER;
  const apiKey = env.HABITICA_API_KEY;
  const token = env.TODOIST_API_TOKEN;
  if (!apiUser || !apiKey || !token) {
    return null;
  }
  return {
    habitica: { apiUser, apiKey },
    todoist: { token },
    ignoreProjects: [],
  };
};

const validate = (config, source) => {
  const missing = [
    ["habitica.apiUser", config.habitica?.apiUser],
    ["habitica.apiKey", config.habitica?.apiKey],
    ["todoist.token", config.todoist?.token],
  ]
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length > 0) {
    throw new Error(
      `Invalid configuration from ${source}: missing ${missing.join(", ")}`,
    );
  }
};

/**
 * Loads configuration from `<configDir>/config.json` if it exists, otherwise
 * from environment variables. Optional settings can always be supplied via
 * environment variables when absent from the file.
 *
 * Throws if no usable configuration is found.
 */
const loadConfig = (configDir, logger, env = process.env) => {
  const configFile = path.resolve(configDir, "config.json");
  let config;
  let source;
  if (fs.existsSync(configFile)) {
    config = jsonFile.readFileSync(configFile);
    source = configFile;
    logger.info("Configuration loaded from file");
  } else {
    logger.info(
      "Read configuration values from environment variables " +
        "(HABITICA_API_USER, HABITICA_API_KEY, TODOIST_API_TOKEN)",
    );
    config = fromEnvironment(env);
    source = "environment variables";
    if (!config) {
      throw new Error(
        `No configuration found: create ${configFile} or set ` +
          "HABITICA_API_USER, HABITICA_API_KEY and TODOIST_API_TOKEN",
      );
    }
    logger.info("Applying configuration from environment variables");
  }
  validate(config, source);

  config.ignoreProjects = config.ignoreProjects || [];
  config.todoist.unmatchedDailyTask =
    config.todoist.unmatchedDailyTask || env.TODOIST_UNMATCHED_DAILY_TASK;
  config.dailyGoalTaskName =
    config.dailyGoalTaskName || env.DAILY_GOAL_TASK_NAME;
  config.habiticaOrphanAction =
    config.habiticaOrphanAction || env.HABITICA_ORPHAN_ACTION;
  config.habiticaLegacyOrphanAction =
    config.habiticaLegacyOrphanAction || env.HABITICA_LEGACY_ORPHAN_ACTION;

  return config;
};

const MODES = ["once", "daemon"];

/**
 * Returns "daemon" when started with --daemon or MODE=daemon, otherwise
 * "once" (the default one-shot sync).
 */
const resolveMode = (argv = process.argv, env = process.env) => {
  if (argv.includes("--daemon")) {
    return "daemon";
  }
  const mode = (env.MODE || "once").toLowerCase();
  if (!MODES.includes(mode)) {
    throw new Error(
      `Invalid MODE "${env.MODE}": expected one of ${MODES.join(", ")}`,
    );
  }
  return mode;
};

const MIN_TRIGGER_TOKEN_LENGTH = 32;

const parseBoolean = (name, value, defaultValue) => {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const normalized = value.toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  throw new Error(`Invalid ${name} "${value}": expected true or false`);
};

/**
 * Loads daemon-mode settings from environment variables. Throws if they are
 * invalid; in particular, daemon mode never starts without a trigger token.
 */
const loadDaemonOptions = (env = process.env) => {
  const triggerToken = env.SYNC_TRIGGER_TOKEN;
  if (!triggerToken) {
    throw new Error(
      "SYNC_TRIGGER_TOKEN is required in daemon mode " +
        "(generate one with: openssl rand -hex 32)",
    );
  }
  if (triggerToken.length < MIN_TRIGGER_TOKEN_LENGTH) {
    throw new Error(
      `SYNC_TRIGGER_TOKEN must be at least ${MIN_TRIGGER_TOKEN_LENGTH} characters`,
    );
  }

  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${env.PORT}"`);
  }

  let syncIntervalMs = 0;
  if (env.SYNC_INTERVAL_MINUTES) {
    const minutes = Number(env.SYNC_INTERVAL_MINUTES);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      throw new Error(
        `Invalid SYNC_INTERVAL_MINUTES "${env.SYNC_INTERVAL_MINUTES}": expected a positive number`,
      );
    }
    syncIntervalMs = Math.round(minutes * 60 * 1000);
  }

  return {
    port,
    triggerToken,
    todoistClientSecret: env.TODOIST_CLIENT_SECRET || null,
    syncIntervalMs,
    syncOnStart: parseBoolean("SYNC_ON_START", env.SYNC_ON_START, true),
  };
};

module.exports = {
  resolveConfigDir,
  loadConfig,
  resolveMode,
  loadDaemonOptions,
  MIN_TRIGGER_TOKEN_LENGTH,
};
