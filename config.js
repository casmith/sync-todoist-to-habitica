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

module.exports = { resolveConfigDir, loadConfig };
