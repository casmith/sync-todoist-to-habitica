"use strict";

/**
 * Runs syncs one at a time and coalesces triggers.
 *
 * - idle: a trigger starts a sync immediately ("started")
 * - running: the first trigger queues one follow-up sync ("queued")
 * - running with a sync already queued: further triggers are ignored
 *   ("coalesced")
 *
 * A queued sync starts as soon as the current one finishes, whether that run
 * succeeded or failed. Sync failures are logged and never thrown.
 *
 * If `intervalMs` is set, a sync is also triggered once `intervalMs` has
 * passed since the last sync finished, so syncs happen at least that often
 * even when nothing else triggers them.
 */
module.exports = class SyncScheduler {
  constructor({ runOnce, logger, intervalMs = 0 }) {
    this.runOnce = runOnce;
    this.logger = logger;
    this.intervalMs = intervalMs;

    this.running = false;
    this.pendingSource = null;
    this.stopped = false;
    this.currentLoop = null;
    this.timer = null;
    this.nextIntervalSyncAt = null;

    this.counts = { started: 0, queued: 0, coalesced: 0 };
    this.lastRun = null;
  }

  /**
   * Starts the scheduler: runs an initial sync if `syncOnStart`, otherwise
   * starts the interval timer (if configured).
   */
  start({ syncOnStart = true } = {}) {
    if (syncOnStart) {
      this.trigger("startup");
    } else {
      this._scheduleIntervalSync();
    }
  }

  /**
   * Requests a sync. Returns "started", "queued", "coalesced", or "stopped"
   * if the scheduler is shutting down.
   */
  trigger(source) {
    if (this.stopped) {
      return "stopped";
    }
    if (!this.running) {
      this.counts.started++;
      this.running = true;
      this.currentLoop = this._runLoop(source);
      return "started";
    }
    if (this.pendingSource === null) {
      this.counts.queued++;
      this.pendingSource = source;
      return "queued";
    }
    this.counts.coalesced++;
    return "coalesced";
  }

  /**
   * Stops accepting triggers, drops any queued sync, cancels the interval
   * timer, and waits for a running sync to finish.
   */
  async stop() {
    this.stopped = true;
    this.pendingSource = null;
    this._clearTimer();
    await this.currentLoop;
  }

  status() {
    return {
      state: this.stopped ? "stopped" : this.running ? "running" : "idle",
      pending: this.pendingSource !== null,
      intervalMinutes: this.intervalMs ? this.intervalMs / 60000 : null,
      nextIntervalSyncAt: this.nextIntervalSyncAt,
      counts: { ...this.counts },
      lastRun: this.lastRun && { ...this.lastRun },
    };
  }

  async _runLoop(source) {
    this._clearTimer();
    let next = source;
    while (next !== null) {
      await this._runOne(next);
      next = this.pendingSource;
      this.pendingSource = null;
    }
    this.running = false;
    this.currentLoop = null;
    this._scheduleIntervalSync();
  }

  async _runOne(source) {
    const startedAt = new Date();
    this.logger.info(`Sync starting (trigger: ${source})`);
    const run = { source, startedAt: startedAt.toISOString() };
    try {
      run.sources = (await this.runOnce()) || null;
      run.ok = true;
      run.error = null;
    } catch (err) {
      run.sources = err.results || null;
      run.ok = false;
      run.error = err.message;
      this.logger.error(`Sync failed (trigger: ${source}):`, err);
    }
    const finishedAt = new Date();
    run.finishedAt = finishedAt.toISOString();
    run.durationMs = finishedAt - startedAt;
    this.lastRun = run;
    this.logger.info(
      `Sync ${run.ok ? "finished" : "failed"} in ${run.durationMs}ms (trigger: ${source})`,
    );
  }

  _scheduleIntervalSync() {
    if (!this.intervalMs || this.stopped) {
      return;
    }
    this._clearTimer();
    this.nextIntervalSyncAt = new Date(
      Date.now() + this.intervalMs,
    ).toISOString();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextIntervalSyncAt = null;
      this.trigger("interval");
    }, this.intervalMs);
    // don't keep the process alive just for the timer (e.g. during shutdown)
    this.timer.unref?.();
  }

  _clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextIntervalSyncAt = null;
  }
};
