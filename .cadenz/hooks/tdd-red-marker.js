#!/usr/bin/env node

// src/templates/hooks/tdd-red-marker.ts
import { readFileSync, statSync } from "fs";
process.on("uncaughtException", () => process.exit(0));
process.on("unhandledRejection", () => process.exit(0));
var TEST_PATH_PATTERNS = [
  /\/tests?\//,
  /\/__tests__\//,
  /\/spec\//,
  /\/specs\//,
  /\.test\.[jt]sx?$/,
  /\.test\.py$/,
  /\.test\.go$/,
  /\.test\.rs$/,
  /\.spec\.[jt]sx?$/,
  /_test\.go$/,
  /_test\.py$/,
  /test_[^/]+\.py$/,
  /\.cy\.[jt]sx?$/,
  /\.e2e\.[jt]sx?$/
];
var NEUTRAL_PATH_PATTERNS = [
  /\/\.cadenz\//,
  /\.md$/,
  /\.json$/,
  /\.yaml$/,
  /\.yml$/,
  /\.toml$/,
  /\.lock$/,
  /\.gitignore$/,
  /\.env(\.|$)/,
  /\/CHANGELOG\b/i,
  /\/README\b/i
];
function isTestFile(p) {
  return TEST_PATH_PATTERNS.some((rx) => rx.test(p));
}
function isNeutralFile(p) {
  return NEUTRAL_PATH_PATTERNS.some((rx) => rx.test(p));
}
function tailFile(path, maxLines = 200) {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return "";
    const buf = readFileSync(path, "utf-8");
    const lines = buf.split("\n");
    return lines.slice(Math.max(0, lines.length - maxLines)).join("\n");
  } catch {
    return "";
  }
}
var input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  let payload = {};
  try {
    payload = input ? JSON.parse(input) : {};
  } catch {
    payload = {};
  }
  const toolName = payload.tool_name || "";
  if (!/^(Write|Edit|MultiEdit)$/.test(toolName)) process.exit(0);
  const filePath = payload.tool_input?.file_path;
  if (!filePath) process.exit(0);
  if (isTestFile(filePath)) process.exit(0);
  if (isNeutralFile(filePath)) process.exit(0);
  const transcriptPath = payload.transcript_path;
  if (!transcriptPath) process.exit(0);
  const tail = tailFile(transcriptPath, 200);
  if (!tail) process.exit(0);
  const recentTestEditRegex = /"file_path"\s*:\s*"([^"]*)"/g;
  let m;
  let recentTestEditFound = false;
  while ((m = recentTestEditRegex.exec(tail)) !== null) {
    if (m[1] && isTestFile(m[1])) {
      recentTestEditFound = true;
      break;
    }
  }
  if (!recentTestEditFound) process.exit(0);
  if (/Confirmed RED:/.test(tail)) process.exit(0);
  const advisory = "[TDD-RED-MARKER] You just edited a non-test file (" + filePath + ") after a recent test-file edit, but no `Confirmed RED:` witness token appears in the recent transcript. Pocock's TDD discipline (workshop L1742-1769) requires WATCHING the test fail before writing the implementation. Re-run the test, capture the failure, and emit `Confirmed RED: <test-name> failed at <file:line> \u2014 <reason>` before continuing the GREEN phase. (See cadenz-dev.md \xA7 RED.) This advisory does not block your tool call \u2014 but if you skip it, the GATE check in cadenz-dev Self-Review will fail.";
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: advisory
    }
  }) + "\n");
  process.exit(0);
});
