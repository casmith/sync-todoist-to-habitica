"use strict";

// A Habitica task's alias records which source created it, so each sync only
// touches the tasks it owns:
//
// - Todoist: the raw Todoist task ID. Current IDs are letters and digits
//   ("6f92FmPq24QVvmQf"); older ones are numeric ("9680612783"). They stay
//   unprefixed so existing Habitica tasks need no migration.
// - OpenTodo: "ot-" + the OpenTodo task ID. The hyphen means these can never
//   look like a Todoist ID. (Habitica also rejects bare UUIDs as aliases.)
//
// Aliases that match neither, such as ones set by hand in Habitica, belong to
// no source, and every sync leaves those tasks alone.

const TODOIST_ID = /^[0-9A-Za-z]+$/;
const OPENTODO_PREFIX = "ot-";

const isTodoistAlias = (alias) =>
  alias !== undefined && alias !== null && TODOIST_ID.test(String(alias));

const openTodoAlias = (openTodoId) => OPENTODO_PREFIX + openTodoId;

const isOpenTodoAlias = (alias) =>
  alias !== undefined &&
  alias !== null &&
  String(alias).startsWith(OPENTODO_PREFIX) &&
  String(alias).length > OPENTODO_PREFIX.length;

module.exports = {
  isTodoistAlias,
  openTodoAlias,
  isOpenTodoAlias,
  OPENTODO_PREFIX,
};
