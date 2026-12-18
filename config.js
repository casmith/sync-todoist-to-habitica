"use strict";

const fs = require("fs");
const path = require("path");
const jsonFile = require("jsonfile");

const resolveConfigDir = (env = process.env) => {
  const configDir = env.CONFIG_DIR || "./";
  return configDir.endsWith("/") ? configDir : configDir + "/";
};

const SOURCE_ENV_VARS = [
  "TODOIST_API_TOKEN",
  "OPENTODO_URL",
  "OPENTODO_API_TOKEN",
];

// Returns null when no task source is configured in the environment at all.
const fromEnvironment = (env) => {
  if (!SOURCE_ENV_VARS.some((name) => env[name])) {
    return null;
  }
  const config = {
    habitica: { apiUser: env.HABITICA_API_USER, apiKey: env.HABITICA_API_KEY },
    ignoreProjects: [],
  };
  if (env.TODOIST_API_TOKEN) {
    config.todoist = { token: env.TODOIST_API_TOKEN };
  }
  if (env.OPENTODO_URL || env.OPENTODO_API_TOKEN) {
    config.opentodo = { url: env.OPENTODO_URL, token: env.OPENTODO_API_TOKEN };
  }
  return config;
};

const isHttpUrl = (value) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

const validate = (config, source) => {
  const required = [
    ["habitica.apiUser", config.habitica?.apiUser],
    ["habitica.apiKey", config.habitica?.apiKey],
  ];
  if (config.todoist) {
    required.push(["todoist.token", config.todoist.token]);
  }
  if (config.opentodo) {
    required.push(
      ["opentodo.url", config.opentodo.url],
      ["opentodo.token", config.opentodo.token],
    );
  }
  const problems = required.filter(([, value]) => !value).map(([key]) => key);
  if (problems.length > 0) {
    problems[0] = `missing ${problems[0]}`;
  }
  if (!config.todoist && !config.opentodo) {
    problems.push("no task source configured (todoist and/or opentodo)");
  }
  if (config.opentodo?.url && !isHttpUrl(config.opentodo.url)) {
    problems.push(`opentodo.url is not an http(s) URL: ${config.opentodo.url}`);
  }
  if (problems.length > 0) {
    throw new Error(
      `Invalid configuration from ${source}: ${problems.join(", ")}`,
    );
  }
};

/**
 * Loads configuration from `<configDir>/config.json` if it exists, otherwise
 * from environment variables. Habitica credentials and at least one task
 * source (Todoist and/or OpenTodo) are required. Optional settings can always
 * be supplied via environment variables when absent from the file.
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
        "(HABITICA_API_USER, HABITICA_API_KEY, TODOIST_API_TOKEN, " +
        "OPENTODO_URL, OPENTODO_API_TOKEN)",
    );
    config = fromEnvironment(env);
    source = "environment variables";
    if (!config) {
      throw new Error(
        `No configuration found: create ${configFile} or set ` +
          "HABITICA_API_USER and HABITICA_API_KEY, plus TODOIST_API_TOKEN " +
          "and/or OPENTODO_URL and OPENTODO_API_TOKEN",
      );
    }
    logger.info("Applying configuration from environment variables");
  }
  validate(config, source);

  config.ignoreProjects = config.ignoreProjects || [];
  if (config.todoist) {
    config.todoist.unmatchedDailyTask =
      config.todoist.unmatchedDailyTask || env.TODOIST_UNMATCHED_DAILY_TASK;
  }
  if (config.opentodo) {
    config.opentodo.url = config.opentodo.url.replace(/\/+$/, "");
    config.opentodo.ignoreProjects = config.opentodo.ignoreProjects || [];
    config.opentodo.ignoreProjectIds = (
      config.opentodo.ignoreProjectIds ||
      parseList(env.OPENTODO_IGNORE_PROJECT_IDS)
    ).map(String);
    config.opentodo.unmatchedDailyTask =
      config.opentodo.unmatchedDailyTask || env.OPENTODO_UNMATCHED_DAILY_TASK;
    config.opentodo.unmatchedHabitTask =
      config.opentodo.unmatchedHabitTask || env.OPENTODO_UNMATCHED_HABIT_TASK;
    config.opentodo.dryRun =
      config.opentodo.dryRun ??
      parseBoolean("OPENTODO_DRY_RUN", env.OPENTODO_DRY_RUN, false);
    // OpenTodo has no daily goal of its own (unlike Todoist), so it is
    // configured here; 0 (the default) disables the check entirely.
    config.opentodo.dailyGoal =
      config.opentodo.dailyGoal ??
      parseNumber("OPENTODO_DAILY_GOAL", env.OPENTODO_DAILY_GOAL, 0);
    config.opentodo.dailyGoalTaskName =
      config.opentodo.dailyGoalTaskName || env.OPENTODO_DAILY_GOAL_TASK_NAME;
    // Weekly goal, configured like the daily goal; 0 (the default) disables
    // the check entirely.
    config.opentodo.weeklyGoal =
      config.opentodo.weeklyGoal ??
      parseNumber("OPENTODO_WEEKLY_GOAL", env.OPENTODO_WEEKLY_GOAL, 0);
    config.opentodo.weeklyGoalTaskName =
      config.opentodo.weeklyGoalTaskName || env.OPENTODO_WEEKLY_GOAL_TASK_NAME;
  }
  config.dailyGoalTaskName =
    config.dailyGoalTaskName || env.DAILY_GOAL_TASK_NAME;
  // Todoist's weekly goal has no API equivalent (unlike daily_goal), so it
  // is configured here; 0 (the default) disables the check entirely.
  config.weeklyGoal =
    config.weeklyGoal ??
    parseNumber("TODOIST_WEEKLY_GOAL", env.TODOIST_WEEKLY_GOAL, 0);
  config.weeklyGoalTaskName =
    config.weeklyGoalTaskName || env.WEEKLY_GOAL_TASK_NAME;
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

// Splits a comma-separated environment variable, dropping empty entries.
const parseList = (value) =>
  (value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const parseBoolean = (name, value, defaultValue) => {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const normalized = value.toLowerCase();
  if (["true", "1", "yes"].includes(normalized)) return true;
  if (["false", "0", "no"].includes(normalized)) return false;
  throw new Error(`Invalid ${name} "${value}": expected true or false`);
};

const parseNumber = (name, value, defaultValue) => {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new Error(
      `Invalid ${name} "${value}": expected a whole number of 0 or more`,
    );
  }
  return number;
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
    openTodoWebhookSecret: env.OPENTODO_WEBHOOK_SECRET || null,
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
