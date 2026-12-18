"use strict";

const {
  openTodoAlias,
  isOpenTodoAlias,
  isTodoistAlias,
  OPENTODO_PREFIX,
} = require("./aliases");

// OpenTodo priority: 1 = highest, 4 = default. Mapped like the Todoist sync
// maps its levels: the default is "trivial", the highest is "hard".
const PRIORITY_MAP = { 1: 2, 2: 1.5, 3: 1, 4: 0.1 };
const DEFAULT_PRIORITY = 0.1;

// Completions are fetched from a little before the last check, so clock skew
// or a slow run can't make one fall between two runs. Already-scored
// completions are remembered, so the overlap never scores anything twice.
const COMPLETION_OVERLAP_MS = 60 * 60 * 1000;

const title = (task) => (task.title || "").trim();
const habiticaDate = (date) => (date ? String(date).slice(0, 10) : null);
const completionKey = (task) => `${task.id}:${task.completed_at}`;
const completionTime = (key) => Number(key.slice(key.lastIndexOf(":") + 1));
const checklistItem = (item) => ({
  id: item.id,
  text: (item.text || "").trim(),
  completed: !!item.completed,
});
const sameChecklist = (a = [], b = []) =>
  a.length === b.length &&
  a.every((item, i) => {
    const x = checklistItem(item);
    const y = checklistItem(b[i]);
    return x.id === y.id && x.text === y.text && x.completed === y.completed;
  });

/**
 * Syncs OpenTodo tasks to Habitica by comparing full snapshots, so it needs
 * only a read-only token and recovers from missed runs on its own.
 *
 * - Open tasks become Habitica todos (alias "ot-<id>"), kept up to date.
 * - When the OpenTodo task is completed, its todo is scored; when deleted
 *   (directly or with its project), its todo is deleted.
 * - Tasks imported from Todoist adopt the Habitica todo the Todoist sync
 *   created for them, instead of creating a duplicate: matched by the Todoist
 *   ID in `origin`, or else by an identical, unambiguous title.
 * - Completing an occurrence of a recurring task scores the Habitica daily
 *   with the same title.
 * - A task created and completed between two runs is created and scored.
 *
 * - Checking in on a habit scores the Habitica habit with the same title, or
 *   failing that the daily with the same title.
 * - A task that stops being a plain todo (becomes a habit, recurring or a
 *   subtask) has its Habitica todo deleted.
 * - Subtasks become checklist items on their top-level task's todo, in
 *   OpenTodo's order and checked off when completed. The checklist mirrors
 *   OpenTodo: each item's ID is its subtask's ID, and items added or checked
 *   off in Habitica are reset on the next change to that todo.
 * - With a daily goal configured, once that many tasks were completed on the
 *   server's "today" (in the account's timezone), the configured Habitica
 *   task is scored — at most once per day, like Todoist's daily goal.
 * - With a weekly goal configured, once that many tasks were completed during
 *   the current calendar week (Monday–Sunday, in the account's timezone), the
 *   configured Habitica task is scored — at most once per week.
 *
 * Not synced: start-guide samples.
 */
// Habitica tasks are matched by title, ignoring case and surrounding spaces.
const findByTitle = (tasks, name) => {
  const wanted = name.toLowerCase().trim();
  return tasks.find((t) => (t.text || "").toLowerCase().trim() === wanted);
};

