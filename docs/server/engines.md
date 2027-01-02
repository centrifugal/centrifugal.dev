---
description: "Centrifugo engines for scalability: Memory and Redis engines, Redis Sentinel, Redis Cluster, sharding, Nats broker, and separate broker/presence configuration."
id: engines
title: Engines and scalability
---

In this chapter we talk about central part of each Centrifugo server node – Engine, which consists of two parts – Broker and Presence Manager. These parts provide core functionality and the scalability properties of core Centrifugo channel-related features. For ease of use Centrifugo allows configuring the entire engine as a single entity or to specify Broker and Presence Manager separately for more flexibility.

## What is Engine

The Engine in Centrifugo is responsible for:

* publishing messages between nodes, so that in the distributed scenario Centrifugo nodes know about each other
* handle PUB/SUB – i.e. manage channel subscriptions and publications in the distributed case
* keep publication history (in channels where it was configured to be kept)
* save/retrieve online presence information

By default, Centrifugo uses a `memory` engine – where all the data is kept in Centrifugo process memory. And there is another full-featured Engine implementation – `redis` – where Centrifugo utilizes [Redis](https://redis.io/) (or Redis-compatible storages like Valkey, AWS ElastiCache, Google Memorystore, DragonflyDB).

With default `memory` engine you can start only one node of Centrifugo, while Redis engine allows running several nodes on different machines for high availability and to scale client connections. In distributed case all Centrifugo nodes will be connected via broker PUB/SUB, will discover each other and deliver publications to the node where active channel subscribers exist – so it's possible to publish message to a channel on any node and it will be automatically delivered to subscriber which can be connected to another Centrifugo node.

Memory engine keeps history and presence data in process memory, so the data is lost upon server restart. Given the ephemeral nature of Centrifugo data – the loss may be totally acceptable. When using Redis Engine the data is kept in Redis (where you can configure the desired persistence properties) instead of Centrifugo node process memory, so channel history data won't be lost upon Centrifugo server restart.

## `engine`

The `engine` section in Centrifugo configuration is a top-level object. It allows configuring the engine used by Centrifugo.

### `engine.type`

String. Default: `memory`.

Allows setting the type of engine. The default engine type is `memory` – you don't even need to explicitly configure it.

But to switch to the Redis engine:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {}
  }
}
```

## Memory engine

Used by default. Supports only one node. Supports all engine features keeping everything in Centrifugo node process memory.

Advantages:

* Superfast since it does not involve network round trips at all
* Does not require separate broker setup, works out of the box

Trade-offs:

* Does not allow scaling nodes (actually you still can scale Centrifugo with Memory engine in some cases, for example when each connection is isolated and there is no need to deliver messages between nodes)
* Does not persist publication history in channels between Centrifugo restarts.

## Redis engine

[Redis](https://redis.io/) is an open-source, in-memory data structure store, often used as a lightweight database solution, cache, and message broker.

Centrifugo integrates with it to provide a scalable and highly available real-time messaging solution. When running multiple Centrifugo nodes and pointing them to a Redis installation by configuring the Redis engine, you get a distributed real-time messaging system where Centrifugo nodes form a cluster and communicate with each other over Redis PUB/SUB. In this case, channel history and presence information are stored in Redis.

These days, the engine also supports Redis-compatible storage solutions such as Valkey, AWS ElastiCache (including Serverless), Google Memorystore and DragonflyDB (see more information [below](#redis-compatible-storages)).

To switch from the in-memory engine to the Redis engine, update your configuration as follows:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {}
  }
}
```

Advantages:

* Scale Centrifugo horizontally by running multiple nodes without worrying about which node a client connects to—everything works seamlessly. You can execute publish API command on any Centrifugo node, and publication will be delivered to all online channel subscribers. 
* Message history in channels persists even after Centrifugo node restarts.

Trade-offs:

* Redis requires a separate deployment.
* Network round trips between Centrifugo nodes and Redis introduce some latency.

With Redis it's possible to come to the architecture like this:

![redis](/img/redis_arch.png)

**Minimal required Redis version is 6.2.0**

:::tip

For a deep dive into how Centrifugo talks to Redis efficiently, shards across isolated Redis instances, and makes PUB/SUB scale on Redis Cluster, see the blog post [Scaling Redis Pub/Sub to Millions of Channels and Hundreds of Subscriber Nodes](/blog/2026/06/29/scaling-redis-pub-sub).

:::

## `engine.redis`

Let's describe various options available to configure Redis engine.

### `engine.redis.address`

String or array of strings, default `"redis://127.0.0.1:6379"`.

