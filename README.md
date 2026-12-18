# todoist-habitica-sync

[![codecov](https://codecov.io/gh/casmith/sync-todoist-to-habitica/branch/master/graph/badge.svg?token=ODO5BC1ZEP)](https://codecov.io/gh/casmith/sync-todoist-to-habitica)

A utility for syncing tasks from [Todoist](https://todoist.com) and/or
[OpenTodo](https://open-todo.app) to [Habitica](https://habitica.com).

This is not created by, affiliated with, or supported by Doist or OpenTodo.

## Requirements

- Node.js 24 or newer
- A Habitica account
- A Todoist account, an OpenTodo instance, or both

## Usage

```shell
$ git clone git@github.com:casmith/todoist-habitica-sync.git
$ cd todoist-habitica-sync/
$ npm install
$ cp config.json.example config.json # edit config.json with your favorite editor and add the habitica and todoist api credentials
$ node index.js
```

That's it! You can configure it to run on a schedule with something like crontab.

Instead of `config.json`, the credentials can come from environment variables:
`HABITICA_API_USER` and `HABITICA_API_KEY`, plus `TODOIST_API_TOKEN` and/or
`OPENTODO_URL` and `OPENTODO_API_TOKEN` (see [OpenTodo](#opentodo)). When both
sources are configured, each sync runs Todoist first, then OpenTodo. If one
fails, the other still runs.

## OpenTodo

OpenTodo tasks sync to Habitica alongside, or instead of, Todoist. Use an
OpenTodo API token with **Read** access (Settings → Integrations → API tokens);
the sync never writes to OpenTodo.

```json
{
  "habitica": { "apiUser": "", "apiKey": "" },
  "opentodo": {
    "url": "https://todo.example.com",
    "token": "ot_...",
    "ignoreProjects": ["Someday"],
    "ignoreProjectIds": ["12"]
  }
}
```

| `config.json`                 | Environment variable             | Description                                                                                           |
| ----------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `opentodo.url`                | `OPENTODO_URL`                   | Your OpenTodo instance, e.g. `https://todo.example.com`.                                              |
| `opentodo.token`              | `OPENTODO_API_TOKEN`             | API token with Read access.                                                                           |
| `opentodo.ignoreProjects`     |                                  | Names of OpenTodo projects whose tasks aren't synced.                                                 |
| `opentodo.ignoreProjectIds`   | `OPENTODO_IGNORE_PROJECT_IDS`    | IDs of OpenTodo projects whose tasks aren't synced (comma-separated in the env var).                  |
| `opentodo.unmatchedDailyTask` | `OPENTODO_UNMATCHED_DAILY_TASK`  | Habitica daily or habit to score when a recurring task has no daily with the same name.               |
| `opentodo.unmatchedHabitTask` | `OPENTODO_UNMATCHED_HABIT_TASK`  | Habitica habit or daily to score when an OpenTodo habit has no habit or daily with the same name.     |
| `opentodo.dailyGoal`          | `OPENTODO_DAILY_GOAL`            | How many completions in a day earn the daily goal task. `0` (the default) disables the check.         |
| `opentodo.dailyGoalTaskName`  | `OPENTODO_DAILY_GOAL_TASK_NAME`  | Habitica daily or habit to score when the daily goal is reached (default `"OpenTodo: Daily Goal"`).   |
| `opentodo.weeklyGoal`         | `OPENTODO_WEEKLY_GOAL`           | How many completions in a week earn the weekly goal task. `0` (the default) disables the check.       |
| `opentodo.weeklyGoalTaskName` | `OPENTODO_WEEKLY_GOAL_TASK_NAME` | Habitica daily or habit to score when the weekly goal is reached (default `"OpenTodo: Weekly Goal"`). |
| `opentodo.dryRun`             | `OPENTODO_DRY_RUN`               | `true` to log what would change in Habitica without changing it (see below).                          |

To find a project's ID, list your projects:

```shell
curl -s -H "Authorization: Bearer $OPENTODO_API_TOKEN" \
  "$OPENTODO_URL/api/v1/projects" | jq '.projects[] | {id, name}'
```

Tasks in an ignored project are left out entirely: they don't become todos,
and completing them, recurring ones included, scores nothing. If a project
is ignored after its tasks were synced, their Habitica todos are deleted on
the next sync.

### What syncs

- **Open tasks** become Habitica todos, and stay up to date when their title,
  priority (1 → hard, 2 → medium, 3 → easy, 4 → trivial) or due date change.
- **Completing** a task scores its todo. **Reopening** it reopens the todo and
  takes the reward back. **Deleting** it, or its project, deletes the todo.
- **Recurring tasks** score the Habitica daily with the same name (ignoring
  case) when an occurrence is completed. Skipped occurrences don't count.
- **Habits**: checking in on an OpenTodo habit scores **+** on the Habitica
  habit with the same name (ignoring case), or failing that the daily with the
  same name. A check-in with the tiny version counts; skipped days don't.
  Taking a check-in back doesn't undo the score, and Habitica habits aren't
  created for you.
- A task created and completed between two syncs is created and scored, so it
  still earns its reward.
- A task that stops being a one-off (OpenTodo makes a habit by converting a
  task, or you add a repeat rule or make it a subtask) has its Habitica todo
  deleted, without scoring it. It comes back if the task becomes a one-off
  again.
- **Subtasks** become checklist items on their top-level task's Habitica todo,
  in OpenTodo's order (nested subtasks follow their parent), and are checked
  off when completed. Completing a subtask doesn't score anything by itself.
  The checklist mirrors OpenTodo, so items you add or check off in Habitica
  are reset the next time that task's subtasks change.

Each sync compares the current OpenTodo tasks with Habitica, so a missed run
or webhook is caught up on the next one. The first sync doesn't score tasks
completed before it ran.

### Daily goal

OpenTodo has no daily goal of its own, so one is configured here, mirroring
Todoist's: set `opentodo.dailyGoal` to a number and create the matching
Habitica task (a daily or habit named `OpenTodo: Daily Goal` by default,
changeable with `opentodo.dailyGoalTaskName`). Once that many tasks were
completed on the server's today — plain todos, subtasks, recurring
occurrences and habit check-ins all count; skipped, sample, deleted and
ignored-project tasks don't — the task is scored, at most once per day. The
day follows your OpenTodo account's timezone. Completions are counted from
the tasks the sync already loaded; the only extra request is the one that
supplies the server's date. A failed score is retried on the next sync
instead of failing it.

### Migrating from Todoist

If you move your tasks from Todoist to OpenTodo, the Habitica todos the
Todoist sync created are **adopted** by the OpenTodo sync instead of being
duplicated. They keep their history, and from then on they follow the
OpenTodo task, not the Todoist one. A Habitica todo is adopted when:

1. the OpenTodo task was imported from Todoist and its original Todoist ID
   matches the todo, or
2. failing that, exactly one Todoist-created Habitica todo and exactly one
   OpenTodo task share the same title.

Every adoption is logged. Suggested cutover:

1. Run once with `OPENTODO_DRY_RUN=true` and check the log: it lists every
   todo that would be created, adopted, scored or deleted.
2. Import from Todoist in OpenTodo with **Fetch from Todoist** (Settings →
   Data → Import data), which uses the Todoist API and keeps each task's
   Todoist ID. A backup or CSV import may not, leaving only title matches.
3. Run the sync. From now on, edit tasks only in OpenTodo. The Todoist import
   is a one-off, so later changes in Todoist don't reach OpenTodo.
4. When you're done with Todoist, remove its credentials.

Each sync only touches the Habitica tasks it created: Todoist's aliases are
Todoist IDs, and OpenTodo's start with `ot-`. Habitica tasks you created by
hand are left alone.

## Weekly goal

Neither source has a weekly goal of its own — Todoist's daily goal is set in
Todoist itself, and OpenTodo has no goal at all — so weekly goals are
configured here. Set a threshold and create the matching Habitica task (a
daily or habit); once that many tasks were completed during the current
calendar week (Monday–Sunday, in the account's timezone), the task is
scored — at most once per week. A failed score is logged and retried on the
next sync instead of failing it.

- **Todoist**: set `weeklyGoal` in `config.json` or `TODOIST_WEEKLY_GOAL`;
  `0` (the default) disables the check. The task is looked up by name —
  `Todoist: Weekly Goal` by default, changeable with `weeklyGoalTaskName` or
  `WEEKLY_GOAL_TASK_NAME` — among your dailies first, then habits. Completions
  are counted from the stats in the sync response, which report days in your
  Todoist account's timezone.
- **OpenTodo**: set `opentodo.weeklyGoal` in `config.json` or
  `OPENTODO_WEEKLY_GOAL`; `0` (the default) disables the check. The task is
  looked up by title, ignoring case — `OpenTodo: Weekly Goal` by default,
  changeable with `opentodo.weeklyGoalTaskName` or
  `OPENTODO_WEEKLY_GOAL_TASK_NAME` — among your dailies first, then habits.
  Completions are counted the same way as in the [daily
  goal](#daily-goal), and the week follows your OpenTodo account's timezone.

## Daemon mode

Instead of running once and exiting, the sync can run as a long-lived HTTP
server that syncs when asked: from a Todoist webhook, an HTTP request (e.g.
`curl` or a Kubernetes CronJob), and/or a built-in interval.

```shell
$ export SYNC_TRIGGER_TOKEN=$(openssl rand -hex 32)
$ node index.js --daemon      # or: MODE=daemon node index.js
```

Only one sync runs at a time. A trigger that arrives while a sync is running
queues **one** follow-up sync, which starts as soon as the current one
finishes; any further triggers until then are ignored, since the queued sync
will pick up their changes anyway.

### Settings

| Environment variable      | Default    | Description                                                                                                                    |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `MODE`                    | `once`     | `once` or `daemon`. Passing `--daemon` also selects daemon mode.                                                               |
| `SYNC_TRIGGER_TOKEN`      | (required) | Bearer token for `POST /sync` and `GET /status`. At least 32 characters. The daemon refuses to start without it.               |
| `TODOIST_CLIENT_SECRET`   | (unset)    | Client secret of your Todoist app, used to verify webhook signatures. The webhook endpoint only exists when this is set.       |
| `OPENTODO_WEBHOOK_SECRET` | (unset)    | Secret (`whsec_…`) of your OpenTodo webhook, used to verify its signatures. The webhook endpoint only exists when this is set. |
| `SYNC_INTERVAL_MINUTES`   | (unset)    | Sync automatically when this many minutes have passed since the last sync finished (whatever triggered it). Unset disables it. |
| `SYNC_ON_START`           | `true`     | Run a sync on startup, to pick up changes made while the daemon was down.                                                      |
| `PORT`                    | `8080`     | Port to listen on.                                                                                                             |

The usual configuration (`config.json` or the `HABITICA_*` / `TODOIST_*`
variables above) applies in daemon mode too.

### Endpoints

| Endpoint                  | Auth                    | Description                                                                               |
| ------------------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `POST /sync`              | `Bearer` token          | Request a sync. Responds `202` with `{"result": "started" \| "queued" \| "coalesced"}`.   |
| `POST /webhooks/todoist`  | Todoist HMAC signature  | Request a sync from a Todoist webhook. `404` unless `TODOIST_CLIENT_SECRET` is set.       |
| `POST /webhooks/opentodo` | OpenTodo HMAC signature | Request a sync from an OpenTodo webhook. `404` unless `OPENTODO_WEBHOOK_SECRET` is set.   |
| `GET /status`             | `Bearer` token          | Scheduler state, trigger counts, the last run's outcome, and the next interval sync time. |
| `GET /healthz`            | none                    | Liveness check. Never triggers a sync.                                                    |

Requests return immediately; they don't wait for the sync to finish. Every
accepted trigger gets a `202`, including ignored ones, so callers such as cron
jobs and Todoist don't treat them as failures. Sync failures are logged and
shown in `/status`; the daemon keeps running.

```shell
$ curl -X POST -H "Authorization: Bearer $SYNC_TRIGGER_TOKEN" http://localhost:8080/sync
{"result":"started"}
```

On `SIGTERM`/`SIGINT` the daemon stops accepting requests, drops any queued
sync, and waits for a running sync to finish before exiting.

### Todoist webhooks

Todoist delivers webhooks through a Todoist app, not your personal API token:

1. Create an app in the [Todoist App Management Console](https://developer.todoist.com/appconsole.html).
2. Set the webhook callback URL to `https://<your-host>/webhooks/todoist` and
   select the events to receive (the `item:*` events cover task changes).
3. Authorize your own Todoist account for the app once, through the app's
   OAuth flow. Todoist only sends webhooks for users who have authorized the
   app.
4. Set `TODOIST_CLIENT_SECRET` to the app's client secret.

The sync itself still uses `TODOIST_API_TOKEN`; the client secret is only used
to verify that webhook requests really come from Todoist. Todoist signs each
delivery with an HMAC-SHA256 of the request body keyed with the client secret;
requests with a missing or invalid signature are rejected with `401`.

Todoist sends a separate webhook for each change, so bursts (e.g. completing
a task with subtasks) collapse into at most two syncs.

### OpenTodo webhooks

1. In OpenTodo, go to Settings → Integrations → Webhooks and choose
   **Add webhook**.
2. Set the target URL to `http(s)://<your-host>/webhooks/opentodo` and select
   the `task.*` and `project.*` events, plus `import.completed` and
   `import.undone` (imports don't send task events, only these).
3. Copy the `whsec_…` secret (it's shown only once) into
   `OPENTODO_WEBHOOK_SECRET`.
4. Use **Send test** to check it: the daemon answers the `ping` without
   syncing, and logs `OpenTodo webhook received: ping`.

OpenTodo signs each delivery with an HMAC-SHA256 of its timestamp and body,
keyed with the secret. Requests with a missing or invalid signature, or a
timestamp more than five minutes away from the daemon's clock, are rejected
with `401` (OpenTodo retries failed deliveries, re-signing each one). Other
events, such as comments and notes, are acknowledged with `202` and
`{"result": "ignored"}` without syncing.

If OpenTodo reaches the daemon on a private address, such as a Kubernetes
service in the same cluster, its owner has to switch on **Allow private
network targets** in the same settings page (or set
`OPENTODO_WEBHOOKS_ALLOW_PRIVATE=true` on OpenTodo's first start); OpenTodo
refuses private targets by default.

### Running in Kubernetes

A typical setup:

- **Deployment** with `replicas: 1` and `strategy: Recreate`. The one-sync-at-a-time
  guarantee is per process, and the last sync token is stored in
  `lastRun.json`, so only one pod should run at a time.
- **Persistent volume** mounted at `CONFIG_DIR`, so `lastRun.json` survives
  restarts. Set `LOG_FILE=off` to log to stdout only.
- **Secrets** for `SYNC_TRIGGER_TOKEN`, `TODOIST_CLIENT_SECRET`,
  `OPENTODO_WEBHOOK_SECRET`, and the Habitica/Todoist/OpenTodo credentials,
  passed as environment variables.
- **Probes**: liveness and readiness on `GET /healthz`.
- **Service** (ClusterIP) on port 8080.
- **Ingress**: if you use Todoist webhooks, expose **only** the
  `/webhooks/todoist` path publicly, and only with `TODOIST_CLIENT_SECRET` set.
  Keep `/sync` and `/status` reachable only from inside the cluster. If
  OpenTodo runs in the same cluster, point its webhook at the service
  (`http://<service>.<namespace>.svc.cluster.local:8080/webhooks/opentodo`)
  and nothing needs to be exposed for it.

For scheduled syncs, either:

- set `SYNC_INTERVAL_MINUTES` on the Deployment (no extra resources), or
- add a CronJob that calls the service, e.g. with the `curlimages/curl` image
  running
  `curl -fsS -X POST -H "Authorization: Bearer $SYNC_TRIGGER_TOKEN" http://<service>:8080/sync`,
  with `concurrencyPolicy: Forbid`.

## Logging

Logs are written to stdout and to `sync.log` in the config directory
(`CONFIG_DIR`, default: the current directory). The log file is rotated at 5 MB,
keeping 3 files. Set `LOG_FILE` to write the log file somewhere else, or
`LOG_FILE=off` to log to stdout only (useful in containers).

## Orphaned task handling

Habitica tasks created by this sync may become "orphaned" if their corresponding
Todoist task disappears outside the sync window (for example, deleted directly
in Todoist while the sync wasn't running, or after a sync token reset). On every
run, any habitica task whose alias does not match a current Todoist task is
logged as a warning so you can review it.

Only tasks created by this sync are considered. Their alias is the Todoist task
ID, which contains only letters and digits. Habitica tasks without an alias, or
with an alias containing other characters (for example one you set by hand,
like `morning-run`), are never treated as orphans.

To automatically act on orphans, set `habiticaOrphanAction` in `config.json` or
the `HABITICA_ORPHAN_ACTION` environment variable to one of:

- `log` (default) — only log the orphans
- `score` — score them in Habitica (treats them as completed)
- `delete` — delete them from Habitica

### Legacy Todoist ID migration

Older Todoist task IDs were short numeric strings; current ones are base32. For
habitica tasks created before the switchover, the alias still holds the legacy
ID and Todoist's API no longer exposes any link between the two. To bridge the
gap, on every sync the script tries to migrate legacy aliases by exact content
match: when one habitica task with a legacy alias and one unaliased Todoist task
share identical text, the habitica alias is rewritten to the new ID. Legacy
aliases whose content doesn't match any active Todoist task are flagged as
orphans with a `legacy alias couldn't be migrated... candidate for deletion`
note — those are habitica tasks whose Todoist counterpart is gone (deleted or
completed outside the sync window) and you'll likely want to clean them up.
Legacy aliases whose content matches more than one active Todoist task are
left alone (we can't tell which is which).

Legacy-unmigrated orphans can be acted on independently of regular orphans via
`habiticaLegacyOrphanAction` in `config.json` or the
`HABITICA_LEGACY_ORPHAN_ACTION` environment variable. It accepts the same
`log` / `score` / `delete` values and falls back to `habiticaOrphanAction` when
unset. Useful when you want to be conservative about regular orphans (e.g.
`log`) but auto-handle the legacy ones (e.g. `score` since they were valid
tasks at one point, or `delete` to clean them out).

## License

```
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org/>
```