module.exports = class OpenTodoSync {
  constructor(openTodo, habitica, logger, options = {}) {
    this.openTodo = openTodo;
    this.habitica = habitica;
    this.logger = logger;
    this.ignoreProjects = options.ignoreProjects || [];
    this.ignoreProjectIds = (options.ignoreProjectIds || []).map(String);
    this.unmatchedDailyTask = options.unmatchedDailyTask;
    this.unmatchedHabitTask = options.unmatchedHabitTask;
    this.dailyGoal = Number(options.dailyGoal) || 0;
    this.dailyGoalTaskName =
      options.dailyGoalTaskName || "OpenTodo: Daily Goal";
    this.weeklyGoal = Number(options.weeklyGoal) || 0;
    this.weeklyGoalTaskName =
      options.weeklyGoalTaskName || "OpenTodo: Weekly Goal";
    this.now = options.now || Date.now;
  }

  /**
   * Runs one sync. `state` is what the previous run returned (or {}).
   * Resolves to { state, summary }; persist `state` for the next run.
   */
  async sync(state = {}) {
    const startedAt = this.now();
    this.logger.info("*** OPENTODO SYNC STARTED ***");

    const tasks = await this.openTodo.listTasks({ includeDeleted: true });
    const projects = await this.openTodo.listProjects({ includeDeleted: true });
    const completions = state.lastCompletionCheck
      ? await this.openTodo.listTasks({
          completedAfter: state.lastCompletionCheck - COMPLETION_OVERLAP_MS,
        })
      : [];
    const todos = await this.habitica.listTasks("todos");
    const dailies = await this.habitica.listDailies();
    const habits = await this.habitica.listTasks("habits");
    this.logger.info(
      `Loaded ${tasks.length} OpenTodo tasks, ${completions.length} recent completions, ${todos.length} Habitica todos`,
    );

    const run = {
      tasksById: new Map(tasks.map((t) => [String(t.id), t])),
      childrenByParent: new Map(),
      deletedProjects: new Set(
        projects.filter((p) => p.deleted_at).map((p) => String(p.id)),
      ),
      ignoredProjects: this._ignoredProjectIds(projects),
      owned: new Map(
        todos.filter((h) => isOpenTodoAlias(h.alias)).map((h) => [h.alias, h]),
      ),
      todos,
      dailies,
      habits,
      scored: new Set(state.scoredCompletions || []),
      summary: {
        created: 0,
        updated: 0,
        adopted: 0,
        scored: 0,
        deleted: 0,
        reopened: 0,
        dailiesScored: 0,
        habitsScored: 0,
        dailyGoalScored: 0,
        weeklyGoalScored: 0,
        failed: 0,
      },
    };

    for (const t of tasks) {
      if (!t.parent_id) continue;
      const parentId = String(t.parent_id);
      if (!run.childrenByParent.has(parentId)) {
        run.childrenByParent.set(parentId, []);
      }
      run.childrenByParent.get(parentId).push(t);
    }

    const openTasks = tasks.filter(
      (t) =>
        this._isTodo(t, run) && !t.completed_at && !this._isDeleted(t, run),
    );
    await this._syncOpenTasks(openTasks, run);
    await this._syncClosedTasks(openTasks, run);
    const completionsOk = await this._syncCompletions(completions, run);
    const lastDailyGoal = await this._checkDailyGoal(tasks, run, state);
    const lastWeeklyGoal = await this._checkWeeklyGoal(tasks, run, state);

    // Only move the completion window forward when every completion was
    // handled, so a failed one is retried next run.
    const lastCompletionCheck =
      completionsOk || !state.lastCompletionCheck
        ? startedAt
        : state.lastCompletionCheck;
    const windowStart = lastCompletionCheck - COMPLETION_OVERLAP_MS;
    const newState = {
      lastCompletionCheck,
      scoredCompletions: [...run.scored].filter(
        (key) => completionTime(key) >= windowStart,
      ),
    };
    if (lastDailyGoal) {
      newState.lastDailyGoal = lastDailyGoal;
    }
    if (lastWeeklyGoal) {
      newState.lastWeeklyGoal = lastWeeklyGoal;
    }

    this.logger.info(
      `OpenTodo sync done: ${JSON.stringify(run.summary)}` +
        (state.lastCompletionCheck
          ? ""
          : " (first run: completions before now are not scored)"),
    );
    return { state: newState, summary: run.summary };
  }

  // A task that becomes a Habitica todo.
  _isTodo(task, run) {
    return (
      !task.sample &&
      !task.habit &&
      !task.skipped &&
      !task.recurrence &&
      !task.series_id &&
      !task.parent_id &&
      !this._isIgnored(task, run)
    );
  }

  _isIgnored(task, run) {
    return (
      !!task.project_id && run.ignoredProjects.has(String(task.project_id))
    );
  }

  // Deleting a project only stamps the project, not its tasks.
  _isDeleted(task, run) {
    return (
      !!task.deleted_at ||
      (!!task.project_id && run.deletedProjects.has(String(task.project_id)))
    );
  }

  _ignoredProjectIds(projects) {
    const ids = new Set();
    for (const name of this.ignoreProjects) {
      const matches = projects.filter((p) => p.name === name && !p.deleted_at);
      if (matches.length === 0) {
        this.logger.warn(`OpenTodo project to ignore not found: ${name}`);
      }
      matches.forEach((p) => ids.add(String(p.id)));
    }
    for (const id of this.ignoreProjectIds) {
      if (!projects.some((p) => String(p.id) === id)) {
        this.logger.warn(`OpenTodo project ID to ignore not found: ${id}`);
      }
      ids.add(id);
    }
    return ids;
  }

  _habiticaTodo(task, alias, run) {
    const todo = {
      type: "todo",
      text: title(task),
      alias,
      priority: PRIORITY_MAP[task.priority] ?? DEFAULT_PRIORITY,
      checklist: this._checklist(task, run),
    };
    if (task.due?.date) {
      todo.date = task.due.date;
    }
    return todo;
  }

  // The task's subtasks, and theirs, as Habitica checklist items in
  // OpenTodo's order. Habitica keeps the IDs it's given when a whole
  // checklist is set, so each item is identified by its subtask's ID.
  _checklist(task, run, seen = new Set()) {
    seen.add(String(task.id));
    const children = (run.childrenByParent.get(String(task.id)) || [])
      .filter(
        (t) =>
          !seen.has(String(t.id)) &&
          !t.sample &&
          !t.habit &&
          !t.skipped &&
          !t.recurrence &&
          !t.series_id &&
          !this._isDeleted(t, run),
      )
      .sort(
        (a, b) =>
          (a.position ?? 0) - (b.position ?? 0) ||
          (a.created_at ?? 0) - (b.created_at ?? 0),
      );
    return children.flatMap((child) => [
      {
        id: String(child.id),
        text: title(child),
        completed: !!child.completed_at,
      },
      ...this._checklist(child, run, seen),
    ]);
  }

  // The update for an existing Habitica todo. A removed due date has to be
  // cleared explicitly; leaving it out would keep Habitica's old date.
  _update(habiticaTask, wanted) {
    return !wanted.date && habiticaTask.date
      ? { ...wanted, date: null }
      : wanted;
  }

  // Runs one change, logging and counting a failure instead of aborting.
  async _attempt(description, fn, run) {
    try {
      await fn();
      return true;
    } catch (err) {
      run.summary.failed++;
      this.logger.error(`Failed to ${description}:`, err);
      return false;
    }
  }

  async _syncOpenTasks(openTasks, run) {
    const adoptions = this._planAdoptions(
      openTasks.filter((t) => !run.owned.has(openTodoAlias(t.id))),
      run,
    );

    for (const task of openTasks) {
      const alias = openTodoAlias(task.id);
      const wanted = this._habiticaTodo(task, alias, run);
      const existing = run.owned.get(alias);
      const adoption = adoptions.get(task);

      if (existing) {
        if (this._differs(existing, wanted)) {
          await this._attempt(
            `update Habitica todo "${wanted.text}"`,
            async () => {
              this.logger.info(`Updating Habitica todo: ${wanted.text}`);
              await this.habitica.updateTask(this._update(existing, wanted));
              run.summary.updated++;
            },
            run,
          );
        }
      } else if (adoption) {
        const { habiticaTask, matchedBy } = adoption;
        await this._attempt(
          `adopt Habitica todo "${habiticaTask.text}"`,
          async () => {
            this.logger.info(
              `Adopting Habitica todo "${habiticaTask.text}" from Todoist ` +
                `(matched by ${matchedBy}): ${habiticaTask.alias} -> ${alias}`,
            );
            await this.habitica.updateTaskAlias(habiticaTask._id, alias);
            run.summary.adopted++;
            if (this._differs(habiticaTask, wanted)) {
              await this.habitica.updateTask(
                this._update(habiticaTask, wanted),
              );
            }
          },
          run,
        );
      } else {
        await this._attempt(
          `create Habitica todo "${wanted.text}"`,
          async () => {
            this.logger.info(`Creating Habitica todo: ${wanted.text}`);
            try {
              await this.habitica.createTask(wanted);
              run.summary.created++;
            } catch (err) {
              if (!(await this._reopenCompleted(wanted))) throw err;
              run.summary.reopened++;
            }
          },
          run,
        );
      }
    }
  }

  // Creating a todo fails if its alias is taken. For an open OpenTodo task
  // with no active Habitica todo, that means the task was reopened: its
  // completed todo still exists in Habitica and keeps the alias. Reopen that
  // todo (scoring it down also takes back the reward). Returns true if done.
  async _reopenCompleted(wanted) {
    let habiticaTask;
    try {
      const response = await this.habitica.getTask(wanted.alias);
      habiticaTask = response?.data || response;
    } catch {
      return false;
    }
    if (!habiticaTask?.completed) {
      return false;
    }
    this.logger.info(
      `Reopening Habitica todo (reopened in OpenTodo): ${wanted.text}`,
    );
    await this.habitica.scoreTask(habiticaTask._id, "down");
    if (this._differs(habiticaTask, wanted)) {
      await this.habitica.updateTask(this._update(habiticaTask, wanted));
    }
    return true;
  }

  // Matches OpenTodo tasks imported from Todoist with the Habitica todos the
  // Todoist sync created. Todoist IDs are matched first, so a title match can
  // never take a todo that belongs to another task's ID match.
  _planAdoptions(candidates, run) {
    const todoistTodos = run.todos.filter((h) => isTodoistAlias(h.alias));
    const byTodoistId = new Map(todoistTodos.map((h) => [String(h.alias), h]));
    const claimed = new Set();
    const adoptions = new Map();

    for (const task of candidates) {
      const origin = task.origin;
      if (origin?.provider !== "todoist" || !origin.id) continue;
      const habiticaTask = byTodoistId.get(String(origin.id));
      if (habiticaTask && !claimed.has(habiticaTask)) {
        claimed.add(habiticaTask);
        adoptions.set(task, { habiticaTask, matchedBy: "Todoist ID" });
      }
    }

    const countBy = (items, key) => {
      const counts = new Map();
      items.forEach((i) => counts.set(key(i), (counts.get(key(i)) || 0) + 1));
      return counts;
    };
    const unmatched = candidates.filter((t) => !adoptions.has(t));
    const openTitleCounts = countBy(unmatched, title);
    const available = todoistTodos.filter((h) => !claimed.has(h));
    const todoTitleCounts = countBy(available, (h) => (h.text || "").trim());

    for (const task of unmatched) {
      const name = title(task);
      if (!name) continue;
      if (openTitleCounts.get(name) !== 1 || todoTitleCounts.get(name) !== 1) {
        continue;
      }
      const habiticaTask = available.find(
        (h) => (h.text || "").trim() === name,
      );
      adoptions.set(task, { habiticaTask, matchedBy: "title" });
    }
    return adoptions;
  }

  _differs(habiticaTask, wanted) {
    return (
      (habiticaTask.text || "").trim() !== wanted.text ||
      habiticaTask.priority !== wanted.priority ||
      // A todo without a due date has no date field, and Habitica returns
      // null for one: both mean "no date".
      habiticaDate(habiticaTask.date) !== habiticaDate(wanted.date) ||
      !sameChecklist(habiticaTask.checklist, wanted.checklist)
    );
  }

  // Habitica todos whose OpenTodo task is no longer open.
  async _syncClosedTasks(openTasks, run) {
    const openAliases = new Set(openTasks.map((t) => openTodoAlias(t.id)));
    for (const [alias, habiticaTask] of run.owned) {
      if (openAliases.has(alias)) continue;
      const id = alias.slice(OPENTODO_PREFIX.length);

      let task = run.tasksById.get(id);
      if (!task) {
        const found = await this._attempt(
          `look up OpenTodo task ${id}`,
          async () => {
            task = await this.openTodo.getTask(id);
          },
          run,
        );
        if (!found) continue;
      }

      if (!task || this._isDeleted(task, run)) {
        await this._attempt(
          `delete Habitica todo "${habiticaTask.text}"`,
          async () => {
            this.logger.info(
              `Deleting Habitica todo (deleted in OpenTodo): ${habiticaTask.text}`,
            );
            await this.habitica.deleteTask(habiticaTask._id);
            run.summary.deleted++;
          },
          run,
        );
      } else if (this._isIgnored(task, run)) {
        await this._attempt(
          `delete Habitica todo "${habiticaTask.text}"`,
          async () => {
            this.logger.info(
              `Deleting Habitica todo (its OpenTodo project is ignored): ${habiticaTask.text}`,
            );
            await this.habitica.deleteTask(habiticaTask._id);
            run.summary.deleted++;
          },
          run,
        );
      } else if (task.completed_at) {
        await this._attempt(
          `score Habitica todo "${habiticaTask.text}"`,
          async () => {
            this.logger.info(
              `Scoring Habitica todo (completed in OpenTodo): ${habiticaTask.text}`,
            );
            await this.habitica.scoreTask(habiticaTask._id);
            run.scored.add(completionKey(task));
            run.summary.scored++;
          },
          run,
        );
      } else {
        // Still open, but no longer a plain todo: it became a habit, a
        // recurring task or a subtask (OpenTodo makes a habit from an existing
        // task). The todo was only ever this sync's copy, so remove it rather
        // than leave it behind; it comes back if the task becomes plain again.
        await this._attempt(
          `delete Habitica todo "${habiticaTask.text}"`,
          async () => {
            this.logger.info(
              `Deleting Habitica todo (its OpenTodo task is no longer a plain todo): ${habiticaTask.text}`,
            );
            await this.habitica.deleteTask(habiticaTask._id);
            run.summary.deleted++;
          },
          run,
        );
      }
    }
  }

  // Completions since the last run that _syncClosedTasks didn't cover:
  // occurrences of recurring tasks, and tasks that never had a Habitica todo.
  // Returns false if any of them failed.
  async _syncCompletions(completions, run) {
    let ok = true;
    for (const task of completions) {
      if (!task.completed_at || task.skipped || task.sample) {
        continue;
      }
      // An occurrence may not carry its series' project, so check both.
      const series = task.series_id
        ? run.tasksById.get(String(task.series_id))
        : undefined;
      if (
        this._isDeleted(task, run) ||
        this._isIgnored(task, run) ||
        (series && this._isIgnored(series, run))
      ) {
        continue;
      }
      const key = completionKey(task);
      if (run.scored.has(key)) continue;

      // A habit check-in is an occurrence record of a habit series. Accept the
      // flag on either, since a record may not copy it from its series.
      if (task.habit || series?.habit) {
        const name = title(series || task);
        ok =
          (await this._attempt(
            `score the habit "${name}"`,
            async () => {
              if (await this._scoreHabit(name, run)) {
                run.summary.habitsScored++;
              }
              run.scored.add(key);
            },
            run,
          )) && ok;
      } else if (task.series_id || task.recurrence) {
        const name = title(series || task);
        ok =
          (await this._attempt(
            `score the daily for "${name}"`,
            async () => {
              if (await this._scoreDaily(name, run)) {
                run.summary.dailiesScored++;
              }
              run.scored.add(key);
            },
            run,
          )) && ok;
      } else if (
        this._isTodo(task, run) &&
        !run.owned.has(openTodoAlias(task.id))
      ) {
        const wanted = this._habiticaTodo(task, openTodoAlias(task.id), run);
        ok =
          (await this._attempt(
            `create and score Habitica todo "${wanted.text}"`,
            async () => {
              this.logger.info(
                `Creating and scoring Habitica todo (completed in OpenTodo before it was synced): ${wanted.text}`,
              );
              await this.habitica.createTask(wanted);
              await this.habitica.scoreTask(wanted.alias);
              run.scored.add(key);
              run.summary.created++;
              run.summary.scored++;
            },
            run,
          )) && ok;
      }
    }
    return ok;
  }

  // Mirrors Todoist's daily goal: once at least `dailyGoal` tasks were
  // completed on the server's "today" (in the account's timezone), score the
  // configured Habitica task — at most once per day. Failures are logged,
  // never abort the sync, and the day is only recorded once the task was
  // scored, so a failed run retries on the next one. Returns the day to
  // remember in state, or the previous value when nothing was scored.
  async _checkDailyGoal(tasks, run, state) {
    if (!(this.dailyGoal > 0)) return state.lastDailyGoal;

    let context;
    try {
      context = await this.openTodo.getHabits();
    } catch (err) {
      this.logger.error("Failed to fetch the OpenTodo day context:", err);
      return state.lastDailyGoal;
    }
    const today = context.today;
    if (!today) {
      this.logger.warn(
        "OpenTodo daily goal: the server did not report today's date",
      );
      return state.lastDailyGoal;
    }

    const count = this._countCompletions(
      tasks,
      run,
      context.timezone,
      (day) => day === today,
    );
    this.logger.info(
      `OpenTodo daily goal: ${count} of ${this.dailyGoal} completions on ${today}`,
    );
    if (count < this.dailyGoal) return state.lastDailyGoal;
    // Both sides are YYYY-MM-DD, so a string compare orders the days.
    if (state.lastDailyGoal && today <= state.lastDailyGoal) {
      return state.lastDailyGoal;
    }

    const match =
      findByTitle(run.dailies, this.dailyGoalTaskName) ||
      findByTitle(run.habits, this.dailyGoalTaskName);
    if (!match) {
      this.logger.warn(
        `OpenTodo daily goal reached but no Habitica task is called "${this.dailyGoalTaskName}"`,
      );
      return state.lastDailyGoal;
    }

    const scored = await this._attempt(
      `score the daily goal "${this.dailyGoalTaskName}"`,
      async () => {
        this.logger.info(
          `Scoring Habitica daily goal (${count} OpenTodo completions on ${today}): ${match.text}`,
        );
        // A 401 means the goal task is already completed on Habitica today,
        // which counts as reached — _scoreTask records that instead of
        // throwing, so the day is remembered and not retried forever.
        if (await this._scoreTask(match)) {
          run.summary.dailyGoalScored++;
        }
      },
      run,
    );
    return scored ? today : state.lastDailyGoal;
  }

  // Like the daily goal, but for a calendar week (Monday–Sunday, in the
  // account's timezone): once at least `weeklyGoal` tasks were completed
  // during the week, score the configured Habitica task — at most once per
  // week. Failures are logged, never abort the sync, and the week is only
  // recorded once the task was scored, so a failed run retries on the next
  // one. Returns the week to remember in state (its Monday's date), or the
  // previous value when nothing was scored.
  async _checkWeeklyGoal(tasks, run, state) {
    if (!(this.weeklyGoal > 0)) return state.lastWeeklyGoal;

    let context;
    try {
      context = await this.openTodo.getHabits();
    } catch (err) {
      this.logger.error("Failed to fetch the OpenTodo day context:", err);
      return state.lastWeeklyGoal;
    }
    const today = context.today;
    if (!today) {
      this.logger.warn(
        "OpenTodo weekly goal: the server did not report today's date",
      );
      return state.lastWeeklyGoal;
    }

    const { weekStart, weekEnd } = this._weekRange(today);
    const count = this._countCompletions(
      tasks,
      run,
      context.timezone,
      (day) => day >= weekStart && day <= weekEnd,
    );
    this.logger.info(
      `OpenTodo weekly goal: ${count} of ${this.weeklyGoal} completions between ${weekStart} and ${weekEnd}`,
    );
    if (count < this.weeklyGoal) return state.lastWeeklyGoal;
    // Both sides are YYYY-MM-DD, so a string compare orders the weeks.
    if (state.lastWeeklyGoal && weekStart <= state.lastWeeklyGoal) {
      return state.lastWeeklyGoal;
    }

    const match =
      findByTitle(run.dailies, this.weeklyGoalTaskName) ||
      findByTitle(run.habits, this.weeklyGoalTaskName);
    if (!match) {
      this.logger.warn(
        `OpenTodo weekly goal reached but no Habitica task is called "${this.weeklyGoalTaskName}"`,
      );
      return state.lastWeeklyGoal;
    }

    const scored = await this._attempt(
      `score the weekly goal "${this.weeklyGoalTaskName}"`,
      async () => {
        this.logger.info(
          `Scoring Habitica weekly goal (${count} OpenTodo completions between ${weekStart} and ${weekEnd}): ${match.text}`,
        );
        // A 401 means the goal task is already completed on Habitica today,
        // which counts as reached — _scoreTask records that instead of
        // throwing, so the week is remembered and not retried forever.
        if (await this._scoreTask(match)) {
          run.summary.weeklyGoalScored++;
        }
      },
      run,
    );
    return scored ? weekStart : state.lastWeeklyGoal;
  }

  // The Monday and Sunday (both YYYY-MM-DD) of the calendar week containing
  // `today` (YYYY-MM-DD), computed with UTC date arithmetic so the account's
  // timezone never enters the picture.
  _weekRange(today) {
    const date = new Date(`${today}T00:00:00Z`);
    const day = date.getUTCDay(); // 0 = Sunday
    const monday = new Date(date);
    monday.setUTCDate(date.getUTCDate() + (day === 0 ? -6 : 1 - day));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return {
      weekStart: monday.toISOString().slice(0, 10),
      weekEnd: sunday.toISOString().slice(0, 10),
    };
  }

  // Counts completions whose timestamp falls on a day matching `dayPredicate`
  // in the account's timezone. Plain todos, subtasks, recurring occurrences
  // and habit check-ins all count; skipped, sample, deleted and ignored
  // tasks don't. An occurrence may not carry its series' project, so check
  // both.
  _countCompletions(tasks, run, timezone, dayPredicate) {
    const formatter = this._dayFormatter(timezone);
    let count = 0;
    for (const task of tasks) {
      if (!task.completed_at || task.skipped || task.sample) continue;
      const series = task.series_id
        ? run.tasksById.get(String(task.series_id))
        : undefined;
      if (
        this._isDeleted(task, run) ||
        this._isIgnored(task, run) ||
        (series && this._isIgnored(series, run))
      ) {
        continue;
      }
      if (dayPredicate(formatter.format(new Date(task.completed_at)))) count++;
    }
    return count;
  }

  // Formats a timestamp as YYYY-MM-DD in the account's timezone. The API
  // exposes no server offset, so an empty timezone means UTC.
  _dayFormatter(timezone) {
    const options = {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    };
    try {
      return new Intl.DateTimeFormat("en-CA", options);
    } catch {
      return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" });
    }
  }

  // Scores a Habitica task, treating a 401 as "already completed today".
  // Habitica rejects scoring a daily/todo that is already completed today with
  // a 401 ("sessionOutdated"); that is not a failure for us — the completion
  // is recorded — so we log it and return false instead of throwing and
  // retrying the same completion forever. Habits have no such guard. This 401
  // cannot be an auth problem: the authenticated task listings are fetched
  // before any scoring runs. Returns true if scored, false if already done.
  async _scoreTask(task) {
    try {
      await this.habitica.scoreTask(task._id);
      return true;
    } catch (err) {
      if (err.cause?.response?.status === 401) {
        this.logger.info(
          `Habitica ${task.type || "task"} "${task.text}" is already completed today; skipping`,
        );
        return false;
      }
      throw err;
    }
  }

  // Scores the Habitica habit with this title, else the daily with this
  // title, else the configured fallback. Returns false if none exists.
  async _scoreHabit(name, run) {
    const match =
      findByTitle(run.habits, name) || findByTitle(run.dailies, name);
    if (match) {
      this.logger.info(
        `Scoring Habitica ${match.type || "task"}: ${match.text}`,
      );
      return this._scoreTask(match);
    }
    if (this.unmatchedHabitTask) {
      const fallback =
        run.habits.find((t) => t.text === this.unmatchedHabitTask) ||
        run.dailies.find((t) => t.text === this.unmatchedHabitTask);
      if (fallback) {
        this.logger.info(
          `No Habitica habit or daily called "${name}", scoring ${fallback.text}`,
        );
        return this._scoreTask(fallback);
      }
      this.logger.warn(
        `Unmatched habit task not found in Habitica: ${this.unmatchedHabitTask}`,
      );
      return false;
    }
    this.logger.warn(
      `OpenTodo habit checked in but no Habitica habit or daily is called "${name}"`,
    );
    return false;
  }

  // Scores the Habitica daily with this title, or the configured fallback
  // task. Returns false if neither exists.
  async _scoreDaily(name, run) {
    const daily = findByTitle(run.dailies, name);
    if (daily) {
      this.logger.info(`Scoring Habitica daily: ${daily.text}`);
      return this._scoreTask(daily);
    }
    if (this.unmatchedDailyTask) {
      const fallback =
        run.dailies.find((t) => t.text === this.unmatchedDailyTask) ||
        run.habits.find((t) => t.text === this.unmatchedDailyTask);
      if (fallback) {
        this.logger.info(
          `No Habitica daily called "${name}", scoring ${fallback.text}`,
        );
        return this._scoreTask(fallback);
      }
      this.logger.warn(
        `Unmatched daily task not found in Habitica: ${this.unmatchedDailyTask}`,
      );
      return false;
    }
    this.logger.warn(
      `Recurring OpenTodo task completed but no Habitica daily is called "${name}"`,
    );
    return false;
  }
};
