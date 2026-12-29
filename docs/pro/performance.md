---
description: "Centrifugo PRO delivers faster HTTP/GRPC API, faster broadcast and batch publishing, cheaper presence, optimized proxy, faster JWT decoding, and WebSocket compression improvements to reduce CPU and latency."
id: performance
title: Faster performance
---

<img src="/img/logo_animated_fast.svg" width="100px" height="100px" align="left" style={{'marginRight': '10px', 'float': 'left'}} />

Centrifugo PRO has performance improvements for several server parts. These improvements can help to reduce tail end-to-end latencies in the application, increase server throughput and/or reduce CPU usage on server machines. Our open-source version has a decent performance by itself, with PRO improvements Centrifugo steps even further.

## Faster connections runtime

:::tip

The [Tuning Centrifugo PRO for large number of idle WebSocket connections](/blog/2026/08/17/tuning-idle-connections) blog post measures the options below on a single node — it starts at 200k idle connections and ends up holding a million on the same machine.

:::

### client.batch_periodic_events

New in Centrifugo v6.2.0

EXPERIMENTAL option on `client` level is `client.batch_periodic_events` (boolean, by default, `false`). To enable:

```json title="config.json"
{
  "client": {
    "batch_periodic_events": true
  }
}
```

Once enabled, Centrifugo will batch client connection periodic events such as ping and presence updates together instead of having them work in an isolated way. This may result in noticeable CPU savings when working with many mostly idle connections.

In our local experiments we observed more than 2x CPU reduction for 10k mostly idle connections setup (only PING/PONG messages are being sent). First image is OSS CPU utilization, second one is PRO with periodic events batching enabled:

import useBaseUrl from '@docusaurus/useBaseUrl';

<div style={{
  display: 'flex',
  flexWrap: 'wrap',
}}>
  <img
    src={useBaseUrl('/img/cpu_idle_oss.jpg')}
    alt="OSS"
    style={{ width: '50%', objectFit: 'contain' }}
  />
  <img
    src={useBaseUrl('/img/cpu_idle_pro.jpg')}
    alt="Pro"
    style={{ width: '50%', objectFit: 'contain' }}
  />
</div>

Of course the ratio is highly dependent on the Centrifugo-specific setup load profile and usage scenarios.

### websocket.process_commands_off_read_loop

New in Centrifugo v6.9.2

Another option which helps to hold large pools of mostly idle WebSocket connections is `websocket.process_commands_off_read_loop` (boolean, by default `false`):

```json title="config.json"
{
  "websocket": {
    "process_commands_off_read_loop": true
  }
}
```

A WebSocket connection processes each incoming command on its read loop goroutine, and that goroutine's stack grows to the deepest call it ever makes (even just the initial `connect`) and is never given back while the connection lives. When this option is enabled, each command is processed on a short-lived goroutine instead, so the read loop itself stays shallow — the deep stack returns to the Go runtime's stack pool and is reused by the next connection that needs it, rather than being pinned to a connection that then spends its life idle. This roughly halves the read goroutine's stack (around 4 KB less per connection).

The option is off by default and adds a small per-command latency that becomes negligible once many connections are active, so it's most useful for large pools of mostly idle connections.

## Faster HTTP API

Centrifugo PRO decodes HTTP API requests and encodes responses with faster JSON libraries – 2-4 times faster than the standard ones Centrifugo OSS uses.

How much this saves depends on how much JSON a request carries. For small requests, like a single publication, the difference is not noticeable: JSON is a tiny part of the work Centrifugo does for such a request. The gain shows for requests and responses with a lot of data. In our measurements of the same server with the two JSON implementations:

* a `history` request returning 100 publications took 40% less CPU, and the server handled 1.3 times more such requests per second
* a `batch` of 100 `publish` commands took 15% less CPU
* a `broadcast` into 1000 channels took 10% less CPU

## Faster GRPC API

Centrifugo PRO encodes and decodes GRPC API messages with generated code which is about 2 times faster than the default Protobuf implementation. As with the HTTP API, the effect grows with the size of messages and is small for small ones.

## Faster publishing

New in Centrifugo PRO v6.9.7

