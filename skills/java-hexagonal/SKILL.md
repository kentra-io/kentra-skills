---
name: java-hexagonal
description: Hexagonal (ports and adapters) architecture for JVM services with a framework-free domain (a framework such as Spring may run the application layer), tested with JUnit 5, ArchUnit, Gradle, and Testcontainers: unit and domain tests run without a DI container, and integration tests boot the app's real composition root, the DI container's context when the app has one. Covers layer responsibilities, adapter-boundary mapping conventions, and a three-tier test strategy (per-class unit, domain-with-fakes, integration with Testcontainers). Loads a variant sub-file for package layout, composition root, and ArchUnit shape — single-use-case or multi-use-case. Use when adding classes, writing tests, creating adapters, or modifying the architecture.
---

# Java Hexagonal Architecture

Runtime flow: `inbound adapter → domain service → outbound port → outbound adapter → external system`.
Dependency direction is inward: adapters depend on domain; domain depends on nothing.

- **Domain** — models, business logic, and port interfaces. No framework or I/O; non-JDK
  libraries only via an ArchUnit whitelist (see Layer Responsibilities). This is the only layer
  that must stay framework-free.
- **Application services** — exception types and orchestration-adjacent code. Depend on domain;
  never on adapters.
- **Adapters** — implement port interfaces using adapter-specific technology (Kafka client, JDBC,
  HTTP client, schema-registry client, etc.). Depend on domain; never on each other. They live in
  the application layer and may use the app's framework (e.g. Spring controllers, listeners,
  repositories).
- **Config** (`application.config`) — composition root. The only package that imports from all
  layers. Exempt from ArchUnit layer checks. Either plain wiring classes that construct the
  object graph with constructors (`new`), or the framework's own configuration (e.g. Spring
  `@Configuration` with `@Bean` methods). Domain services carry no framework annotations, so the
  root constructs them explicitly.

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
adapter mapping, test strategy, anti-patterns) applies to both variants.

## Layer Responsibilities

**Domain** is pure Java — no framework annotations, no framework imports, and no I/O (no
networking, filesystem, JDBC, messaging, or other side-effecting APIs).

Third-party libraries are allowed only
when explicitly whitelisted in the project's ArchUnit architecture test: a default rule for most of
`domain..`, and optional per-package rules where a subpackage legitimately needs a broader set of
libraries. To add a dependency, extend those whitelist predicates in the test — do not introduce
undocumented exceptions. `domain.service` orchestrates one use case — fetches via outbound ports,
applies domain logic, publishes via outbound ports.

**Application** has four sub-areas. A framework (Spring, Quarkus, …) is allowed anywhere in it;
it never reaches `domain`.

- `application.config` — composition root. Only package that imports from all layers.
- `application.error` — exceptions thrown by adapters or application-level validation. Domain
  exceptions stay in their domain packages.
- `application.in.*` — inbound adapters (listeners, controllers, jobs) translating external input
  into domain calls.
- `application.out.*` — outbound adapters implementing port interfaces; translate domain objects
  into external representations. Producers, registry clients, and repositories are all outbound
  ports. Reserve the **`Repository`** suffix for ports backed by a persistence store — when the
  service has one; not every service does.

## Mapping (optional)

Mappers, when used, live in `application.*.in|out.*` adapter packages. Inbound maps external
contract types (often schema-generated) → domain; outbound maps domain → contract. Mappers need
no DI container, even in an app that has one — pick one of two approaches and stay consistent
within a service:

- **MapStruct**, with the default component model (`@Mapper`, no `componentModel` attribute —
  the default needs no container). Mappers are obtained via `Mappers.getMapper(...)`, never
  injected.
- **Hand-written mappers** — a plain class with static methods, or an instance with a no-arg
  constructor. Prefer this when the mapping is simple enough that an annotation-processor
  dependency isn't worth it.

- **Inbound/outbound**: an `interface` for field-only maps (MapStruct), or a static method
  (hand-written).
- **`abstract class`** only when a `@Named` helper needs a collaborator MapStruct can't construct
  itself (e.g. an `ObjectMapper` to parse/serialize JSON) — construct it directly as a field, no
  injection.

```java
@Mapper
interface InboundMapper { DomainModel toDomain(SchemaClass s); }

@Mapper
abstract class OutboundMapperWithJson {
  private final ObjectMapper om = new ObjectMapper();

  @Mapping(target = "payload", source = "config", qualifiedByName = "jsonToMap")
  abstract SchemaClass toSchema(DomainModel m);

  @Named("jsonToMap")
  Map<String, Object> jsonToMap(String json) {
    try {
      return om.readValue(json, new TypeReference<>() {});
    } catch (JsonProcessingException e) {
      throw new IllegalArgumentException("invalid config JSON", e);
    }
  }
}
```

Unit-test: every mapper gets `*MapperTest`; obtain the instance via `Mappers.getMapper(...)` (or
`new` for hand-written mappers). Collaborators are fields the mapper constructs itself (as in
the snippet above), so no further wiring is needed — no container involved. One test per
`@Named`/default-method branch; field-only maps still need at least one mapping assertion.

## Test Strategy

Three tiers, each with a distinct scope.

### 1. Per-class unit tests

**Write when the class has branching** (`if`/`switch`/loops, optional paths, catch paths).
Otherwise cover via domain-with-fakes or integration tests. Records, thin delegators, and straight-line config
have no per-class unit test. **Exception: every mapper** — always `*MapperTest`, even
with only straight-line mapping (see Mapping).

