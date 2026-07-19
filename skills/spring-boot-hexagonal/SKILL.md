---
name: spring-boot-hexagonal
description: Hexagonal (ports and adapters) architecture for Spring Boot services. Covers layer responsibilities, MapStruct mapper conventions, and a three-tier test strategy (per-class unit, domain-with-fakes, integration with Testcontainers). Loads a variant sub-file for package layout, composition root, and ArchUnit shape — single-use-case or multi-use-case. Use when adding classes, writing tests, creating adapters, or modifying the architecture.
---

# Spring Boot Hexagonal Architecture

Runtime flow: `inbound adapter → domain service → outbound port → outbound adapter → external system`.
Dependency direction is inward: adapters depend on domain; domain depends on nothing.

- **Domain** — models, business logic, and port interfaces. No framework or I/O; non-JDK
  libraries only via an ArchUnit whitelist (see Layer Responsibilities).
- **Application services** — exception types and orchestration-adjacent code. Depend on domain;
  never on adapters.
- **Adapters** — implement port interfaces; use framework classes. Depend on domain; never on each
  other.
- **Config** (`application.config`) — composition root. The only package that imports from all
  layers. Exempt from ArchUnit layer checks.

## Load the relevant variant

This skill has two layout variants. Decide which applies, then **read the matching file with
the Read tool**:

- If `domain/` contains a `shared/` subpackage **and** 2+ sibling use-case subpackages
  (`domain/<useCaseA>/`, `domain/<useCaseB>/`, …) → read
  [`multi-use-case.md`](multi-use-case.md).
- Otherwise → read [`single-use-case.md`](single-use-case.md).

If the project is new and the layout is not yet on disk, ask the user; default to single-use-case
until a second use case appears.

The variant file is the source of truth for **package layout, composition root, ArchUnit
configuration, and integration fixture path**. The remainder of this file (layer responsibilities,
MapStruct, test strategy, anti-patterns) applies to both variants.

## Layer Responsibilities

**Domain** is pure Java — no Spring annotations, no framework imports, and no I/O (no networking,
filesystem, JDBC, messaging, or other side-effecting APIs). 

Third-party libraries are allowed only
when explicitly whitelisted in the project's ArchUnit architecture test: a default rule for most of
`domain..`, and optional per-package rules where a subpackage legitimately needs a broader set of
libraries. To add a dependency, extend those whitelist predicates in the test — do not introduce
undocumented exceptions. `domain.service` orchestrates one use case — fetches via repository ports,
applies domain logic, publishes via outbound ports.

**Application** has four sub-areas:

- `application.config` — composition root. Only package that imports from all layers.
- `application.error` — exceptions thrown by adapters or application-level validation. Domain
  exceptions stay in their domain packages.
- `application.in.*` — inbound adapters (listeners, controllers, jobs) translating external input
  into domain calls.
- `application.out.*` — outbound adapters implementing port interfaces; translate domain objects
  into external representations. **Persistence ports** — port interfaces whose adapter lives in
  `application.*.out.persistence` — must be named with the `Repository` suffix.

## MapStruct

Mappers live in `application.*.in|out.*` adapter packages. Inbound maps external contract types
(often schema-generated) → domain; outbound maps domain → contract.

`componentModel = MappingConstants.ComponentModel.SPRING` on every mapper.

- **Inbound/outbound**: `interface` for field-only maps.
- **`abstract class`** only when a `@Named` helper needs a Spring bean (e.g. `@Autowired ObjectMapper` to parse/serialize JSON).

```java
@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
interface InboundMapper { DomainModel toDomain(SchemaClass s); }

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
abstract class OutboundMapperWithJson {
  @Autowired ObjectMapper om;
  @Mapping(target = "payload", source = "config", qualifiedByName = "jsonToMap")
  abstract SchemaClass toSchema(DomainModel m);
}
```

Unit-test: every mapper gets `*MapperTest`; `Mappers.getMapper(...)`; set `@Autowired` fields
manually in `@BeforeEach`. One test per `@Named`/default-method branch; field-only maps still need
at least one mapping assertion.

## Test Strategy

Three tiers, each with a distinct scope.

### 1. Per-class unit tests