Redis server address. Using a single address string it's possible to describe standalone Redis, Redis with Sentinel and Redis cluster endpoints. In most cases you will use a single address string here, but see below how passing an array of addresses allows enabling Centrifugo Redis sharding.

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "127.0.0.1:6379"
    }
  }
}
```

You can also use an address with `redis://` scheme to set Redis address. In that case you can provide additional options. For example to set Redis user and password and custom Redis database number:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis://user:password@127.0.0.1:6379/0"
    }
  }
}
```

When you need to connect to Redis with TLS enabled, use `rediss://` scheme:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "rediss://user:password@127.0.0.1:6379/0"
    }
  }
}
```

For additional TLS settings see [engine.redis.tls](#engineredistls).

:::info

Note, if you want to use Redis Sentinel – then you must use a special scheme for Redis address to tell Centrifugo the type of Redis setup. Redis Cluster is detected automatically. See below the details.

:::

### `engine.redis.prefix`

String, default `"centrifugo"` – custom prefix to use for channels and keys in Redis.

### `engine.redis.force_resp2`

Boolean, default `false`. If set to true it forces using RESP2 protocol for communicating with Redis. By default, Redis client used by Centrifugo tries to detect supported Redis protocol automatically trying RESP3 first.

### `engine.redis.history_use_lists`

:::caution Deprecated
This option is deprecated and may be removed in a future Centrifugo release. Keep history in Redis Streams – the default.
:::

Boolean, default `false` – turns on using Redis Lists instead of Stream data structure for keeping history. Lists do not support reverse-order history retrieval and [delta compression](./delta_compression.md).

### `engine.redis.presence_ttl`

Duration, default `"60s"`.

How long presence is considered valid if not confirmed by active client connection.

Keep it greater than `client.presence_update_interval` (default `"27s"`): connections confirm their presence once per that interval, so with a shorter TTL clients disappear from presence between updates (with `presence_leave_on_expire` they leave and join over and over). Centrifugo logs a warning at start if it is not. The same applies to `presence_manager.redis.presence_ttl`.

Expired clients are never returned by presence and [presence stats](./server_api.md#presence_stats) calls. By default these calls also delete expired entries from Redis (pages of a paginated call only leave them out), and Redis removes a channel's presence when nobody updated it for `presence_ttl`. No [leave messages](./channels.md#join_leave) are sent for expired clients, see [presence_leave_on_expire](#engineredispresence_leave_on_expire).

### `engine.redis.presence_leave_on_expire`

Boolean, default `false`. Available since Centrifugo v6.11.0.

Publishes [leave messages](./channels.md#join_leave) for clients whose presence expired, for example because their Centrifugo node crashed or was killed. By default such clients just disappear from presence. Also required to use [ordered presence](./channels.md#presence_ordered) with Redis.

With the option, Centrifugo nodes look for expired presence in the background, remove it and publish the leaves. A leave usually comes within 30 seconds after `presence_ttl`. Delivery is at most once, as for all join and leave messages.

What it costs:

* Every presence update takes about 1.5 times the Redis CPU. This grows with the number of clients in channels with presence, as each updates its presence once per `client.presence_update_interval`.
* Presence takes about 30% more Redis memory (about 75% more with `presence_hash_field_ttl`).
* The background check is a small load. Nodes share it, so it does not grow with the number of Centrifugo nodes. In Centrifugo PRO it grows with the number of sharded PUB/SUB partitions.

With the option, presence and presence stats calls don't write to Redis.

When Redis or the network fails, clients may get extra join and leave messages:

* If Redis loses presence data, for example after a restart without persistence, a join is sent again for every connected client, within `client.presence_update_interval`.
* If a node can't reach Redis for longer than `presence_ttl`, other nodes send leaves for its clients. When it reaches Redis again, joins are sent for them.

Turn it on for all nodes: a node without it deletes expired presence without a leave when it reads presence. When you turn it off together with `presence_hash_field_ttl` in use, presence calls may return clients of nodes which crashed shortly before for up to about an hour.

The option is not supported in Redis Cluster: Centrifugo refuses to start with it. Centrifugo PRO supports it there with [sharded PUB/SUB partitions](../pro/scalability.md#redis-cluster-sharded-pubsub) or [channel state events](../pro/channel_events.md).

A separate Redis presence manager has the same option: `presence_manager.redis.presence_leave_on_expire`.

### `engine.redis.presence_hash_field_ttl`

Boolean, default `false`.

By default, Centrifugo uses online presence implementation with ZSET to track expiring items. Redis 7.4 introduced a [per HASH field TTL](https://redis.io/blog/announcing-redis-community-edition-and-redis-stack-74/#:~:text=You%20can%20now%20set%20an%20expiration%20for%20hash%20fields.). Option `presence_hash_field_ttl` (under `engine.redis`) allows configuring Centrifugo to use the feature when storing online presence. 

Benefits:

* less memory in Redis for presence information since less data to keep (no need in separate ZSET), up to 1.6x improvement.
* slightly better CPU utilization on Redis side since less keys to deal with in LUA scripts during presence get, add, remove operations.

Since HASH per field TTL is only available in Redis >= 7.4, Centrifugo requires explicit intent to enable its usage.

[Ordered presence](./channels.md#presence_ordered) is not available with `presence_hash_field_ttl`: Centrifugo refuses to start with both.

### `engine.redis.presence_user_mapping`

Boolean, default `false`.

It's possible to keep user mapping information on Redis side to optimize [presence stats](./server_api.md#presence_stats) API.

It's implemented in a way that Centrifugo maintains additional per-user data structures in Redis. Similar to structures used for general client presence (ZSET + HASH). So we get a possibility to efficiently get both the number of clients in channel and the number of unique users in it.

This may be useful to drastically reduce the time of Redis operation if you call presence stats for channels with large number of active subscribers. In our benchmarks, for a channel with 100k unique subscribers, number of presence stats ops bumped from 15 to 200k per second.

The feature comes with a cost – it increases memory usage in Redis, possibly up to 2x from what was spent on presence information before enabling (less if you use `info` attached to a client connection, since Centrifugo does not include info payload to user mapping structures).

To enable set the option to `true`.

### `engine.redis.startup_wait_timeout`

New in Centrifugo v6.10.4

Duration, not set by default.

How long Centrifugo waits on start for Redis which is not available yet: not reachable, or still loading its dataset. Centrifugo keeps trying to connect with a backoff, and exits with the error of the last attempt if Redis is still not available when the timeout passes. Without the option Centrifugo exits when the first attempt fails. An error which waiting can't fix, such as a wrong password, makes Centrifugo exit at once.

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis://localhost:6379",
      "startup_wait_timeout": "2m"
    }
  }
}
```

The timeout applies to every Redis shard in turn, so with several shards which are all down the wait adds up.

While Centrifugo waits, it does not listen yet, so readiness and liveness probes fail. In Kubernetes, with a timeout longer than what the liveness probe allows after start, add a `startupProbe`, otherwise the container is restarted during the wait.

