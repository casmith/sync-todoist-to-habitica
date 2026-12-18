"use strict";

const expect = require("chai").expect;
const fs = require("fs");
const os = require("os");
const path = require("path");
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const makeTestConfig = require("./support/config");
const Sync = require("../sync");
const OpenTodoSync = require("../opentodoSync");
const { createSyncRunner, SyncFailedError } = require("../runner");

const rejectsWith = async (promise) => {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected the promise to reject");
};

describe("runner", function () {
  beforeEach(function () {
    this.dir =
      fs.mkdtempSync(path.join(os.tmpdir(), "todoist-habitica-")) + "/";
    this.lastRunFile = path.join(this.dir, "lastRun.json");
    this.config = makeTestConfig({
      opentodo: { url: "http://ot", token: "t", ignoreProjects: [] },
    });
    const tokensSeen = (this.tokensSeen = []);
    this.syncStub = sinon
      .stub(Sync.prototype, "sync")
      .callsFake(async function (lastRun) {
        tokensSeen.push(lastRun.syncToken);
        // mimic Sync storing per-run state on its config
        this.config.habiticaTasks = ["leaked"];
        return { sync: { sync_token: "new-token" } };
      });
    this.openTodoStub = sinon.stub(OpenTodoSync.prototype, "sync").resolves({
      state: { lastCompletionCheck: 123, scoredCompletions: [] },
      summary: { created: 1 },
    });
    this.habitica = { createTask: sinon.stub().resolves() };
    this.makeRunner = (overrides = {}) =>
      createSyncRunner({
        config: this.config,
        habitica: this.habitica,
        todoist: {},
        logger: new LoggerStub(),
        configDir: this.dir,
        ...overrides,
      });
    this.readLastRun = () => JSON.parse(fs.readFileSync(this.lastRunFile));
  });

  afterEach(function () {
    fs.rmSync(this.dir, { recursive: true, force: true });
  });

  describe("todoist", function () {
    it("writes the new sync token to lastRun.json", async function () {
      const result = await this.makeRunner()();
      expect(result).to.deep.equal({
        todoist: { ok: true, syncToken: "new-token" },
      });
      expect(this.readLastRun()).to.deep.equal({ syncToken: "new-token" });
    });

    it("uses the sync token from lastRun.json", async function () {
      fs.writeFileSync(
        this.lastRunFile,
        JSON.stringify({ syncToken: "saved", lastDailyGoal: "2026-01-01" }),
      );
      await this.makeRunner({ initialSyncToken: "initial" })();
      expect(this.tokensSeen).to.deep.equal(["saved"]);
      expect(this.readLastRun()).to.deep.equal({
        syncToken: "new-token",
        lastDailyGoal: "2026-01-01",
      });
    });

    it("uses the initial sync token when there is no saved token", async function () {
      await this.makeRunner({ initialSyncToken: "initial" })();
      expect(this.tokensSeen).to.deep.equal(["initial"]);
    });

    it("gives each run its own copy of the config", async function () {
      const runOnce = this.makeRunner();
      await runOnce();
      await runOnce();
      const [first, second] = this.syncStub.thisValues.map((s) => s.config);
      expect(first).to.not.equal(this.config);
      expect(second).to.not.equal(first);
      expect(this.config.habiticaTasks).to.be.undefined;
    });

    it("passes the weekly goal config to Sync", async function () {
      this.config.weeklyGoal = 5;
      this.config.weeklyGoalTaskName = "Weekly!";
      await this.makeRunner()();
      const sync = this.syncStub.firstCall.thisValue;
      expect(sync.config.weeklyGoal).to.equal(5);
      expect(sync.config.weeklyGoalTaskName).to.equal("Weekly!");
    });

    it("keeps the previous sync token when the sync fails", async function () {
      fs.writeFileSync(this.lastRunFile, JSON.stringify({ syncToken: "old" }));
      this.syncStub.rejects(new Error("todoist is down"));
      const err = await rejectsWith(this.makeRunner()());
      expect(err).to.be.instanceOf(SyncFailedError);
      expect(err.message).to.equal("todoist sync failed: todoist is down");
      expect(err.transient).to.be.false;
      expect(this.readLastRun()).to.deep.equal({ syncToken: "old" });
    });

    it("marks server errors as transient", async function () {
      const serverError = Object.assign(new Error("502"), { statusCode: 502 });
      this.syncStub.rejects(serverError);
      const err = await rejectsWith(this.makeRunner()());
      expect(err.transient).to.be.true;
    });
  });

  describe("opentodo", function () {
    it("runs OpenTodo alone when Todoist isn't configured", async function () {
      const result = await this.makeRunner({ todoist: null, openTodo: {} })();
      expect(this.syncStub.called).to.be.false;
      expect(result).to.deep.equal({
        opentodo: { ok: true, summary: { created: 1 }, dryRun: false },
      });
      expect(this.readLastRun()).to.deep.equal({
        opentodo: { lastCompletionCheck: 123, scoredCompletions: [] },
      });
    });

    it("passes the saved OpenTodo state and options", async function () {
      this.config.opentodo.ignoreProjects = ["Work"];
      this.config.opentodo.ignoreProjectIds = ["7"];
      this.config.opentodo.unmatchedDailyTask = "Fallback";
      this.config.opentodo.unmatchedHabitTask = "Habit fallback";
      this.config.opentodo.weeklyGoal = 5;
      this.config.opentodo.weeklyGoalTaskName = "Weekly!";
      fs.writeFileSync(
        this.lastRunFile,
        JSON.stringify({ opentodo: { lastCompletionCheck: 5 } }),
      );
      await this.makeRunner({ todoist: null, openTodo: {} })();
      expect(this.openTodoStub.firstCall.args[0]).to.deep.equal({
        lastCompletionCheck: 5,
      });
      const sync = this.openTodoStub.firstCall.thisValue;
      expect(sync.habitica).to.equal(this.habitica);
      expect(sync.ignoreProjects).to.deep.equal(["Work"]);
      expect(sync.ignoreProjectIds).to.deep.equal(["7"]);
      expect(sync.unmatchedDailyTask).to.equal("Fallback");
      expect(sync.unmatchedHabitTask).to.equal("Habit fallback");
      expect(sync.weeklyGoal).to.equal(5);
      expect(sync.weeklyGoalTaskName).to.equal("Weekly!");
    });

    it("runs Todoist, then OpenTodo, and saves both", async function () {
      const result = await this.makeRunner({ openTodo: {} })();
      expect(this.syncStub.calledBefore(this.openTodoStub)).to.be.true;
      expect(Object.keys(result)).to.deep.equal(["todoist", "opentodo"]);
      expect(this.readLastRun()).to.deep.equal({
        syncToken: "new-token",
        opentodo: { lastCompletionCheck: 123, scoredCompletions: [] },
      });
    });

    it("still runs OpenTodo when Todoist fails, and saves its state", async function () {
      this.syncStub.rejects(new Error("todoist is down"));
      const err = await rejectsWith(this.makeRunner({ openTodo: {} })());
      expect(this.openTodoStub.calledOnce).to.be.true;
      expect(err.results.todoist.ok).to.be.false;
      expect(err.results.opentodo.ok).to.be.true;
      expect(this.readLastRun().opentodo).to.deep.equal({
        lastCompletionCheck: 123,
        scoredCompletions: [],
      });
    });

    it("keeps the previous OpenTodo state when it fails", async function () {
      fs.writeFileSync(
        this.lastRunFile,
        JSON.stringify({ opentodo: { lastCompletionCheck: 5 } }),
      );
      this.openTodoStub.rejects(new Error("opentodo is down"));
      const err = await rejectsWith(this.makeRunner({ openTodo: {} })());
      expect(err.message).to.equal("opentodo sync failed: opentodo is down");
      expect(this.readLastRun()).to.deep.equal({
        syncToken: "new-token",
        opentodo: { lastCompletionCheck: 5 },
      });
    });

    it("in a dry run, doesn't write to Habitica or save OpenTodo state", async function () {
      this.config.opentodo.dryRun = true;
      this.openTodoStub.callsFake(async function () {
        await this.habitica.createTask({ text: "would be created" });
        return { state: { lastCompletionCheck: 999 }, summary: {} };
      });
      const result = await this.makeRunner({ todoist: null, openTodo: {} })();
      expect(this.habitica.createTask.called).to.be.false;
      expect(result.opentodo.dryRun).to.be.true;
      expect(this.readLastRun()).to.deep.equal({});
    });
  });
});