**Write when the class has branching** (`if`/`switch`/loops, optional paths, catch paths).
Otherwise cover via domain-with-fakes or integration tests. Records, thin delegators, and straight-line config
have no per-class unit test. **Exception: every MapStruct mapper** — always `*MapperTest`, even
with only straight-line `@Mapping` (see MapStruct).

When branching exists, **every branch needs at least one focused test** that would fail if the
branch were removed or inverted. Single aggregate assertions are not sufficient.

- JUnit 5 + AssertJ (`assertThat`). No Hamcrest.
- `@Nested` + `@DisplayName` for grouping; `@ParameterizedTest` + `@MethodSource` for variants.
- Arrange-Act-Assert. One behavior per test. Name tests after behavior, not the method.
- Instantiate the class under test in `@BeforeEach`. Keep stubs minimal. Do not make methods
  public solely for testability.

### 2. Domain tests with fakes

The real domain object graph wired together, with outbound ports replaced by in-memory fakes
that implement the port interfaces. No Spring context, no mocks. Catches integration bugs
between domain components that per-class mocked tests miss. Assert on observable outcomes
(published actions, state of fake repository), not on mock interactions.

```java
class DomainTest {
  FakeRepository repository = new FakeRepository();
  FakePublisher publisher = new FakePublisher();
  DomainService service = new DomainService(repository, new RealDomainLogic(), publisher, Clock.fixed(...));

  @Test
  void publishesOutputWhenInputMatches() {
    repository.add(1L, anEntity());
    service.process(anInput());
    assertThat(publisher.published()).hasSize(1);
  }
}
```

Fakes use simple in-memory data structures, return completed futures for async ports, and expose
a read method for assertions. Live under `src/test/java/**/domain/fake/`.

### 3. Integration tests (Testcontainers + Awaitility)

Full Spring context with real infrastructure. `@SpringBootTest` + `@Testcontainers` +
`@ActiveProfiles("test")`. Static singleton containers per JVM. Inject dynamic container ports via
`@DynamicPropertySource`. A `@TestConfiguration` adds test-only beans (capturing listeners, topic
declarations).

**Per-scenario fixture folders** under `src/test/resources/integration/`. Each scenario directory holds
`seed.json`, `input.json`, and optionally `expected.json` (negative scenarios omit `expected.json`).
The exact folder layout (flat vs nested by use case) depends on the variant — see the variant
file.

**Isolation:** truncate DB tables in `@AfterEach`; reset capturing spies and topic captures in
`@BeforeEach`. Schema DDL in `src/test/resources/schema.sql` with no seed data.

**Async assertions** via Awaitility — never `Thread.sleep`/`CountDownLatch`. Short timeouts for
message assertions; long `atMost` only for slow startup (e.g. consumer partition assignment):

```java
await().atMost(3, TimeUnit.SECONDS)
    .untilAsserted(() -> assertThat(captured).hasSize(expected));

// Negative: poll for a window, assert still empty
await().during(500, TimeUnit.MILLISECONDS).atMost(3, TimeUnit.SECONDS)
    .untilAsserted(() -> assertThat(captured).isEmpty());
```

Integration tests cover happy paths, validation failures, no-match, no-result, and fan-out. Edge cases
(tombstones, null required fields, log-and-skip flags) are fine at the listener-unit tier — don't
duplicate in integration tests unless the wiring meaningfully differs.

## Test Summary

| Tier              | Location                         | Spring? | I/O? | Asserts on                           |
|-------------------|----------------------------------|---------|------|--------------------------------------|
| Per-class unit    | mirror main tree                 | No      | No   | Return values, exceptions            |
| Domain with fakes | `**/domain/` + `**/domain/fake/` | No      | No   | Outcomes via fakes                   |
| Integration       | `**/integration/`                | Yes     | Yes  | Captured outbound messages, DB state |

## Anti-Patterns (both variants)

- Per-class unit tests for non-mapper classes without branching — higher tiers already cover them.
- `@SpringBootTest` for logic testable as a plain unit test.
- Seed data in `schema.sql` instead of per-test seeding.
- Dynamic container ports in YAML — always `@DynamicPropertySource`.
- Testing generated schema classes in isolation — they have no behavior.
- Making methods public solely for testability.
- Hand-editing build-time-generated schema sources.