Centrifugo PRO makes publishing cheaper with Redis and Memory engines, with nothing to configure. The gain is largest for [`broadcast`](../server/server_api.md#broadcast) and [`batch`](../server/server_api.md#batch) requests. See [Grouped publications](./server_api_enhancements.md#grouped-publications) for what it changes for applications, and the options.

Depending on the load profile, this may give:

* lower CPU usage of Centrifugo
* lower CPU usage of Redis and less traffic between Centrifugo and Redis
* lower latency of batch requests with many publish commands (with Redis)
* lower memory usage and fewer goroutines during large broadcasts
* higher throughput of single publications under heavy load

Measured against Centrifugo OSS on the same machine, with Redis, 256-byte payloads and a fixed rate both editions held, so these are costs of identical work (medians of three alternating runs):

| | Centrifugo CPU, OSS → PRO | latency p50, OSS → PRO |
|---|---|---|
| `broadcast` into 1000 channels, 100,000 publications/sec | 0.88 → 0.15 cores (**5.9x less**) | 2.0 → 1.6 ms |
| `broadcast` into 1000 channels with history, 30,000/sec | 0.30 → 0.06 cores (**5x less**) | 10.6 → 8.0 ms |
| `batch` of 100 `publish` commands, 25,000 publications/sec | 0.58 → 0.23 cores (**2.5x less**) | 1.0 → 0.80 ms |
| `batch` of 100 `publish` commands with history, 10,000/sec | 0.26 → 0.09 cores (**2.9x less**) | 2.6 → 2.1 ms |
| `batch` of 100 `publish` commands, 5,000/sec, 3 ms round trip to Redis | 0.16 → 0.06 cores (**2.7x less**) | 5.2 → 4.9 ms |

Batches in Centrifugo OSS here run with `"parallel": true`, its fastest mode. Without it, Centrifugo OSS publishes one command after another and waits for a Redis round trip for each: a batch of 100 took 13 ms with Redis on the same machine and 365 ms with a 3 ms round trip. Centrifugo PRO does not need `parallel` for this.

The effect is larger for requests with many publications, and for single publications it grows with load. With Redis Cluster without sharded PUB/SUB the gain is smaller. Under load, the latency of a single publication may grow by up to 250 microseconds, and the latency of a broadcast with history may also increase slightly.

## Cheaper presence

New in Centrifugo PRO v6.11.0

[Presence](../server/presence.md) and [join/leave messages](../server/channels.md#join_leave) with Redis cost much less CPU in Centrifugo PRO, both in Centrifugo and in Redis. There is nothing to configure.

Connections update their presence periodically, so channels with presence use CPU also when nothing happens in them. This is the CPU usage of 10,000 idle connections, each subscribed to 10 channels with presence (10,000 channels, 10 subscribers in each), with default options:

| | before (v6.10.6) | Centrifugo PRO v6.11.0 |
|---|---|---|
| Centrifugo | 28% of a core | 15% of a core (**1.9x less**) |
| Redis | 14% of a core | 6–7% of a core (**2.1x less**) |

About 9% of a core here is the cost of the connections themselves. Without it, presence takes 3x less CPU in Centrifugo.

Under load, such as when many clients connect at the same time, CPU per operation and maximum throughput change this way (Redis on one core, a 0.6 ms round trip to it, 256 concurrent operations):

| | Redis CPU | Centrifugo CPU | throughput |
|---|---|---|---|
| add presence (with join) | 7.7 → 3.9 µs (**2x less**) | 6.8 → 3.3 µs (**2.1x less**) | 105k → 183k/s |
| update presence | 6.5 → 2.3 µs (**2.8x less**) | 4.0 → 3.1 µs (**1.3x less**) | 154k → 244k/s |
| remove presence (with leave) | 5.9 → 3.3 µs (**1.8x less**) | 6.7 → 3.1 µs (**2.2x less**) | 124k → 207k/s |

[Channel state events](./channel_events.md) also use 35–45% less CPU per operation in large channels under load.

The gain for idle connections grows with the number of channels a client has, and is small when clients have only one channel. With Redis Cluster the gain is smaller without [sharded PUB/SUB](./scalability.md#redis-cluster-sharded-pubsub).

## Cheaper position checks

New in Centrifugo PRO v6.11.0

Centrifugo periodically checks that subscribers of channels with positioning or [recovery](../server/history_and_recovery.md) did not lose messages. These checks use CPU also when nothing is published. With Redis they cost much less in Centrifugo PRO, with nothing to configure, and even less with [shared_position_sync](./scalability.md#shared-position-sync) turned on.

CPU usage of 10,000 idle connections, each subscribed to 10 channels with `force_positioning` (10,000 channels, 10 subscribers in each), in percent of a core:

| | Centrifugo OSS | Centrifugo PRO | Centrifugo PRO with `shared_position_sync` |
|---|---|---|---|
| Centrifugo | 21% | 14% | 12% |
| Redis | 6.9% | 2% (**3.4x less**) | 0.6% (**11x less**) |

About 10.6% of a core in Centrifugo here is the cost of the connections themselves. Without it, position checks take about 3x less CPU in Centrifugo PRO.

When each client has only one channel, the gain is in Redis, and CPU usage of Centrifugo is about the same. This is Redis CPU usage with 50,000 idle connections (on another, faster machine), in percent of a core:

| | Centrifugo OSS | Centrifugo PRO | Centrifugo PRO with `shared_position_sync` |
|---|---|---|---|
| All clients in one channel | 2% | 0.5% (**4x less**) | 0.1% |
| Each client in its own channel | 2.1% | 1.1% (**2x less**) | 1.1% |

`shared_position_sync` helps when a channel has many subscribers on one node, and changes nothing when each client has its own channel.

With Redis Cluster this needs [sharded PUB/SUB](./scalability.md#redis-cluster-sharded-pubsub).

## Faster HTTP proxy

Centrifugo PRO encodes proxy requests and decodes proxy responses with faster JSON libraries, about 2 times faster than the standard ones. The saving is small compared to the cost of the HTTP call to your backend.

### Faster HTTP proxy client

Centrifugo PRO adds a boolean option `use_fast_client` which enables using a fast optimized HTTP client for proxy requests. In our benchmark of connect proxy calls it made about 10 times fewer memory allocations per call and took about 20% less time per call. Fewer allocations mean less CPU spent on garbage collection under load; how much faster calls get depends on your backend.

The option may be defined inside `http` section of proxy object. For example, to enable it for a connect proxy:

```json title="config.json"
{
  "client": {
    "proxy": {
      "connect": {
        "enabled": true,
        "endpoint": "https://your_backend/centrifugo/connect",
        "http": {
          "use_fast_client": true
        }
      }
    }
  }
}
```

This is a separate option because the optimized version only supports HTTP 1.1, so we try to avoid unexpected side effects when migrating from Centrifugo OSS to Centrifugo PRO.

## Faster GRPC proxy

Centrifugo PRO encodes and decodes GRPC proxy messages with the same faster Protobuf code as the GRPC API. The saving is small compared to the cost of the call to your backend.

## Faster async consumers

When asynchronous consumers are used and the payload represents an encoded request type, Centrifugo PRO decodes it with a faster JSON library. As with the HTTP API, this matters for large payloads and is not noticeable for small ones.

## Faster JWT decoding

Centrifugo PRO decodes JWT claims with a faster JSON library.

## Faster GRPC unidirectional stream

Centrifugo PRO decodes the connect command of a GRPC unidirectional stream with faster Protobuf code. This only affects the initial connect command.

## WebSocket compression optimizations

Centrifugo PRO provides an integer option `websocket.compression_prepared_message_cache_size` (in bytes, default `0`) which when set to a value > 0 tells Centrifugo to use a cache or prepared websocket messages when working with connections with WebSocket compression negotiated.

```json title="config.json"
{
  "websocket": {
    "compression_prepared_message_cache_size": 10485760
  }
}
```

This can significantly improve CPU and memory Centrifugo resource usage when using [WebSocket compression feature](../transports/websocket.md#websocketcompression). Measured on a 500-subscriber fan-out, the cache took compression from 2.40x the CPU of no compression down to 1.04x, and from 133 MB of heap down to 93 MB, on an idle 16-core Linux server with Centrifugo and the load generator as separate processes. Note the option is a byte budget rather than a message count: set it too small and it caches almost nothing.

Turning up the compression level is not worth much: moving from the default level to a much slower one improved the saving from 2.47x to 2.58x while costing more CPU.

Check out blog post [Performance optimizations of WebSocket compression in Go application](/blog/2024/08/19/optimizing-websocket-compression) which describes the possible effect of this optimization.

## Other optimizations

Centrifugo PRO also provides other optimizations which can significantly affect resource usage and which are described individually, see:

* [Scalability optimizations](./scalability.md)
* [Bandwidth optimizations](./bandwidth_optimizations.md)
* [Message batching control](./client_msg_batching.md)
