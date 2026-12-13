---
name: testcontainers-java
description: Canonical Testcontainers-Java patterns for portable integration tests (JUnit 5 + Gradle, with or without a DI container) — manual singleton container pattern, Kafka advertised listeners / KafkaContainer setup, Docker environment and API-version resolution, Ryuk under socket proxies, reading mapped ports at runtime, Awaitility async assertions, and a portability checklist. Use whenever a change touches integration tests, Testcontainers setup, Kafka test brokers, or when debugging "Could not find a valid Docker environment", "client version … is too old", Kafka produce/consume TimeoutException in tests, advertised-listener problems, or tests that pass in one Docker environment and fail in another.
---

# Testcontainers (Java)

How to write Testcontainers-based integration tests that pass on **every** Docker
environment they'll meet: a standard unix-socket daemon (dev laptop, CI), Docker Desktop,
and a `tcp://` socket-proxied sandbox. Every rule here exists because its violation
shipped as a real bug: a suite reported green inside a socket-proxied box, then failed
`./gradlew clean test` on a standard Docker host.

**Relationship to `java-hexagonal`:** that skill covers *where* integration tests sit
(three-tier strategy); this one is the *how* of Testcontainers — the deeper reference,
hexagonal or not.

## Versions and module names

Prefer **Testcontainers 2.x** (current: 2.0.5). In 2.x every module artifact gained a
`testcontainers-` prefix and container classes moved to `org.testcontainers.<module>`
packages — e.g. `org.testcontainers:kafka` → `org.testcontainers:testcontainers-kafka`,
class `org.testcontainers.kafka.KafkaContainer`. The old
`org.testcontainers.containers.KafkaContainer` (Confluent image, port 9093) is
deprecated.

## Manual singleton container pattern

Do **not** use the `@Testcontainers`/`@Container` extension — it manages container
lifecycle per test **class**, so a multi-class suite pays the startup cost repeatedly.
Start containers in a **static initializer of a shared fixture class**, once per JVM:

```java
/** Referenced by every integration test class; containers start once per JVM. */
public final class Containers {
  public static final KafkaContainer KAFKA =
      new KafkaContainer("apache/kafka-native:3.8.0");

  static {
    KAFKA.start();
    // Required when Ryuk is disabled (socket proxy); harmless when Ryuk runs.
    Runtime.getRuntime().addShutdownHook(new Thread(KAFKA::stop));
  }

  private Containers() {}
}
```

Test classes reference `Containers.KAFKA` (directly or via a base class); the JVM loads
the class once, so `start()` runs once. Container cleanup is Ryuk's job on a standard
daemon; the shutdown hook covers the Ryuk-disabled case (see Ryuk below). Use `@AfterAll`
only when a single test class exclusively owns a container.

### State isolation on a shared container

A suite-wide container means suite-wide **state**: tests inherit whatever earlier tests
left behind. Each test must initialize and clean up the state it touches. Where cleanup
is impractical (Kafka — topics and offsets linger), write the test to pass on a dirty
environment: unique topic per test/class, fresh `group.id` per consumer, assert only on
data the test itself produced — never "the topic is empty".

## Read mapped ports at runtime — never hardcode

Testcontainers maps container ports to **random** host ports. The mapped port does not
exist until the container starts, so compute every coordinate *after* `start()`:

```java
String bootstrap = Containers.KAFKA.getBootstrapServers();          // Kafka module
String url = "http://" + c.getHost() + ":" + c.getMappedPort(8080); // generic
```

Thread these into the system under test: through the DI container's property hook when the
app has one (Spring: a `@DynamicPropertySource` method reading the static containers), or via
constructor args or a config object built in `@BeforeAll` for plain wiring. Hardcoded ports or
container-internal IPs in test config are always a bug: they encode one Docker
environment's topology.

## Kafka advertised listeners — the most common Testcontainers-Kafka mistake

