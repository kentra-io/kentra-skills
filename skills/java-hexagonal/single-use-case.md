# Hexagonal — single-use-case variant

Use this layout when the service has exactly one independent inbound contract / resolution
chain / outbound granularity. Once a second use case appears (distinct payload, distinct
resolution, distinct outbound key), switch to the multi-use-case variant.

## Package Layout

```
<root>/
├── application/
│   ├── config/       Composition root — plain wiring class(es)
│   ├── error/        Application-level exception types
│   ├── in/<tech>/    Inbound adapters (kafka/, rest/, …)
│   └── out/
│       ├── <tech>/           Outbound adapters
│       └── persistence/      Optional — only when a datastore exists
└── domain/
    ├── model/        Records, value objects, entities
    ├── logic/        Domain logic interfaces and implementations
    ├── port/out/     Outbound port interfaces
    └── service/      Use-case orchestration
```

Build-time generated classes go in a top-level `schema/` package (or are imported as a library);
they are external contracts, importable from any layer. Never hand-edit generated classes.

## Composition Root

A plain `App`/`Main` wiring class (no framework, no annotations) constructs everything with
constructors: domain service, adapters, shared infrastructure objects (`Clock`, JSON mapper,
validators, a config record loaded from environment/properties at startup). If a framework
(Quarkus, Spring, …) is present in the project, confine its use to this class or to a thin
framework-specific entry point that delegates straight into the framework-free wiring.

## ArchUnit

```java
onionArchitecture()
    .domainModels("..domain.model..")
    .domainServices("..domain.logic..", "..domain.port..", "..domain.service..")
    .applicationServices("<root>.application..")
    .adapter("in-<tech>", "..application.in.<tech>..")
    .adapter("out-<tech>", "..application.out.<tech>..")
    .adapter("persistence", "..application.out.persistence..")
    .ignoreDependency(resideInAPackage("..application.config.."), alwaysTrue())
    .ensureAllClassesAreContainedInArchitectureIgnoring("..application.config..")
    .withOptionalLayers(true);
```

`applicationServices` uses `..` to cover every application subpackage (e.g. a future
`application.observation`), not just the root — the resulting overlap with adapter packages is
safe because adapter isolation is enforced per-adapter regardless of it, and
`ensureAllClassesAreContainedInArchitectureIgnoring` turns any class left outside every layer into
a build failure instead of a silent pass. Adding a new adapter type means adding a new
`.adapter(...)` line. Drop the `persistence` adapter line entirely if the service has no
datastore.

## Integration fixture layout

Flat, scenario-keyed:

```
src/test/resources/integration/
├── happy-path/{seed,input,expected}.json
├── no-match/{seed,input}.json
└── validation-failure/{input}.json
```
