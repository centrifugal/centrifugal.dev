---
description: "Centrifugo PRO observability enhancements: client name metrics, channel namespace resolution, transport protocol labels, and Sentry integration."
id: observability_enhancements
title: Observability enhancements
---

Centrifugo PRO provides enhanced observability, as when the business grows it's crucial to have deep insight into the system.

## Client name resolution in metrics

Centrifugo PRO has some enhancements to exposed metrics.

It's possible to understand how many clients from different environments are currently connected to your Centrifugo — i.e. from a browser, from Android, iOS devices. This is possible because our SDKs pass the name of the SDK to a server and provide a way to redefine it.

Names of clients you are using in SDKs must be registered in Centrifugo configuration. This is done to avoid cardinality issues in Prometheus.

```json title="config.json"
{
  "prometheus": {
    "enabled": true,
    "additional_client_names": [
      "my-name1",
      "my-name2"
    ]
  }
}
```

Centrifugo PRO is already aware of some names used by our official SDKs, so out of the box you will get segmentation by those.

## Channel namespace resolution for metrics

Centrifugo PRO supports channel namespace resolution for many metrics related to channel. One application could be for setups with many namespaces, to understand which namespaces consume more bandwidth, or which namespace generates more frames or errors. Or the number of inflight subscriptions with channel namespace resolution!

To enable:

```json title="config.json"
{
  "prometheus": {
    "enabled": true,
    "channel_namespace_resolution": true
  }
}
```

Centrifugo PRO requires a separate flag to enable channel namespace resolution for metrics because it may have some overhead (in most cases negligible though).

## Transport accept protocol resolution

Centrifugo PRO can expose the accept protocol used by client's transport in metric labels. This allows you to understand which protocols clients are using to establish connections - for example, distinguishing between WebSocket connections that were established via HTTP/1.1 versus HTTP/2 or HTTP/3, or tracking HTTP-streaming and SSE connections by their underlying HTTP protocol version.

To enable:

```json title="config.json"
{
  "prometheus": {
    "enabled": true,
    "expose_transport_accept_protocol": true
  }
}
```

The following metrics have the `accept_protocol` label, filled in only when the option is enabled:
- `centrifugo_client_connections_accepted` - counter of accepted connections
- `centrifugo_client_connections_inflight` - gauge of current connections

The `accept_protocol` label can have the following values:
- `h1` - HTTP/1.1
- `h2` - HTTP/2
- `h3` - HTTP/3
- `unknown` - the HTTP version could not be determined
- `mem` - internal connections of the admin UI channel tracing

For the GRPC unidirectional transport the value is always `h2`. When `expose_transport_accept_protocol` is not enabled, the label is still present but empty.

This helps in understanding the protocol distribution across your infrastructure and can be useful for performance analysis and infrastructure planning.

## Client labels as Prometheus dimensions

