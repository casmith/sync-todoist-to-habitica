"use strict";

const expect = require("chai").expect;
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const SyncScheduler = require("../scheduler");

// Lets pending promise callbacks run.
const flush = () => new Promise((resolve) => setImmediate(resolve));

// A runOnce whose calls stay pending until the test settles them.
const controllableRunOnce = () => {
  const calls = [];
  const runOnce = sinon.spy(
    () =>
      new Promise((resolve, reject) => {
        calls.push({ resolve, reject });
      }),
  );
  const settle = async (index, error) => {
    if (error) calls[index].reject(error);
    else calls[index].resolve();
    await flush();
  };
  return { runOnce, calls, settle };
};

describe("SyncScheduler", function () {
  beforeEach(function () {
    this.logger = new LoggerStub();
    this.ctl = controllableRunOnce();
    this.scheduler = new SyncScheduler({
      runOnce: this.ctl.runOnce,
      logger: this.logger,
    });
  });

  afterEach(async function () {
    this.scheduler.stopped = true;
    this.ctl.calls.forEach((c) => c.resolve());
    await flush();
  });

  describe("trigger()", function () {
    it("starts a sync immediately when idle", function () {
      expect(this.scheduler.trigger("http")).to.equal("started");
      expect(this.ctl.runOnce.callCount).to.equal(1);
      expect(this.scheduler.status().state).to.equal("running");
    });

    it("queues one sync while a sync is running", function () {
      this.scheduler.trigger("http");
      expect(this.scheduler.trigger("http")).to.equal("queued");
      expect(this.ctl.runOnce.callCount).to.equal(1);
      expect(this.scheduler.status().pending).to.be.true;
    });

    it("ignores further triggers once a sync is queued", function () {
      this.scheduler.trigger("http");
      this.scheduler.trigger("http");
      expect(this.scheduler.trigger("http")).to.equal("coalesced");
      expect(this.scheduler.trigger("todoist-webhook")).to.equal("coalesced");
      expect(this.scheduler.status().counts).to.deep.equal({
        started: 1,
        queued: 1,
        coalesced: 2,
      });
    });

    it("runs the queued sync right after the current one finishes", async function () {
      this.scheduler.trigger("http");
      this.scheduler.trigger("todoist-webhook");
      this.scheduler.trigger("http"); // coalesced

      await this.ctl.settle(0);
      expect(this.ctl.runOnce.callCount).to.equal(2);
      expect(this.scheduler.status().pending).to.be.false;

      await this.ctl.settle(1);
      expect(this.ctl.runOnce.callCount).to.equal(2);
      expect(this.scheduler.status().state).to.equal("idle");
      expect(this.scheduler.status().lastRun.source).to.equal(
        "todoist-webhook",
      );
    });

    it("accepts a new queued sync once the previous queued sync starts", async function () {
      this.scheduler.trigger("http");
      this.scheduler.trigger("http");
      await this.ctl.settle(0);
      expect(this.scheduler.trigger("http")).to.equal("queued");
    });

    it("starts again after going idle", async function () {
      this.scheduler.trigger("http");
      await this.ctl.settle(0);
      expect(this.scheduler.trigger("http")).to.equal("started");
      expect(this.ctl.runOnce.callCount).to.equal(2);
    });

    it("logs a failed sync and still runs the queued sync", async function () {
      this.scheduler.trigger("http");
      this.scheduler.trigger("http");
      await this.ctl.settle(0, new Error("todoist is down"));

      expect(this.logger.errors.some((m) => m.includes("Sync failed"))).to.be
        .true;
      expect(this.ctl.runOnce.callCount).to.equal(2);

      await this.ctl.settle(1);
      expect(this.scheduler.status().lastRun).to.include({
        ok: true,
        error: null,
      });
    });

    it("records each source's result", async function () {
      this.scheduler.trigger("http");
      this.ctl.calls[0].resolve({ todoist: { ok: true } });
      await flush();
      expect(this.scheduler.status().lastRun.sources).to.deep.equal({
        todoist: { ok: true },
      });

      this.scheduler.trigger("http");
      await this.ctl.settle(
        1,
        Object.assign(new Error("opentodo sync failed: down"), {
          results: { opentodo: { ok: false, error: "down" } },
        }),
      );
      expect(this.scheduler.status().lastRun.sources).to.deep.equal({
        opentodo: { ok: false, error: "down" },
      });
    });

    it("records the last run's outcome", async function () {
      this.scheduler.trigger("http");
      await this.ctl.settle(0, new Error("boom"));
      const { lastRun } = this.scheduler.status();
      expect(lastRun).to.include({ source: "http", ok: false, error: "boom" });
      expect(lastRun.startedAt).to.be.a("string");
      expect(lastRun.finishedAt).to.be.a("string");
      expect(lastRun.durationMs).to.be.a("number");
    });
  });

  describe("start()", function () {
    it("runs a startup sync by default", function () {
      this.scheduler.start();
      expect(this.ctl.runOnce.callCount).to.equal(1);
    });

    it("skips the startup sync when syncOnStart is false", function () {
      this.scheduler.start({ syncOnStart: false });
      expect(this.ctl.runOnce.callCount).to.equal(0);
    });
  });

  describe("stop()", function () {
    it("rejects new triggers", async function () {
      await this.scheduler.stop();
      expect(this.scheduler.trigger("http")).to.equal("stopped");
      expect(this.ctl.runOnce.callCount).to.equal(0);
    });

    it("drops the queued sync and waits for the running sync", async function () {
      this.scheduler.trigger("http");
      this.scheduler.trigger("http");

      let stopped = false;
      const stopping = this.scheduler.stop().then(() => (stopped = true));
      await flush();
      expect(stopped).to.be.false;

      await this.ctl.settle(0);
      await stopping;
      expect(stopped).to.be.true;
      expect(this.ctl.runOnce.callCount).to.equal(1);
      expect(this.scheduler.status().state).to.equal("stopped");
    });
  });

  describe("interval sync", function () {
    const MINUTE = 60 * 1000;

    beforeEach(function () {
      this.clock = sinon.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "Date"],
      });
      this.scheduler = new SyncScheduler({
        runOnce: this.ctl.runOnce,
        logger: this.logger,
        intervalMs: 15 * MINUTE,
      });
    });

    it("syncs once the interval has passed with no other syncs", function () {
      this.scheduler.start({ syncOnStart: false });
      this.clock.tick(15 * MINUTE - 1);
      expect(this.ctl.runOnce.callCount).to.equal(0);
      this.clock.tick(1);
      expect(this.ctl.runOnce.callCount).to.equal(1);
      expect(this.scheduler.status().counts.started).to.equal(1);
    });

    it("measures the interval from the end of the last sync", async function () {
      this.scheduler.start({ syncOnStart: false });
      this.clock.tick(7 * MINUTE);
      this.scheduler.trigger("todoist-webhook");
      await this.ctl.settle(0);

      // the original timer (due at 15m) was replaced by one due at 7m + 15m
      this.clock.tick(14 * MINUTE);
      expect(this.ctl.runOnce.callCount).to.equal(1);
      this.clock.tick(1 * MINUTE);
      expect(this.ctl.runOnce.callCount).to.equal(2);
    });

    it("does not fire while a sync is running", async function () {
      this.scheduler.start();
      this.clock.tick(60 * MINUTE);
      expect(this.ctl.runOnce.callCount).to.equal(1);
      expect(this.scheduler.status().pending).to.be.false;
    });

    it("reports the next interval sync time", async function () {
      this.scheduler.start({ syncOnStart: false });
      expect(this.scheduler.status()).to.include({
        intervalMinutes: 15,
        nextIntervalSyncAt: new Date(15 * MINUTE).toISOString(),
      });
    });

    it("is cancelled by stop()", async function () {
      this.scheduler.start({ syncOnStart: false });
      await this.scheduler.stop();
      this.clock.tick(60 * MINUTE);
      expect(this.ctl.runOnce.callCount).to.equal(0);
    });

    it("is not scheduled when no interval is configured", function () {
      const scheduler = new SyncScheduler({
        runOnce: this.ctl.runOnce,
        logger: this.logger,
      });
      scheduler.start({ syncOnStart: false });
      this.clock.tick(24 * 60 * MINUTE);
      expect(this.ctl.runOnce.callCount).to.equal(0);
      expect(scheduler.status().nextIntervalSyncAt).to.be.null;
    });
  });
});
