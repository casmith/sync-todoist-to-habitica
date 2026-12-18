"use strict";

const expect = require("chai").expect;
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const OpenTodoSync = require("../opentodoSync");

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const HOUR = 60 * 60 * 1000;

// In-memory Habitica that behaves like the real API where it matters here:
// aliases are unique across all tasks (completed todos keep theirs), and
// listing todos returns only incomplete ones.
class FakeHabitica {
  constructor() {
    this.todos = [];
    this.dailies = [];
    this.habits = [];
    this.nextId = 1;
  }
  _find(idOrAlias) {
    return [...this.todos, ...this.dailies, ...this.habits].find(
      (t) => t._id === idOrAlias || t.alias === idOrAlias,
    );
  }
  addTodo(fields) {
    const todo = { _id: `h${this.nextId++}`, completed: false, ...fields };
    this.todos.push(todo);
    return todo;
  }
  async listTasks(type = "todos") {
    if (type === "habits") return this.habits;
    return this.todos.filter((t) => !t.completed);
  }
  async listDailies() {
    return this.dailies;
  }
  async createTask(task) {
    if (task.alias && this._find(task.alias)) {
      throw new Error("alias already used");
    }
    return { data: this.addTodo(task) };
  }
  async getTask(idOrAlias) {
    const task = this._find(idOrAlias);
    if (!task) throw Object.assign(new Error("not found"), { statusCode: 404 });
    return { data: task };
  }
  async updateTask(task) {
    const existing = this._find(task.alias);
    if (!existing) throw new Error(`no task ${task.alias}`);
    Object.assign(existing, task);
  }
  async updateTaskAlias(id, alias) {
    this._find(id).alias = alias;
  }
  async deleteTask(id) {
    this.todos = this.todos.filter((t) => t._id !== id && t.alias !== id);
  }
  async scoreTask(idOrAlias, direction = "up") {
    const task = this._find(idOrAlias);
    if (!task) throw new Error(`no task ${idOrAlias}`);
    task.scores = [...(task.scores || []), direction];
    if (task.type !== "daily") task.completed = direction === "up";
  }
}

class FakeOpenTodo {
  constructor() {
    this.tasks = [];
    this.projects = [];
    this.completionQueries = [];
    // The day NOW falls on, in UTC.
    this.day = {
      today: new Date(NOW).toISOString().slice(0, 10),
      timezone: "UTC",
    };
  }
  async listTasks({ completedAfter } = {}) {
    if (completedAfter === undefined) return this.tasks;
    this.completionQueries.push(completedAfter);
    return this.tasks.filter(
      (t) => t.completed_at && t.completed_at >= completedAfter,
    );
  }
  async listProjects() {
    return this.projects;
  }
  async getTask(id) {
    return this.tasks.find((t) => t.id === id) || null;
  }
  async getHabits() {
    return { habits: [], ...this.day };
  }
}

const task = (id, fields = {}) => ({
  id,
  title: `Task ${id}`,
  priority: 4,
  due: null,
  project_id: null,
  parent_id: null,
  recurrence: null,
  completed_at: null,
  deleted_at: null,
  origin: null,
  ...fields,
});

