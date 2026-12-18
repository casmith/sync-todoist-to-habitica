"use strict";

const expect = require("chai").expect;
const LoggerStub = require("./support/loggerStub");
const sinon = require("sinon");
const { v4: uuidv4 } = require("uuid");
const moment = require("moment");
const makeTestConfig = require("./support/config");

class FakeHabitica {
  constructor() {
    this.tasks = [];
    this.dailies = [
      {
        _id: uuidv4(),
        text: "Todoist: Daily Goal",
        checklist: [],
      },
    ];
  }
  async listTasks() {
    return [].concat(this.tasks).concat(this.dailies);
  }
  listDailies() {
    return Promise.resolve(this.dailies);
  }

  async createChecklistItem(taskId, content) {
    const task = this.getTask(taskId);
    if (task) task.checklist.push(content);
  }

  createTask(task) {
    if (!task) throw new Error("empty task");
    const newTask = {
      _id: uuidv4(),
      alias: task.alias,
      checklist: [],
      text: task.text,
    };
    this.tasks.push(newTask);
    return Promise.resolve();
  }

  scoreTask(id) {
    return this.listTasks().then((tasks) => {
      const task = this.getTask(id);
      if (task) task.checked = true;
    });
  }

  async deleteTask(id) {
    const idx = this.tasks.findIndex(
      (t) => t._id === id || t.id === id || t.alias === id,
    );
    this.tasks.splice(idx, idx >= 0 ? 1 : 0);
  }

  getTask(id) {
    return []
      .concat(this.tasks)
      .concat(this.dailies)
      .find((t) => t._id === id || t.alias === id);
  }

  async updateTask(task) {
    await this.deleteTask(task.id);
    await this.createTask(task);
  }

  async updateTaskAlias(taskId, newAlias) {
    const task = this.tasks.find((t) => t._id === taskId);
    if (task) task.alias = newAlias;
  }
}

function syncDataFor(goal, completed, items) {
  return {
    items: items,
    user: { daily_goal: goal },
    stats: {
      days_items: [
        {
          total_completed: completed,
        },
      ],
    },
  };
}

// Sync data whose stats cover the current Monday–Sunday week: each entry is
// [day offset from Monday, total_completed]. The daily goal is set high so
// the daily-goal check never fires in these tests.
function syncDataForWeek(days) {
  const weekStart = moment().startOf("isoWeek");
  return {
    items: [],
    user: { daily_goal: 100 },
    stats: {
      days_items: days.map(([dayOffset, completed]) => ({
        date: weekStart.clone().add(dayOffset, "days").format("YYYY-MM-DD"),
        total_completed: completed,
      })),
    },
  };
}

