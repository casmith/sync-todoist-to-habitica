# todoist-habitica-sync

[![codecov](https://codecov.io/gh/casmith/sync-todoist-to-habitica/branch/master/graph/badge.svg?token=ODO5BC1ZEP)](https://codecov.io/gh/casmith/sync-todoist-to-habitica)

A utility for syncing todoist tasks to habitica.

This is not created by, affiliated with, or supported by Doist.

## Requirements

- Node.js 24 or newer
- A todoist account
- A habitica account

## Usage

```shell
$ git clone git@github.com:casmith/todoist-habitica-sync.git
$ cd todoist-habitica-sync/
$ npm install
$ cp config.json.example config.json # edit config.json with your favorite editor and add the habitica and todoist api credentials
$ node index.js
```

That's it! You can configure it to run on a schedule with something like crontab.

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

| Environment variable    | Default    | Description                                                                                                                    |
| ----------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `MODE`                  | `once`     | `once` or `daemon`. Passing `--daemon` also selects daemon mode.                                                               |
| `SYNC_TRIGGER_TOKEN`    | (required) | Bearer token for `POST /sync` and `GET /status`. At least 32 characters. The daemon refuses to start without it.               |
| `TODOIST_CLIENT_SECRET` | (unset)    | Client secret of your Todoist app, used to verify webhook signatures. The webhook endpoint only exists when this is set.       |
| `SYNC_INTERVAL_MINUTES` | (unset)    | Sync automatically when this many minutes have passed since the last sync finished (whatever triggered it). Unset disables it. |
| `SYNC_ON_START`         | `true`     | Run a sync on startup, to pick up changes made while the daemon was down.                                                      |
| `PORT`                  | `8080`     | Port to listen on.                                                                                                             |

The usual configuration (`config.json` or the `HABITICA_*` / `TODOIST_*`
variables above) applies in daemon mode too.

### Endpoints

| Endpoint                 | Auth                   | Description                                                                               |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------- |
| `POST /sync`             | `Bearer` token         | Request a sync. Responds `202` with `{"result": "started" \| "queued" \| "coalesced"}`.   |
| `POST /webhooks/todoist` | Todoist HMAC signature | Request a sync from a Todoist webhook. `404` unless `TODOIST_CLIENT_SECRET` is set.       |
| `GET /status`            | `Bearer` token         | Scheduler state, trigger counts, the last run's outcome, and the next interval sync time. |
| `GET /healthz`           | none                   | Liveness check. Never triggers a sync.                                                    |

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

### Running in Kubernetes

A typical setup:

- **Deployment** with `replicas: 1` and `strategy: Recreate`. The one-sync-at-a-time
  guarantee is per process, and the last sync token is stored in
  `lastRun.json`, so only one pod should run at a time.
- **Persistent volume** mounted at `CONFIG_DIR`, so `lastRun.json` survives
  restarts. Set `LOG_FILE=off` to log to stdout only.
- **Secrets** for `SYNC_TRIGGER_TOKEN`, `TODOIST_CLIENT_SECRET`, and the
  Habitica/Todoist credentials, passed as environment variables.
- **Probes**: liveness and readiness on `GET /healthz`.
- **Service** (ClusterIP) on port 8080.
- **Ingress**: if you use Todoist webhooks, expose **only** the
  `/webhooks/todoist` path publicly, and only with `TODOIST_CLIENT_SECRET` set.
  Keep `/sync` and `/status` reachable only from inside the cluster.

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