describe("OpenTodoSync", function () {
  beforeEach(function () {
    this.habitica = new FakeHabitica();
    this.openTodo = new FakeOpenTodo();
    this.logger = new LoggerStub();
    this.now = NOW;
    this.makeSync = (options = {}) =>
      new OpenTodoSync(this.openTodo, this.habitica, this.logger, {
        now: () => this.now,
        ...options,
      });
    this.run = (state, options) => this.makeSync(options).sync(state);
    this.todo = (alias) => this.habitica.todos.find((t) => t.alias === alias);
  });

  describe("open tasks", function () {
    it("creates a Habitica todo for each open task", async function () {
      this.openTodo.tasks.push(
        task("a", {
          title: "  Write report ",
          priority: 1,
          due: { date: "2026-12-12" },
        }),
        task("b"),
      );
      const { summary } = await this.run();
      expect(this.todo("ot-a")).to.include({
        type: "todo",
        text: "Write report",
        priority: 2,
        date: "2026-12-12",
      });
      expect(this.todo("ot-b")).to.include({ text: "Task b", priority: 0.1 });
      expect(this.todo("ot-b")).to.not.have.property("date");
      expect(summary.created).to.equal(2);
    });

    it("maps every priority", async function () {
      [1, 2, 3, 4].forEach((p) =>
        this.openTodo.tasks.push(task(`p${p}`, { priority: p })),
      );
      await this.run();
      expect(
        [1, 2, 3, 4].map((p) => this.todo(`ot-p${p}`).priority),
      ).to.deep.equal([2, 1.5, 1, 0.1]);
    });

    it("skips tasks that aren't plain todos", async function () {
      this.openTodo.projects.push(
        { id: "gone", name: "Old", deleted_at: NOW - HOUR },
        { id: "someday", name: "Someday", deleted_at: null },
      );
      this.openTodo.tasks.push(
        task("sample", { sample: true }),
        task("habit", { habit: true }),
        task("subtask", { parent_id: "x" }),
        task("recurring", { recurrence: "every day" }),
        task("occurrence", { series_id: "recurring" }),
        task("completed", { completed_at: NOW - HOUR }),
        task("deleted", { deleted_at: NOW - HOUR }),
        task("in-deleted-project", { project_id: "gone" }),
        task("ignored", { project_id: "someday" }),
      );
      await this.run({}, { ignoreProjects: ["Someday"] });
      expect(this.habitica.todos).to.be.empty;
    });

    it("warns about ignored projects that don't exist", async function () {
      await this.run({}, { ignoreProjects: ["Nope"] });
      expect(this.logger.warns.some((m) => m.includes("Nope"))).to.be.true;
    });

    it("skips tasks in projects ignored by ID", async function () {
      this.openTodo.projects.push(
        { id: 7, name: "Shopping", deleted_at: null },
        { id: 8, name: "Chores", deleted_at: null },
      );
      this.openTodo.tasks.push(
        task("milk", { project_id: 7 }),
        task("dishes", { project_id: 8 }),
      );
      await this.run({}, { ignoreProjectIds: ["7"] });
      expect(this.habitica.todos.map((t) => t.alias)).to.deep.equal([
        "ot-dishes",
      ]);
      expect(this.logger.warns).to.be.empty;
    });

    it("warns about ignored project IDs that don't exist", async function () {
      await this.run({}, { ignoreProjectIds: ["404"] });
      expect(this.logger.warns.some((m) => m.includes("404"))).to.be.true;
    });

    it("updates a todo when the task changes", async function () {
      this.habitica.addTodo({
        alias: "ot-a",
        text: "Old title",
        priority: 0.1,
        date: "2026-12-10T00:00:00.000Z",
      });
      this.openTodo.tasks.push(
        task("a", {
          title: "New title",
          priority: 1,
          due: { date: "2026-12-11" },
        }),
      );
      const { summary } = await this.run();
      expect(this.todo("ot-a")).to.include({
        text: "New title",
        priority: 2,
        date: "2026-12-11",
      });
      expect(summary.updated).to.equal(1);
    });

    it("clears the due date when it was removed", async function () {
      this.habitica.addTodo({
        alias: "ot-a",
        text: "Task a",
        priority: 0.1,
        date: "2026-12-10T00:00:00.000Z",
      });
      this.openTodo.tasks.push(task("a"));
      await this.run();
      expect(this.todo("ot-a").date).to.be.null;
    });

    it("leaves an unchanged todo alone", async function () {
      this.habitica.addTodo({
        alias: "ot-a",
        text: "Task a",
        priority: 0.1,
        date: "2026-12-10T00:00:00.000Z",
      });
      this.openTodo.tasks.push(task("a", { due: { date: "2026-12-10" } }));
      sinon.spy(this.habitica, "updateTask");
      const { summary } = await this.run();
      expect(this.habitica.updateTask.called).to.be.false;
      expect(summary.updated).to.equal(0);
    });

    it("leaves an unchanged todo without a due date alone", async function () {
      this.habitica.addTodo({
        alias: "ot-a",
        text: "Task a",
        priority: 0.1,
        date: null,
      });
      this.openTodo.tasks.push(task("a"));
      sinon.spy(this.habitica, "updateTask");
      const { summary } = await this.run();
      expect(this.habitica.updateTask.called).to.be.false;
      expect(summary.updated).to.equal(0);
    });

    it("reopens a completed todo when its task was reopened", async function () {
      this.habitica.addTodo({
        alias: "ot-a",
        text: "Task a",
        priority: 0.1,
        completed: true,
      });
      this.openTodo.tasks.push(task("a"));
      const { summary } = await this.run();
      expect(this.todo("ot-a").completed).to.be.false;
      expect(this.todo("ot-a").scores).to.deep.equal(["down"]);
      expect(this.habitica.todos).to.have.length(1);
      expect(summary.reopened).to.equal(1);
    });

    it("keeps going when one change fails", async function () {
      this.openTodo.tasks.push(task("a"), task("b"));
      const createTask = this.habitica.createTask.bind(this.habitica);
      sinon.stub(this.habitica, "createTask").callsFake(async (t) => {
        if (t.alias === "ot-a") throw new Error("boom");
        return createTask(t);
      });
      const { summary } = await this.run();
      expect(this.todo("ot-b")).to.exist;
      expect(summary).to.include({ created: 1, failed: 1 });
      expect(this.logger.errors.some((m) => m.includes("Task a"))).to.be.true;
    });
  });

  describe("tasks that are no longer open", function () {
    beforeEach(function () {
      this.habitica.addTodo({ alias: "ot-a", text: "Task a", priority: 0.1 });
    });

    it("scores the todo when the task is completed", async function () {
      this.openTodo.tasks.push(task("a", { completed_at: NOW - HOUR }));
      const { summary, state } = await this.run();
      expect(this.todo("ot-a").scores).to.deep.equal(["up"]);
      expect(summary.scored).to.equal(1);
      expect(state.scoredCompletions).to.deep.equal([`a:${NOW - HOUR}`]);
    });

    it("deletes the todo when the task is deleted", async function () {
      this.openTodo.tasks.push(task("a", { deleted_at: NOW - HOUR }));
      const { summary } = await this.run();
      expect(this.todo("ot-a")).to.be.undefined;
      expect(summary.deleted).to.equal(1);
    });

    it("deletes the todo when the task's project is deleted", async function () {
      this.openTodo.projects.push({ id: "p", name: "P", deleted_at: NOW });
      this.openTodo.tasks.push(task("a", { project_id: "p" }));
      await this.run();
      expect(this.todo("ot-a")).to.be.undefined;
    });

    it("looks up tasks missing from the list, and deletes purged ones", async function () {
      sinon.spy(this.openTodo, "getTask");
      await this.run();
      expect(this.openTodo.getTask.calledOnceWith("a")).to.be.true;
      expect(this.todo("ot-a")).to.be.undefined;
    });

    for (const [kind, fields] of [
      ["a habit", { habit: true, recurrence: "every day" }],
      ["recurring", { recurrence: "every day" }],
      ["a subtask", { parent_id: "b" }],
    ]) {
      it(`deletes the todo, without scoring it, when the task becomes ${kind}`, async function () {
        this.openTodo.tasks.push(task("a", fields));
        sinon.spy(this.habitica, "scoreTask");
        const { summary } = await this.run();
        expect(this.todo("ot-a")).to.be.undefined;
        expect(this.habitica.scoreTask.called).to.be.false;
        expect(summary.deleted).to.equal(1);
      });
    }

    it("deletes the todo, without scoring it, when its project becomes ignored", async function () {
      this.openTodo.projects.push({ id: "shop", name: "Shopping" });
      this.habitica.addTodo({ alias: "ot-b", text: "Task b", priority: 0.1 });
      this.openTodo.tasks.push(
        task("a", { project_id: "shop" }),
        task("b", { project_id: "shop", completed_at: NOW - HOUR }),
      );
      sinon.spy(this.habitica, "scoreTask");
      const { summary } = await this.run({}, { ignoreProjectIds: ["shop"] });
      expect(this.habitica.todos).to.be.empty;
      expect(this.habitica.scoreTask.called).to.be.false;
      expect(summary.deleted).to.equal(2);
    });

    it("ignores todos owned by other sources", async function () {
      this.habitica.addTodo({ alias: "6f92FmPq24QVvmQf", text: "Todoist" });
      this.habitica.addTodo({ alias: "morning-run", text: "Hand-set" });
      this.habitica.addTodo({ text: "No alias" });
      this.openTodo.tasks.push(task("a"));
      await this.run();
      expect(this.habitica.todos).to.have.length(4);
    });
  });

  describe("subtasks", function () {
    const items = (todo) =>
      todo.checklist.map((i) => `${i.text}${i.completed ? " (done)" : ""}`);

    it("adds subtasks as checklist items, in OpenTodo's order", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("s2", { parent_id: "parent", title: "Second", position: 2 }),
        task("s1", { parent_id: "parent", title: "First", position: 1 }),
      );
      const { summary } = await this.run();
      const todo = this.todo("ot-parent");
      expect(todo.checklist).to.deep.equal([
        { id: "s1", text: "First", completed: false },
        { id: "s2", text: "Second", completed: false },
      ]);
      expect(this.habitica.todos).to.have.length(1);
      expect(summary.created).to.equal(1);
    });

    it("adds nested subtasks under their subtask", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("s1", { parent_id: "parent", title: "One", position: 1 }),
        task("s2", { parent_id: "parent", title: "Two", position: 2 }),
        task("s1a", { parent_id: "s1", title: "One A", position: 1 }),
      );
      await this.run();
      expect(items(this.todo("ot-parent"))).to.deep.equal([
        "One",
        "One A",
        "Two",
      ]);
    });

    it("checks off completed subtasks and leaves out deleted and recurring ones", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("done", { parent_id: "parent", completed_at: NOW - HOUR }),
        task("gone", { parent_id: "parent", deleted_at: NOW - HOUR }),
        task("gone-child", { parent_id: "gone" }),
        task("repeats", { parent_id: "parent", recurrence: "every day" }),
        task("occurrence", { parent_id: "parent", series_id: "repeats" }),
      );
      await this.run();
      expect(items(this.todo("ot-parent"))).to.deep.equal(["Task done (done)"]);
    });

    it("updates the checklist when subtasks change, and only then", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("s1", { parent_id: "parent", title: "First" }),
      );
      await this.run();
      sinon.spy(this.habitica, "updateTask");
      const unchanged = await this.run();
      expect(unchanged.summary.updated).to.equal(0);

      this.openTodo.tasks[1].completed_at = NOW;
      this.openTodo.tasks.push(
        task("s2", { parent_id: "parent", title: "Second", position: 5 }),
      );
      const { summary } = await this.run();
      expect(summary.updated).to.equal(1);
      expect(items(this.todo("ot-parent"))).to.deep.equal([
        "First (done)",
        "Second",
      ]);
    });

    it("resets checklist items changed in Habitica when the todo is updated", async function () {
      this.habitica.addTodo({
        alias: "ot-parent",
        text: "Task parent",
        priority: 0.1,
        checklist: [
          { id: "s1", text: "First", completed: true },
          { id: "manual", text: "Added in Habitica", completed: false },
        ],
      });
      this.openTodo.tasks.push(
        task("parent"),
        task("s1", { parent_id: "parent", title: "First" }),
      );
      await this.run();
      expect(this.todo("ot-parent").checklist).to.deep.equal([
        { id: "s1", text: "First", completed: false },
      ]);
    });

    it("doesn't score anything when a subtask is completed", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("s1", { parent_id: "parent" }),
      );
      const first = await this.run();
      this.openTodo.tasks[1].completed_at = NOW + 1;
      this.now = NOW + HOUR;
      sinon.spy(this.habitica, "scoreTask");
      await this.run(first.state);
      expect(this.habitica.scoreTask.called).to.be.false;
      expect(items(this.todo("ot-parent"))).to.deep.equal(["Task s1 (done)"]);
    });

    it("moves a task's todo into its new parent's checklist when it becomes a subtask", async function () {
      this.openTodo.tasks.push(task("parent"), task("child"));
      await this.run();
      this.openTodo.tasks[1].parent_id = "parent";
      await this.run();
      expect(this.todo("ot-child")).to.be.undefined;
      expect(items(this.todo("ot-parent"))).to.deep.equal(["Task child"]);
    });

    it("replaces the Todoist checklist of an adopted todo", async function () {
      this.habitica.addTodo({
        alias: "123",
        text: "Task parent",
        priority: 0.1,
        checklist: [{ id: "x", text: "[456] Old subtask", completed: false }],
      });
      this.openTodo.tasks.push(
        task("parent", { origin: { provider: "todoist", id: "123" } }),
        task("s1", { parent_id: "parent", title: "Old subtask" }),
      );
      await this.run();
      expect(this.todo("ot-parent").checklist).to.deep.equal([
        { id: "s1", text: "Old subtask", completed: false },
      ]);
    });
  });

  describe("habits", function () {
    const SINCE = { lastCompletionCheck: NOW - HOUR };
    const habit = (fields = {}) =>
      task("h", {
        title: "Process email",
        recurrence: "every day",
        habit: true,
        ...fields,
      });
    const checkIn = (fields = {}) =>
      task("h1", {
        title: "Process email",
        series_id: "h",
        completed_at: NOW - 60000,
        ...fields,
      });
    beforeEach(function () {
      this.habitica.habits.push({
        _id: "hab1",
        type: "habit",
        text: "process email ",
      });
      this.habitica.dailies.push({
        _id: "d1",
        type: "daily",
        text: "Process email",
      });
      this.scores = (id) =>
        [...this.habitica.habits, ...this.habitica.dailies].find(
          (t) => t._id === id,
        ).scores;
    });

    it("scores the Habitica habit with the same title, once", async function () {
      this.openTodo.tasks.push(habit(), checkIn());
      const first = await this.run(SINCE);
      expect(this.scores("hab1")).to.deep.equal(["up"]);
      expect(this.scores("d1")).to.be.undefined;
      expect(first.summary.habitsScored).to.equal(1);
      expect(this.habitica.todos).to.be.empty;

      this.now = NOW + 5 * 60000;
      await this.run(first.state);
      expect(this.scores("hab1")).to.deep.equal(["up"]);
    });

    it("recognises a check-in flagged as a habit itself", async function () {
      this.openTodo.tasks.push(checkIn({ habit: true }));
      await this.run(SINCE);
      expect(this.scores("hab1")).to.deep.equal(["up"]);
    });

    it("scores the daily with the same title when there's no such habit", async function () {
      this.habitica.habits.length = 0;
      this.openTodo.tasks.push(habit(), checkIn());
      await this.run(SINCE);
      expect(this.scores("d1")).to.deep.equal(["up"]);
    });

    it("counts the tiny version, but not a skip", async function () {
      this.openTodo.tasks.push(
        habit(),
        checkIn({ tiny: true }),
        checkIn({ id: "h2", skipped: true }),
      );
      const { summary } = await this.run(SINCE);
      expect(this.scores("hab1")).to.deep.equal(["up"]);
      expect(summary.habitsScored).to.equal(1);
    });

    it("scores the unmatched habit task when nothing has the title", async function () {
      this.habitica.habits.push({ _id: "f", type: "habit", text: "Fallback" });
      this.openTodo.tasks.push(habit({ title: "Meditate" }), checkIn());
      await this.run(SINCE, { unmatchedHabitTask: "Fallback" });
      expect(this.scores("f")).to.deep.equal(["up"]);
    });

    it("warns when nothing matches", async function () {
      this.openTodo.tasks.push(habit({ title: "Meditate" }), checkIn());
      const { summary } = await this.run(SINCE);
      expect(summary.habitsScored).to.equal(0);
      expect(this.logger.warns.some((m) => m.includes("Meditate"))).to.be.true;
    });

    it("warns when the unmatched habit task doesn't exist", async function () {
      this.openTodo.tasks.push(habit({ title: "Meditate" }), checkIn());
      await this.run(SINCE, { unmatchedHabitTask: "Missing" });
      expect(this.logger.warns.some((m) => m.includes("Missing"))).to.be.true;
    });

    it("ignores habits in ignored projects", async function () {
      this.openTodo.projects.push({ id: "p", name: "P" });
      this.openTodo.tasks.push(habit({ project_id: "p" }), checkIn());
      await this.run(SINCE, { ignoreProjectIds: ["p"] });
      expect(this.scores("hab1")).to.be.undefined;
    });
  });

  describe("adopting tasks imported from Todoist", function () {
    it("adopts the Todoist todo with the task's original Todoist ID", async function () {
      const todo = this.habitica.addTodo({
        alias: "6f92FmPq24QVvmQf",
        text: "Old title",
        priority: 1,
      });
      this.openTodo.tasks.push(
        task("a", {
          title: "New title",
          origin: {
            kind: "import",
            provider: "todoist",
            id: "6f92FmPq24QVvmQf",
          },
        }),
      );
      const { summary } = await this.run();
      expect(this.habitica.todos).to.have.length(1);
      expect(todo).to.include({
        alias: "ot-a",
        text: "New title",
        priority: 0.1,
      });
      expect(summary).to.include({ adopted: 1, created: 0 });
      expect(this.logger.infos.some((m) => m.includes("matched by Todoist ID")))
        .to.be.true;
    });

    it("adopts by an identical title when there is no ID match", async function () {
      const todo = this.habitica.addTodo({
        alias: "9680612783",
        text: "Call mom",
        priority: 0.1,
      });
      this.openTodo.tasks.push(task("a", { title: "Call mom" }));
      await this.run();
      expect(todo.alias).to.equal("ot-a");
      expect(this.habitica.todos).to.have.length(1);
      expect(this.logger.infos.some((m) => m.includes("matched by title"))).to
        .be.true;
    });

    it("doesn't adopt by title when several Todoist todos share it", async function () {
      this.habitica.addTodo({ alias: "Aaaa1111", text: "Groceries" });
      this.habitica.addTodo({ alias: "Bbbb2222", text: "Groceries" });
      this.openTodo.tasks.push(task("a", { title: "Groceries" }));
      await this.run();
      expect(this.habitica.todos.map((t) => t.alias)).to.have.members([
        "Aaaa1111",
        "Bbbb2222",
        "ot-a",
      ]);
    });

    it("doesn't adopt by title when several tasks share it", async function () {
      this.habitica.addTodo({ alias: "Aaaa1111", text: "Groceries" });
      this.openTodo.tasks.push(
        task("a", { title: "Groceries" }),
        task("b", { title: "Groceries" }),
      );
      await this.run();
      expect(this.todo("Aaaa1111")).to.exist;
      expect(this.todo("ot-a")).to.exist;
      expect(this.todo("ot-b")).to.exist;
    });

    it("lets an ID match win over another task's title match", async function () {
      const todo = this.habitica.addTodo({ alias: "Aaaa1111", text: "Report" });
      this.openTodo.tasks.push(
        task("a", { title: "Report" }),
        task("b", {
          title: "Report (renamed)",
          origin: { kind: "import", provider: "todoist", id: "Aaaa1111" },
        }),
      );
      await this.run();
      expect(todo.alias).to.equal("ot-b");
      expect(this.todo("ot-a")).to.exist;
    });

    it("only adopts todos created by the Todoist sync", async function () {
      this.habitica.addTodo({ alias: "morning-run", text: "Run" });
      this.habitica.addTodo({ text: "Run" });
      this.openTodo.tasks.push(task("a", { title: "Run" }));
      await this.run();
      expect(this.todo("morning-run")).to.exist;
      expect(this.todo("ot-a")).to.exist;
      expect(this.habitica.todos).to.have.length(3);
    });
  });

  describe("completions between runs", function () {
    it("doesn't score past completions on the first run", async function () {
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "Stretch" });
      this.openTodo.tasks.push(
        task("s", { title: "Stretch", recurrence: "every day" }),
        task("s1", {
          title: "Stretch",
          series_id: "s",
          completed_at: NOW - HOUR,
        }),
      );
      const { state } = await this.run();
      expect(this.openTodo.completionQueries).to.be.empty;
      expect(this.habitica.dailies[0].scores).to.be.undefined;
      expect(state.lastCompletionCheck).to.equal(NOW);
    });

    it("scores the matching daily when a recurring task occurrence is completed, once", async function () {
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "stretch" });
      this.openTodo.tasks.push(
        task("s", { title: "Stretch ", recurrence: "every day" }),
        task("s1", {
          title: "Stretch",
          series_id: "s",
          completed_at: NOW - 60000,
        }),
      );
      const state = { lastCompletionCheck: NOW - 10 * 60000 };
      const first = await this.run(state);
      expect(this.openTodo.completionQueries).to.deep.equal([
        NOW - 10 * 60000 - HOUR,
      ]);
      expect(this.habitica.dailies[0].scores).to.deep.equal(["up"]);
      expect(first.summary.dailiesScored).to.equal(1);

      this.now = NOW + 5 * 60000;
      await this.run(first.state);
      expect(this.habitica.dailies[0].scores).to.deep.equal(["up"]);
    });

    it("ignores completions in ignored projects", async function () {
      this.openTodo.projects.push({ id: "shop", name: "Shopping" });
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "Stretch" });
      this.openTodo.tasks.push(
        task("s", {
          title: "Stretch",
          recurrence: "every day",
          project_id: "shop",
        }),
        task("s1", { title: "Stretch", series_id: "s", completed_at: NOW - 1 }),
        task("milk", { project_id: "shop", completed_at: NOW - 1 }),
      );
      sinon.spy(this.habitica, "scoreTask");
      await this.run(
        { lastCompletionCheck: NOW - HOUR },
        { ignoreProjectIds: ["shop"] },
      );
      expect(this.habitica.scoreTask.called).to.be.false;
      expect(this.habitica.todos).to.be.empty;
    });

    it("ignores skipped occurrences", async function () {
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "Stretch" });
      this.openTodo.tasks.push(
        task("s1", {
          title: "Stretch",
          series_id: "s",
          skipped: true,
          completed_at: NOW - 60000,
        }),
      );
      await this.run({ lastCompletionCheck: NOW - HOUR });
      expect(this.habitica.dailies[0].scores).to.be.undefined;
    });

    it("scores the fallback task when no daily matches", async function () {
      this.habitica.habits.push({
        _id: "hb",
        type: "habit",
        text: "Did a thing",
      });
      this.openTodo.tasks.push(
        task("s1", {
          title: "Water plants",
          series_id: "s",
          completed_at: NOW - 60000,
        }),
      );
      await this.run(
        { lastCompletionCheck: NOW - HOUR },
        { unmatchedDailyTask: "Did a thing" },
      );
      expect(this.habitica.habits[0].scores).to.deep.equal(["up"]);
    });

    it("warns when no daily matches and there is no fallback", async function () {
      this.openTodo.tasks.push(
        task("s1", {
          title: "Water plants",
          series_id: "s",
          completed_at: NOW - 60000,
        }),
      );
      await this.run({ lastCompletionCheck: NOW - HOUR });
      expect(this.logger.warns.some((m) => m.includes("Water plants"))).to.be
        .true;
    });

    it("creates and scores a task completed before it was ever synced", async function () {
      this.openTodo.tasks.push(task("quick", { completed_at: NOW - 60000 }));
      const { summary } = await this.run({ lastCompletionCheck: NOW - HOUR });
      expect(this.todo("ot-quick")).to.include({ completed: true });
      expect(this.todo("ot-quick").scores).to.deep.equal(["up"]);
      expect(summary).to.include({ created: 1, scored: 1 });
    });

    it("doesn't score a completed todo twice", async function () {
      this.habitica.addTodo({ alias: "ot-a", text: "Task a", priority: 0.1 });
      this.openTodo.tasks.push(task("a", { completed_at: NOW - 60000 }));
      const first = await this.run({ lastCompletionCheck: NOW - HOUR });
      this.now = NOW + 60000;
      await this.run(first.state);
      expect(this.todo("ot-a").scores).to.deep.equal(["up"]);
      expect(this.habitica.todos).to.have.length(1);
    });

    it("keeps the completion window when a completion fails, to retry it", async function () {
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "Stretch" });
      this.openTodo.tasks.push(
        task("s1", {
          title: "Stretch",
          series_id: "s",
          completed_at: NOW - 60000,
        }),
      );
      sinon
        .stub(this.habitica, "scoreTask")
        .rejects(new Error("habitica down"));
      const state = { lastCompletionCheck: NOW - HOUR };
      const result = await this.run(state);
      expect(result.state.lastCompletionCheck).to.equal(NOW - HOUR);
      expect(result.state.scoredCompletions).to.be.empty;
      expect(result.summary.failed).to.equal(1);
    });

    it("treats a 401 on scoring as already completed, records it and moves on", async function () {
      this.habitica.dailies.push({ _id: "d1", type: "daily", text: "Stretch" });
      this.openTodo.tasks.push(
        task("s1", {
          title: "Stretch",
          series_id: "s",
          completed_at: NOW - 60000,
        }),
      );
      // Habitica rejects scoring a daily that is already completed today with a
      // 401 ("sessionOutdated"); habitica.js surfaces it with the axios error
      // attached as `cause`.
      sinon.stub(this.habitica, "scoreTask").rejects(
        new Error("POST /tasks/d1/score/up failed: 401 Unauthorized", {
          cause: { response: { status: 401 } },
        }),
      );
      const result = await this.run({ lastCompletionCheck: NOW - HOUR });
      // Not a failure: the completion is recorded and the window advances, so
      // the same completion is not retried forever.
      expect(result.summary.failed).to.equal(0);
      expect(result.state.scoredCompletions).to.deep.equal([
        `s1:${NOW - 60000}`,
      ]);
      expect(result.state.lastCompletionCheck).to.equal(NOW);
      expect(this.habitica.dailies[0].scores).to.be.undefined;
      expect(this.logger.infos.some((m) => m.includes("already completed"))).to
        .be.true;
    });

    it("forgets scored completions once they fall out of the window", async function () {
      const state = {
        lastCompletionCheck: NOW - HOUR,
        scoredCompletions: [
          `old:${NOW - 3 * HOUR}`,
          `recent:${NOW - 30 * 60000}`,
        ],
      };
      const result = await this.run(state);
      expect(result.state.scoredCompletions).to.deep.equal([
        `recent:${NOW - 30 * 60000}`,
      ]);
    });
  });

  describe("daily goal", function () {
    const TODAY = new Date(NOW).toISOString().slice(0, 10);
    const YESTERDAY = new Date(NOW - 24 * HOUR).toISOString().slice(0, 10);
    const done = (id, fields = {}) =>
      task(id, { completed_at: NOW - 60000, ...fields });

    beforeEach(function () {
      this.habitica.dailies.push({
        _id: "goal",
        type: "daily",
        text: "OpenTodo: Daily Goal",
      });
      this.scores = () =>
        this.habitica.dailies.find((t) => t._id === "goal").scores;
    });

    it("scores the daily when the goal is reached", async function () {
      this.openTodo.tasks.push(done("c1"), done("c2"), task("open"));
      const { summary, state } = await this.run(undefined, { dailyGoal: 2 });
      expect(this.scores()).to.deep.equal(["up"]);
      expect(summary.dailyGoalScored).to.equal(1);
      expect(state.lastDailyGoal).to.equal(TODAY);
    });

    it("scores a habit when no daily has the name", async function () {
      this.habitica.dailies.length = 0;
      this.habitica.habits.push({
        _id: "goal",
        type: "habit",
        text: "OpenTodo: Daily Goal",
      });
      this.openTodo.tasks.push(done("c1"));
      await this.run(undefined, { dailyGoal: 1 });
      expect(this.habitica.habits[0].scores).to.deep.equal(["up"]);
    });

    it("prefers the daily over the habit", async function () {
      this.habitica.habits.push({
        _id: "goalh",
        type: "habit",
        text: "opentodo: daily goal",
      });
      this.openTodo.tasks.push(done("c1"));
      await this.run(undefined, { dailyGoal: 1 });
      expect(this.scores()).to.deep.equal(["up"]);
      expect(this.habitica.habits[0].scores).to.be.undefined;
    });

    it("honours a custom task name", async function () {
      this.habitica.dailies[0].text = "Goal!";
      this.openTodo.tasks.push(done("c1"));
      await this.run(undefined, { dailyGoal: 1, dailyGoalTaskName: "Goal!" });
      expect(this.scores()).to.deep.equal(["up"]);
    });

    it("counts subtasks, occurrences and habit check-ins", async function () {
      this.openTodo.tasks.push(
        task("parent"),
        task("s1", { parent_id: "parent", completed_at: NOW - 60000 }),
        task("rep", { recurrence: "every day" }),
        task("rep1", { series_id: "rep", completed_at: NOW - 60000 }),
        task("h", { habit: true, recurrence: "every day" }),
        task("h1", { series_id: "h", habit: true, completed_at: NOW - 60000 }),
      );
      const { summary } = await this.run(undefined, { dailyGoal: 3 });
      expect(summary.dailyGoalScored).to.equal(1);
    });

    it("doesn't score below the goal", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { summary, state } = await this.run(undefined, { dailyGoal: 2 });
      expect(this.scores()).to.be.undefined;
      expect(summary.dailyGoalScored).to.equal(0);
      expect(state.lastDailyGoal).to.be.undefined;
    });

    it("doesn't score twice on the same day", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { summary } = await this.run(
        { lastDailyGoal: TODAY },
        { dailyGoal: 1 },
      );
      expect(this.scores()).to.be.undefined;
      expect(summary.dailyGoalScored).to.equal(0);
    });

    it("scores again on a later day", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { state } = await this.run(
        { lastDailyGoal: YESTERDAY },
        { dailyGoal: 1 },
      );
      expect(this.scores()).to.deep.equal(["up"]);
      expect(state.lastDailyGoal).to.equal(TODAY);
    });

    it("does nothing when no goal is configured", async function () {
      sinon.spy(this.openTodo, "getHabits");
      this.openTodo.tasks.push(done("c1"), done("c2"));
      const { summary } = await this.run();
      expect(this.openTodo.getHabits.called).to.be.false;
      expect(summary.dailyGoalScored).to.equal(0);
    });

    it("warns and leaves the day unrecorded when the task is missing", async function () {
      this.habitica.dailies.length = 0;
      this.openTodo.tasks.push(done("c1"));
      const { summary, state } = await this.run(undefined, { dailyGoal: 1 });
      expect(this.logger.warns.some((m) => m.includes("OpenTodo: Daily Goal")))
        .to.be.true;
      expect(summary.dailyGoalScored).to.equal(0);
      expect(state.lastDailyGoal).to.be.undefined;
    });

    it("retries the next run when scoring fails", async function () {
      sinon
        .stub(this.habitica, "scoreTask")
        .rejects(new Error("habitica down"));
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { dailyGoal: 1 });
      expect(result.state.lastDailyGoal).to.be.undefined;
      expect(result.summary).to.include({ dailyGoalScored: 0, failed: 1 });
    });

    it("counts the day as reached when Habitica says the goal is already completed", async function () {
      // A 401 means the goal task is already completed on Habitica today,
      // e.g. because the user completed it manually. The goal counts as
      // reached, so the day is remembered instead of retried forever.
      sinon.stub(this.habitica, "scoreTask").rejects(
        new Error("POST /tasks/goal/score/up failed: 401 Unauthorized", {
          cause: { response: { status: 401 } },
        }),
      );
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { dailyGoal: 1 });
      expect(result.state.lastDailyGoal).to.equal(TODAY);
      expect(result.summary).to.include({ dailyGoalScored: 0, failed: 0 });
    });

    it("skips the check when the day context can't be fetched", async function () {
      sinon.stub(this.openTodo, "getHabits").rejects(new Error("down"));
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { dailyGoal: 1 });
      expect(result.state.lastDailyGoal).to.be.undefined;
      expect(this.logger.errors.some((m) => m.includes("day context"))).to.be
        .true;
    });

    it("excludes skipped, sample, deleted and ignored completions", async function () {
      this.openTodo.projects.push(
        { id: "shop", name: "Shopping" },
        { id: "gone", name: "Gone", deleted_at: NOW },
      );
      this.openTodo.tasks.push(
        done("c1", { skipped: true }),
        done("c2", { sample: true }),
        done("c3", { deleted_at: NOW }),
        done("c4", { project_id: "shop" }),
        done("c5", { project_id: "gone" }),
      );
      const { summary } = await this.run(undefined, {
        dailyGoal: 1,
        ignoreProjectIds: ["shop"],
      });
      expect(this.scores()).to.be.undefined;
      expect(summary.dailyGoalScored).to.equal(0);
    });

    it("excludes completions of occurrences in an ignored project", async function () {
      this.openTodo.projects.push({ id: "shop", name: "Shopping" });
      this.openTodo.tasks.push(
        task("rep", { recurrence: "every day", project_id: "shop" }),
        task("rep1", { series_id: "rep", completed_at: NOW - 60000 }),
      );
      const { summary } = await this.run(undefined, {
        dailyGoal: 1,
        ignoreProjectIds: ["shop"],
      });
      expect(summary.dailyGoalScored).to.equal(0);
    });

    it("counts a completion that is today in the account's timezone", async function () {
      this.openTodo.day = { today: TODAY, timezone: "America/New_York" };
      // 2026-12-09 23:30 in New York, but already 2026-12-10 in UTC.
      this.openTodo.tasks.push(
        task("late", { completed_at: Date.UTC(2026, 11, 10, 4, 30) }),
      );
      const { summary } = await this.run(undefined, { dailyGoal: 1 });
      expect(summary.dailyGoalScored).to.equal(1);
    });

    it("doesn't count a completion from an earlier day there", async function () {
      this.openTodo.day = { today: TODAY, timezone: "America/New_York" };
      this.openTodo.tasks.push(
        // 2026-12-08 23:30 in New York, but still 2026-12-09 in UTC.
        task("early", { completed_at: Date.UTC(2026, 11, 9, 4, 30) }),
      );
      const { summary } = await this.run(undefined, { dailyGoal: 1 });
      expect(summary.dailyGoalScored).to.equal(0);
    });

    it("falls back to UTC when the timezone is invalid", async function () {
      this.openTodo.day = { today: TODAY, timezone: "Mars/Olympus_Mons" };
      this.openTodo.tasks.push(task("noon", { completed_at: NOW }));
      const { summary } = await this.run(undefined, { dailyGoal: 1 });
      expect(summary.dailyGoalScored).to.equal(1);
      expect(this.logger.errors).to.be.empty;
    });
  });

  describe("weekly goal", function () {
    // NOW is Wednesday 2026-12-09, so the week runs Mon 12-07 to Sun 12-13.
    const WEEK_START = "2026-12-07";
    const LAST_WEEK_START = "2026-11-30";
    const done = (id, fields = {}) =>
      task(id, { completed_at: NOW - 60000, ...fields });

    beforeEach(function () {
      this.habitica.dailies.push({
        _id: "wgoal",
        type: "daily",
        text: "OpenTodo: Weekly Goal",
      });
      this.scores = () =>
        this.habitica.dailies.find((t) => t._id === "wgoal").scores;
    });

    it("scores the weekly goal when the week's completions reach it", async function () {
      this.openTodo.tasks.push(done("c1"), done("c2"), task("open"));
      const { summary, state } = await this.run(undefined, { weeklyGoal: 2 });
      expect(this.scores()).to.deep.equal(["up"]);
      expect(summary.weeklyGoalScored).to.equal(1);
      expect(state.lastWeeklyGoal).to.equal(WEEK_START);
    });

    it("scores a habit when no daily has the name", async function () {
      this.habitica.dailies.length = 0;
      this.habitica.habits.push({
        _id: "wgoal",
        type: "habit",
        text: "OpenTodo: Weekly Goal",
      });
      this.openTodo.tasks.push(done("c1"));
      await this.run(undefined, { weeklyGoal: 1 });
      expect(this.habitica.habits[0].scores).to.deep.equal(["up"]);
    });

    it("honours a custom task name", async function () {
      this.habitica.dailies[0].text = "Goal!";
      this.openTodo.tasks.push(done("c1"));
      await this.run(undefined, { weeklyGoal: 1, weeklyGoalTaskName: "Goal!" });
      expect(this.scores()).to.deep.equal(["up"]);
    });

    it("doesn't score below the goal", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { summary, state } = await this.run(undefined, { weeklyGoal: 2 });
      expect(this.scores()).to.be.undefined;
      expect(summary.weeklyGoalScored).to.equal(0);
      expect(state.lastWeeklyGoal).to.be.undefined;
    });

    it("doesn't score twice in the same week", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { summary } = await this.run(
        { lastWeeklyGoal: WEEK_START },
        { weeklyGoal: 1 },
      );
      expect(this.scores()).to.be.undefined;
      expect(summary.weeklyGoalScored).to.equal(0);
    });

    it("scores again in a later week", async function () {
      this.openTodo.tasks.push(done("c1"));
      const { state } = await this.run(
        { lastWeeklyGoal: LAST_WEEK_START },
        { weeklyGoal: 1 },
      );
      expect(this.scores()).to.deep.equal(["up"]);
      expect(state.lastWeeklyGoal).to.equal(WEEK_START);
    });

    it("doesn't count completions from the previous week", async function () {
      // Sunday 2026-12-06 belongs to the week starting 2026-11-30.
      this.openTodo.tasks.push(
        task("sun", { completed_at: Date.UTC(2026, 11, 6, 12, 0, 0) }),
      );
      const { summary, state } = await this.run(undefined, { weeklyGoal: 1 });
      expect(this.scores()).to.be.undefined;
      expect(summary.weeklyGoalScored).to.equal(0);
      expect(state.lastWeeklyGoal).to.be.undefined;
    });

    it("counts completions across the whole week, Sunday included", async function () {
      this.openTodo.day = { today: "2026-12-13", timezone: "UTC" };
      this.openTodo.tasks.push(
        task("mon", { completed_at: Date.UTC(2026, 11, 7, 9, 0, 0) }),
        done("wed"),
      );
      const { summary } = await this.run(undefined, { weeklyGoal: 2 });
      expect(summary.weeklyGoalScored).to.equal(1);
    });

    it("does nothing when no goal is configured", async function () {
      sinon.spy(this.openTodo, "getHabits");
      this.openTodo.tasks.push(done("c1"), done("c2"));
      const { summary } = await this.run();
      expect(this.openTodo.getHabits.called).to.be.false;
      expect(summary.weeklyGoalScored).to.equal(0);
    });

    it("warns and leaves the week unrecorded when the task is missing", async function () {
      this.habitica.dailies.length = 0;
      this.openTodo.tasks.push(done("c1"));
      const { summary, state } = await this.run(undefined, { weeklyGoal: 1 });
      expect(this.logger.warns.some((m) => m.includes("OpenTodo: Weekly Goal")))
        .to.be.true;
      expect(summary.weeklyGoalScored).to.equal(0);
      expect(state.lastWeeklyGoal).to.be.undefined;
    });

    it("retries the next run when scoring fails", async function () {
      sinon
        .stub(this.habitica, "scoreTask")
        .rejects(new Error("habitica down"));
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { weeklyGoal: 1 });
      expect(result.state.lastWeeklyGoal).to.be.undefined;
      expect(result.summary).to.include({ weeklyGoalScored: 0, failed: 1 });
    });

    it("counts the week as reached when Habitica says the goal is already completed", async function () {
      // A 401 means the goal task is already completed on Habitica today,
      // e.g. because the user completed it manually. The goal counts as
      // reached, so the week is remembered instead of retried forever.
      sinon.stub(this.habitica, "scoreTask").rejects(
        new Error("POST /tasks/wgoal/score/up failed: 401 Unauthorized", {
          cause: { response: { status: 401 } },
        }),
      );
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { weeklyGoal: 1 });
      expect(result.state.lastWeeklyGoal).to.equal(WEEK_START);
      expect(result.summary).to.include({ weeklyGoalScored: 0, failed: 0 });
    });

    it("skips the check when the day context can't be fetched", async function () {
      sinon.stub(this.openTodo, "getHabits").rejects(new Error("down"));
      this.openTodo.tasks.push(done("c1"));
      const result = await this.run(undefined, { weeklyGoal: 1 });
      expect(result.state.lastWeeklyGoal).to.be.undefined;
      expect(this.logger.errors.some((m) => m.includes("day context"))).to.be
        .true;
    });
  });
});
