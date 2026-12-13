# kentra-skills

Kentra's **hand-authored architecture skills** for JVM services, distributed as a Claude
Code plugin. The skills teach hexagonal (ports-and-adapters) layering, ArchUnit shape
enforcement, and a three-tier test strategy (per-class unit, domain-with-fakes,
integration with Testcontainers).

## Skills

| Skill | What it covers |
| --- | --- |
| `java-hexagonal` | Hexagonal architecture for JVM services with a framework-free domain (Spring etc. allowed in the application layer) — JUnit 5/Gradle/Testcontainers (integration tests boot the app's real composition root, DI container included), ArchUnit shape enforcement, and variant sub-files (single-use-case / multi-use-case) for package layout, composition root, and ArchUnit shape. |
| `testcontainers-java` | Portable Testcontainers integration tests — manual singleton container pattern, Kafka advertised listeners (with a `kafka-listeners.md` deep reference), Docker API-version portability, Ryuk under socket proxies, runtime mapped ports, Awaitility, and a portability checklist. The deep *how* of Testcontainers; `java-hexagonal` covers *where* integration tests sit in the architecture. |
| `excalidraw-skill` | Draws and refines Excalidraw diagrams on a live canvas, which it starts in Docker when it is not running; the standard style (`scripts/draw-standard.cjs`) is the default. |
| `subagent-workflow` | Orchestrator/implementer/verifier subagent loop for executing a written implementation plan, milestone by milestone. |

## Install

Via the [`kentra-agentic-plugins`](https://github.com/kentra-io/kentra-agentic-plugins)
catalog (once, user scope):

```
/plugin marketplace add kentra-io/kentra-agentic-plugins
/plugin install kentra-skills@kentra-agentic-plugins   # choose "User" scope
```

### Local development

A bare plugin repo is not a marketplace, so this repo cannot be `marketplace add`-ed
directly. Instead, point at a local clone of the catalog and install from it:

```
claude plugin marketplace add <path-to-local-clone-of-kentra-agentic-plugins>
/plugin install kentra-skills@kentra-agentic-plugins
```

## Neutral mechanism, branded catalog

The skills themselves are framework-conventional, not kentra-specific — they encode
widely applicable JVM architecture practice and are MIT-licensed for reuse beyond
kentra. Branding lives at the distribution layer: this repo is listed in the
`kentra-agentic-plugins` catalog alongside kentra's other primitives.

## License

MIT
