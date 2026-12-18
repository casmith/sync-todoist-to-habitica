"use strict";

const expect = require("chai").expect;
const fs = require("fs");
const os = require("os");
const path = require("path");
const LoggerStub = require("./support/loggerStub");
const {
  resolveConfigDir,
  loadConfig,
  resolveMode,
  loadDaemonOptions,
} = require("../config");

const ENV_CREDENTIALS = {
  HABITICA_API_USER: "env-user",
  HABITICA_API_KEY: "env-key",
  TODOIST_API_TOKEN: "env-token",
};

describe("config", function () {
  beforeEach(function () {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "todoist-habitica-"));
    this.logger = new LoggerStub();
    this.writeConfig = (config) =>
      fs.writeFileSync(
        path.join(this.dir, "config.json"),
        JSON.stringify(config),
      );
  });

  afterEach(function () {
    fs.rmSync(this.dir, { recursive: true, force: true });
  });

  describe("resolveConfigDir()", function () {
    it("defaults to the current directory", function () {
      expect(resolveConfigDir({})).to.equal("./");
    });

    it("adds a trailing slash to CONFIG_DIR", function () {
      expect(resolveConfigDir({ CONFIG_DIR: "/config" })).to.equal("/config/");
      expect(resolveConfigDir({ CONFIG_DIR: "/config/" })).to.equal("/config/");
    });
  });

  describe("loadConfig()", function () {
    it("loads config.json from the config directory", function () {
      this.writeConfig({
        habitica: { apiUser: "u", apiKey: "k" },
        todoist: { token: "t" },
        ignoreProjects: ["Work"],
      });
      const config = loadConfig(this.dir, this.logger, {});
      expect(config.habitica).to.deep.equal({ apiUser: "u", apiKey: "k" });
      expect(config.todoist.token).to.equal("t");
      expect(config.ignoreProjects).to.deep.equal(["Work"]);
    });

    it("prefers config.json over environment variables", function () {
      this.writeConfig({
        habitica: { apiUser: "u", apiKey: "k" },
        todoist: { token: "t" },
      });
      const config = loadConfig(this.dir, this.logger, ENV_CREDENTIALS);
      expect(config.habitica.apiUser).to.equal("u");
    });

    it("falls back to environment variables", function () {
      const config = loadConfig(this.dir, this.logger, ENV_CREDENTIALS);
      expect(config.habitica).to.deep.equal({
        apiUser: "env-user",
        apiKey: "env-key",
      });
      expect(config.todoist.token).to.equal("env-token");
      expect(config.ignoreProjects).to.deep.equal([]);
    });

    it("throws when there is no config file and env vars are incomplete", function () {
      expect(() =>
        loadConfig(this.dir, this.logger, { HABITICA_API_USER: "u" }),
      ).to.throw(/No configuration found/);
    });

    it("throws when config.json is missing required fields", function () {
      this.writeConfig({ habitica: { apiUser: "u" }, todoist: {} });
      expect(() => loadConfig(this.dir, this.logger, {})).to.throw(
        /missing habitica.apiKey, todoist.token/,
      );
    });

    it("throws when config.json has no task source", function () {
      this.writeConfig({ habitica: { apiUser: "u", apiKey: "k" } });
      expect(() => loadConfig(this.dir, this.logger, {})).to.throw(
        /no task source configured/,
      );
    });

    describe("opentodo", function () {
      const OPENTODO_ENV = {
        HABITICA_API_USER: "u",
        HABITICA_API_KEY: "k",
        OPENTODO_URL: "https://todo.example.com/",
        OPENTODO_API_TOKEN: "ot_token",
      };

      it("can be the only source, from environment variables", function () {
        const config = loadConfig(this.dir, this.logger, OPENTODO_ENV);
        expect(config.todoist).to.be.undefined;
        expect(config.opentodo).to.deep.equal({
          url: "https://todo.example.com",
          token: "ot_token",
          ignoreProjects: [],
          ignoreProjectIds: [],
          unmatchedDailyTask: undefined,
          unmatchedHabitTask: undefined,
          dryRun: false,
          dailyGoal: 0,
          dailyGoalTaskName: undefined,
          weeklyGoal: 0,
          weeklyGoalTaskName: undefined,
        });
      });

      it("can be configured alongside Todoist", function () {
        const config = loadConfig(this.dir, this.logger, {
          ...OPENTODO_ENV,
          TODOIST_API_TOKEN: "todoist",
        });
        expect(config.todoist.token).to.equal("todoist");
        expect(config.opentodo.token).to.equal("ot_token");
      });

      it("can be the only source in config.json", function () {
        this.writeConfig({
          habitica: { apiUser: "u", apiKey: "k" },
          opentodo: {
            url: "http://opentodo.default.svc.cluster.local:8080",
            token: "t",
            ignoreProjects: ["Someday"],
            dryRun: true,
          },
        });
        const config = loadConfig(this.dir, this.logger, {});
        expect(config.opentodo).to.include({
          url: "http://opentodo.default.svc.cluster.local:8080",
          dryRun: true,
        });
        expect(config.opentodo.ignoreProjects).to.deep.equal(["Someday"]);
      });

      it("reads optional settings from environment variables", function () {
        const config = loadConfig(this.dir, this.logger, {
          ...OPENTODO_ENV,
          OPENTODO_DRY_RUN: "true",
          OPENTODO_UNMATCHED_DAILY_TASK: "Fallback",
          OPENTODO_UNMATCHED_HABIT_TASK: "Habit fallback",
          OPENTODO_WEEKLY_GOAL: "5",
          OPENTODO_WEEKLY_GOAL_TASK_NAME: "Weekly!",
        });
        expect(config.opentodo.unmatchedHabitTask).to.equal("Habit fallback");
        expect(config.opentodo.dryRun).to.be.true;
        expect(config.opentodo.unmatchedDailyTask).to.equal("Fallback");
        expect(config.opentodo.weeklyGoal).to.equal(5);
        expect(config.opentodo.weeklyGoalTaskName).to.equal("Weekly!");
      });

      it("reads ignored project IDs from a comma-separated list", function () {
        const config = loadConfig(this.dir, this.logger, {
          ...OPENTODO_ENV,
          OPENTODO_IGNORE_PROJECT_IDS: " 12, abc ,,",
        });
        expect(config.opentodo.ignoreProjectIds).to.deep.equal(["12", "abc"]);
      });

      it("prefers ignoreProjectIds from config.json, as strings", function () {
        this.writeConfig({
          habitica: { apiUser: "u", apiKey: "k" },
          opentodo: { url: "http://ot", token: "t", ignoreProjectIds: [12] },
        });
        const config = loadConfig(this.dir, this.logger, {
          OPENTODO_IGNORE_PROJECT_IDS: "99",
        });
        expect(config.opentodo.ignoreProjectIds).to.deep.equal(["12"]);
      });

      it("requires both the URL and the token", function () {
        expect(() =>
          loadConfig(this.dir, this.logger, {
            ...OPENTODO_ENV,
            OPENTODO_API_TOKEN: "",
          }),
        ).to.throw(/missing opentodo.token/);
      });

      it("requires an http(s) URL", function () {
        expect(() =>
          loadConfig(this.dir, this.logger, {
            ...OPENTODO_ENV,
            OPENTODO_URL: "todo.example.com",
          }),
        ).to.throw(/opentodo.url is not an http\(s\) URL/);
      });

      it("rejects an invalid OPENTODO_DRY_RUN", function () {
        expect(() =>
          loadConfig(this.dir, this.logger, {
            ...OPENTODO_ENV,
            OPENTODO_DRY_RUN: "maybe",
          }),
        ).to.throw(/Invalid OPENTODO_DRY_RUN/);
      });

      it("requires Habitica credentials", function () {
        expect(() =>
          loadConfig(this.dir, this.logger, {
            OPENTODO_URL: "https://todo.example.com",
            OPENTODO_API_TOKEN: "t",
          }),
        ).to.throw(/missing habitica.apiUser, habitica.apiKey/);
      });
    });

    it("defaults ignoreProjects to an empty list", function () {
      this.writeConfig({
        habitica: { apiUser: "u", apiKey: "k" },
        todoist: { token: "t" },
      });
      expect(
        loadConfig(this.dir, this.logger, {}).ignoreProjects,
      ).to.deep.equal([]);
    });

    it("applies optional settings from environment variables", function () {
      const config = loadConfig(this.dir, this.logger, {
        ...ENV_CREDENTIALS,
        TODOIST_UNMATCHED_DAILY_TASK: "Unmatched",
        DAILY_GOAL_TASK_NAME: "Goal",
        TODOIST_WEEKLY_GOAL: "10",
        WEEKLY_GOAL_TASK_NAME: "Weekly!",
        HABITICA_ORPHAN_ACTION: "score",
        HABITICA_LEGACY_ORPHAN_ACTION: "delete",
      });
      expect(config.todoist.unmatchedDailyTask).to.equal("Unmatched");
      expect(config.dailyGoalTaskName).to.equal("Goal");
      expect(config.weeklyGoal).to.equal(10);
      expect(config.weeklyGoalTaskName).to.equal("Weekly!");
      expect(config.habiticaOrphanAction).to.equal("score");
      expect(config.habiticaLegacyOrphanAction).to.equal("delete");
    });

    it("keeps optional settings from config.json over environment variables", function () {
      this.writeConfig({
        habitica: { apiUser: "u", apiKey: "k" },
        todoist: { token: "t" },
        habiticaOrphanAction: "log",
      });
      const config = loadConfig(this.dir, this.logger, {
        HABITICA_ORPHAN_ACTION: "delete",
      });
      expect(config.habiticaOrphanAction).to.equal("log");
    });
  });
});