The option is also available for a separate Redis broker (`broker.redis.startup_wait_timeout`), Redis presence manager (`presence_manager.redis.startup_wait_timeout`), Redis map broker (`map_broker.redis.startup_wait_timeout`) and the [Redis Stream consumer](./consumers.md#consumersredis_streamstartup_wait_timeout).

### `engine.redis.pub_sub_queue_max_size`

New in Centrifugo v6.10.4

Integer, default `67108864` (64 MB).

Maximum size in bytes of messages received over Redis PUB/SUB which wait to be processed on a node, for all PUB/SUB connections of the engine together. When it is reached, new messages are dropped, and counted in the dropped messages metric – PUB/SUB delivery is at most once. Memory is only taken while messages wait.

Raise it if a node drops messages in bursts of publications and has the memory for them. The option is also available as `broker.redis.pub_sub_queue_max_size` and `map_broker.redis.pub_sub_queue_max_size`.

### `engine.redis.detect_lost_writes`

New in Centrifugo v6.10.4

Boolean, default `false`.

Redis replication and persistence are asynchronous. After a failover to a replica that missed the latest writes, or a restart from an older RDB or AOF file, a channel's history may lose its latest publications while keeping its epoch. New publications then reuse offsets that clients have already seen, and clients skip them as duplicates. Maps have the same problem with their change streams.

With `detect_lost_writes` enabled, Centrifugo detects that a Redis server's data may have lost writes, and the channels and maps stored on that server start a new epoch. Subscribers then get the usual "not recovered" signal and resync from the current state, instead of silently missing publications.

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis://localhost:6379",
      "detect_lost_writes": true
    }
  }
}
```

How detection works depends on the server:

* **Redis 7+ and Valkey** – Centrifugo detects restarts and failovers using the server's Lua script cache, which is never persisted and never replicated. This needs no extra permissions.
* **Redis 6, DragonflyDB, AWS ElastiCache Serverless** – the script cache can't show a restart there, so Centrifugo detects lost writes only in channels with subscribers, when a subscriber receives an offset it has already seen. [`detect_lost_writes_with_info`](#engineredisdetect_lost_writes_with_info) covers all channels on Redis 6 and DragonflyDB (but not on ElastiCache Serverless, which does not allow it).

At start, Centrifugo logs a `redis potential lost writes detection` line for every Redis shard, also when the option is off. It shows which detection is in use and which are supported by the server, with the reasons for those that are not. When the option is on and only limited detection is available, the line is logged at warn level.

Things to know:

* Enable the option on every Centrifugo node. During a rolling upgrade, detection is complete once all nodes run with it.
* Expect one resync of subscribers after every failover or restart of a Redis server – even one that lost nothing. Centrifugo can't know what a server lost, so it treats every restart or failover as potentially lossy. Only channels and maps stored on the affected server resync: in Redis Cluster those of the failed shard.
* Enabling the option on existing data resets nothing.
* In Redis Cluster, a slot moved to another node keeps its history without resync while its source node is alive.
* Centrifugo keeps a small key with the server's lineage under its prefix: `<prefix>.lineage.state` (one per hash slot in Redis Cluster).

Detections are reported by the [`centrifugo_broker_redis_potential_lost_writes_detections`](./observability.md#centrifugo_broker_redis_potential_lost_writes_detections) and [`centrifugo_broker_redis_potential_lost_writes_epoch_resets`](./observability.md#centrifugo_broker_redis_potential_lost_writes_epoch_resets) metrics.

The option is also available for a separate Redis broker (`broker.redis.detect_lost_writes`) and for the Redis map broker (`map_broker.redis.detect_lost_writes`).

### `engine.redis.detect_lost_writes_with_info`

New in Centrifugo v6.10.4

Boolean, default `false`. Turns on detection by itself: [`detect_lost_writes`](#engineredisdetect_lost_writes) isn't needed with it.

Makes Centrifugo detect lost writes with the Redis `INFO` command, which shows the replication history of a server. It catches every case the default detection catches, also on Redis 6 and DragonflyDB, plus a quick failback to the old primary before any Centrifugo call reached the new one.

The cost:

* `INFO` runs in Lua scripts, so the Redis user needs the `@dangerous` ACL category. Some managed services do not allow `INFO` in scripts at all (AWS ElastiCache Serverless) – the startup log line tells whether it's supported.
* More resyncs without any loss: channels and maps also start a new epoch when a Redis primary gets its first replica or has had no replicas for a while, and in Redis Cluster when their slot moves to another node.

Use it when silent loss in rare failback scenarios matters more to you than the extra resyncs and permissions.

The option is also available as `broker.redis.detect_lost_writes_with_info` and `map_broker.redis.detect_lost_writes_with_info`.

### `engine.redis.tls`

Under `engine.redis.tls` key you can provide [unified TLS config](./configuration.md#tls-config-object) for Redis. It allows configuring TLS for Redis client connections.

### Scaling with Redis tutorial

Let's see how to start several Centrifugo nodes using the Redis Engine. We will start 3 Centrifugo nodes and all those nodes will be connected via Redis.

First, you should have [Redis installed and running](https://redis.io/docs/latest/operate/oss_and_stack/install/install-redis/). As soon as it's running - we can launch 3 Centrifugo instances. Open your terminal and start the first one:

```
centrifugo --config=config.json --http_server.port=8000 --engine.type=redis
```

If your Redis is on the same machine and runs on its default port you can omit `engine.redis.address` option in the command above.

Then open another terminal and start another Centrifugo instance:

```
centrifugo --config=config.json --http_server.port=8001 --engine.type=redis
```

Note that we use another port number (`8001`) as port 8000 is already busy by our first Centrifugo instance. If you are starting Centrifugo instances on different machines then you most probably can use
the same port number (`8000` or whatever you want) for all instances.

And finally, let's start the third instance:

```
centrifugo --config=config.json --http_server.port=8002 --engine.type=redis
```

Now you have 3 Centrifugo instances running on ports 8000, 8001, 8002 all connected to Redis on `localhost:6379` (default used by Centrifugo) and clients can connect to any of them. You can also send API requests to any of those nodes – as all nodes connected over Redis PUB/SUB message will be delivered to all interested clients on all nodes.

To load balance clients between nodes you can use Nginx – you can find its configuration here in the documentation.

:::tip

In the production environment you will most probably run Centrifugo nodes on different hosts, so there will be no need to use different `port` numbers.

:::

Here is a live example where we locally start two Centrifugo nodes both connected to local Redis:

<video width="100%" controls>
  <source src="/img/redis_scale_example.mp4" type="video/mp4" />
  Sorry, your browser doesn't support embedded video.
</video>

### Redis Sentinel for high availability

Centrifugo supports the official way to add high availability to Redis - Redis [Sentinel](http://redis.io/topics/sentinel).

To use it you need to pass Redis address in a special format:

```
redis+sentinel://[[[user]:password]@]host:port?sentinel_master_name=mymaster
```

Note, explicit `redis+sentinel` scheme is required.

For example:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis+sentinel://localhost:26379?sentinel_master_name=mymaster"
    }
  }
}
```

In case of Redis Sentinel `sentinel_master_name` address param is required. Host and port becomes Sentinel address. You can provide additional Redis Sentinel addresses using `addr` param (can be multiple):

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis+sentinel://localhost:26379?sentinel_master_name=mymaster&addr=localhost:26380"
    }
  }
}
```

To specify Redis Sentinel user and password use `sentinel_user` and `sentinel_password` parameters of address:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis+sentinel://localhost:26379?sentinel_master_name=mymaster&sentinel_user=sentinel&sentinel_password=XXX"
    }
  }
}
```

To provide custom TLS for Redis Sentinel set `sentinel_tls` key to the config (which is a [unified TLS config object](./configuration.md#tls-config-object)):

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis+sentinel://localhost:26379?sentinel_master_name=mymaster",
      "sentinel_tls": {
        "enabled": true,
        ...
      }
    }
  }
}
```

Sentinel configuration file may look like this (for 3-node Sentinel setup with quorum 2):

```
port 26379
sentinel monitor mymaster 127.0.0.1 6379 2
sentinel down-after-milliseconds mymaster 10000
sentinel failover-timeout mymaster 60000
```

You can find how to properly set up Sentinels [in official documentation](http://redis.io/topics/sentinel).

Note that when your Redis master instance is down there will be a small downtime interval until Sentinels
discover a problem and come to a quorum decision about a new master. The length of this period depends on
Sentinel configuration.

### Haproxy instead of Sentinel configuration

Alternatively, you can use Haproxy between Centrifugo and Redis to let it properly balance traffic to Redis master. In this case, you still need to configure Sentinels but you can omit Sentinel specifics from Centrifugo configuration and just use Redis address as in a simple non-HA case.

For example, you can use something like this in Haproxy config:

```
listen redis
    server redis-01 127.0.0.1:6380 check port 6380 check inter 2s weight 1 inter 2s downinter 5s rise 10 fall 2
    server redis-02 127.0.0.1:6381 check port 6381 check inter 2s weight 1 inter 2s downinter 5s rise 10 fall 2 backup
    bind *:16379
    mode tcp
    option tcpka
    option tcplog
    option tcp-check
    tcp-check send PING\r\n
    tcp-check expect string +PONG
    tcp-check send info\ replication\r\n
    tcp-check expect string role:master
    tcp-check send QUIT\r\n
    tcp-check expect string +OK
    balance roundrobin
```

And then just point Centrifugo to this Haproxy:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "localhost:16379"
    }
  }
}
```

### Redis sharding

Centrifugo has built-in application-level Redis sharding support.

