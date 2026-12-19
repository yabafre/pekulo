// src/templates/mcp/state-schema.ts
var SCHEMA_VERSION = 4;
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
export {
  LEGAL_TRANSITIONS,
  PHASES,
  PHASE_ARTEFACTS,
  SCHEMA_VERSION,
  STATUSES,
  TOP_LEVEL_KEYS
};
