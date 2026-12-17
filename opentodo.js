"use strict";

const axios = require("axios");

// Fail requests that get no response instead of hanging the sync forever.
const REQUEST_TIMEOUT_MS = 60 * 1000;

/**
 * Read-only client for the OpenTodo HTTP API (https://open-todo.app/docs/api).
 * A token with "read" scope is enough for everything here.
 */
module.exports = class OpenTodo {
  constructor(myAxios, logger = console) {
    this.axios = myAxios;
    this.logger = logger;
  }

  static from(baseUrl, token, logger = console) {
    return new OpenTodo(
      axios.create({
        baseURL: `${baseUrl.replace(/\/+$/, "")}/api/v1`,
        headers: { Authorization: `Bearer ${token}` },
        timeout: REQUEST_TIMEOUT_MS,
      }),
      logger,
    );
  }

  _requestError(err) {
    const config = err.config || {};
    const method = (config.method || "").toUpperCase();
    const url = config.url || "unknown";
    const apiError = err.response?.data?.error;
    const status = err.response
      ? `${err.response.status} ${apiError?.code || err.response.statusText}`
      : err.message;
    const error = new Error(`OpenTodo ${method} ${url} failed: ${status}`, {
      cause: err,
    });
    if (err.response) {
      error.statusCode = err.response.status;
    }
    return error;
  }

  async _get(url, params) {
    try {
      const response = await this.axios.get(url, { params });
      return response.data;
    } catch (err) {
      throw this._requestError(err);
    }
  }

  /**
   * Lists tasks. With `completedAfter` (Unix ms), returns only tasks completed
   * since then, including the occurrence records of recurring tasks.
   */
  async listTasks({ includeDeleted = false, completedAfter } = {}) {
    const params = {};
    if (includeDeleted) params.include_deleted = "true";
    if (completedAfter !== undefined) params.completed_after = completedAfter;
    const data = await this._get("/tasks", params);
    return data.tasks || [];
  }

  /** Returns the task, or null if it doesn't exist (e.g. purged from Trash). */
  async getTask(id) {
    try {
      const data = await this._get(`/tasks/${encodeURIComponent(id)}`);
      return data.task || data;
    } catch (err) {
      if (err.statusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  async listProjects({ includeDeleted = false } = {}) {
    const params = includeDeleted ? { include_deleted: "true" } : {};
    const data = await this._get("/projects", params);
    return data.projects || [];
  }

  /** The habits endpoint also carries the server's date context:
   * { habits, today, timezone, server_time }. A read-scope token suffices. */
  async getHabits() {
    const data = await this._get("/habits");
    return {
      habits: data.habits || [],
      today: data.today,
      timezone: data.timezone || "",
      server_time: data.server_time,
    };
  }
};