This resolves the situation when Redis becoming a bottleneck on a large Centrifugo setup. Redis is a single-threaded server, it's very fast but its power is not infinite so when your Redis approaches 100% CPU usage then the sharding feature can help your application to scale.

![](/img/redis_app_level_sharding.png)

At the moment Centrifugo supports a simple comma-based approach to configuring Redis shards. Let's just look at examples.

To start Centrifugo with 2 Redis shards use config like this:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": [
        "127.0.0.1:6379",
        "127.0.0.1:6380"
      ]
    }
  }
}
```

If you also need to customize AUTH password, Redis DB number then you can use an extended address notation.

:::note

Due to how Redis PUB/SUB works you must not (and it's pretty useless anyway) to run different shards in one Redis instance using different Redis DB numbers.

:::

When sharding enabled Centrifugo will spread channels and history/presence keys over configured Redis instances using a consistent hashing algorithm. At the moment we use Jump consistent hash algorithm (see [paper](https://arxiv.org/pdf/1406.2294.pdf) and [implementation](https://github.com/dgryski/go-jump)).

### Redis Cluster support

Centrifugo supports Redis Cluster also. In the Redis Cluster case Centrifugo starts generating keys using [hash tags](https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/#hash-tags) to take care about distributed slot logic. Redis Cluster is detected automatically by Centrifugo.

This means that you can just use Redis Cluster address in the same way as you would use a single Redis instance address pointing Centrifugo to Redis Cluster node:

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "redis://127.0.0.1:6380"
    }
  }
}
```

