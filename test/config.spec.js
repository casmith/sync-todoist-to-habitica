"use strict";

const expect = require("chai").expect;
const fs = require("fs");
const os = require("os");
const path = require("path");
const LoggerStub = require("./support/loggerStub");
const { resolveConfigDir, loadConfig } = require("../config");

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
      this.writeConfig({ habitica: { apiUser: "u" } });
      expect(() => loadConfig(this.dir, this.logger, {})).to.throw(
        /missing habitica.apiKey, todoist.token/,
      );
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
        HABITICA_ORPHAN_ACTION: "score",
        HABITICA_LEGACY_ORPHAN_ACTION: "delete",
      });
      expect(config.todoist.unmatchedDailyTask).to.equal("Unmatched");
      expect(config.dailyGoalTaskName).to.equal("Goal");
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
