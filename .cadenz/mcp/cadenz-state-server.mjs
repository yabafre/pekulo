#!/usr/bin/env node

// src/templates/mcp/cadenz-state-server.ts
import { spawnSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, rmdirSync } from "fs";
import { join } from "path";
import { createHash } from "crypto";

// src/templates/mcp/state-schema.ts
var TOP_LEVEL_KEYS = [
  "schema_version",
  "project_name",
  "pipeline",
  "sprint",
  "corrections_pointer",
  "corrections_count",
  "ticket_sync",
  "backlog_future_scope",
  "lead",
  "mcp"
];
var PHASES = [
  "none",
  "brainstorm",
  "analyze",
  "context",
  "prd",
  "ux",
  "arch",
  "architecture",
  "epics",
  "stories",
  "sprint",
  "dev",
  "review",
  "ship",
  "retro"
];
var STATUSES = [
  "not-started",
  "in-progress",
  "ready-for-dev",
  "review",
  "complete",
  "done",
  "blocked"
];
var LEGAL_TRANSITIONS = [
  "not-started\u2192in-progress",
  "not-started\u2192not-started",
  "in-progress\u2192complete",
  "in-progress\u2192done",
  "in-progress\u2192ready-for-dev",
  "in-progress\u2192review",
  "in-progress\u2192blocked",
  "ready-for-dev\u2192in-progress",
  "ready-for-dev\u2192complete",
  "ready-for-dev\u2192done",
  "ready-for-dev\u2192review",
  "review\u2192in-progress",
  "review\u2192complete",
  "review\u2192done",
  "review\u2192blocked",
  "complete\u2192complete",
  "complete\u2192done",
  "done\u2192complete",
  "done\u2192done",
  "done\u2192blocked",
  "complete\u2192blocked",
  "blocked\u2192in-progress",
  "blocked\u2192blocked"
];
var PHASE_ARTEFACTS = {
  brainstorm: ["brainstorm.md"],
  prd: ["project-context.md", "prd.md"],
  arch: ["prd.md", "project-context.md", "architecture.md"],
  epics: ["prd.md", "architecture.md", "epics.md"],
  stories: ["prd.md", "architecture.md", "epics.md"],
  dev: ["story.md", "prd.md", "architecture.md"],
  review: ["prd.md", "architecture.md", "story.md"],
  ship: ["prd.md", "epics.md"],
  retro: ["prd.md", "epics.md"]
};

