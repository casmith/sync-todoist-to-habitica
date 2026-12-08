"use strict";

const util = require("util");
const { createLogger, format, transports } = require("winston");
const { combine, timestamp, printf } = format;

const SPLAT = Symbol.for("splat");

const formatExtra = (value) =>
  typeof value === "string"
    ? value
    : util.inspect(value, { depth: 4, breakLength: Infinity });

// Winston drops extra positional arguments (e.g. logger.info("msg", id, name))
// unless a splat format is used, and only keeps an Error's message. Append the
// extra arguments to the message and print the stack for errors.
const myFormat = printf((info) => {
  const extras = (info[SPLAT] || [])
    .filter((value) => !(value instanceof Error))
    .map(formatExtra);
  const message = [info.message, ...extras].join(" ");
  const stack = info.stack ? `\n${info.stack}` : "";
  return `${info.timestamp} ${info.level}: ${message}${stack}`;
});

const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024;
const MAX_LOG_FILES = 3;

/**
 * Logs to stdout, and to a size-rotated file. The file defaults to
 * `<configDir>/sync.log`; set LOG_FILE to change the path, or LOG_FILE=off to
 * disable file logging (e.g. in containers that collect stdout).
 */
module.exports = (configDir, env = process.env) => {
  const logFile = env.LOG_FILE || configDir + "sync.log";
  const loggerTransports = [new transports.Console()];
  if (logFile.toLowerCase() !== "off") {
    loggerTransports.push(
      new transports.File({
        filename: logFile,
        maxsize: MAX_LOG_FILE_BYTES,
        maxFiles: MAX_LOG_FILES,
        tailable: true,
      }),
    );
  }
  return createLogger({
    format: combine(timestamp(), myFormat),
    transports: loggerTransports,
  });
};