Centrifugo PRO can export selected [client labels](./client_authentication.md#client-labels) as additional Prometheus dimensions on per-client metrics. Combined with labels set from JWT or the connect proxy, this gives per-tier, per-region, per-app-version breakdowns of connection-level metrics without operating multiple Centrifugo deployments.

To enable, list the label keys to export under `prometheus.client_labels`:

```json title="config.json"
{
  "prometheus": {
    "enabled": true,
    "client_labels": ["region", "tier", "app_version"]
  }
}
```

Exported dimension names are prefixed with `app_` to guarantee they cannot collide with built-in metric labels — for example, `client_labels: ["region", "tier"]` becomes the Prometheus dimensions `app_region` and `app_tier`. Your application code reads the unprefixed keys via `labels.region` / `labels.tier` (e.g., in CEL expressions or proxy requests) — the prefix is applied only on the metric export path.

When a configured key is missing on a particular client, the empty string is used as the dimension value (so all metric series stay shape-consistent).

:::warning Cardinality

Every unique combination of exported label values creates a new Prometheus time series. Keep the value set **bounded and small** — region (5–20 values), tier (3–5 values), app version (dozens, not millions). **Do not export user IDs, session IDs, request IDs, or any unbounded input.** Combined with built-in labels like transport and op, even a few high-cardinality keys can multiply your time series count rapidly.

The same caveat applies to the [analytics labels column](./analytics.md) — different storage, same cardinality concern.

:::

When `client_labels` is empty (the default), no label dimensions are exported and there is zero overhead on the metric emission path.

## OpenTelemetry metrics export

New in Centrifugo PRO v6.8.1

Centrifugo PRO can export its metrics to an OpenTelemetry-compatible backend (Grafana Cloud, GCP Cloud Operations, Datadog, AWS CloudWatch via OTLP, OTel Collector, etc.) without running a Prometheus sidecar. Internally Centrifugo continues to use Prometheus instrumentation, then a bridge translates the metrics registry into OTLP and pushes them via the OTel SDK.

To enable, both flags are needed — the OpenTelemetry section turns the subsystem on, and `metrics: true` activates the metrics pipeline (in addition to traces):

```json title="config.json"
{
  "opentelemetry": {
    "enabled": true,
    "metrics": true
  }
}
```

Endpoint, headers, and protocol are configured via the standard `OTEL_EXPORTER_OTLP_*` environment variables — the same ones that drive trace export:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT="https://otlp.example.com" \
OTEL_EXPORTER_OTLP_HEADERS="api-key=..." \
OTEL_EXPORTER_OTLP_PROTOCOL="http/protobuf" \
./centrifugo
```

`OTEL_EXPORTER_OTLP_PROTOCOL` accepts `http/protobuf` (default) or `grpc`.

Exported metrics carry standard OTel resource attributes: `service.name` is `centrifugo` (override with `OTEL_SERVICE_NAME`), attributes from `OTEL_RESOURCE_ATTRIBUTES` are merged in (taking precedence over Centrifugo defaults), and since Centrifugo PRO v6.8.3 `service.instance.id` defaults to the unique Centrifugo node ID (regenerated on each process start).

If your backend is Google Cloud, set `opentelemetry.google_cloud_adc_auth` to push metrics straight to `telemetry.googleapis.com` without a sidecar — see [Export to Google Cloud (ADC)](#export-to-google-cloud-adc) below. This is a base OpenTelemetry option available in Centrifugo OSS, where it authenticates [trace export](../server/observability.md#export-to-google-cloud-adc); in Centrifugo PRO the same single setting also covers the metrics pipeline.

### Export to Google Cloud (ADC)

New in Centrifugo PRO v6.8.2

Google Cloud's OTLP endpoint (`telemetry.googleapis.com`) requires every request to carry a valid OAuth2 access token. The standard OTLP exporter does not attach one, so pushing metrics straight to Google Cloud fails as unauthenticated unless you run a sidecar collector to inject credentials — which defeats the point of moving off a Prometheus sidecar.

Set `opentelemetry.google_cloud_adc_auth` to `true` to make Centrifugo authenticate the exporter with [Google Cloud Application Default Credentials (ADC)](https://cloud.google.com/docs/authentication/application-default-credentials). Then metrics (and traces) can be pushed directly to `telemetry.googleapis.com` without a sidecar:

```json title="config.json"
{
  "opentelemetry": {
    "enabled": true,
    "metrics": true,
    "google_cloud_adc_auth": true,
    "resource_detectors": ["gcp"]
  }
}
```

```bash
OTEL_EXPORTER_OTLP_ENDPOINT="https://telemetry.googleapis.com" \
OTEL_EXPORTER_OTLP_PROTOCOL="grpc" \
OTEL_RESOURCE_ATTRIBUTES="gcp.project_id=YOUR_PROJECT_ID" \
./centrifugo
```

`resource_detectors: ["gcp"]` is optional but recommended — see [Cloud resource detectors](#cloud-resource-detectors).

The option works with both exporter protocols — over `grpc` the ADC token is attached as a per-RPC credential, over `http/protobuf` via an OAuth2 HTTP client transport. In both cases the token is minted lazily on first export and then cached and refreshed automatically. `google_cloud_adc_auth` is a base OpenTelemetry option (shared with [tracing](../server/observability.md#export-to-google-cloud-adc)), so a single setting covers both pipelines.

:::tip

Set the target project via `OTEL_RESOURCE_ATTRIBUTES="gcp.project_id=..."`. Do not put it in `OTEL_EXPORTER_OTLP_HEADERS` as `x-goog-user-project` — Google warns that this can produce duplicate values and fail requests.

:::

:::caution Each instance must report a unique identity

Google Cloud derives the `instance` label of the time series identity from the `service.instance.id` resource attribute and requires points of each series to arrive in order. When several Centrifugo instances report under the same `service.instance.id` — or without one at all — Google Cloud rejects their interleaved points as out-of-order and metrics may collapse to zero. Since Centrifugo PRO v6.8.3 each process reports its unique node ID as `service.instance.id`, so autoscaled deployments get distinct time series automatically. To use your own identity, set `OTEL_RESOURCE_ATTRIBUTES="service.instance.id=..."` — the environment value takes precedence.

:::

ADC must be resolvable in the runtime environment — automatic on GKE/GCE/Cloud Run via the attached service account, or locally via `GOOGLE_APPLICATION_CREDENTIALS` / `gcloud auth application-default login`.

### Cloud resource detectors

New in Centrifugo PRO v6.8.3

`opentelemetry.resource_detectors` lists cloud platforms whose resource attributes Centrifugo detects from the platform metadata service at startup and attaches to exported metrics and traces:

```json title="config.json"
{
  "opentelemetry": {
    "enabled": true,
    "metrics": true,
    "resource_detectors": ["gcp"]
  }
}
```

Supported values:

* `gcp` — `cloud.region` / `cloud.availability_zone`, `k8s.cluster.name` on GKE, `faas.*` service info on Cloud Run.
* `aws` — `cloud.region` / `cloud.availability_zone`, host info on EC2, container and task info on ECS.

For Google Cloud these attributes fill the `location` and `cluster` labels of the time series identity — without them all metrics land in location `global`. Detection outside the listed platform is a no-op, and detected values can be overridden via `OTEL_RESOURCE_ATTRIBUTES`. If Centrifugo runs on the platform but metadata lookups fail (server not ready yet, blocked by network policy), it exits with an error at startup rather than exporting telemetry under an incomplete identity.

### Pair with native histograms for full fidelity

By default, Prometheus Histograms are translated to OTel fixed-bucket histograms. To get the high-fidelity `ExponentialHistogram` representation that most OTel-native backends prefer, enable [native histograms](../server/observability.md#native-histograms) alongside:

```json title="config.json"
{
  "prometheus": {
    "enabled": true,
    "native_histograms": true
  },
  "opentelemetry": {
    "enabled": true,
    "metrics": true
  }
}
```

This is the recommended configuration for new OTel-only deployments. Prometheus scraping is not required when the OTLP push pipeline is the source of truth — you can leave `prometheus.enabled: false` if there are no Prometheus consumers (the bridge still works against the in-process registry).

### Summary instruments are deprecated

:::caution Deprecation notice
All Prometheus Summary instruments in Centrifugo are deprecated as of v6.8.1 and will be removed in Centrifugo v7. Use the `_histogram` companions instead — they expose the same data in a form that aggregates correctly across nodes (`histogram_quantile()`) and translates cleanly to OpenTelemetry.
:::

With `prometheus.native_histograms: true` recommended above, Centrifugo stops exposing all Prometheus Summary instruments — every duration/distribution metric is carried by its `_histogram` companion (which uses native exponential schema when the flag is on). The OTel pipeline therefore carries only Histograms and ExponentialHistograms — clean ingest at OTel-native backends.

If you leave `prometheus.native_histograms` off but still enable `opentelemetry.metrics`, Centrifugo's Summary metrics will be translated to OTel's legacy `Summary` data point shape, which most OTel-native backends treat as second-class data or drop at ingest. Use the corresponding `_histogram` companion metrics in your OTel dashboards in that mode, or — strongly recommended — enable native histograms and get the clean pipeline.

The pro-only Summary metrics deprecated by the same migration are: `centrifugo_push_job_duration_seconds`, `centrifugo_clickhouse_analytics_flush_duration_seconds`, `centrifugo_clickhouse_analytics_batch_size`, and `centrifugo_shared_poll_relay_backend_duration_seconds`. Each has an `_histogram` companion (added in v6.8.1) that becomes the canonical instrument when native histograms is enabled.

**Why Summaries are being removed**: in a clustered Centrifugo deployment (multiple nodes), Summary's pre-computed quantile estimates cannot be aggregated across instances — there's no mathematically valid way to combine per-node p99s into a fleet-wide p99. Histograms solve this by aggregating bucket counts across nodes, then computing percentiles with `histogram_quantile()`. For any multi-node deployment the Summary quantile data is, at best, misleading.

## PRO metrics reference

Beyond the enhanced labels described above, Centrifugo PRO exposes its own metrics. They follow the same conventions as the [OSS metrics reference](../server/observability.md#exposed-metrics): the `centrifugo_` namespace, Histograms that switch to native schema when [`prometheus.native_histograms`](../server/observability.md#native-histograms) is on, and deprecated Summaries that disappear in that mode.

All of them, except the license expiration metric meant for alerting, are visualized by the `PRO · …` rows of the [official Grafana dashboard](https://grafana.com/grafana/dashboards/13039).

One family of PRO-only metrics is described in the OSS reference rather than here, because it sits next to closely related OSS metrics: the `*_redis_node_grouped_*` Redis Cluster metrics, which only the PRO node-grouped sharded PUB/SUB path can fill. They are marked as PRO there and are not registered at all in Centrifugo OSS.

Note that the map broker and the PostgreSQL broker are **not** PRO features — both ship in Centrifugo OSS, so their metrics (`centrifugo_map_broker_*`, `centrifugo_broker_postgres_*`) belong to the OSS reference. What PRO adds on top is described in [map subscriptions](./map_subscriptions.md) — per-namespace map brokers and sharded PUB/SUB among them.

### Push notifications

#### centrifugo_push_notification_count

- **Type:** Counter
- **Labels:** provider, recipient_type, platform, success, err_code
- **Description:** Count of push notifications sent, split by provider (`fcm`, `apns`, `hms`, `webpush`), recipient type, platform, whether the provider accepted it, and the provider error code when it did not. `platform` is the device platform for sends to devices (`filter`) through FCM, APNs and Web Push, `na` for HMS sends (raw tokens included) and for FCM topic and condition sends which reached the provider, and empty for FCM, APNs and Web Push sends to raw tokens. Pushes dropped without a send attempt (for example after a failed re-queue, a template error, or when a push to a device would be sent after `expire_at`) are counted with `err_code` `dropped`, with the device platform for `filter` sends, `na` for topic and condition sends, and an empty platform for raw tokens. A batch retried later (see `centrifugo_push_deferred_batch_count`) is counted by the attempt which sends it.
- **Usage:** Build a delivery success ratio from `success="true"` over the total. Codes such as `unregistered` are normal device-token churn; authentication errors are not.

#### centrifugo_push_scheduled_request_count

- **Type:** Counter
- **Labels:** recipient_type
- **Description:** Count of push notification requests accepted for later execution.
- **Usage:** Shows how much of your push volume is scheduled rather than immediate.

#### centrifugo_push_deferred_batch_count

- **Type:** Counter
- **Labels:** provider, reason
- **Description:** Count of push batches handed over to a later attempt instead of being sent. `reason` is `retry_later` when the batch failed with retryable provider errors (provider unavailable or throttling), `send_time_budget` when the job ran out of time before sending the whole batch, `error` for other errors. Counted once per batch.
- **Usage:** Grows during provider outages, when `centrifugo_push_notification_count` may stay flat because nothing is sent – a good signal to alert on.

#### centrifugo_push_dropped_job_count

- **Type:** Counter
- **Labels:** provider, reason
- **Description:** Count of push jobs dropped without being processed. `reason` is `expired` when the notification `expire_at` passed, `retry_period_exceeded` when a push without `expire_at` was queued more than 24 hours ago.
- **Usage:** Shows pushes which could not be delivered in time, for example after a long provider outage or queue backlog.

#### centrifugo_push_queue_consuming_lag

- **Type:** Gauge
- **Labels:** provider, queue
- **Description:** Approximate number of push jobs waiting to be consumed. Despite the name this is a **job count, not a duration**, and it is a Gauge — take its current value, do not wrap it in `rate()`.
- **Usage:** Sustained growth means push workers cannot keep up with the send rate.

#### centrifugo_push_consuming_inflight_jobs

- **Type:** Gauge
- **Labels:** provider, queue
- **Description:** Number of push jobs currently being processed.
- **Usage:** Shows worker utilization per queue.

#### centrifugo_push_job_duration_seconds

:::caution Deprecated
This Summary is deprecated and will be removed in Centrifugo v7. Use `centrifugo_push_job_duration_seconds_histogram`. Not exposed when [`prometheus.native_histograms`](../server/observability.md#native-histograms) is enabled.
:::

- **Type:** Summary
- **Labels:** provider, recipient_type
- **Description:** Duration of a push processing job.

#### centrifugo_push_job_duration_seconds_histogram

- **Type:** Histogram. Uses native (sparse, exponential) schema when [`prometheus.native_histograms`](../server/observability.md#native-histograms) is enabled.
- **Labels:** provider, recipient_type
- **Description:** Same data as the Summary above, in `histogram_quantile()`- and OpenTelemetry-friendly form.
- **Usage:** Prefer this metric for percentile queries. Its `_count` also gives you the push job rate.

### Analytics (ClickHouse)

#### centrifugo_clickhouse_analytics_flush_duration_seconds

:::caution Deprecated
Deprecated Summary — use `centrifugo_clickhouse_analytics_flush_duration_seconds_histogram`. Not exposed when native histograms are enabled.
:::

- **Type:** Summary
- **Labels:** type, retries, result
- **Description:** Duration of a ClickHouse data flush.

#### centrifugo_clickhouse_analytics_flush_duration_seconds_histogram

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** type, retries, result
- **Description:** Time to write one batch to ClickHouse, by data type, attempt count and outcome. The `result` label is `ok` or `error`. Despite its name, the `retries` label of a successful flush (`result="ok"`) is the number of attempts it took: `1` means it succeeded on the first attempt, `2` that it needed one retry, and so on. For failed flushes (`result="error"`) the `retries` label carries no information.
- **Usage:** Rising flush latency is the leading indicator of analytics drops — the buffer fills while writes are slow.

#### centrifugo_clickhouse_analytics_batch_size

:::caution Deprecated
Deprecated Summary — use `centrifugo_clickhouse_analytics_batch_size_histogram`. Not exposed when native histograms are enabled.
:::

- **Type:** Summary
- **Labels:** type
- **Description:** ClickHouse flush batch size distribution.

#### centrifugo_clickhouse_analytics_batch_size_histogram

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** type
- **Description:** Rows per flush, by data type.
- **Usage:** Batches pinned at the configured maximum mean Centrifugo is flushing as fast as it can — the next thing to give is the buffer.

#### centrifugo_clickhouse_analytics_drop_count

- **Type:** Counter
- **Labels:** type
- **Description:** Number of analytics events discarded because the buffer was full.
- **Usage:** Direct analytics data loss. Alert on any sustained non-zero rate.

### PostgreSQL connection pool

These metrics describe the pgx connection pool Centrifugo PRO uses for PostgreSQL-backed features. The `pool` label separates pools when more than one is configured.

#### centrifugo_database_pool_max_conns

- **Type:** Gauge
- **Labels:** pool
- **Description:** Maximum size of the PostgreSQL connection pool.

#### centrifugo_database_pool_total_conns

- **Type:** Gauge
- **Labels:** pool
- **Description:** Current number of connections in the pool (idle + acquired + constructing).

#### centrifugo_database_pool_idle_conns

- **Type:** Gauge
- **Labels:** pool
- **Description:** Current number of idle connections.

#### centrifugo_database_pool_acquired_conns

- **Type:** Gauge
- **Labels:** pool
- **Description:** Connections currently checked out of the pool.
- **Usage:** Riding at `pool_max_conns` means the pool is saturated — the queries below start queueing.

#### centrifugo_database_pool_acquires_total

- **Type:** Counter
- **Labels:** pool
- **Description:** Total successful connection acquires.

#### centrifugo_database_pool_empty_acquires_total

- **Type:** Counter
- **Labels:** pool
- **Description:** Acquires that had to wait for a connection to become free.
- **Usage:** The clearest saturation signal for the pool — a growing rate here means raising `max_conns` (or reducing query time) will help.

#### centrifugo_database_pool_canceled_acquires_total

- **Type:** Counter
- **Labels:** pool
- **Description:** Acquires abandoned by context cancellation while waiting.
- **Usage:** These are requests that gave up — usually visible to clients as errors or timeouts.

#### centrifugo_database_pool_acquire_wait_seconds_total

- **Type:** Counter
- **Labels:** pool
- **Description:** Total time spent waiting on connection acquires.
- **Usage:** Divide its rate by the rate of `pool_acquires_total` to get the mean acquire wait time.

### Bus, rate limiting and channel state

#### centrifugo_bus_messages_processed_total

- **Type:** Counter
- **Labels:** name
- **Description:** Total number of messages processed by a PRO bus consumer.

#### centrifugo_bus_errors_total

- **Type:** Counter
- **Labels:** name
- **Description:** Total number of errors while processing bus messages.

#### centrifugo_rate_limit_client_over_limit_count

- **Type:** Counter
- **Labels:** layer, command, namespace, action, dry_run
- **Description:** Since Centrifugo v6.10.0, `action` since v6.10.5. Number of client operations which exceeded a [rate limit](./rate_limiting.md#metrics) of `client.rate_limit`. `layer` is `client_command`, `user_command`, `redis_user_command` or `client_error`; `command` is the command which exceeded its bucket (`publish`, `subscribe`, `rpc.<method>`, `error` for `client_error`, …); `namespace` is filled only with `prometheus.channel_namespace_resolution` enabled. `action` is the [action](./rate_limiting.md#reject-or-disconnect) of the limit which was exceeded, `reject` or `disconnect` (in dry run, what enforcing it would do). `dry_run` is `true` for hits of a layer in [dry run](./rate_limiting.md#try-limits-before-enforcing-them) – counted, but nothing was rejected – and `false` for operations which were actually refused – rejected or, for a limit with the `disconnect` [action](./rate_limiting.md#reject-or-disconnect), ending in a disconnect (or, for `unsubscribe` and `untrack` over a limit which rejects, counted and treated as a client error when `client_error` is enabled).
- **Usage:** Size limits with `dry_run="true"` before enforcing them; alert on sustained `dry_run="false"` hits, which mean traffic is being refused.

#### centrifugo_rate_limit_hits_over_limit

- **Type:** Counter
- **Description:** Number of distributed rate limiter (`distributed_rate_limit`, used for example by [push notification](./push_notifications.md) rate limit strategies) evaluations in Redis which exceeded the limit, dry runs included. Rejections by client command [rate limiting](./rate_limiting.md) (`client.rate_limit`) are not counted here.
- **Usage:** Expect a non-zero baseline when limits are tuned tightly; alert on step changes rather than on any non-zero value.

#### centrifugo_channel_state_events_queue_consuming_lag_milliseconds

- **Type:** Gauge
- **Labels:** name, partition
- **Description:** Consuming lag of the channel state events queue, per partition, in milliseconds.
- **Usage:** A single lagging partition usually points at an unbalanced key distribution rather than at overall throughput.

#### centrifugo_channel_state_events_queue_dropped_checks_total

- **Type:** Counter
- **Labels:** name, partition
- **Description:** Since Centrifugo v6.10.4. Number of checks which found that undelivered channel state events were dropped from the queue of a partition, because the queue reached its maximum length while the backend endpoint was behind. Each partition is checked every 15 seconds, and a check counts only when more events were dropped since the previous one – so the value is the number of checks, not the number of dropped events. Every counted check is also logged as an error.
- **Usage:** Alert on any increase. Dropped events may include `vacated` events, so after an increase sync the state of channels using presence information, as the [channel events](./channel_events.md) docs recommend.

### License

#### centrifugo_license_expiration_timestamp_seconds

- **Type:** Gauge
- **Labels:** none
- **Description:** Since Centrifugo v6.10.0. Unix time (seconds) of the license key expiration. There is no series without a license key or for a key without expiration. Not shown on the Grafana dashboard – it is meant for alerting.
- **Usage:** Alert ahead of the expiration, for example 30 days before: `centrifugo_license_expiration_timestamp_seconds - time() < 30 * 24 * 3600`. The alert keeps firing after the date until a renewed license key is configured and nodes are restarted.

### Shared poll relay

Metrics of the PRO [shared poll relay](./shared_poll.md), which offloads polling to a dedicated relay instead of polling per node.

#### centrifugo_shared_poll_relay_poll_cycles_total

- **Type:** Counter
- **Labels:** namespace
- **Description:** Total number of completed relay poll cycles.

#### centrifugo_shared_poll_relay_backend_requests_total

- **Type:** Counter
- **Labels:** proxy_name
- **Description:** Total number of backend refresh requests issued by the relay.

#### centrifugo_shared_poll_relay_backend_errors_total

- **Type:** Counter
- **Labels:** proxy_name
- **Description:** Total number of failed backend refresh calls.

#### centrifugo_shared_poll_relay_backend_duration_seconds

:::caution Deprecated
Deprecated Summary — use `centrifugo_shared_poll_relay_backend_duration_seconds_histogram`. Not exposed when native histograms are enabled.
:::

- **Type:** Summary
- **Labels:** proxy_name
- **Description:** Duration of backend refresh calls.

#### centrifugo_shared_poll_relay_backend_duration_seconds_histogram

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** proxy_name
- **Description:** Backend refresh latency in `histogram_quantile()`-friendly form.

#### centrifugo_shared_poll_relay_cycle_duration_seconds

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** namespace
- **Description:** Full poll cycle wall time.

#### centrifugo_shared_poll_relay_cycle_work_duration_seconds

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** namespace
- **Description:** Poll cycle work time, minus the spread delay.
- **Usage:** Compare against your configured poll interval — approaching it means the relay cannot keep up.

#### centrifugo_shared_poll_relay_sem_wait_duration_seconds

- **Type:** Histogram. Uses native schema when native histograms are enabled.
- **Labels:** proxy_name
- **Description:** Semaphore wait duration — the contention indicator for relay concurrency limits.

#### centrifugo_shared_poll_relay_active_channels

- **Type:** Gauge
- **Description:** Number of channels currently polled by the relay.

#### centrifugo_shared_poll_relay_tracked_keys

- **Type:** Gauge
- **Labels:** namespace
- **Description:** Number of keys tracked by the relay, per namespace.

#### centrifugo_shared_poll_relay_items_count

- **Type:** Counter
- **Labels:** namespace, result
- **Description:** Items returned per cycle, by result — `changed`, `unchanged` or `removed`.
- **Usage:** A dominant `unchanged` share means the poll interval is shorter than it needs to be.

## Sentry integration

Centrifugo PRO comes with an integration with [Sentry](https://sentry.io/). Just a couple of lines in the configuration:

```json
{
  ...
  "sentry": {
    "enabled": true,
    "dsn": "your-project-public-dsn"
  }
}
```

– and you will see Centrifugo PRO errors collected by your self-hosted or cloud Sentry installation.

<img src="/img/sentry.jpg" />

### Sentry options

#### sentry.enabled

Boolean flag to enable Sentry integration.

#### sentry.dsn

Sentry DSN to use for error reporting.

#### sentry.environment

Environment name to set for Sentry events.

#### sentry.sample_rate

Sample rate to set for Sentry events. By default, all events are sent to Sentry. You can set a sample rate to send only a fraction of events to Sentry. For example, to send 1/10 of events set this to `0.1`.