describe("sync", function () {
  beforeEach(function () {
    const Todoist = require("../todoist");
    this.logger = new LoggerStub();
    this.habitica = new FakeHabitica();
    const Sync = require("../sync");
    const config = makeTestConfig();
    const todoist = new Todoist(null, this.logger);
    this.todoist = {
      listProjects() {},
      listTasks() {},
      sync() {},
    };
    this.sync = new Sync(this.todoist, this.habitica, this.logger, config);
    this.todoist.isTaskRecurring = todoist.isTaskRecurring;
    sinon.stub(this.todoist, "listProjects").returns(Promise.resolve());
  });

  it("syncs a new task to habitica", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 0, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

    const originalTasks = await this.habitica.listTasks();
    await this.sync.sync({});
    const newTasks = await this.habitica.listTasks();
    expect(newTasks).to.have.lengthOf(originalTasks.length + 1);
  });

  it("scores a task when it is completed", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 0, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

    const originalTasks = await this.habitica.listTasks();
    await this.sync.sync({});

    tasks.items[0].checked = true;
    await this.sync.sync({});

    const newTasks = await this.habitica.listTasks();
    const completedTasks = newTasks.filter((t) => t.checked);
    expect(completedTasks).to.have.lengthOf(1);
  });
  it("scores the daily task in habitica when the todooist daily goal is reached", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 6, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

    const originalTasks = await this.habitica.listTasks();
    await this.sync.sync({});
    const newTasks = await this.habitica.listTasks();
    const task = newTasks.find((t) => t.text == "Todoist: Daily Goal");
    expect(task.checked).to.equal(true);
  });

  describe("weekly goal", function () {
    const weekId = () => moment().startOf("isoWeek").format("YYYY-MM-DD");

    beforeEach(function () {
      this.habitica.dailies.push({
        _id: uuidv4(),
        text: "Todoist: Weekly Goal",
        checklist: [],
      });
      this.weeklyTask = () =>
        this.habitica.dailies.find((t) => t.text === "Todoist: Weekly Goal");
    });

    function stubSync(days) {
      sinon
        .stub(this.todoist, "sync")
        .returns(Promise.resolve(syncDataForWeek(days)));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve([]));
    }

    it("scores the weekly task when the week's completions reach the goal", async function () {
      this.sync.config.weeklyGoal = 5;
      stubSync.call(this, [
        [0, 2],
        [2, 3],
      ]);

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.equal(true);
      expect(lastRun.lastWeeklyGoal).to.equal(weekId());
    });

    it("doesn't score below the goal", async function () {
      this.sync.config.weeklyGoal = 5;
      stubSync.call(this, [
        [0, 2],
        [2, 2],
      ]);

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.be.undefined;
      expect(lastRun.lastWeeklyGoal).to.be.undefined;
    });

    it("doesn't count completions from other weeks", async function () {
      this.sync.config.weeklyGoal = 5;
      // Offset -1 is last Sunday, offset 7 is next Monday.
      stubSync.call(this, [
        [-1, 10],
        [0, 2],
        [7, 10],
      ]);

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.be.undefined;
      expect(lastRun.lastWeeklyGoal).to.be.undefined;
    });

    it("doesn't score twice in the same week", async function () {
      this.sync.config.weeklyGoal = 1;
      stubSync.call(this, [[0, 3]]);

      const lastRun = { lastWeeklyGoal: weekId() };
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.be.undefined;
    });

    it("scores again in a later week", async function () {
      this.sync.config.weeklyGoal = 1;
      stubSync.call(this, [[0, 3]]);

      const lastRun = {
        lastWeeklyGoal: moment()
          .startOf("isoWeek")
          .subtract(7, "days")
          .format("YYYY-MM-DD"),
      };
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.equal(true);
      expect(lastRun.lastWeeklyGoal).to.equal(weekId());
    });

    it("does nothing when no goal is configured", async function () {
      stubSync.call(this, [[0, 10]]);

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.be.undefined;
      expect(lastRun.lastWeeklyGoal).to.be.undefined;
    });

    it("honours a custom task name", async function () {
      this.sync.config.weeklyGoal = 1;
      this.sync.config.weeklyGoalTaskName = "Goal!";
      this.habitica.dailies.push({
        _id: uuidv4(),
        text: "Goal!",
        checklist: [],
      });
      stubSync.call(this, [[0, 3]]);

      await this.sync.sync({});
      const goalTask = this.habitica.dailies.find((t) => t.text === "Goal!");
      expect(goalTask.checked).to.equal(true);
      expect(this.weeklyTask().checked).to.be.undefined;
    });

    it("scores a habit when no daily has the name", async function () {
      this.sync.config.weeklyGoal = 1;
      this.habitica.dailies.length = 0;
      this.habitica.tasks.push({
        _id: uuidv4(),
        text: "Todoist: Weekly Goal",
        checklist: [],
      });
      stubSync.call(this, [[0, 3]]);

      await this.sync.sync({});
      const habit = this.habitica.tasks.find(
        (t) => t.text === "Todoist: Weekly Goal",
      );
      expect(habit.checked).to.equal(true);
    });

    it("logs an error and leaves the week unrecorded when scoring fails", async function () {
      this.sync.config.weeklyGoal = 1;
      sinon
        .stub(this.habitica, "scoreTask")
        .rejects(new Error("habitica down"));
      stubSync.call(this, [[0, 3]]);

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(lastRun.lastWeeklyGoal).to.be.undefined;
      expect(this.logger.errors.some((m) => m.includes("weekly goal"))).to.be
        .true;
    });

    it("skips the check when the sync response has no stats", async function () {
      this.sync.config.weeklyGoal = 1;
      const tasks = syncDataForWeek([]);
      delete tasks.stats;
      sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve([]));

      const lastRun = {};
      await this.sync.sync(lastRun);
      expect(this.weeklyTask().checked).to.be.undefined;
      expect(lastRun.lastWeeklyGoal).to.be.undefined;
    });
  });

  it("deletes a task from habitica when it is deleted from todoist", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 6, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

    const originalTasks = await this.habitica.listTasks();

    // sync to create the task in habitica
    await this.sync.sync({});

    // mark it as deleted
    tasks.items[0].is_deleted = true;

    // sync again
    await this.sync.sync({});

    const newTasks = await this.habitica.listTasks();
    expect(newTasks.length).to.equal(originalTasks.length);
  });

  it("adds a todoist subtask as a checklist item in habitica", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 0, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));
    // initial sync, create the parent task
    await this.sync.sync({});

    // add a subtask as a child task
    tasks.items = [
      { id: uuidv4(), parent_id: tasks.items[0].id, content: "My subtask" },
    ];

    await this.sync.sync({});

    // verify
    const newTasks = await this.habitica.listTasks();
    expect(newTasks[0].checklist.length).to.equal(1);
  });

  it("convert an existing task to a subtask", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 0, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

    // initial sync, create the parent task
    await this.sync.sync({});
    await this.habitica.listTasks();

    const parentId = tasks.items[0].id;

    // add a second task with no parent and sync
    tasks.items = [{ id: uuidv4(), content: "My subtask" }];
    await this.sync.sync({});

    await this.habitica.listTasks();

    // now add the parent_id to the task and sync again
    tasks.items[0].parent_id = parentId;

    await this.sync.sync({});

    // verify
    const newTasks = await this.habitica.listTasks();
    expect(newTasks[0].checklist.length).to.equal(1);
    expect(newTasks.length).to.equal(2);
  });

  it("rename an existing task", async function () {
    const items = [{ id: uuidv4(), checked: false, content: "My task" }];
    const tasks = syncDataFor(6, 0, items);
    sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
    sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));
    // initial sync, create the parent task
    await this.sync.sync({});
    const tasksBeforeRename = await this.habitica.listTasks();

    tasks.items[0].content = "My renamed task";
    await this.sync.sync({});

    // verify
    const newTasks = await this.habitica.listTasks();
    expect(newTasks.find((t) => t.text === "My renamed task")).to.exist;
  });
  describe("filterIgnoredProjects", function () {
    it("filters out items belonging to ignored projects", function () {
      const config = {
        projects: [
          { name: "Work", id: 1 },
          { name: "Personal", id: 2 },
          { name: "Shopping", id: 3 },
        ],
        ignoreProjects: ["Personal"],
      };
      const filter = this.sync.filterIgnoredProjects(config);
      expect(filter({ project_id: 1 })).to.be.true;
      expect(filter({ project_id: 2 })).to.be.false;
      expect(filter({ project_id: 3 })).to.be.true;
    });

    it("filters out multiple ignored projects", function () {
      const config = {
        projects: [
          { name: "Work", id: 1 },
          { name: "Personal", id: 2 },
          { name: "Shopping", id: 3 },
        ],
        ignoreProjects: ["Personal", "Shopping"],
      };
      const filter = this.sync.filterIgnoredProjects(config);
      expect(filter({ project_id: 1 })).to.be.true;
      expect(filter({ project_id: 2 })).to.be.false;
      expect(filter({ project_id: 3 })).to.be.false;
    });

    it("allows all items when no projects are ignored", function () {
      const config = {
        projects: [
          { name: "Work", id: 1 },
          { name: "Personal", id: 2 },
        ],
        ignoreProjects: [],
      };
      const filter = this.sync.filterIgnoredProjects(config);
      expect(filter({ project_id: 1 })).to.be.true;
      expect(filter({ project_id: 2 })).to.be.true;
    });

    it("handles missing projects array gracefully", function () {
      const config = {
        projects: undefined,
        ignoreProjects: [],
      };
      const filter = this.sync.filterIgnoredProjects(config);
      expect(filter({ project_id: 1 })).to.be.true;
    });
  });

  describe("updateDailies", function () {
    it("scores a recurring task with a future due date when a matching daily exists", async function () {
      const futureDate = moment().add(1, "day").format("YYYY-MM-DD");
      const items = [
        {
          id: uuidv4(),
          checked: false,
          content: "Todoist: Daily Goal",
          due: { date: futureDate, is_recurring: true },
          project_id: 1,
        },
      ];
      const tasks = syncDataFor(6, 0, items);
      sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

      await this.sync.sync({});

      const dailies = await this.habitica.listDailies();
      const daily = dailies.find((t) => t.text === "Todoist: Daily Goal");
      expect(daily.checked).to.equal(true);
    });

    it("handles recurring tasks with no due object via optional chaining", async function () {
      const items = [
        {
          id: uuidv4(),
          checked: false,
          content: "Recurring no due",
          due: null,
          project_id: 1,
        },
      ];
      // Mark as recurring by giving it due.is_recurring - but due is null here,
      // so we need to ensure isTaskRecurring matches. We'll set due after to test the path.
      const tasks = syncDataFor(6, 0, items);
      sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

      // This should not throw even though item.due is null
      await this.sync.sync({});

      // Task should still be created (it's not recurring without due, so it goes through updateTasks)
      const habiticaTasks = await this.habitica.listTasks();
      expect(habiticaTasks.length).to.be.greaterThan(0);
    });
  });

  describe("migrateLegacyAliases", function () {
    it("rewrites a legacy numeric alias when content uniquely matches one todoist task", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "9680612783",
        text: "add codeowners",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { 9680612783: "h1" },
        todoistLookup: {
          "6f92FmPq24QVvmQf": {
            id: "6f92FmPq24QVvmQf",
            content: "add codeowners",
          },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("6f92FmPq24QVvmQf");
      expect(config.aliases["6f92FmPq24QVvmQf"]).to.equal("h1");
      expect(config.aliases["9680612783"]).to.be.undefined;
    });

    it("skips when multiple habitica tasks share the same content", async function () {
      this.habitica.tasks.push(
        { _id: "h1", alias: "1111111111", text: "dup", checklist: [] },
        { _id: "h2", alias: "2222222222", text: "dup", checklist: [] },
      );
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { 1111111111: "h1", 2222222222: "h2" },
        todoistLookup: {
          AbCdEfGhIjKlMnOp: { id: "AbCdEfGhIjKlMnOp", content: "dup" },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("1111111111");
      expect(this.habitica.getTask("h2").alias).to.equal("2222222222");
    });

    it("skips when multiple todoist tasks share the same content", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "1111111111",
        text: "dup",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { 1111111111: "h1" },
        todoistLookup: {
          A: { id: "A", content: "dup" },
          B: { id: "B", content: "dup" },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("1111111111");
    });

    it("does not migrate non-legacy (base32) aliases", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "AbCdEfGhIjKlMnOp",
        text: "thing",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { AbCdEfGhIjKlMnOp: "h1" },
        todoistLookup: {
          AbCdEfGhIjKlMnOp: { id: "AbCdEfGhIjKlMnOp", content: "thing" },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("AbCdEfGhIjKlMnOp");
    });

    it("skips a candidate todoist task that is already aliased by another habitica task", async function () {
      this.habitica.tasks.push(
        { _id: "h1", alias: "1111111111", text: "thing", checklist: [] },
        { _id: "h2", alias: "AbCdEfGhIjKlMnOp", text: "other", checklist: [] },
      );
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { 1111111111: "h1", AbCdEfGhIjKlMnOp: "h2" },
        todoistLookup: {
          AbCdEfGhIjKlMnOp: { id: "AbCdEfGhIjKlMnOp", content: "thing" },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("1111111111");
    });

    it("ignores deleted todoist tasks as match candidates", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "1111111111",
        text: "thing",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        aliases: { 1111111111: "h1" },
        todoistLookup: {
          AbCdEfGhIjKlMnOp: {
            id: "AbCdEfGhIjKlMnOp",
            content: "thing",
            is_deleted: true,
          },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.getTask("h1").alias).to.equal("1111111111");
    });
  });

  describe("handleOrphanedTasks", function () {
    function makeConfig(habiticaTasks, todoistLookup, action) {
      return {
        habiticaTasks,
        todoistLookup,
        habiticaOrphanAction: action,
      };
    }

    it("logs a warning for orphaned tasks", async function () {
      const config = makeConfig(
        [{ _id: "h1", alias: "MissingTodoistId", text: "Orphan" }],
        {},
      );
      await this.sync.handleOrphanedTasks(config);
      expect(
        this.logger.warns.some((m) => m.includes("Orphaned habitica task")),
      ).to.be.true;
    });

    it("skips habitica tasks without an alias", async function () {
      const config = makeConfig([{ _id: "h1", text: "Manual task" }], {});
      await this.sync.handleOrphanedTasks(config);
      expect(
        this.logger.warns.some((m) => m.includes("Orphaned habitica task")),
      ).to.be.false;
    });

    it("does not flag habitica tasks whose alias matches a todoist task", async function () {
      const config = makeConfig(
        [{ _id: "h1", alias: "6f92FmPq24QVvmQf", text: "Existing" }],
        { "6f92FmPq24QVvmQf": { id: "6f92FmPq24QVvmQf" } },
      );
      await this.sync.handleOrphanedTasks(config);
      expect(
        this.logger.warns.some((m) => m.includes("Orphaned habitica task")),
      ).to.be.false;
    });

    it("scores orphaned tasks when action is 'score'", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "missing",
        text: "Orphan",
        checklist: [],
      });
      const config = makeConfig(this.habitica.tasks.slice(), {}, "score");
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h1").checked).to.equal(true);
    });

    it("deletes orphaned tasks when action is 'delete'", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "missing",
        text: "Orphan",
        checklist: [],
      });
      const config = makeConfig(this.habitica.tasks.slice(), {}, "delete");
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h1")).to.be.undefined;
    });

    it("does not score or delete when action is 'log'", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "missing",
        text: "Orphan",
        checklist: [],
      });
      const config = makeConfig(this.habitica.tasks.slice(), {}, "log");
      await this.sync.handleOrphanedTasks(config);
      const task = this.habitica.getTask("h1");
      expect(task).to.exist;
      expect(task.checked).to.be.undefined;
    });

    it("flags a legacy-aliased task whose content does not match any active todoist task", async function () {
      const config = makeConfig(
        [{ _id: "h1", alias: "9680612783", text: "old task" }],
        {
          AbCdEfGhIjKlMnOp: {
            id: "AbCdEfGhIjKlMnOp",
            content: "something different",
          },
        },
      );
      await this.sync.handleOrphanedTasks(config);
      const matched = this.logger.warns.find((m) =>
        m.includes("legacy alias couldn't be migrated"),
      );
      expect(matched).to.exist;
      expect(matched).to.include("candidate for deletion");
    });

    it("does not flag a legacy-aliased task whose content matches an active todoist task", async function () {
      const config = makeConfig(
        [{ _id: "h1", alias: "9680612783", text: "shared name" }],
        {
          A: { id: "A", content: "shared name" },
          B: { id: "B", content: "shared name" },
        },
      );
      await this.sync.handleOrphanedTasks(config);
      expect(
        this.logger.warns.some((m) => m.includes("Orphaned habitica task")),
      ).to.be.false;
    });

    it("ignores deleted todoist tasks when content-matching legacy aliases", async function () {
      const config = makeConfig(
        [{ _id: "h1", alias: "9680612783", text: "thing" }],
        {
          AbCdEfGhIjKlMnOp: {
            id: "AbCdEfGhIjKlMnOp",
            content: "thing",
            is_deleted: true,
          },
        },
      );
      await this.sync.handleOrphanedTasks(config);
      const matched = this.logger.warns.find((m) =>
        m.includes("legacy alias couldn't be migrated"),
      );
      expect(matched).to.exist;
    });

    it("scores a legacy-unmigrated orphan when habiticaLegacyOrphanAction is 'score'", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "9680612783",
        text: "old task",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "log",
        habiticaLegacyOrphanAction: "score",
      };
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h1").checked).to.equal(true);
    });

    it("deletes a legacy-unmigrated orphan when habiticaLegacyOrphanAction is 'delete'", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "9680612783",
        text: "old task",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "log",
        habiticaLegacyOrphanAction: "delete",
      };
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h1")).to.be.undefined;
    });

    it("legacy orphans inherit habiticaOrphanAction when no legacy override is set", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "9680612783",
        text: "old task",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "score",
      };
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h1").checked).to.equal(true);
    });

    it("legacy override does not affect base32 orphans", async function () {
      this.habitica.tasks.push({
        _id: "h1",
        alias: "AbCdEfGhIjKlMnOp",
        text: "active task",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "log",
        habiticaLegacyOrphanAction: "delete",
      };
      await this.sync.handleOrphanedTasks(config);
      const task = this.habitica.getTask("h1");
      expect(task).to.exist;
      expect(task.checked).to.be.undefined;
    });
  });

  describe("alias ownership", function () {
    const openTodoTask = () => ({
      _id: "h-ot",
      alias: "ot-0193a3c2-7b1e-7c4d-9f2a-5e6b7c8d9e0f",
      text: "From OpenTodo",
      checklist: [{ id: "c1", text: "[6f92FmPq24QVvmQf] subtask" }],
    });
    const handSetAliasTask = () => ({
      _id: "h-hand",
      alias: "morning-run",
      text: "Set up by hand",
      checklist: [],
    });

    it("never treats tasks from other sources as orphans, even with action 'delete'", async function () {
      this.habitica.tasks.push(openTodoTask(), handSetAliasTask());
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "delete",
        habiticaLegacyOrphanAction: "delete",
      };
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h-ot")).to.exist;
      expect(this.habitica.getTask("h-hand")).to.exist;
      expect(
        this.logger.warns.some((m) => m.includes("Orphaned habitica task")),
      ).to.be.false;
    });

    it("still deletes its own orphans alongside tasks from other sources", async function () {
      this.habitica.tasks.push(openTodoTask(), {
        _id: "h-todoist",
        alias: "6f92FmPq24QVvmQf",
        text: "Gone from Todoist",
        checklist: [],
      });
      const config = {
        habiticaTasks: this.habitica.tasks.slice(),
        todoistLookup: {},
        habiticaOrphanAction: "delete",
      };
      await this.sync.handleOrphanedTasks(config);
      expect(this.habitica.getTask("h-todoist")).to.be.undefined;
      expect(this.habitica.getTask("h-ot")).to.exist;
    });

    it("does not migrate tasks from other sources as legacy aliases", async function () {
      const task = { _id: "h-num", alias: "ot-12345", text: "same title" };
      this.habitica.updateTaskAlias = sinon.stub().resolves();
      const config = {
        habiticaTasks: [task],
        aliases: { "ot-12345": "h-num" },
        todoistLookup: {
          NewTodoistId0001: { id: "NewTodoistId0001", content: "same title" },
        },
      };
      await this.sync.migrateLegacyAliases(config);
      expect(this.habitica.updateTaskAlias.called).to.be.false;
      expect(task.alias).to.equal("ot-12345");
    });

    it("does not delete checklist items of tasks from other sources when a todoist subtask is deleted", async function () {
      this.habitica.tasks.push(openTodoTask());
      this.habitica.deleteChecklistItem = sinon.stub().resolves();
      this.habitica.deleteTask = sinon.stub().resolves();
      const items = [
        { id: "6f92FmPq24QVvmQf", content: "subtask", is_deleted: true },
      ];
      sinon
        .stub(this.todoist, "sync")
        .returns(Promise.resolve(syncDataFor(6, 0, items)));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve([]));

      await this.sync.sync({});

      expect(this.habitica.deleteChecklistItem.called).to.be.false;
      expect(this.habitica.getTask("h-ot").checklist).to.have.length(1);
    });
  });

  describe("aliases via reduce", function () {
    it("builds aliases map from habitica tasks", async function () {
      // Pre-populate habitica with a known task
      this.habitica.tasks.push({
        _id: "hab-123",
        alias: "todo-456",
        text: "Existing task",
        checklist: [],
      });

      const items = [
        { id: "todo-456", checked: false, content: "Existing task" },
      ];
      const tasks = syncDataFor(6, 0, items);
      sinon.stub(this.todoist, "sync").returns(Promise.resolve(tasks));
      sinon.stub(this.todoist, "listTasks").returns(Promise.resolve(items));

      await this.sync.sync({});

      // The task should have been updated (not created new) since alias matched
      const habiticaTasks = await this.habitica.listTasks();
      const matching = habiticaTasks.filter((t) => t.text === "Existing task");
      expect(matching.length).to.be.greaterThan(0);
    });
  });

  // Pending tests:

  // scoring of checklist items
  // unscoring of checklist items
  // unscoring of a task
  // scoring daily/recurring tasks
  // skipping projects
});
