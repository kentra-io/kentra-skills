# Hexagonal — multi-use-case variant (vertical slices)

Use this layout when the service hosts **two or more independent use cases** — distinct inbound
contracts, distinct resolution logic, distinct outbound granularity. Slice both `domain/` and
`application/` **vertically by use case first**, with a `shared/` subpackage at each layer for
genuinely cross-cutting code.

## When to use `shared/`

Default: keep code in the per-use-case slice. Extract to `shared/` when the **same logic is
repeated in 2+ use cases** and a single **payload-agnostic** abstraction fits — judge case by case. 
Good fit: verbatim duplication, no per-use-case branches
(e.g. a shared envelope validator). Poor fit: optional fields, `instanceof` dispatch, or types that
differ per slice — keep those in the slice and share only small helpers.

| Typically `shared/` | Typically per-use-case slice |
|---|---|
| Cross-use-case domain types backed by the same DB row | Per-use-case domain records (different fields, different idempotency keys) |
| Generic domain logic invoked by every path (e.g. shared matching or validation) | Outbound **port interfaces** (typed to per-use-case payload + metadata) |
| Generic outbound transport mechanics (validator, publisher helper) | Mappers (different source and target types) |
| Generic envelope checks that don't depend on payload shape | Repositories (different SQL and queries) |
| Application-layer exception types thrown across the board | Inbound listeners and outbound producers |

## Package Layout

```
<root>/
├── application/
│   ├── shared/
│   │   ├── error/
│   │   ├── in/<tech>/   Generic inbound helpers (envelope checks)
│   │   └── out/<tech>/  Generic outbound helpers (publisher, validator)
│   ├── <useCase>/{in/<tech>, out/<tech>, out/persistence}
│   ├── config/          Composition root, split per use case (see below)
│   └── observation/     Cross-cutting observability (optional)
└── domain/
    ├── shared/<sub>/   Cross-use-case model, logic, ports (rare)
    └── <useCase>/{model, port/out, service}
```

All of `domain.*` and `application.in/out.*` live inside the slice; only `config` and shared
helpers live outside. `application.<useCase>/out/persistence` is optional — only present when
that use case has a datastore. Per-slice resolution logic lives in `<useCase>/logic/` when
nontrivial (mirroring the single variant's `domain/logic/`); otherwise it stays in `service/`.

## Naming Conventions

| Token | Rule                                    | Example                              |
|---|-----------------------------------------|--------------------------------------|
| Class name | `<UseCase><Role>`                       | `OrderProcessingService`             |
| Per-use-case outbound port | `<UseCase><Capability>`                 | `OrderProcessingResultPublisher`     |
| Per-use-case persistence port | `<UseCase><Capability>Repository`       | `OrderProcessingOrdersRepository`    |
| Wiring field name | camelCase, matches class                | `orderProcessingService`             |
| Configuration key | kebab-case                              | `myapp.order-processing.input-topic` |
| Consumer group, gradle task, fixture folder | kebab-case                              | `integration/order-processing/<scenario>/`   |

Shared classes drop the use-case prefix: `OutboundMessageValidator` under `shared/`, not
`OrderProcessingOutboundMessageValidator`.

## Composition Root — split per use case

- **A shared wiring class** (e.g. `AppConfig`) — globally shared objects: `Clock`, JSON mapper,
  generic helpers (validators, publishers, cross-cutting domain utilities), the root config
  record read from environment/properties at startup. Plain constructors, or the framework's
  configuration when the app has one.
- **A per-use-case wiring class** (e.g. `<UseCase>Config`) — per-use-case objects: domain
  service, outbound adapter(s), any per-use-case infrastructure that depends only on that slice
  plus the shared objects. Each is a plain class, constructed with `new` from the top-level
  `App`/`Main` entry point.
- **Per-transport infrastructure, built on the shared transport wiring.** When two use cases
  consume from the same transport but with different message types, each gets its own consumer
  configuration typed to its inbound class (e.g. a per-use-case Kafka consumer/deserializer
  setup, keyed by the use case's payload type). A single shared error-handling strategy is
  applied to all of them. The per-use-case listener is wired to the consumer config built for
  its slice.
- With a framework (Quarkus, Spring, …), these wiring classes are its configuration classes
  (e.g. Spring `@Configuration`), and adapters may use it too. It never leaks into `domain`,
  including the per-slice port interfaces.

The `App`/`Main` entry point lives in the composition-root package (`application.config`)
alongside the wiring classes. Graduating from single- to multi-use-case means the single
variant's one wiring class splits into the shared wiring class plus one per-use-case wiring
class per slice.

Top-level configuration uses one root config record read at startup, with one nested record per
use case, so each slice reads from its own subtree.

## ArchUnit

Generate per-slice `.adapter(...)` lines in a loop over a `USE_CASES` list (one per adapter
sub-package). Add shared-slice adapters for any shared inbound/outbound `<tech>` helpers. Exempt
`config` and any other purely cross-cutting package (e.g. `observation`). Allow per-slice
adapters to depend on their shared counterparts via `ignoreDependency`.

```java
onionArchitecture()
    .domainModels(/* shared + per-use-case model packages */)
    .domainServices(/* shared logic + per-use-case logic + port + service packages */)
    .applicationServices("<root>.application..")
    // .adapter(...) per (slice × adapter-kind), plus shared adapters
    .ignoreDependency(resideInAPackage("..application.config.."), alwaysTrue())
    .ensureAllClassesAreContainedInArchitectureIgnoring("..application.config..")
    .withOptionalLayers(true);
```

`applicationServices` uses `..` to cover every application subpackage (shared, per-slice, and any
future one like `observation`), not just the root — the resulting overlap with adapter packages is
safe because adapter isolation is enforced per-adapter regardless of it, and
`ensureAllClassesAreContainedInArchitectureIgnoring` turns any class left outside every layer into
a build failure instead of a silent pass. Adding a new slice or adapter sub-package means extending
the `USE_CASES` list or adding a new adapter-kind entry. Keep the loop/declaration in one place so
the test stays compact.

## Integration fixture layout

Nested by use case:

```
src/test/resources/integration/
├── <use-case-kebab-a>/<scenario>/{seed,input,expected}.json
└── <use-case-kebab-b>/<scenario>/{seed,input,expected}.json
```

## Anti-Patterns (multi-use-case)

- Sharing per-use-case domain or outbound records between slices via `instanceof` dispatch or a
  base type with optional fields. Keep records separate; share helpers.
- Putting slice-specific code in `shared/` before duplication exists, or "for symmetry".
- One transport consumer configuration across listeners with different payload types. Each use
  case wants its own configuration typed to its inbound class.
- Bypassing a shared transport helper from a per-use-case adapter. Validator call, record
  assembly, and `send` belong in one place.
- Per-use-case wiring in the shared `AppConfig`-equivalent class. Each use case gets its own
  per-use-case wiring class.
