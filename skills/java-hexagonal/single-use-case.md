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

One wiring class constructs everything: domain service, adapters, shared infrastructure objects
(`Clock`, JSON mapper, validators, a config record loaded from environment/properties at
startup). Without a framework it is a plain `App`/`Main` class using constructors; with one it is
the framework's configuration (e.g. a Spring `@Configuration` whose `@Bean` methods call the
domain service's constructor).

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
