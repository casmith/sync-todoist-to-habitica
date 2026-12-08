"use strict";

const expect = require("chai").expect;
const fs = require("fs");
const os = require("os");
const path = require("path");
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const makeTestConfig = require("./support/config");
const Sync = require("../sync");
const { createSyncRunner } = require("../runner");

describe("runner", function () {
  beforeEach(function () {
    this.dir =
      fs.mkdtempSync(path.join(os.tmpdir(), "todoist-habitica-")) + "/";
    this.lastRunFile = path.join(this.dir, "lastRun.json");
    this.config = makeTestConfig();
    const tokensSeen = (this.tokensSeen = []);
    this.syncStub = sinon
      .stub(Sync.prototype, "sync")
      .callsFake(async function (lastRun) {
        tokensSeen.push(lastRun.syncToken);
        // mimic Sync storing per-run state on its config
        this.config.habiticaTasks = ["leaked"];
        return { sync: { sync_token: "new-token" } };
      });
    this.makeRunner = (overrides = {}) =>
      createSyncRunner({
        config: this.config,
        todoist: {},
        habitica: {},
        logger: new LoggerStub(),
        configDir: this.dir,
        ...overrides,
      });
    this.readLastRun = () => JSON.parse(fs.readFileSync(this.lastRunFile));
  });

  afterEach(function () {
    fs.rmSync(this.dir, { recursive: true, force: true });
  });

  it("writes the new sync token to lastRun.json", async function () {
    const result = await this.makeRunner()();
    expect(result).to.deep.equal({ syncToken: "new-token" });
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

  it("propagates errors without writing lastRun.json", async function () {
    this.syncStub.rejects(new Error("todoist is down"));
    let error;
    try {
      await this.makeRunner()();
    } catch (e) {
      error = e;
    }
    expect(error.message).to.equal("todoist is down");
    expect(fs.existsSync(this.lastRunFile)).to.be.false;
  });
});
