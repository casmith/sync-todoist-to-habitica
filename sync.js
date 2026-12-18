"use strict";

const moment = require("moment"),
  jsonFile = require("jsonfile");
const { isTodoistAlias } = require("./aliases");

// Pre-base32 Todoist task IDs were short numeric strings (~10 digits). Newer
// IDs are base32 (mixed case + digits). Habitica tasks created before the
// switchover store the legacy ID as their alias, and Todoist's API no longer
// exposes any link from legacy -> new IDs, so we fall back to content matching
// to migrate them.
const LEGACY_TODOIST_ID = /^\d+$/;

module.exports = class Sync {
  constructor(todoist, habitica, logger, config) {
    this.priorityMap = {
      1: 0.1,
      2: 1,
      3: 1.5,
      4: 2,
    };
    this.habitica = habitica;
    this.logger = logger;
    this.todoist = todoist;
    this.config = config;
  }

  async sync(lastRun) {
    this.logger.info("*** SYNC STARTED ***");
    this.config.append = function (key, obj) {
      this[key] = obj;
      return this;
    };
    const config = this.config;
    lastRun = lastRun || {};
    config.lastRun = lastRun;
    return this.getHabiticaTasks(config)
      .then(() => this.getProjects(config))
      .then((config) => this.getSyncData(config, lastRun.syncToken))
      .then((config) => this.migrateLegacyAliases(config))
      .then((config) => this.scoreCompletedTasks(config))
      .then((config) => this.updateDailies(config))
      .then((config) => this.updateTasks(config))
      .then((config) => this.handleOrphanedTasks(config))
      .then((config) => this.checkDailyGoal(config))
      .then((config) => this.checkWeeklyGoal(config))
      .then((config) => this.syncChecklistItems(config));
  }

  async migrateLegacyAliases(config) {
    const habiticaTasks = config.habiticaTasks || [];
    const todoistLookup = config.todoistLookup || {};

    const legacyByContent = new Map();
    for (const h of habiticaTasks) {
      if (!h || !h.alias || !LEGACY_TODOIST_ID.test(String(h.alias))) continue;
      const key = (h.text || "").trim();
      if (!key) continue;
      if (!legacyByContent.has(key)) legacyByContent.set(key, []);
      legacyByContent.get(key).push(h);
    }
    if (legacyByContent.size === 0) return config;

    const todoistByContent = new Map();
    for (const t of Object.values(todoistLookup)) {
      if (!t || !t.content || t.is_deleted) continue;
      const key = t.content.trim();
      if (!todoistByContent.has(key)) todoistByContent.set(key, []);
      todoistByContent.get(key).push(t);
    }

    const aliasedTodoistIds = new Set(
      habiticaTasks
        .filter((h) => h && isTodoistAlias(h.alias))
        .map((h) => String(h.alias)),
    );

    let migrated = 0;
    for (const [content, candidates] of legacyByContent) {
      if (candidates.length !== 1) continue;
      const matches = (todoistByContent.get(content) || []).filter(
        (t) => !aliasedTodoistIds.has(String(t.id)),
      );
      if (matches.length !== 1) continue;

      const habiticaTask = candidates[0];
      const oldAlias = String(habiticaTask.alias);
      const newAlias = String(matches[0].id);
      try {
        await this.habitica.updateTaskAlias(habiticaTask._id, newAlias);
        habiticaTask.alias = newAlias;
        if (config.aliases) {
          delete config.aliases[oldAlias];
          config.aliases[newAlias] = habiticaTask._id;
        }
        aliasedTodoistIds.delete(oldAlias);
        aliasedTodoistIds.add(newAlias);
        migrated++;
        this.logger.info(
          `Migrated habitica alias for "${content}": ${oldAlias} -> ${newAlias}`,
        );
      } catch (e) {
        this.logger.error(
          `Failed to migrate alias for "${content}" (${oldAlias} -> ${newAlias})`,
          e,
        );
      }
    }
    if (migrated > 0) {
      this.logger.info(`Migrated ${migrated} legacy habitica alias(es)`);
    }
    return config;
  }

  findOrphanedHabiticaTasks(config) {
    const todoistIds = new Set(
      Object.keys(config.todoistLookup || {}).map(String),
    );
    const activeContent = new Set(
      Object.values(config.todoistLookup || {})
        .filter((t) => t && t.content && !t.is_deleted)
        .map((t) => t.content.trim()),
    );
    const orphans = [];
    for (const task of config.habiticaTasks || []) {
      // Only tasks this sync created can be orphans. Tasks from other sources
      // (e.g. OpenTodo) or with hand-set aliases are none of its business.
      if (!task || !isTodoistAlias(task.alias)) continue;
      const alias = String(task.alias);
      if (LEGACY_TODOIST_ID.test(alias)) {
        // Migration runs first; if a legacy alias is still here, no unique
        // content match was found. If the content doesn't match ANY active
        // Todoist task, the source is gone (deleted or completed outside the
        // sync window) and this is a deletion candidate. If it matches one
        // ambiguously, leave it alone — we can't tell which task is which.
        const text = (task.text || "").trim();
        if (text && !activeContent.has(text)) {
          orphans.push({ task, reason: "legacy-unmigrated" });
        }
      } else if (!todoistIds.has(alias)) {
        orphans.push({ task, reason: "missing" });
      }
    }
    return orphans;
  }

  async handleOrphanedTasks(config) {
    const orphans = this.findOrphanedHabiticaTasks(config);
    if (orphans.length === 0) {
      return config;
    }
    const baseAction = (config.habiticaOrphanAction || "log").toLowerCase();
    const legacyAction = (
      config.habiticaLegacyOrphanAction ||
      config.habiticaOrphanAction ||
      "log"
    ).toLowerCase();
    for (const { task: orphan, reason } of orphans) {
      const id = orphan._id || orphan.id;
      const isLegacy = reason === "legacy-unmigrated";
      const action = isLegacy ? legacyAction : baseAction;
      const detail = isLegacy
        ? "legacy alias couldn't be migrated, no content match in active todoist tasks - candidate for deletion"
        : "no matching todoist task";
      this.logger.warn(
        `Orphaned habitica task (${detail}): [${id}] ${orphan.text} (alias: ${orphan.alias})`,
      );
      if (action === "score") {
        try {
          await this.habitica.scoreTask(id);
          this.logger.info(`Scored orphaned task: ${orphan.text}`);
        } catch (e) {
          this.logger.error(`Failed to score orphaned task: ${orphan.text}`, e);
        }
      } else if (action === "delete") {
        try {
          await this.habitica.deleteTask(id);
          this.logger.info(`Deleted orphaned task: ${orphan.text}`);
        } catch (e) {
          this.logger.error(
            `Failed to delete orphaned task: ${orphan.text}`,
            e,
          );
        }
      }
    }
    return config;
  }

  getHabiticaTasks(config) {
    this.logger.info("Getting habitica tasks");
    return this.habitica
      .listTasks()
      .then((tasks) => {
        this.logger.info("Loaded tasks");
        config.habiticaTasks = tasks;
        config.aliases = tasks.reduce((acc, task) => {
          acc[task.alias] = task._id;
          return acc;
        }, {});
      })
      .then(() => {
        return this.habitica.listDailies().then((dailies) => {
          this.logger.info("Loaded dailies");
          config.habiticaDailies = dailies;
        });
      })
      .then(() => {
        return this.habitica.listTasks("habits").then((habits) => {
          this.logger.info("Loaded habits");
          config.habiticaHabits = habits;
        });
      })
      .then(() => {
        this.logger.info("Finished loading habitica tasks");
        return config;
      });
  }

  getProjects(config) {
    return this.todoist
      .listProjects()
      .then((projects) => config.append("projects", projects));
  }

  getSyncData(config, syncToken) {
    config.todoistLookup = {};
    return this.todoist
      .sync(syncToken)
      .then((sync) => {
        this.logger.info("Sync response keys:", Object.keys(sync));
        config.sync = sync;
        config.sync.checklistItems = sync.items.filter(
          (item) => item.parent_id,
        );

        // TODO: normalize the data structure so it confirms with the task list below
        config.sync.items.forEach((i) => (config.todoistLookup[i.id] = i));

        return config;
      })
      .then((config) => {
        this.logger.info("Fetching all todoist tasks");
        return this.todoist.listTasks(syncToken).then((tasks) => {
          tasks.forEach((i) => (config.todoistLookup[i.id] = i));
          config.todoistTasks = tasks;
          return config;
        });
      });
  }

  async scoreCompletedTasks(config) {
    const sync = config.sync;
    const items = sync.items
      .filter((item) => !item.parent_id)
      .filter((item) => item.checked);

    for (const item of items) {
      this.logger.info("Scoring task", item.id, item.content);
      try {
        await this.habitica.scoreTask(item.id);
      } catch (e) {
        this.logger.error("Failed to score a task: " + item.content, e);
      }
    }
    return config.append(
      "items",
      sync.items.filter((item) => !item.checked),
    );
  }

  updateDailies(config) {
    const isProjectAllowed = this.filterIgnoredProjects(config);
    return Promise.all(
      config.items
        .filter(isProjectAllowed)
        .filter(this.todoist.isTaskRecurring)
        .map((item) => {
          // if the recurring task's due date is in the future, this means it was probably completed
          // unless it was simply created with a future due date
          const dueDate = item?.due?.date;
          if (dueDate && moment(dueDate).isAfter(moment())) {
            // try to find a matching "daily" in habitica and score it
            const task = config.habiticaDailies.find(
              (i) =>
                i.text.toLowerCase().trim() ===
                item.content.toLowerCase().trim(),
            );
            if (task) {
              this.logger.info("Scoring daily task", task.text);
              return this.habitica
                .scoreTask(task._id)
                .catch((e) =>
                  this.logger.error(
                    "Failed to score a task: " + item.content,
                    e,
                  ),
                );
            } else if (config.todoist.unmatchedDailyTask) {
              return this.scoreTaskByName(
                config,
                config.todoist.unmatchedDailyTask,
              ).catch((e) => {
                this.logger.error("Failed to score unmatched daily task:" + e);
              });
            } else {
              this.logger.warn(
                `Recurring task completed but no daily could be found in habitica called [${item.content}]`,
              );
            }
          } else {
            this.logger.info(`Skipping newly-created daily [${item.content}]`);
          }
        }),
    ).then(() => config);
  }

  async updateTasks(config) {
    const isProjectAllowed = this.filterIgnoredProjects(config);

    let items = config.items
      .filter(isProjectAllowed)
      .filter((t) => !t.parent_id)
      .filter((t) => !this.todoist.isTaskRecurring(t));

    for (const item of items) {
      const aliases = config.habiticaTasks.map((t) => t.alias);
      if (item.is_deleted) {
        let checklistItem = null;
        let habiticaTask = null;
        this.config.habiticaTasks.forEach((t) => {
          const checklistPrefix = `[${item.id}]`;
          const found =
            isTodoistAlias(t.alias) &&
            t.checklist &&
            t.checklist.find((li) => li.text.includes(checklistPrefix));
          if (found) {
            checklistItem = found;
            habiticaTask = t;
            return false;
          }
        });
        if (checklistItem) {
          await this.habitica.deleteChecklistItem(
            habiticaTask.id,
            checklistItem.id,
          );
        } else {
          await this.deleteTask(item);
        }
      } else if (aliases.includes(item.id + "")) {
        await this.updateTask(item, config.aliases[item.id]);
      } else {
        if (!item.parent_id) {
          // don't create new tasks in habitica which are subtasks in todoist = those should be checklist items!
          try {
            const newItem = await this.createTask(item);
            this.config.habiticaTasks.push(newItem);
          } catch (e) {
            this.logger.error("Failed to create task: " + item.content, e);
          }
        } else {
          this.logger.info("skipping child task", item.content);
        }
      }
    }
    return config;
  }

  checkDailyGoal(config) {
    const stats = config.sync.stats;
    const user = config.sync.user;
    if (!stats || !user) {
      this.logger.info(
        "Skipping daily goal check (no stats/user in sync response)",
      );
      return Promise.resolve(config);
    }
    const lastRun = config.lastRun;
    const goal = user.daily_goal;
    const today = moment(stats["days_items"][0].date);
    const lastDailyGoal = lastRun.lastDailyGoal;
    const completed = stats["days_items"][0].total_completed;
    this.logger.info(
      "Daily goal: [" + goal + "] Completed: [" + completed + "]",
    );
    if (
      completed >= goal &&
      (!lastDailyGoal || today.isAfter(lastRun.lastDailyGoal, "d"))
    ) {
      return Promise.resolve(this.scoreDailyGoalTask(config, today)).then(
        () => config,
      );
    }
    return Promise.resolve(config);
  }

  /**
   * Checks whether this week's completions reached the configured weekly
   * goal and, if so, scores the weekly goal task at most once per week.
   *
   * Todoist has no weekly goal of its own (unlike daily_goal), so the
   * threshold comes from config; 0 (the default) disables the check. The
   * count is the sum of total_completed over the days of the current
   * Monday–Sunday week, taken from the sync response's days_items.
   */
  checkWeeklyGoal(config) {
    const goal = this.config.weeklyGoal;
    if (!goal) return Promise.resolve(config);
    const stats = config.sync && config.sync.stats;
    const daysItems = stats && stats["days_items"];
    if (!daysItems || !daysItems.length) {
      this.logger.info(
        "Skipping weekly goal check (no stats in sync response)",
      );
      return Promise.resolve(config);
    }
    const weekStart = moment().startOf("isoWeek");
    const weekId = weekStart.format("YYYY-MM-DD");
    if (config.lastRun.lastWeeklyGoal === weekId) {
      return Promise.resolve(config);
    }
    const weekEnd = weekStart.clone().add(7, "days");
    const completed = daysItems
      .filter((day) => {
        const date = moment(day.date);
        return !date.isBefore(weekStart, "d") && date.isBefore(weekEnd, "d");
      })
      .reduce((sum, day) => sum + (day.total_completed || 0), 0);
    this.logger.info(
      "Weekly goal: [" + goal + "] Completed: [" + completed + "]",
    );
    if (completed >= goal) {
      return Promise.resolve(this.scoreWeeklyGoalTask(config, weekId)).then(
        () => config,
      );
    }
    return Promise.resolve(config);
  }

  createHabiticaTask(todoistTask) {
    const todoistDate = todoistTask.due_date_utc;
    const dueDate = todoistDate && moment(todoistDate).format();
    return {
      type: "todo",
      text: todoistTask.content,
      alias: todoistTask.id,
      priority: this.priorityMap[todoistTask.priority],
      date: dueDate,
    };
  }

  createTask(todoistTask) {
    this.logger.info("Creating new habitica task: " + todoistTask.content);
    return this.habitica.createTask(this.createHabiticaTask(todoistTask));
  }

  deleteTask(task) {
    this.logger.info("Deleting habitica task: " + task.content);
    return this.habitica
      .deleteTask(task.id)
      .catch((e) =>
        this.logger.warn(
          `Task ${task.id} wasn't deleted because it doesn't exist`,
          e,
        ),
      );
  }

  filterIgnoredProjects(config) {
    const projectsByName = Object.fromEntries(
      (config.projects || []).map((p) => [p.name, p]),
    );
    const ignoreProjectIds = config.ignoreProjects.map(
      (projectName) => projectsByName[projectName].id,
    );
    return function (item) {
      return !ignoreProjectIds.includes(item.project_id);
    };
  }

  findRootTask(todoistTask) {
    let task = todoistTask;
    let parentId = todoistTask.parent || todoistTask.parent_id;
    while (parentId) {
      task = this.config.todoistLookup[parentId];
      if (!task) {
        throw Error(`Task not found for parentId [${parentId}]`);
      }
      parentId = task.parent || task.parent_id;
    }
    return task;
  }

  syncChecklistItems(config) {
    const checklistItems = config.sync.checklistItems || [];

    return Promise.all(
      checklistItems.map((todoistItem) => {
        const parentTask = this.findRootTask(todoistItem);
        const taskId = parentTask.id;
        const habiticaTask = config.habiticaTasks.find(
          (i) => i && i.alias == parentTask.id,
        );
        if (!habiticaTask) {
          this.logger.warn(
            "Could not find a habitica task for todoist item",
            parentTask.id,
          );
          return;
        }
        const checklist = habiticaTask.checklist;
        const content = this.createChecklistItem(todoistItem);
        const habiticaChecklistItem = checklist.find((item) =>
          item.text.includes(`[${todoistItem.id}]`),
        );
        if (habiticaChecklistItem) {
          const itemId = habiticaChecklistItem.id;
          if (todoistItem.is_deleted) {
            return this.habitica.deleteChecklistItem(taskId, itemId);
          } else {
            this.logger.info("Updating checklist item");
            return this.habitica
              .updateChecklistItem(taskId, itemId, content)
              .then(() => {
                if (todoistItem.checked && !habiticaChecklistItem.completed) {
                  return this.habitica.scoreChecklistItem(taskId, itemId);
                }
              });
          }
        } else {
          this.logger.info("creating checklist item");

          const staleTask = config.habiticaTasks.find(
            (t) => t.alias == todoistItem.id,
          );

          // if the task exists, delete it
          if (staleTask) {
            // found a task that was converted to a checklist item, so we need to delete it
            this.logger.info(
              `Detected task that was converted to a subtask - deleting (${staleTask._id}).`,
            );
            return (
              todoistItem.is_deleted ||
              this.habitica
                .deleteTask(staleTask._id)
                .then(() => this.habitica.createChecklistItem(taskId, content))
            );
          } else {
            return (
              todoistItem.is_deleted ||
              this.habitica.createChecklistItem(taskId, content)
            );
          }
        }
      }),
    ).then(() => config);
  }

  scoreDailyGoalTask(config, today) {
    const taskName = this.config.dailyGoalTaskName || "Todoist: Daily Goal";
    return this.scoreTaskByName(config, taskName)
      .then((task) => {
        this.logger.info(`Daily goal reached! Scored ${taskName}`, task._id);
        config.lastRun.lastDailyGoal = today;
      })
      .catch((e) => this.logger.error("Failed to score daily goal task", e));
  }

  scoreWeeklyGoalTask(config, weekId) {
    const taskName = this.config.weeklyGoalTaskName || "Todoist: Weekly Goal";
    return this.scoreTaskByName(config, taskName)
      .then((task) => {
        this.logger.info(`Weekly goal reached! Scored ${taskName}`, task._id);
        config.lastRun.lastWeeklyGoal = weekId;
      })
      .catch((e) => this.logger.error("Failed to score weekly goal task", e));
  }

  scoreTaskByName(config, taskName) {
    const task =
      config.habiticaDailies.find((t) => t.text === taskName) ||
      config.habiticaHabits.find((t) => t.text === taskName);
    if (task) {
      return this.habitica.scoreTask(task._id).then((ignored) => task);
    } else {
      return Promise.reject(`${taskName} not found`);
    }
  }

  /**
   * Generates the checklist item text for habitica from a todoist task
   *
   * The text will be in the form "[id] content", e.g., "[2342342342] walk the dog"
   */
  createChecklistItem(todoistTask) {
    return `[${todoistTask.id}] ${todoistTask.content}`;
  }

  updateTask(todoistTask) {
    this.logger.info("Updating habitica task:" + todoistTask.content);
    if (!!todoistTask.parent) {
      // delete tasks in habitica which have become child tasks in todoist
      return this.deleteTask(todoistTask);
    } else {
      return this.habitica.updateTask(this.createHabiticaTask(todoistTask));
    }
  }
};