[Ordered presence](./channels.md#presence_ordered) and [presence_leave_on_expire](#engineredispresence_leave_on_expire) are not supported in Redis Cluster: Centrifugo refuses to start with them. Centrifugo PRO supports both there with sharded PUB/SUB partitions or channel state events.

It's possible to provide more Redis Cluster seed nodes using `addr` param of Redis URL (`redis://127.0.0.1:6380?addr=127.0.0.1:6381&addr=127.0.0.1:6382`)

If you need to shard data (using [app-level sharding](#redis-sharding)) between several Redis clusters:

```json
{
    ...
    "address": [
        "redis://127.0.0.1:7000",
        "redis://127.0.0.1:8000"
    ]
}
```

Sharding between different Redis clusters can make sense due to the fact how PUB/SUB works in the Redis cluster. It does not scale linearly when adding nodes as all PUB/SUB messages got copied to every cluster node. See [this discussion](https://github.com/redis/redis/issues/2672) for more information on topic. To spread data between different Redis clusters Centrifugo uses the same consistent hashing algorithm described above (i.e. `Jump`).

Centrifugo PRO supports Redis Cluster [sharded PUB/SUB](../pro/scalability.md#redis-cluster-sharded-pubsub) and allows [utilizing Redis replicas](../pro/scalability.md#leverage-redis-replicas) in Cluster setup.

### Redis compatible storages

When using Redis engine it's possible to point Centrifugo not only to Redis itself, but also to the other Redis compatible server. Such servers may work just fine if implement Redis protocol and support all the data structures Centrifugo uses and have PUB/SUB implemented.

#### Tested by Centrifugal Labs

The following were tested with the broker (publish, history), the map broker, PUB/SUB delivery, failovers and – where the service offers them – maintenance events and resharding:

* [Valkey](https://github.com/valkey-io/valkey) – works, both self-hosted and as a managed service (see below). Valkey supports everything Centrifugo uses from Redis 7, including [detection of lost writes](#engineredisdetect_lost_writes).
* [AWS ElastiCache](https://aws.amazon.com/elasticache/), node-based clusters (Valkey, Redis OSS 7 and 6) – works with cluster mode on and off and with TLS. Use the primary endpoint with cluster mode off and the configuration endpoint with cluster mode on. During a failover publishes fail until ElastiCache promotes the replica and moves the primary endpoint, then Centrifugo continues without restart.
* [AWS ElastiCache Serverless](https://aws.amazon.com/elasticache/serverless/) (Valkey and Redis OSS) – works. TLS is required (`rediss://`). Serverless presents itself as a Redis Cluster, which Centrifugo detects automatically, so configure [sharded PUB/SUB](../pro/scalability.md#redis-cluster-sharded-pubsub) as for any Redis Cluster. Serverless runs Lua scripts in its proxy and does not allow `INFO` in scripts, so [`detect_lost_writes`](#engineredisdetect_lost_writes) detects lost writes only in channels with subscribers there (the startup log says so).
* [Google Memorystore](https://cloud.google.com/memorystore) – Memorystore for Redis, Memorystore for Redis Cluster, and Memorystore for Valkey (cluster mode on and off) all work. Connect to the instance address (Memorystore for Redis), or to the discovery endpoint (Redis Cluster, Valkey in cluster mode) or primary endpoint (Valkey with cluster mode off). Redis Cluster and Valkey are reached over Private Service Connect, so a service connection policy must exist in your VPC before you create them. When Memorystore for Redis fails over, the old primary keeps running as a replica behind the same address: Centrifugo notices the `READONLY` replies and reconnects to the new primary. Maintenance, which fails shards over and replaces nodes, does not interrupt sharded PUB/SUB.

Managed services were tested without persistence, so a restart from disk was not covered. We still suggest testing your own setup, including failovers and work under load.

#### Other Redis compatible storages

* [DragonflyDB](https://dragonflydb.io/) - should work fine (if you experience issues with it try enabling `engine.redis.force_resp2` option). We have not tested a Redis Cluster emulation mode provided by DragonflyDB yet. We suggest you testing the setup including failover tests and work under load.
* [KeyDB](https://keydb.dev/) – may work, but it has not been updated for a long time, so we do not recommend it. Prefer Redis or Valkey.

### Redis IAM authentication

New in Centrifugo v6.10.0

:::caution Experimental

Redis IAM authentication is experimental. Configuration options may change based on feedback. Please test it with your cloud setup (including failover and long-running connections) before using it in production.

:::

Managed Redis/Valkey services allow authenticating with short-lived cloud identity tokens instead of a static password. Centrifugo supports:

* `aws_iam_auth` – Amazon ElastiCache (node-based and Serverless)
* `gcp_iam_auth` – Google Cloud Memorystore
* `azure_entra_auth` – Azure Managed Redis and Azure Cache for Redis (Microsoft Entra ID)

Centrifugo obtains and refreshes tokens automatically, and keeps established connections authenticated. With `force_resp2` enabled, PUB/SUB connections may reconnect when their token is refreshed.

The options are part of the common Redis configuration, so they work everywhere Redis is configured: `engine.redis`, `broker.redis`, `presence_manager.redis`, Redis map broker and [Redis Stream consumer](./consumers.md). Only one of them can be enabled, and `password` must not be set together with them. Cloud providers require TLS for IAM authentication – use `rediss://` scheme in the address (or `tls` options).

#### `aws_iam_auth`

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "rediss://my-cache-x2e9hv.serverless.use1.cache.amazonaws.com:6379",
      "user": "iam-user-01",
      "aws_iam_auth": {
        "enabled": true,
        "serverless_cache_name": "my-cache",
        "region": "us-east-1"
      }
    }
  }
}
```

* `user` – ID of the IAM-enabled ElastiCache user (for IAM-enabled users the user ID and user name must be the same). Required.
* `replication_group_id` – replication group ID of a node-based cache. Or:
* `serverless_cache_name` – name of an ElastiCache Serverless cache. Exactly one of `replication_group_id` and `serverless_cache_name` must be set.
* `region` – AWS region of the cache. Optional, by default resolved from the AWS SDK chain (`AWS_REGION`, etc.).

Credentials come from the default AWS SDK chain: environment variables, shared config, ECS task role, IRSA on EKS, EC2 instance metadata. The IAM identity needs the `elasticache:Connect` permission on both the cache and the ElastiCache user ARNs. See [ElastiCache IAM authentication](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth-iam.html).

#### `gcp_iam_auth`

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "rediss://10.0.0.3:6379",
      "gcp_iam_auth": {
        "enabled": true
      }
    }
  }
}
```

Centrifugo gets OAuth2 access tokens via [Application Default Credentials (ADC)](https://cloud.google.com/docs/authentication/application-default-credentials) – automatic on GKE, GCE and Cloud Run with an attached service account, or via `GOOGLE_APPLICATION_CREDENTIALS`. The instance must have IAM authentication enabled, and the identity needs the `roles/memorystore.dbConnectionUser` role. See [Memorystore IAM authentication](https://cloud.google.com/memorystore/docs/valkey/about-iam-auth).

#### `azure_entra_auth`

```json title="config.json"
{
  "engine": {
    "type": "redis",
    "redis": {
      "address": "rediss://my-cache.westeurope.redis.azure.net:10000",
      "azure_entra_auth": {
        "enabled": true
      }
    }
  }
}
```

Centrifugo gets Microsoft Entra ID access tokens via `DefaultAzureCredential`: environment variables (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`), workload identity on AKS, managed identity (for a user-assigned identity set `AZURE_CLIENT_ID`). The identity must be added to the cache as a Redis user with an access policy. `user` is optional – by default Centrifugo uses the object ID of the identity, which is what Azure expects. See [Microsoft Entra authentication for Azure Redis](https://learn.microsoft.com/en-us/azure/azure-cache-for-redis/cache-azure-active-directory-for-authentication).

## Separate broker and presence manager

Above we described two full-feature engines available in Centrifugo. But as we mentioned engine in Centrifugo is internally consists of two isolated parts:

* Broker – responsible for PUB/SUB (inter-node communication, channel subscriptions and publications) and channel publication history
* Presence Manager – responsible for online presence information get/add/remove functionality

By allowing to specify broker and presence manager separately, Centrifugo provides more flexibility to users in regards to how they want to scale their Centrifugo setup. For example, it's possible to use [Nats](https://nats.io/) broker for PUB/SUB and Redis for presence information. Or it's possible to specify two different Redis setups – one for a Broker part and another one for presence management, just to spread the load, or to utilize the most efficient and scalable Redis setup for broker and presence management.

:::note

Join and leave messages are delivered by the presence manager. With a standalone `broker` and no `presence_manager` (the engine left as `memory`), Centrifugo v6 picks a presence manager which delivers them over the broker: with a Nats or Postgres broker presence stays in node memory, with a Redis broker it goes to the broker's Redis, with the default presence options (`presence_ttl` of `60s`: keep `client.presence_update_interval` below it; set a `presence_manager` to change them). This is for compatibility: join and leave keep reaching all nodes in such setups, as before v6.11.0, when the broker delivered them. Centrifugo v7 will require a configured `presence_manager` for presence and join/leave. With a Nats or Postgres broker presence is correct only with a single Centrifugo node: presence calls return only the clients of the node asked, and Centrifugo warns at start about channels with presence in such a setup.

:::

:::tip

Centrifugo PRO makes one more step here by allowing to specify custom Broker and Presence Manager on [channel namespace level](../pro/namespace_engines.md).

:::

## `broker`

### `broker.enabled`

To set a separate broker use config like this:

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "redis"
  }
}
```

### `broker.type`

Allowed options for `broker.type` are `redis`, `nats`, and `postgres`.

### `broker.redis`

Object.

For Redis broker implementation Centrifugo basically re-uses the same configuration options as described above as part of Redis engine description. Nats broker is a bit special and comes with its own properties and limitations, we will describe it below.

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "redis",
    "redis": {
      "address": "redis://..."
    }
  }
}
```

### `broker.postgres`

Object. See the [PostgreSQL broker](#postgresql-broker) section below for full configuration and usage details.

## `presence_manager`

### `presence_manager.enabled`

To set a separate presence manager use config like this:

```json title="config.json"
{
  "presence_manager": {
    "enabled": true,
    "type": "redis"
  }
}
```

`presence_manager.type` defaults to `memory` and may be set to `redis` (the only alternative full implementation at this point).

### `presence_manager.redis`

Object.

For Redis presence manager implementation Centrifugo basically re-uses the same configuration options as described above as part of Redis engine description.

### Example: separate Redis for broker and presence manager

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "redis",
    "redis": {
      "address": "127.0.0.1:6379"
    }
  },
  "presence_manager": {
    "enabled": true,
    "type": "redis",
    "redis": {
      "address": "127.0.0.1:6380"
    }
  }
}
```

## Nats broker

[Nats](https://nats.io/) is a high-performance messaging server. Among many other features it provides a very efficient PUB/SUB. Centrifugo can use it for a Broker part. Nats integration comes with limitations:

* Nats integration works only for unreliable at most once PUB/SUB. This means that history and message recovery Centrifugo features won't be available. Centrifugo does not integrate with Nats JetStream due to a different stream model.
* Nats wildcard channel subscriptions with symbols `*` and `>` are not supported (until explicitly on using [nats_allow_wildcards](#brokernatsallow_wildcards) option).

### Nats broker quickstart

First, start Nats server:

```
$ nats-server
[3569] 2020/07/08 20:28:44.324269 [INF] Starting nats-server version 2.1.7
[3569] 2020/07/08 20:28:44.324400 [INF] Git commit [not set]
[3569] 2020/07/08 20:28:44.325600 [INF] Listening for client connections on 0.0.0.0:4222
[3569] 2020/07/08 20:28:44.325612 [INF] Server id is NDAM7GEHUXAKS5SGMA3QE6ZSO4IQUJP6EL3G2E2LJYREVMAMIOBE7JT4
[3569] 2020/07/08 20:28:44.325617 [INF] Server is ready
```

Then start Centrifugo with a separate `nats` broker:

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "nats"
  }
}
```

Run Centrifugo:

```bash
centrifugo --config=config.json
```

And one more Centrifugo on another port (of course in real life you will start another Centrifugo on another machine):

```bash
centrifugo --config=config.json --port=8001
```

Now you can scale connections over Centrifugo instances, instances will be connected over Nats server.

## `broker.nats`

Under the `broker.nats` section you can specify options specific to Nats.

### `broker.nats.url`

String, default `nats://localhost:4222`.

Connection url in format `nats://derek:pass@localhost:4222`.

### `broker.nats.prefix`

String, default `centrifugo`.

Prefix for channels used by Centrifugo inside Nats.

### `broker.nats.dial_timeout`

Duration, default `1s`.

Timeout for dialing with Nats.

### `broker.nats.write_timeout`

Duration, default `1s`.

Write (and flush) timeout for a connection to Nats.

### `broker.nats.tls`

[TLS object](./tls.md#unified-tls-config-object) - allows configuring Nats client TLS.

### `broker.nats.allow_wildcards`

Boolean, default `false`. When on – Centrifugo allows subscribing to [wildcard Nats subjects](https://docs.nats.io/nats-concepts/subjects#wildcards) (containing `*` and `>` symbols). This way client can receive messages from many channels while only having a single subscription.

:::info

Centrifugo join/leave feature won't work for wildcard channels because raw format does not allow Centrifugo to use its own message format for join/leave events.

:::

:::caution

Be careful with permission management in this case – wildcards allow subscribing to all channels matching a pattern, so you need to carefully design and check channel permissions in this case.

:::

## Nats raw mode

Nats raw mode when on tells Centrifugo to consume core Nats topics and not expecting any Centrifugo internal message wrapping. I.e. it allows direct mapping of Centrifugo channels to Nats topics. Your clients will simply get the raw payload Centrifugo consumed from Nats. Also note, that `nats_prefix` is not used when raw mode is on, if you still need some – there is an option to set prefix inside `nats_raw_mode` configuration option. 

:::info

When using Nats raw mode join/leave feature of Centrifugo can't be used.

Channels which map to `<broker.nats.prefix>.control` or `<broker.nats.prefix>.node.*` are refused with a `bad request` error (since v6.11.0): Centrifugo nodes exchange control messages over these subjects.

:::

Since Centrifugo v6.10.0 messages consumed in raw mode are checked against the channel's [publication_data_format](./channels.md#publication_data_format): when it is `json` or `json_object`, a message which does not match is logged and not delivered. Channels without such a format are not affected.

Here is how raw mode may be enabled:

```json
{
  "broker": {
    "enabled": true,
    "type": "nats",
    "nats": {
      "raw_mode": {
        "enabled": true,
        "channel_replacements": {
          ":": "."
        },
        "prefix": ""
      }
    }
  }
}
```

`channel_replacements` is a `map[string]string` option which allows transforming Centrifugo channel to Nats channel before subscribing and back when consuming a message from Nats. For example, in the example above we can see `channel_replacements` set in a way to transform `chat:index` Centrifugo channel to `chat.index` Nats topic upon subscription. Centrifugo simply replaces all occurrences of symbols in `channel_replacements` map to corresponding values.

If you publish to Centrifugo API with raw mode enabled – publication payloads will be simply published to Nats subject without any Centrifugo-specific wrapping too.

:::caution

In raw mode a channel name is a Nats subject (after applying `channel_replacements` and `prefix`). So a client which is allowed to choose a channel to subscribe to or publish into also chooses the Nats subject, including subjects used by other applications in the same Nats.

Client permissions such as [allow_subscribe_for_client](./channels.md#allow_subscribe_for_client) and [allow_publish_for_client](./channels.md#allow_publish_for_client) are off by default. If you enable them, or use `allow_wildcards`, together with raw mode:

* Restrict the permissions of the Nats user Centrifugo connects with, so that it has no access to subjects of other applications. This is the most reliable protection.
* Set `raw_mode.prefix` if subjects for your channels share a common prefix, for example `public.` – then channels can't be mapped to subjects outside of it.
* Use a strict [channel_regex](./channels.md#channel_regex) to limit the channel names clients can use.

Alternatively, let your backend decide which channels a client can use – with [subscription tokens](./channel_token_auth.md) or [proxy](./proxy.md).

:::

:::tip

Centrifugo PRO [per-namespace engines](../pro/namespace_engines.md) feature provides a way to use Nats raw mode only for specific channel namespace.  

:::

### `broker.nats.raw_mode.enabled`

Boolean, default `false`.

Enables using Nats raw mode.

### `broker.nats.raw_mode.channel_replacements`

Map with string keys and string values, default `{}`.

Allows transforming Centrifugo channel to Nats channel before subscribing and back when consuming a message from Nats.

### `broker.nats.raw_mode.prefix`

String, default `""`.

Prefix for channels used by Centrifugo inside Nats when raw mode is on. In raw mode Centrifugo does not use default `broker.nats.prefix` option to be as `raw` as possible by default (i.e. to translate channels 1 to 1).

## PostgreSQL broker

:::caution Experimental

The PostgreSQL broker for stream subscriptions is experimental. The API, configuration options, and SQL function signatures may change based on feedback. Use it in development and staging environments; production use should be accompanied by thorough testing of your specific workload.

:::

The PostgreSQL broker implements the `Broker` interface for [stream subscriptions](/docs/server/channels) using PostgreSQL as the backing store. It provides **transactional publishing** — your application can publish real-time updates inside the same database transaction as your business writes, eliminating the [dual-write problem](https://thorben-janssen.com/dual-writes/). This is the same transactional-publishing capability that the [PostgreSQL map broker](/docs/server/map_subscriptions#postgresql) provides for map subscriptions, now extended to stream subscriptions.

**Key characteristics:**

- **History and recovery** — fully supported. Publications are stored in a partitioned PostgreSQL table and delivered to subscribers via an outbox worker
- **Transactional publishing** — call `cf_stream_publish()` inside your `BEGIN/COMMIT` to publish atomically with your business writes
- **No Redis dependency** — PostgreSQL handles both persistence and real-time delivery
- **Automatic partitioning** — the stream table is partitioned by day with automatic lookahead creation and retention-based cleanup (vacuum-free `DROP TABLE`)

Requires **PostgreSQL 16** or later.

**When to use the PostgreSQL broker** instead of Redis:

- Your publications correspond to database writes (notifications, audit logs, order updates) and you want them atomic with your transaction
- You want to eliminate Redis as a dependency and use PostgreSQL as the only infrastructure
- Your throughput is in the low thousands of publishes per second per broker (for higher throughput without transactional guarantees, use Redis)

### PostgreSQL broker quickstart

Start Centrifugo with the PostgreSQL broker:

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:pass@localhost:5432/app?sslmode=disable",
      "use_notify": true
    }
  }
}
```

Centrifugo automatically creates the required tables and SQL functions on startup.

### Transactional publishing

Your application can call `cf_stream_publish` inside its own transactions:

```sql
BEGIN;
  -- Business logic
  INSERT INTO notifications (user_id, message)
  VALUES (42, 'Your order has shipped');

  -- Publish to real-time channel (same transaction)
  SELECT * FROM cf_stream_publish(
    p_channel := 'notifications:user_42',
    p_data    := '{"message": "Your order has shipped"}'::jsonb
  );
COMMIT;
```

If the transaction rolls back, the real-time update never happened. The outbox architecture is the same as the [PostgreSQL map broker](/blog/2026/05/23/map-subscriptions-part-2#under-the-hood) — per-shard workers poll the stream table, coordinate via shard locks, and wake via `LISTEN/NOTIFY`.

### `broker.postgres`

Configuration options for the PostgreSQL broker:

#### `broker.postgres.dsn`

String, required. PostgreSQL connection string.

Example: `"postgres://user:pass@localhost:5432/app?sslmode=disable"`

#### `broker.postgres.pool_size`

Integer, default `16`. Maximum number of connections in the primary pool.

#### `broker.postgres.num_shards`

Integer, default `8`. Number of delivery worker shards. Channels are distributed across shards via consistent hashing.

#### `broker.postgres.cleanup_interval`

[Duration](./configuration.md#duration-type), default `"1m"`. How often the cleanup and partition workers tick.

#### `broker.postgres.idempotent_result_ttl`

[Duration](./configuration.md#duration-type), default `"5m"`. TTL for idempotency cache entries.

#### `broker.postgres.binary_data`

Boolean, default `false`. Use `BYTEA` columns instead of `JSONB` for data fields. Set to `true` if your payloads are not valid JSON (e.g. Protobuf).

#### `broker.postgres.table_prefix`

String, default `"cf"`. Namespace prefix for all table and function names. The broker appends `_stream_` (or `_binary_stream_` when `binary_data` is `true`) internally, so the default produces `cf_stream_*` tables and `cf_stream_publish(...)` functions. Use distinct prefixes for multi-tenant deployments sharing one PostgreSQL instance (e.g. `"prod_us_cf"`, `"prod_eu_cf"`).

#### `broker.postgres.stream_retention`

[Duration](./configuration.md#duration-type), default `"24h"`. Safety floor for `HistoryMetaTTL` when neither publish options nor node config sets it. Guarantees every channel meta row eventually expires.

#### `broker.postgres.use_notify`

Boolean, default `false`. Enable PostgreSQL `LISTEN/NOTIFY` for low-latency outbox wakeup. When `false`, the outbox worker polls on `outbox.poll_interval` (default 100ms). When `true`, delivery latency drops to low single-digit milliseconds.

:::note LISTEN/NOTIFY and connection poolers

`LISTEN/NOTIFY` requires a persistent, dedicated connection to PostgreSQL. PGBouncer in **transaction pooling mode** (the most common setup) is incompatible with it — the pooler may route the `LISTEN` command and subsequent notifications to different backend connections. Other poolers with similar limitations: **RDS Proxy** (not supported at all), **PgCat**. Supavisor and PgBouncer 1.21+ (with experimental `listen_notify` option) do support it.

When `dsn` points at an incompatible pooler, set `notify_dsn` to a direct PostgreSQL URL. Centrifugo will use that DSN exclusively for the single LISTEN connection while the main pool continues to go through the pooler. Alternatively, set `use_notify: false` and rely on polling.

:::

#### `broker.postgres.notify_dsn`

String, default `""`. Optional separate DSN used exclusively for the `LISTEN` connection when `use_notify` is `true`. Set this to a **direct PostgreSQL URL** (bypassing PGBouncer or other poolers) when `dsn` points at a connection pooler that is incompatible with LISTEN/NOTIFY. If empty, the primary DSN pool is used.

#### `broker.postgres.skip_schema_init`

Boolean, default `false`. Skip automatic schema creation on startup. When `true`, the schema must be managed externally.

#### `broker.postgres.partition_lookahead_days`

Integer, default `2`. Number of future daily partitions to pre-create. Must be > 0 to avoid write failures at the day boundary. A value of 2 gives a 48-hour safety window if the lookahead worker stalls.

#### `broker.postgres.partition_retention_days`

Integer, default `7`. Partitions older than this are dropped automatically via `DROP TABLE` — instant, vacuum-free cleanup. Set to `0` for unlimited retention (old partitions accumulate but can be dropped manually).

#### `broker.postgres.outbox.poll_interval`

[Duration](./configuration.md#duration-type), default `"100ms"`. How often to poll for new history rows when idle.

#### `broker.postgres.outbox.batch_size`

Integer, default `1000`. Maximum number of rows to process per outbox batch.

### PostgreSQL broker SQL functions

Centrifugo creates these SQL functions when the schema is initialized:

| Function | Purpose |
|---|---|
| `cf_stream_publish(...)` | Atomic publish: shard lock → meta UPSERT → history INSERT → NOTIFY |
| `cf_stream_publish_strict(...)` | Same as publish, but raises an exception on suppression |
| `cf_stream_publish_join(...)` | Insert a join event (kind=1) |
| `cf_stream_publish_leave(...)` | Insert a leave event (kind=2) |
| `cf_stream_remove_history(...)` | Remove all publications for a channel |
| `cf_stream_top_position(...)` | Get current stream position (offset + epoch) for the external-state pattern |

When a custom `table_prefix` is configured, all table and function names use that prefix instead of the default `cf` — for example, `myapp_stream_publish(...)`, `myapp_stream_history`, etc. When `binary_data` is enabled, the `_binary_stream_` variant is used (e.g. `cf_binary_stream_publish`).

The publish function supports version-based suppression (via `p_version` and `p_version_epoch` parameters) and idempotency (via `p_idempotency_key`). See the [transactional publishing blog post](/blog/2026/05/24/pg-stream-broker-benefits) for examples.

### Differences from the Redis broker

Unlike the Redis broker, the PostgreSQL broker **always tracks stream position** (offset and epoch) for every publication — even when `HistoryTTL` and `HistorySize` are not configured on the channel. This is because the PG broker's live delivery mechanism is the stream table itself: the outbox worker polls it for new rows. Every publish must write to the stream table and increment the offset, otherwise live delivery wouldn't work.

In contrast, the Redis broker uses separate PUB/SUB and Stream mechanisms. When `HistoryTTL`/`HistorySize` are not set, Redis publishes via PUB/SUB only (fire-and-forget, no offset tracking). With the PG broker, this distinction doesn't exist — the stream table serves both live delivery and history.

**Other differences to be aware of:**

- **Meta TTL not refreshed on reads.** The Redis and Memory brokers refresh the channel metadata TTL when `History()` is called — so a channel with active readers but no publishers stays alive. The PostgreSQL broker does not: meta TTL is only set/refreshed on publish, except for channels nobody published to yet. A channel that stops receiving publishes will eventually have its meta expire, even if clients are still reading history.
- **Polling-based delivery, not PUB/SUB.** Each Centrifugo node polls the PostgreSQL stream table independently. With N nodes, that's N× the read load on PostgreSQL. The Redis broker uses native PUB/SUB where the message is delivered once and fanned out. For multi-node PG setups, [Centrifugo PRO's broker fan-out](../pro/map_subscriptions.md#broker-fan-out) reduces this to one poller per shard.
- **Partition-based cleanup.** Data is cleaned up by dropping entire daily partitions (controlled by `partition_retention_days`), not per-channel TTL. Individual publications can't expire independently — the whole partition is dropped or retained. Align `partition_retention_days` with your longest channel `history_ttl` to control storage.
- **`p_history_ttl` should not exceed `partition_retention_days`** — once a partition is dropped, the rows are gone regardless of the TTL. For example, with the default `partition_retention_days: 7`, setting `history_ttl` to 30 days would promise more history than the partitions retain.

**When calling SQL functions directly:**

- `cf_stream_publish(p_channel, p_data)` without `p_history_ttl`/`p_history_size` uses built-in defaults (`history_ttl = 1 minute`, `history_size = 100`). These defaults ensure History() and recovery work correctly out of the box. When publishing via the Centrifugo API, channel namespace config values override these defaults automatically.
- You can pass `p_history_ttl` and `p_history_size` explicitly to override the defaults. Values are preserved across publishes via `COALESCE` — once set on a channel, subsequent publishes without these parameters keep the existing values.

### PostgreSQL broker scaling

[Centrifugo PRO](../pro/overview.md) extends the PostgreSQL stream broker with the same scaling features available for the [PostgreSQL map broker](../pro/map_subscriptions.md#postgresql-enhancements):

- [**Read replicas**](../pro/map_subscriptions.md#read-replicas) — distributes read load across PostgreSQL replicas. Each address in `replica.dsn` must always lead to the same server: load balancers and reader endpoints are not supported
- [**Broker fan-out**](../pro/map_subscriptions.md#broker-fan-out) — only one node per shard polls PostgreSQL, then publishes updates through Redis or NATS. Reduces PostgreSQL load proportionally to cluster size

Configuration follows the same pattern — see the [PostgreSQL map broker PRO docs](../pro/map_subscriptions.md#postgresql-enhancements) for examples.

:::tip Using PostgreSQL broker alongside Redis

In Centrifugo OSS, the broker setting is global — all channels use the same backend. If you already run Redis and want to use the PostgreSQL broker for specific channels (e.g. order updates that benefit from transactional publishing), [Centrifugo PRO's per-namespace engines](../pro/scalability.md#per-namespace-engines) let you assign the PostgreSQL broker to individual namespaces while keeping Redis as the default for everything else.

:::

## PostgreSQL controller

:::caution Experimental

The PostgreSQL controller is experimental. We appreciate early feedback but the API may change.

:::

The Controller in Centrifugo is responsible for cross-node communication in the cluster — heartbeats, node discovery, surveys, and propagation of unsubscribe/disconnect commands. With the Redis or Nats engine, controller traffic flows over the same backend as the broker. The PostgreSQL controller is a standalone implementation that lets a multi-node Centrifugo cluster coordinate over PostgreSQL without requiring Redis or Nats.

Combined with the [PostgreSQL stream broker](#postgresql-broker) and/or the [PostgreSQL map broker](./map_subscriptions.md#postgresql), this completes the "Centrifugo + PostgreSQL, no Redis" story for multi-node deployments — a fully functional cluster running on PostgreSQL alone.

The controller uses the same outbox-based approach as the PostgreSQL broker: control messages are INSERT-ed into a partitioned table with daily retention, and each node polls for new rows. LISTEN/NOTIFY provides low-latency wakeup so messages are typically delivered within a few milliseconds.

Requires **PostgreSQL 16** or later.

```json title="config.json"
{
  "controller": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@localhost:5432/centrifugo?sslmode=disable",
      "use_notify": true
    }
  }
}
```

Centrifugo automatically manages the required database schema (tables, functions, partitions) on startup.

### Configuration options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `dsn` | string | — | PostgreSQL connection string (required) |
| `pool_size` | int | 8 | Maximum connections in the primary pool |
| `num_shards` | int | 1 | Number of shards for serialized publishing |
| `table_prefix` | string | `"cf"` | Namespace prefix for table names (e.g. `cf_controller_messages`) |
| `poll_interval` | duration | `"50ms"` | Idle poll interval for the outbox worker |
| `use_notify` | bool | false | Enable LISTEN/NOTIFY for low-latency delivery. See the [`broker.postgres.use_notify` note](#brokerpostgresuse_notify) for connection-pooler caveats |
| `notify_dsn` | string | `""` | Separate DSN for the LISTEN connection. Use a direct PostgreSQL URL when `dsn` points at PGBouncer or another pooler incompatible with LISTEN/NOTIFY |
| `partition_retention_days` | int | 1 | Days to keep old partitions before dropping |
| `partition_lookahead_days` | int | 2 | Future daily partitions to pre-create |
| `partition_cleanup_interval` | duration | `"1m"` | How often to run partition maintenance |
| `skip_schema_init` | bool | false | Skip automatic schema creation on startup |

### Read replica support

[Centrifugo PRO](../pro/overview.md) lets the controller route read operations (outbox polling) to a PostgreSQL replica while keeping writes on the primary. In Centrifugo OSS `replica` is not a known option:

```json title="config.json"
{
  "controller": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@primary:5432/centrifugo?sslmode=disable",
      "use_notify": true,
      "replica": {
        "dsn": ["postgres://user:password@replica:5432/centrifugo?sslmode=disable"],
        "pool_size": 4
      }
    }
  }
}
```

LISTEN/NOTIFY always uses the primary connection (PostgreSQL limitation), but the outbox polling query runs on the replica, reducing primary load.

### Multi-tenant table prefix

For multi-tenant setups where several Centrifugo clusters share the same PostgreSQL database, use distinct `table_prefix` values:

```json title="config.json"
{
  "controller": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@localhost:5432/shared_db?sslmode=disable",
      "table_prefix": "prod_us_cf"
    }
  }
}
```

This produces tables like `prod_us_cf_controller_messages`, `prod_us_cf_controller_shard_lock`, etc.

### Database objects created

The controller creates and manages the following objects (shown with default `cf` prefix):

| Object | Type | Description |
|--------|------|-------------|
| `cf_controller_messages` | partitioned table | Control message outbox, partitioned by `created_at` (daily) |
| `cf_controller_shard_lock` | table | Per-shard serialization lock rows |
| `cf_controller_schema_version` | table | Schema version tracking |
| `cf_controller_publish` | function | Atomic INSERT + NOTIFY with shard lock serialization |

### PostgreSQL-only multi-node deployment

With the PostgreSQL controller, stream broker, and map broker, you can run a multi-node Centrifugo cluster using PostgreSQL as the only infrastructure dependency:

```json title="config.json"
{
  "broker": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@localhost:5432/centrifugo?sslmode=disable",
      "use_notify": true
    }
  },
  "map_broker": {
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@localhost:5432/centrifugo?sslmode=disable",
      "use_notify": true
    }
  },
  "controller": {
    "enabled": true,
    "type": "postgres",
    "postgres": {
      "dsn": "postgres://user:password@localhost:5432/centrifugo?sslmode=disable",
      "use_notify": true
    }
  }
}
```

All three components can share the same PostgreSQL database — they use separate table namespaces (`cf_stream_*`, `cf_map_*`, `cf_controller_*`). Each manages its own schema, partitions, and cleanup independently.

:::tip Splitting controller load from broker load

[Centrifugo PRO](../pro/scalability.md#setting-custom-controller) extends the controller story with Redis and Nats custom controllers, letting you run channel traffic over one backend and controller traffic over another for isolation.

:::