describe("resolveMode()", function () {
  it("defaults to one-shot mode", function () {
    expect(resolveMode(["node", "index.js"], {})).to.equal("once");
  });

  it("selects daemon mode with --daemon", function () {
    expect(resolveMode(["node", "index.js", "--daemon"], {})).to.equal(
      "daemon",
    );
  });

  it("selects daemon mode with MODE=daemon", function () {
    expect(resolveMode([], { MODE: "daemon" })).to.equal("daemon");
    expect(resolveMode([], { MODE: "DAEMON" })).to.equal("daemon");
  });

  it("rejects unknown modes", function () {
    expect(() => resolveMode([], { MODE: "server" })).to.throw(
      /Invalid MODE "server"/,
    );
  });
});

describe("loadDaemonOptions()", function () {
  const TOKEN = "a".repeat(32);

  it("refuses to start without a trigger token", function () {
    expect(() => loadDaemonOptions({})).to.throw(
      /SYNC_TRIGGER_TOKEN is required/,
    );
  });

  it("refuses a short trigger token", function () {
    expect(() =>
      loadDaemonOptions({ SYNC_TRIGGER_TOKEN: "a".repeat(31) }),
    ).to.throw(/at least 32 characters/);
  });

  it("applies defaults", function () {
    expect(loadDaemonOptions({ SYNC_TRIGGER_TOKEN: TOKEN })).to.deep.equal({
      port: 8080,
      triggerToken: TOKEN,
      todoistClientSecret: null,
      openTodoWebhookSecret: null,
      syncIntervalMs: 0,
      syncOnStart: true,
    });
  });

  it("reads all settings", function () {
    expect(
      loadDaemonOptions({
        SYNC_TRIGGER_TOKEN: TOKEN,
        PORT: "3000",
        TODOIST_CLIENT_SECRET: "secret",
        OPENTODO_WEBHOOK_SECRET: "whsec_x",
        SYNC_INTERVAL_MINUTES: "15",
        SYNC_ON_START: "false",
      }),
    ).to.deep.equal({
      port: 3000,
      triggerToken: TOKEN,
      todoistClientSecret: "secret",
      openTodoWebhookSecret: "whsec_x",
      syncIntervalMs: 15 * 60 * 1000,
      syncOnStart: false,
    });
  });

  it("accepts fractional interval minutes", function () {
    expect(
      loadDaemonOptions({
        SYNC_TRIGGER_TOKEN: TOKEN,
        SYNC_INTERVAL_MINUTES: "0.5",
      }).syncIntervalMs,
    ).to.equal(30 * 1000);
  });

  ["0", "-5", "abc"].forEach((value) => {
    it(`rejects SYNC_INTERVAL_MINUTES=${value}`, function () {
      expect(() =>
        loadDaemonOptions({
          SYNC_TRIGGER_TOKEN: TOKEN,
          SYNC_INTERVAL_MINUTES: value,
        }),
      ).to.throw(/Invalid SYNC_INTERVAL_MINUTES/);
    });
  });

  ["0", "70000", "http"].forEach((value) => {
    it(`rejects PORT=${value}`, function () {
      expect(() =>
        loadDaemonOptions({ SYNC_TRIGGER_TOKEN: TOKEN, PORT: value }),
      ).to.throw(/Invalid PORT/);
    });
  });

  it("rejects an invalid SYNC_ON_START", function () {
    expect(() =>
      loadDaemonOptions({ SYNC_TRIGGER_TOKEN: TOKEN, SYNC_ON_START: "maybe" }),
    ).to.throw(/Invalid SYNC_ON_START/);
  });
});
