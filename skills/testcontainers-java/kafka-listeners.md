# Kafka listeners with Testcontainers — the full mechanism

Reference for `testcontainers-java`'s Kafka section. Read this when setting up a Kafka
test broker, supporting both a standard daemon and an in-network/proxied path, or
debugging produce/consume timeouts against a container broker.

## Why listeners are the trap

Kafka's connection protocol is two-phase:

1. The client connects to a **bootstrap** address (whatever you configured) and asks for
   cluster metadata.
2. The broker replies with its **advertised listeners** — the addresses clients must use
   for all subsequent traffic. The client *drops* the bootstrap address and reconnects to
   the advertised one.

So a broker that is perfectly reachable on `localhost:<mappedPort>` still breaks every
client if it advertises `172.17.0.5:9092` (its in-Docker IP): bootstrap succeeds,
metadata arrives, and then every produce/consume attempt dials the unreachable internal
address until it dies with `org.apache.kafka.common.errors.TimeoutException`.

**Failure signature:** container starts fine, `AdminClient`/startup checks may pass,
tests that never do a Kafka round-trip pass — but every test that produces or consumes
times out. On the environment that *can* route to the internal IP (in-network container,
socket-proxied box on the Docker network) the same suite is green. That asymmetry is the
tell.

The chicken-and-egg: the correct external advertised address is
`getHost():getMappedPort(9092)`, but the mapped port **doesn't exist until the container
starts**, and Kafka normally needs `advertised.listeners` at startup.

## The maintained `KafkaContainer` (use this)

`org.testcontainers:testcontainers-kafka` (2.x) resolves the chicken-and-egg with a
**deferred start**: the container's command waits for a starter script; after Docker
assigns the host port, Testcontainers writes the script — now containing the resolved
`KAFKA_ADVERTISED_LISTENERS` with `getHost():getMappedPort(...)` — into the container,
and only then does the broker start. Two listeners are configured (an internal `BROKER`
listener for the broker's own traffic, an external one for clients), so both paths work.

```java
// Gradle: testImplementation("org.testcontainers:testcontainers-kafka:2.0.5")
import org.testcontainers.kafka.KafkaContainer;

KafkaContainer kafka = new KafkaContainer("apache/kafka-native:3.8.0"); // KRaft, no ZK
kafka.start();

Properties props = new Properties();
props.put("bootstrap.servers", kafka.getBootstrapServers()); // "host:mappedPort"
```

Class/module map:

| Coordinates | Class | Image | Status |
| --- | --- | --- | --- |
| 2.x `org.testcontainers:testcontainers-kafka` | `org.testcontainers.kafka.KafkaContainer` | `apache/kafka`, `apache/kafka-native` (KRaft) | **preferred** |
| 2.x `org.testcontainers:testcontainers-kafka` | `org.testcontainers.kafka.ConfluentKafkaContainer` | `confluentinc/cp-kafka` ≥ 7.4.0 | fine if you need the Confluent image |
| 1.x `org.testcontainers:kafka` | `org.testcontainers.containers.KafkaContainer` | `confluentinc/cp-kafka` | deprecated |

1.x → 2.x differences that bite: the old class's `getBootstrapServers()` returned
`"PLAINTEXT://host:9093"` (protocol prefix, port 9093); the new one returns
`"host:9092"` (no prefix, port 9092). New containers are KRaft-only — all Zookeeper
configuration is gone.

## In-network consumers: `withListener`

When *another container* on the same Docker network must reach the broker (kcat,
Toxiproxy, a containerized service under test), add an extra listener — the host part
becomes a network alias:

```java
Network network = Network.newNetwork();
KafkaContainer kafka = new KafkaContainer("apache/kafka-native:3.8.0")
    .withListener("kafka:19092")
    .withNetwork(network);
// host JVM:            kafka.getBootstrapServers()
// containers on network: "kafka:19092"
```

The two-arg form takes a supplier for the advertised address, evaluated after start —
for when the connect address differs from the exposed one (e.g. through Toxiproxy):

```java
kafka.withListener("kafka:19092", () -> proxy.getHost() + ":" + proxy.getProxyPort());
```

This is the sanctioned way to serve BOTH paths: host JVM via
`getBootstrapServers()` (mapped port), in-network clients via the named listener. Never
solve it by switching the *single* advertised listener to whichever path you happen to
be testing on — that is exactly the one-environment-only bug.

## Hand-rolled dual-listener pattern (last resort)

Only if you cannot use the maintained container (custom image the module can't run).
Replicate its trick — never bake an advertised address into the image/entrypoint:

1. **Two listeners at container-config time**, bound to all interfaces, e.g.
   `KAFKA_LISTENERS=EXTERNAL://0.0.0.0:9092,BROKER://0.0.0.0:29092`, with
   `KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=EXTERNAL:PLAINTEXT,BROKER:PLAINTEXT` and
   `KAFKA_INTER_BROKER_LISTENER_NAME=BROKER`. Expose 9092.
2. **Defer broker startup**: set the container command to busy-wait for a script —
   `while [ ! -f /testcontainers_start.sh ]; do sleep 0.1; done; /testcontainers_start.sh`.
3. **After `start()` returns** (container up, port mapped), write the starter script into
   the container (`copyFileToContainer`) with the now-known values:
   `export KAFKA_ADVERTISED_LISTENERS=EXTERNAL://<getHost()>:<getMappedPort(9092)>,BROKER://<container-name>:29092`
   then `exec` the real broker entrypoint.
4. Wait for the broker's own readiness (log message / port), not just container start.

A `GenericContainer` subclass overriding `containerIsStarting(...)` is the natural home
for step 3 — that hook runs at exactly the right moment. This is what the maintained
`KafkaContainer` does internally; if you find yourself here, first re-justify why you
can't just use it.

## Debug quickly

- Dump what the broker actually advertises:
  `docker exec <id> kafka-broker-api-versions --bootstrap-server localhost:9092` or read
  the startup log line `advertised.listeners = ...`.
- If it prints an in-Docker IP and your client is on the host: this page's bug.
- A produce→consume round-trip test is the only real proof — connection/startup checks
  don't touch advertised listeners.