A Kafka client uses your bootstrap address only for the first metadata request; the
broker then tells it where to connect via its **advertised listeners**. If the broker
advertises a container-internal address (e.g. `PLAINTEXT://172.17.0.5:9092`), a client on
the host connects to bootstrap fine, receives unreachable metadata, and every
produce/consume **times out** (`org.apache.kafka.common.errors.TimeoutException`) — the
suite only passes in environments that can route to the internal address.

Rules:

- **Use the maintained `org.testcontainers:testcontainers-kafka` `KafkaContainer`** — it
  rewrites `advertised.listeners` to `getHost():getMappedPort(...)` **after start** (the
  whole trick), so the mapped-port path just works. Never hand-roll a broker entrypoint
  that bakes in the container's in-Docker IP.
- Point clients at `KAFKA.getBootstrapServers()`; never at a fixed `host:port`.

For the full mechanism, the dual-listener pattern for in-network/proxied consumers, the
1.x→2.x API differences, and the last-resort hand-rolled variant, **read
[`kafka-listeners.md`](kafka-listeners.md) with the Read tool.**

## Docker API version

Daemons accept a rising minimum client API version; a too-old client gets HTTP 400,
surfaced as the misleading `Could not find a valid Docker environment`. Testcontainers
2.x hardcodes 1.44 (fine on current daemons); 1.x defaults to 1.32 (rejected by modern
ones). Prefer 2.x — no pin needed. If trapped on 1.x, pin **unconditionally** with a
dated comment: `systemProperty("api.version", "1.44")` on the Gradle `test` task.
**Never gate the pin — or any Docker config — on `DOCKER_HOST` scheme/presence**: the API
version is a property of the daemon, not of how you reach its socket, and the scheme-
sniffing variant shipped as a real bug (pin skipped on plain unix sockets).

## Ryuk (the resource reaper)

Ryuk is a sidecar container that cleans up containers/networks/volumes when the test JVM
dies. It must mount the Docker socket, which a proxied `tcp://` `DOCKER_HOST` can't
provide — there set `TESTCONTAINERS_RYUK_DISABLED=true` and own cleanup yourself via the
fixture's shutdown hook (above). On a standard daemon leave Ryuk enabled; the hook stays
inert-but-harmless.

## Async assertions: Awaitility, never sleeps

`Thread.sleep`/`CountDownLatch` waits are either flaky (too short) or slow (too long).
Use Awaitility — short timeouts for message assertions, long `atMost` only for slow
startup (e.g. consumer partition assignment):

```java
await().atMost(3, TimeUnit.SECONDS)
    .untilAsserted(() -> assertThat(captured).hasSize(expected));

// Negative: poll for a window, assert still empty
await().during(500, TimeUnit.MILLISECONDS).atMost(3, TimeUnit.SECONDS)
    .untilAsserted(() -> assertThat(captured).isEmpty());
```

## Portability checklist

Before declaring integration tests done:

- [ ] `./gradlew clean test` is green on a **standard unix-socket Docker daemon**, not
      only in your current environment (incremental/box-only green doesn't count).
- [ ] No test config gated on `DOCKER_HOST` scheme/presence or other env-sniffing.
- [ ] No hardcoded ports or container-internal IPs; all coordinates from
      `getHost()`/`getMappedPort()`/`getBootstrapServers()` **after** start.
- [ ] Kafka: maintained `KafkaContainer` (or dual-listener per `kafka-listeners.md`); a
      produce→consume round-trip passes — startup-only tests don't exercise listeners.
- [ ] Testcontainers 2.x; or on 1.x an **unconditional**, dated `api.version` pin.
- [ ] Ryuk enabled on standard daemons; where disabled, the fixture's shutdown hook
      stops every container it started.
- [ ] Manual singleton pattern, not per-class `@Container` lifecycle; each test cleans
      up/initializes its state or is written dirty-environment-safe (own topic, fresh
      `group.id`, assert only on own data).
- [ ] No `Thread.sleep`/`CountDownLatch` waits; Awaitility for async assertions.
