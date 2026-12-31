# Vörðr Engineering Handbook

> The official engineering reference for the Vörðr project.

**Version:** 0.1  
**Status:** Active  
**Applies to:** Vörðr v0.4.0-rc.1 and the 1.0 roadmap

---

## Purpose

The Engineering Handbook defines how Vörðr is designed, developed, maintained, and released.

It serves as the single source of truth for project architecture, engineering practices, development workflow, and technical decisions.

This handbook is intended for:

- Project maintainers
- Contributors
- AI coding assistants
- Code reviewers
- Future developers

Every architectural decision should be consistent with the principles described in this handbook.

---

## Project Philosophy

Vörðr is developed as if every commit may be read, reviewed, and extended by another engineer tomorrow.

Every decision should therefore prioritize:

- Clarity
- Maintainability
- Security
- Documentation
- Long-term quality

Working software is important.

Professional engineering practices are considered a feature of the software itself.

---

## Handbook Structure

| Chapter | Description |
| --- | --- |
| [00](00-project-status.md) | Current project status |
| [01](01-executive-summary.md) | Executive summary |
| [02](02-project-goals.md) | Project goals |
| [03](03-engineering-principles.md) | Engineering principles |
| [04](04-technology-stack.md) | Technology stack |
| [05](05-high-level-architecture.md) | System architecture |
| [06](06-security-architecture.md) | Security architecture |
| [07](07-repository-structure.md) | Repository structure |
| [08](08-development-workflow.md) | Development workflow |
| [09](09-ai-assisted-development.md) | AI-assisted development |
| [10](10-release-roadmap.md) | Release roadmap |
| [11](11-beyond-version-1.0.md) | Beyond version 1.0 |
| [12](12-project-philosophy.md) | Project philosophy |
| [13](13-testing-and-code-quality.md) | Testing and code quality |
| [14](14-implementation-backlog.md) | Ordered implementation backlog and acceptance criteria |
| [15](15-private-access-pilot.md) | Candidate private Tailscale Serve pilot and acceptance matrix |

---

## Reading Order

New contributors should read the handbook in the following order:

1. Project Status
2. Executive Summary
3. Engineering Principles
4. Development Workflow
5. AI-Assisted Development
6. Release Roadmap and Implementation Backlog

The remaining chapters can then be used as technical references during implementation.

---

## Related Documentation

The Engineering Handbook complements the following project documentation:

- README.md
- AGENTS.md
- CONTRIBUTING.md
- SECURITY.md
- ADR documents
- Task specifications

---

## Living Document

This handbook evolves together with the project.

Every significant architectural or engineering decision should be reflected here before implementation whenever practical.

Documentation is considered part of the implementation—not an afterthought.