When branching exists, **every branch needs at least one focused test** that would fail if the
branch were removed or inverted. Single aggregate assertions are not sufficient.

- JUnit 5 + AssertJ (`assertThat`). No Hamcrest.
- `@Nested` + `@DisplayName` for grouping; `@ParameterizedTest` + `@MethodSource` for variants.
- Arrange-Act-Assert. One behavior per test. Name tests after behavior, not the method.
- Instantiate the class under test in `@BeforeEach`. Keep stubs minimal. Do not make methods
  public solely for testability.

### 2. Domain tests with fakes

The real domain object graph wired together, with outbound ports replaced by in-memory fakes
that implement the port interfaces. No DI container, no mocks. Catches integration bugs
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

Integration tests boot the app's **real composition root**, so they catch wiring bugs the lower
tiers cannot:

- **App with a DI container** (Spring, Quarkus, …): start the container's application context
  (e.g. `@SpringBootTest`) and point it at the running containers through the framework's
  property hook (Spring: `@DynamicPropertySource`, or `@ServiceConnection`). Do not replace
  beans with mocks; outbound adapters talk to the real Testcontainers dependencies.
- **App with plain wiring:** a framework-free fixture class (plain builder or `record`) calls the
  same composition root, pointed at the containers' runtime coordinates.

Either way, use the **manual singleton container pattern** — do *not* use the `@Testcontainers`/`@Container` extension, which manages
container lifecycle per test **class**, not per JVM. Instead, create and `start()` the
containers in a static initializer of a shared fixture/base class; every test class references
that fixture, so the containers start once per JVM and are cleaned up by Ryuk or at JVM exit
(if Ryuk is disabled, stop them via a JVM shutdown hook — see Portability).
Read the mapped port(s) off the running container at test-startup time (`container.getMappedPort(...)`)
and hand them to the composition root: through the DI container's property hook, or as
constructor arguments or a config object built in `@BeforeAll` for plain wiring.

**Per-scenario fixture folders** under `src/test/resources/integration/`. Each scenario directory holds
`seed.json`, `input.json`, and optionally `expected.json` (negative scenarios omit `expected.json`).
The exact folder layout (flat vs nested by use case) depends on the variant — see the variant
file.

**Isolation:** truncate DB tables (or clear the store) in `@AfterEach`; reset capturing spies and
topic captures in `@BeforeEach`. Schema DDL in `src/test/resources/schema.sql` with no seed data,
when a datastore exists.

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

#### Portability: standard Docker daemon vs. proxied socket

These lessons come from a real incident: a suite was green only inside a box that proxied the
Docker socket, and failed the moment it ran against a standard Docker daemon. The proxied box is
not the target environment — treat it as a convenience, not a Definition-of-Done check:

- **Kafka advertised listeners** must resolve to `host:mappedPort` on the standard-daemon path —
  don't hardcode a container-internal host/port; compute it from `container.getHost()` +
  `container.getMappedPort(...)` at runtime, after the container starts.
- **Keep the Docker client's API version inside every target daemon's supported window.**
  Docker's REST API is versioned, and daemons enforce a minimum that rises over time (Docker
  Engine 29 requires ≥ 1.44). No Java client truly negotiates: Testcontainers 1.x defaults to an
  ancient 1.32 — rejected with HTTP 400 ("client version too old") by modern daemons and socket
  proxies alike, surfacing as the misleading "Could not find a valid Docker environment" — and
  2.x hardcodes 1.44 with a 1.32 fallback ping. Prefer Testcontainers 2.x: its default sits
  inside current daemons' windows, so no pin is needed. If trapped on 1.x, pin explicitly —
  `systemProperty("api.version", "1.44")` on the Gradle `test` task (equivalently `api.version`
  in `docker-java.properties` on the test classpath — a docker-java key, not a
  `.testcontainers.properties` one) — and treat the pin as a dated workaround: re-check it
  whenever Docker raises its minimum.
- **Disable Ryuk** (the resource-reaper container) when running under a socket proxy — Ryuk
  needs to bind the Docker socket, which a proxied `DOCKER_HOST` can't provide. Set
  `TESTCONTAINERS_RYUK_DISABLED=true` on the test task; this is inert on a standard daemon
  *provided* the tests stop their own containers (a JVM shutdown hook for singletons shared
  across classes; `@AfterAll` only when a single test class owns them).
- **Verify on the DoD's real target environment (standard daemon), not only inside a proxied
  box.** A green suite inside a dev-box proxy is not sufficient evidence that the tests will pass
  where they're actually required to.

## Test Summary

| Tier              | Location                         | DI container? | I/O? | Asserts on                           |
|-------------------|-----------------------------------|----------------|------|--------------------------------------|
| Per-class unit    | mirror main tree                 | No             | No   | Return values, exceptions            |
| Domain with fakes | `**/domain/` + `**/domain/fake/` | No             | No   | Outcomes via fakes                   |
| Integration       | `**/integration/`                | The app's own  | Yes  | Captured outbound messages, DB state |

## Anti-Patterns (both variants)

- Per-class unit tests for non-mapper classes without branching — higher tiers already cover them.
- A framework integration test for logic that's testable as a plain unit test.
- Seed data in `schema.sql` instead of per-test seeding.
- Hardcoded ports for Testcontainers-backed dependencies — always read the mapped port at
  runtime and thread it through the fixture/config.
- Testing generated schema classes in isolation — they have no behavior.
- Making methods public solely for testability.
- Hand-editing build-time-generated schema sources.