// src/templates/mcp/cadenz-state-server.ts
var PROJECT_ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();
var CADENZ_DIR = process.env.CADENZ_DIR || ".cadenz";
var CONFIG_PATH = join(PROJECT_ROOT, CADENZ_DIR, "config.yaml");
function readConfigField(key, fallback = "") {
  try {
    const raw = readFileSync(CONFIG_PATH, "utf-8");
    const m = raw.match(new RegExp(`^${key}:\\s*['"]?([^'"\\n#]+?)['"]?\\s*(?:#.*)?$`, "m"));
    return m && m[1] ? m[1].trim() : fallback;
  } catch {
    return fallback;
  }
}
var OUTPUT_DIR = readConfigField("output_path", "docs/cadenz");
var STATE_FILE = join(PROJECT_ROOT, OUTPUT_DIR, "state.yaml");
var LOCK_DIR = join(PROJECT_ROOT, CADENZ_DIR, ".state.lock");
var LOCK_TTL_MS = 3e4;
function yqAvailable() {
  const r = spawnSync("yq", ["--version"], { encoding: "utf-8" });
  return r.status === 0;
}
function yqRead(yamlPath) {
  const selector = yamlPath ? "." + yamlPath : ".";
  const r = spawnSync("yq", ["eval", selector, STATE_FILE], { encoding: "utf-8" });
  if (r.status !== 0) {
    throw new ToolError(`yq read failed: ${r.stderr.trim() || "unknown error"}`, "YQ_READ");
  }
  return r.stdout.trimEnd();
}
function yqWrite(yamlPath, value) {
  const selector = "." + yamlPath;
  let yamlValue;
  if (value === null) yamlValue = "null";
  else if (typeof value === "string") yamlValue = JSON.stringify(value);
  else if (typeof value === "number" || typeof value === "boolean") yamlValue = String(value);
  else yamlValue = JSON.stringify(value);
  const expr = `${selector} = ${yamlValue}`;
  const r = spawnSync("yq", ["eval", "-i", expr, STATE_FILE], { encoding: "utf-8" });
  if (r.status !== 0) {
    throw new ToolError(`yq write failed: ${r.stderr.trim() || "unknown error"}`, "YQ_WRITE");
  }
}
function fileSha() {
  if (!existsSync(STATE_FILE)) return null;
  const buf = readFileSync(STATE_FILE);
  return createHash("sha256").update(buf).digest("hex").slice(0, 16);
}
function tryLock(scope = "state-update", ttlMs = LOCK_TTL_MS) {
  if (existsSync(LOCK_DIR)) {
    try {
      const age = Date.now() - statSync(LOCK_DIR).mtimeMs;
      if (age > ttlMs) {
        rmdirSync(LOCK_DIR);
      }
    } catch {
    }
  }
  try {
    mkdirSync(LOCK_DIR, { recursive: false });
    return { ok: true, scope };
  } catch (e) {
    if (e?.code === "EEXIST") {
      return { ok: false, error: "lock-contention", retry_after_ms: 250 };
    }
    throw e;
  }
}
function unlock() {
  try {
    rmdirSync(LOCK_DIR);
  } catch {
  }
}
var ToolError = class extends Error {
  code;
  details;
  constructor(message, code = "INTERNAL", details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
};
var TOP_LEVEL_KEYS2 = new Set(TOP_LEVEL_KEYS);
var LEGAL_TRANSITIONS2 = new Set(LEGAL_TRANSITIONS);
var TOOLS = {
  "cadenz_state.get": {
    description: "Read a sub-tree of state.yaml by dot-path. Empty path returns the full document. Returns { value, sha, schema_version } where sha is a content hash the caller can pass back as expect_sha to detect concurrent modification.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: 'Dot-path into state.yaml (e.g. "pipeline.phases.architecture"). Empty = full doc.'
        }
      },
      required: []
    },
    handler: ({ path = "" }) => {
      if (!yqAvailable()) {
        throw new ToolError("yq not installed on this host. Install via `brew install yq` (macOS) or `npm i -g yq`.", "NO_YQ");
      }
      if (!existsSync(STATE_FILE)) {
        throw new ToolError(`state.yaml not found at ${STATE_FILE}. Run cadenz scaffold first.`, "NO_STATE");
      }
      const raw = yqRead(path);
      if (raw === "null") {
        return { value: null, sha: fileSha(), schema_version: parseSchemaVersion() };
      }
      let parsed = raw;
      try {
        if (raw.startsWith("{") || raw.startsWith("[")) {
          parsed = JSON.parse(raw);
        }
      } catch {
        parsed = raw;
      }
      return {
        value: parsed,
        sha: fileSha(),
        schema_version: parseSchemaVersion()
      };
    }
  },
  "cadenz_state.update": {
    description: "Atomic mutation of state.yaml by dot-path. Acquires the MCP lock, validates the path exists (top-level keys are allow-listed against the canonical schema), writes via yq, returns sha_before/sha_after. Pass expect_sha to fail-fast on concurrent modification.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Dot-path of the field to update (must be non-empty)." },
        value: { description: "New value. Strings, numbers, booleans, objects, arrays, null all supported." },
        expect_sha: {
          type: "string",
          description: "Optional: the sha returned by a prior cadenz_state.get. If present and the file has changed, the update is refused with CONFLICT."
        }
      },
      required: ["path"]
    },
    handler: ({ path, value, expect_sha = null }) => {
      if (!path) throw new ToolError("path is required for update", "BAD_INPUT");
      if (!yqAvailable()) {
        throw new ToolError("yq not installed on this host. Install via `brew install yq` (macOS) or `npm i -g yq`.", "NO_YQ");
      }
      if (!existsSync(STATE_FILE)) {
        throw new ToolError(`state.yaml not found at ${STATE_FILE}.`, "NO_STATE");
      }
      const top = path.split(".")[0];
      if (!TOP_LEVEL_KEYS2.has(top)) {
        throw new ToolError(
          `top-level key '${top}' is not in the canonical state.yaml schema. Allowed: ${[...TOP_LEVEL_KEYS2].join(", ")}. If this is a new schema field, update the allowlist in cadenz-state-server.mjs and bump schema_version.`,
          "SCHEMA_REJECT"
        );
      }
      const shaBefore = fileSha();
      if (expect_sha && expect_sha !== shaBefore) {
        throw new ToolError(
          `expect_sha mismatch \u2014 state.yaml changed since you read it. Re-read with cadenz_state.get and retry with the new sha. (expected ${expect_sha}, got ${shaBefore})`,
          "CONFLICT",
          { expect_sha, actual_sha: shaBefore }
        );
      }
      const lock = tryLock();
      if (!lock.ok) {
        throw new ToolError(
          "state.yaml lock held by another process. Retry in a moment.",
          "LOCK_CONTENTION",
          { retry_after_ms: lock.retry_after_ms }
        );
      }
      try {
        yqWrite(path, value);
        const shaAfter = fileSha();
        return {
          ok: true,
          sha_before: shaBefore,
          sha_after: shaAfter,
          path,
          value
        };
      } finally {
        unlock();
      }
    }
  },
  "cadenz_validate.phase": {
    description: "Run the canonical oracle for a phase. Wraps oracle-{phase}.sh in a typed MCP call. Returns { ok, violations[] } where each violation is the parsed `ERROR <code>: <reason>` line. Supported: prd, arch, epics (4.12.0), dev, qa, state (4.16.0).",
    inputSchema: {
      type: "object",
      properties: {
        phase: {
          type: "string",
          enum: ["prd", "arch", "epics", "dev", "qa", "state"],
          description: "Phase to validate. Maps to <cadenzDir>/cadenz-{phase}/scripts/oracle-{phase}.sh."
        }
      },
      required: ["phase"]
    },
    handler: ({ phase }) => {
      const SUPPORTED = ["prd", "arch", "epics", "dev", "qa", "state"];
      if (!SUPPORTED.includes(phase)) {
        throw new ToolError(`unsupported phase: ${phase}. Supported: ${SUPPORTED.join(", ")}`, "BAD_INPUT");
      }
      const oracleDir = phase === "state" ? "cadenz-state" : `cadenz-${phase}`;
      const oracle = join(PROJECT_ROOT, CADENZ_DIR, oracleDir, "scripts", `oracle-${phase}.sh`);
      if (!existsSync(oracle)) {
        throw new ToolError(`oracle script missing at ${oracle}. Re-scaffold with cadenz to install it.`, "NO_ORACLE");
      }
      const prdFile = join(PROJECT_ROOT, OUTPUT_DIR, "prd.md");
      const archFile = join(PROJECT_ROOT, OUTPUT_DIR, "architecture.md");
      const epicsFile = join(PROJECT_ROOT, OUTPUT_DIR, "epics.md");
      const storyFile = join(PROJECT_ROOT, OUTPUT_DIR, "story.md");
      const cadenzDirAbs = join(PROJECT_ROOT, CADENZ_DIR);
      let args;
      if (phase === "prd") args = [oracle, prdFile];
      else if (phase === "arch") args = [oracle, archFile, prdFile];
      else if (phase === "epics") args = [oracle, epicsFile, prdFile];
      else if (phase === "dev") args = [oracle, storyFile, cadenzDirAbs];
      else if (phase === "qa") args = [oracle, "default-key", cadenzDirAbs];
      else args = [oracle, cadenzDirAbs];
      const r = spawnSync("bash", args, { encoding: "utf-8" });
      const stdout = r.stdout || "";
      const violations = stdout.split("\n").filter((l) => l.startsWith("ERROR ")).map((l) => {
        const m = l.match(/^ERROR (E\d+):\s*(.*)$/);
        if (!m) return { code: "E_UNKNOWN", message: l };
        return { code: m[1], message: m[2] };
      });
      return {
        ok: r.status === 0,
        phase,
        oracle: `<cadenzDir>/cadenz-${phase}/scripts/oracle-${phase}.sh`,
        violations,
        // Pass through OK summary line for human consumption.
        summary: stdout.split("\n").find((l) => l.startsWith("OK ")) || null
      };
    }
  },
  "cadenz_context.load": {
    description: "Load the artefact bundle for a pipeline phase. Returns file paths, sizes, and existence status. Replaces 5-7 round-trip Read calls in skill Setup blocks.",
    inputSchema: {
      type: "object",
      properties: {
        phase: {
          type: "string",
          enum: Object.keys(PHASE_ARTEFACTS),
          description: "Pipeline phase whose artefacts to load."
        }
      },
      required: ["phase"]
    },
    handler: ({ phase }) => {
      if (!PHASE_ARTEFACTS[phase]) {
        throw new ToolError(`Unknown phase '${phase}'.`, "UNKNOWN_PHASE");
      }
      const names = PHASE_ARTEFACTS[phase];
      const artefacts = [];
      const missing = [];
      for (const name of names) {
        const fullPath = join(PROJECT_ROOT, OUTPUT_DIR, name);
        if (existsSync(fullPath)) {
          const stat = statSync(fullPath);
          artefacts.push({ path: join(OUTPUT_DIR, name), size_bytes: stat.size, exists: true });
        } else {
          missing.push({ path: join(OUTPUT_DIR, name), exists: false });
        }
      }
      return { phase, artefacts, missing };
    }
  },
  "cadenz_state.advance": {
    description: "Composed phase transition. Updates pipeline.current_phase + pipeline.phases.<phase>.status atomically under one lock. Validates the transition against the canonical state machine.",
    inputSchema: {
      type: "object",
      properties: {
        phase: {
          type: "string",
          enum: PHASES,
          description: "Pipeline phase to transition."
        },
        status: {
          type: "string",
          enum: STATUSES,
          description: "Target status for the phase."
        },
        completed_subphase: {
          type: "string",
          description: 'Optional: mark a subphase as completed (e.g. "self-review").'
        },
        expect_sha: {
          type: "string",
          description: "Optional: sha from a prior get. Fails with CONFLICT if state.yaml changed."
        }
      },
      required: ["phase", "status"]
    },
    handler: ({ phase, status, completed_subphase, expect_sha }) => {
      if (!PHASES.includes(phase)) {
        throw new ToolError(`Unknown phase '${phase}'. Legal: ${PHASES.join(", ")}`, "INVALID_PHASE");
      }
      if (!STATUSES.includes(status)) {
        throw new ToolError(`Unknown status '${status}'. Legal: ${STATUSES.join(", ")}`, "INVALID_STATUS");
      }
      if (!yqAvailable()) throw new ToolError("yq not installed.", "NO_YQ");
      if (!existsSync(STATE_FILE)) throw new ToolError("state.yaml not found.", "NO_STATE");
      const rawStatus = yqRead(`pipeline.phases.${phase}.status`);
      const currentStatus = !rawStatus || rawStatus === "null" ? "not-started" : rawStatus;
      const transKey = `${currentStatus}\u2192${status}`;
      if (!LEGAL_TRANSITIONS2.has(transKey)) {
        throw new ToolError(
          `Illegal transition: ${phase} ${currentStatus} \u2192 ${status}. Legal from '${currentStatus}': ${[...LEGAL_TRANSITIONS2].filter((t) => t.startsWith(currentStatus + "\u2192")).map((t) => t.split("\u2192")[1]).join(", ") || "none"}`,
          "ILLEGAL_TRANSITION"
        );
      }
      const lock = tryLock();
      if (!lock.ok) throw new ToolError("Lock held by another process.", "LOCK_CONTENTION", lock);
      try {
        const shaBefore = fileSha();
        if (expect_sha && expect_sha !== shaBefore) {
          throw new ToolError(`expect_sha mismatch (expected ${expect_sha}, got ${shaBefore})`, "CONFLICT");
        }
        yqWrite("pipeline.current_phase", phase);
        yqWrite(`pipeline.phases.${phase}.status`, status);
        if (completed_subphase) {
          yqWrite(`pipeline.phases.${phase}.completed_subphase`, completed_subphase);
        }
        return {
          ok: true,
          sha_before: shaBefore,
          sha_after: fileSha(),
          transitioned: { phase, from: currentStatus, to: status }
        };
      } finally {
        unlock();
      }
    }
  },
  "cadenz_state.lock": {
    description: "Acquire an explicit cross-call mutex on state.yaml. Returns a token the caller must pass to cadenz_state.unlock. Use for multi-step operations (e.g. cadenz-ship Integration Check) that need exclusive access across multiple tool calls.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", description: 'Label for observability (e.g. "ship-pr").' },
        ttl_ms: { type: "number", description: "Lock TTL in ms (default 30000, max 300000)." }
      },
      required: []
    },
    handler: ({ scope = "default", ttl_ms = LOCK_TTL_MS }) => {
      if (ttl_ms > 3e5) {
        throw new ToolError("TTL exceeds 5 minutes (300000ms).", "TTL_TOO_LONG");
      }
      const lock = tryLock(scope, ttl_ms);
      if (!lock.ok) {
        throw new ToolError("Lock held by another process.", "LOCK_CONTENTION", lock);
      }
      const token = createHash("sha256").update(`${process.pid}-${Date.now()}-${Math.random()}`).digest("hex").slice(0, 16);
      try {
        writeFileSync(join(LOCK_DIR, "owner.json"), JSON.stringify({ token, scope, pid: process.pid }));
      } catch {
        unlock();
        throw new ToolError("Failed to write lock owner.", "INTERNAL");
      }
      return { token, scope, expires_at: Date.now() + ttl_ms };
    }
  },
  "cadenz_state.unlock": {
    description: "Release a lock acquired via cadenz_state.lock. Requires the token from the lock response.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Token from the cadenz_state.lock response." }
      },
      required: ["token"]
    },
    handler: ({ token }) => {
      if (!token) throw new ToolError("Token is required.", "BAD_INPUT");
      if (!existsSync(LOCK_DIR)) return { ok: true, released: false };
      const ownerFile = join(LOCK_DIR, "owner.json");
      if (existsSync(ownerFile)) {
        try {
          const owner = JSON.parse(readFileSync(ownerFile, "utf-8"));
          if (owner.token !== token) {
            throw new ToolError(
              `Token mismatch \u2014 lock owned by another caller (scope: ${owner.scope}).`,
              "LOCK_NOT_OWNED"
            );
          }
        } catch (e) {
          if (e instanceof ToolError) throw e;
        }
      }
      unlock();
      return { ok: true, released: true };
    }
  },
  "cadenz_state.describe": {
    description: "Returns the canonical state.yaml schema: top-level keys, pipeline phases, legal status values, and the transition table. Use this to introspect what cadenz_state.advance accepts before calling it.",
    inputSchema: { type: "object", properties: {}, required: [] },
    handler: () => {
      return {
        schema_version: existsSync(STATE_FILE) ? parseSchemaVersion() : null,
        top_level_keys: [...TOP_LEVEL_KEYS2],
        phases: PHASES,
        statuses: STATUSES,
        legal_transitions: [...LEGAL_TRANSITIONS2].map((t) => {
          const [from, to] = t.split("\u2192");
          return { from, to };
        })
      };
    }
  }
};
function parseSchemaVersion() {
  try {
    return parseInt(yqRead("schema_version"), 10) || 1;
  } catch {
    return 1;
  }
}
var PROTOCOL_VERSION = "2024-11-05";
var SERVER_INFO = { name: "cadenz-state", version: "1.0.0" };
function handleInitialize() {
  return {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: { tools: {} },
    serverInfo: SERVER_INFO
  };
}
function handleToolsList() {
  return {
    tools: Object.entries(TOOLS).map(([name, def]) => ({
      name,
      description: def.description,
      inputSchema: def.inputSchema
    }))
  };
}
function handleToolsCall(params) {
  const { name, arguments: args = {} } = params;
  const tool = TOOLS[String(name)];
  if (!tool) {
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${name}` }]
    };
  }
  try {
    const result = tool.handler(args);
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  } catch (e) {
    if (e instanceof ToolError) {
      return {
        isError: true,
        content: [{
          type: "text",
          text: JSON.stringify({ error: e.code, message: e.message, details: e.details }, null, 2)
        }]
      };
    }
    return {
      isError: true,
      content: [{ type: "text", text: `Internal error: ${e instanceof Error ? e.message : String(e)}` }]
    };
  }
}
function dispatch(request) {
  const { id, method, params = {} } = request;
  let result;
  try {
    if (method === "initialize") result = handleInitialize();
    else if (method === "tools/list") result = handleToolsList();
    else if (method === "tools/call") result = handleToolsCall(params);
    else if (method === "notifications/initialized") return null;
    else if (method === "ping") result = {};
    else {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      };
    }
    return { jsonrpc: "2.0", id, result };
  } catch (e) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: "Internal error", data: { message: e instanceof Error ? e.message : String(e) } }
    };
  }
}
function setupStdio() {
  let buffer = "";
  process.stdin.setEncoding("utf-8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let req;
      try {
        req = JSON.parse(line);
      } catch (e) {
        process.stderr.write(`[cadenz-state] parse error: ${e instanceof Error ? e.message : String(e)}
`);
        continue;
      }
      const res = dispatch(req);
      if (res) {
        process.stdout.write(JSON.stringify(res) + "\n");
      }
    }
  });
  process.stdin.on("end", () => process.exit(0));
}
process.on("uncaughtException", (e) => {
  process.stderr.write(`[cadenz-state] uncaught: ${e.message}
${e.stack}
`);
});
process.on("unhandledRejection", (r) => {
  process.stderr.write(`[cadenz-state] unhandled rejection: ${r}
`);
});
var isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  setupStdio();
}
export {
  LEGAL_TRANSITIONS2 as LEGAL_TRANSITIONS,
  PHASES,
  PHASE_ARTEFACTS,
  STATUSES,
  TOOLS,
  ToolError,
  dispatch
};
