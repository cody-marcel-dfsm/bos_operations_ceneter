# Claude Code entry point

Read and follow `AGENTS.md`; it governs this repository for every agent harness.

- Implementation, fixes and releases: `.agents/skills/operations-center-implementation/SKILL.md`
  (plain mirror for Claude Code discovery: `.claude/skills/operations-center-implementation/SKILL.md`;
  edit the `.agents` copy first and re-copy it in the same change).
- Planning only: `.agents/skills/operations-center-planning/SKILL.md`.
- Review readiness: `.agents/skills/operations-center-review/SKILL.md`.
- Shipping: `.agents/skills/ship-it/SKILL.md`.
- The reviewer is Vitr, run as `tools/vitr`: `tools/vitr propose`, `tools/vitr test`,
  `tools/vitr review`. Its reviewer instructions in `tools/vitr-reviewer.md` are given only
  to the reviewer process Vitr launches.
