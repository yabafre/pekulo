# Cadenz 5-Layer Customization (`.cadenz/custom/`)

Shipped skills under `.cadenz/cadenz-*/` are immutable and safely overwritten on `cadenz --update`.
Put all team and personal overrides here:

1. **Shipped defaults** (`<skill>/customize.toml`)
2. **Team cross-skill rules** (`.cadenz/custom/rules.toml`, committed)
3. **Team per-skill override** (`.cadenz/custom/<skill>.toml`, committed)
4. **Personal cross-skill rules** (`.cadenz/custom/rules.user.toml`, gitignored)
5. **Personal per-skill override** (`.cadenz/custom/<skill>.user.toml`, gitignored)

In linked git worktrees, missing `*.user.toml` files automatically fall back read-only to the main checkout.
Verify overrides at any time with:

```bash
node .cadenz/scripts/cadenz-rt.mjs custom-config --skill cadenz-dev
npx cadenz audit-harness
```
