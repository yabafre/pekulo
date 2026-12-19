#!/usr/bin/env node

// src/templates/hooks/verify-claims.ts
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";
process.on("uncaughtException", () => process.exit(0));
process.on("unhandledRejection", () => process.exit(0));
var FORBIDDEN_PHRASES = [
  { name: "should work", re: /\bshould work\b/i },
  { name: "looks good", re: /\blooks good\b/i },
  { name: "probably fine", re: /\bprobably fine\b/i },
  { name: "tests should pass", re: /\btests should pass\b/i },
  { name: "should be ok", re: /\bshould be ok(?:ay)?\b/i },
  // Punctuated exclamations are *less* likely to occur as substrings of real
  // prose; we anchor on the punctuation to keep recall high without firing
  // on words like "doneness" or "perfectly" that share the prefix.
  { name: "Done!", re: /\bDone!\B/ },
  { name: "Great!", re: /\bGreat!\B/ },
  { name: "Perfect!", re: /\bPerfect!\B/ },
  { name: "All set", re: /\bAll set\b/i }
];
var EVIDENCE_PATTERNS = [
  /^\s*PASS\b/i,
  /^\s*FAIL\b/i,
  /^\s*OK\b/,
  /^\s*ERR\b/,
  /^\s*Tests?:\s*\d+\s+passed\b/i,
  /^\s*\d+\s+test(s)?\s+passed\b/i,
  /^\s*✓\s/,
  /^\s*✗\s/,
  /^\s*\d+\s+passing\b/i,
  /\bexit\s+code\s*[:=]?\s*0\b/i
];
function readStdin() {
  try {
    return readFileSync(0, "utf-8");
  } catch {
    return "";
  }
}
function parsePayload(raw) {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}
function projectRoot() {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  try {
    return execSync("git rev-parse --show-toplevel", { encoding: "utf-8" }).trim();
  } catch {
    return process.cwd();
  }
}
function readConfig(root) {
  const candidates = [
    join(root, ".cadenz", "config.yaml"),
    join(root, ".cadenz", "config.yaml")
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, "utf-8");
      return parseVerifyClaimsBlock(text);
    } catch {
    }
  }
  return { enabled: true, evidenceWindow: 30 };
}
function parseVerifyClaimsBlock(text) {
  const lines = text.split("\n");
  let inBlock = false;
  let enabled = true;
  let evidenceWindow = 30;
  for (const raw of lines) {
    if (/^verify_claims:\s*$/.test(raw)) {
      inBlock = true;
      continue;
    }
    if (inBlock && /^[^\s]/.test(raw)) {
      inBlock = false;
      continue;
    }
    if (!inBlock) continue;
    let m = raw.match(/^  enabled:\s*([^#]*?)\s*(#.*)?$/);
    if (m && m[1] !== void 0) {
      const val = m[1].replace(/['"]/g, "").trim();
      enabled = val !== "false";
      continue;
    }
    m = raw.match(/^  evidence_window:\s*([^#]*?)\s*(#.*)?$/);
    if (m && m[1] !== void 0) {
      const n = parseInt(m[1].replace(/['"]/g, "").trim(), 10);
      if (Number.isFinite(n) && n >= 0) evidenceWindow = n;
      continue;
    }
  }
  return { enabled, evidenceWindow };
}
function looksLikeEvidence(line) {
  return EVIDENCE_PATTERNS.some((rx) => rx.test(line));
}
function findOffenders(text, windowSize) {
  const lines = text.split("\n");
  const offenders = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    for (const phrase of FORBIDDEN_PHRASES) {
      if (phrase.re.test(line)) {
        if (looksLikeEvidence(line)) continue;
        if (windowSize > 0) {
          const start = Math.max(0, i - windowSize);
          const window = lines.slice(start, i);
          if (window.some(looksLikeEvidence)) continue;
        }
        offenders.push({ phrase: phrase.name, lineNumber: i + 1, line });
      }
    }
  }
  return offenders;
}
function main() {
  const payload = parsePayload(readStdin());
  const toolName = payload.tool_name || "";
  if (!/^Bash$/i.test(toolName)) {
    process.exit(0);
  }
  const tr = payload.tool_response || {};
  const parts = [];
  if (typeof tr.output === "string" && tr.output) parts.push(tr.output);
  if (typeof tr.stdout === "string" && tr.stdout) parts.push(tr.stdout);
  if (typeof tr.stderr === "string" && tr.stderr) parts.push(tr.stderr);
  const output = parts.join("\n");
  if (!output) process.exit(0);
  const config = readConfig(projectRoot());
  if (!config.enabled) process.exit(0);
  const offenders = findOffenders(output, config.evidenceWindow);
  if (offenders.length === 0) process.exit(0);
  const shown = offenders.slice(0, 3);
  const lines = [
    "[VERIFY-CLAIMS] Forbidden completion phrase(s) found in Bash output without concrete evidence within the preceding " + config.evidenceWindow + " lines:"
  ];
  for (const o of shown) {
    lines.push(`  line ${o.lineNumber}: "${o.phrase}" \u2014 ${o.line.trim().slice(0, 120)}`);
  }
  if (offenders.length > shown.length) {
    lines.push(`  ...and ${offenders.length - shown.length} more.`);
  }
  lines.push("Re-run the verification and capture the actual output (PASS/FAIL line, exit code, or test count) in your next message before claiming completion.");
  const ctx = lines.join("\n");
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: ctx
    }
  }) + "\n");
  process.exit(0);
}
main();
