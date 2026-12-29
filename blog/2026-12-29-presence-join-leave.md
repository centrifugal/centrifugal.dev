---
title: "Presence and join/leave in one place"
tags: [centrifugo, presence, redis]
description: "Centrifugo v6.11.0 saves presence and sends join/leave events in one Redis call: more robust, and one round trip instead of two. A new option sends a leave for clients of a crashed server. Presence of large channels can be read page by page, sorted by join time if needed. Centrifugo PRO makes presence about twice cheaper."
author: Alexander Emelin
authorTitle: Founder of Centrifugal Labs
authorImageURL: /img/alexander_emelin.jpeg
image: /img/blog_presence.jpg
hide_table_of_contents: false
---

import PresenceJoinBeforeAfterDiagram from '@site/src/components/PresenceJoinBeforeAfterDiagram';
import PresenceSweepDiagram from '@site/src/components/PresenceSweepDiagram';

Centrifugo can keep [presence](/docs/server/presence) of a channel, the list of clients subscribed to it right now, and send [join and leave events](/docs/server/channels#join_leave) when clients subscribe and unsubscribe. Centrifugo v6.11.0 improves this in three ways:

* **A better design.** Presence and its join or leave event are now changed together. With Redis it is one call instead of two, so one can't happen without the other.
* **Presence page by page.** The server API can read the presence of large channels in pages.
* **Ordered presence.** The server API can return clients by join time, oldest or newest first.

There is also a new option to send leaves for clients of a crashed node.

<!--truncate-->

## How it worked before

When a client subscribed, its node did two independent things: it added the client to presence through the presence manager, and it published a join through the broker. Unsubscribe was the same in reverse. Each step could fail without the other, so subscribers could see a join for a client which was not in presence, or miss one for a client which was.

Presence entries expire unless the client's connection confirms them: a connection refreshes its entries every `client.presence_update_interval`, and an entry not refreshed within `presence_ttl` is gone. When a node crashed, its clients stopped being refreshed and disappeared from presence about a minute later. No leave was published for them, because the node which would have published it was the one that crashed. A member list built from joins and leaves kept those clients forever.

Expired entries are removed when somebody reads presence: the presence call and presence stats delete them before answering. So by default such a read is also a write to Redis. This is still the default in v6.11.0, but the new option below changes it, and reading page by page never deletes anything.

## How it works now

Presence and join/leave now sit behind one interface, the presence manager. Before, they were split: presence lived in the presence manager, join/leave in the broker. Now the presence manager is responsible for both, so it can change presence and send the event together.

With Redis, one Lua script adds the client to presence and publishes the join, and another removes it and publishes the leave. Both happen or neither does. Delivery of join and leave to subscribers stays at most once, as before.

Here is what happens when a client subscribes, before and now. Switch to the second tab to see what happens if the connection to Redis is lost at a bad moment:

<PresenceJoinBeforeAfterDiagram />

Round trips to Redis for presence and join/leave, for one client in one channel:

| | v6.10 | v6.11 |
|---|---|---|
| Subscribe: add to presence, send join | 2 | **1** |
| Unsubscribe or disconnect: remove from presence, send leave | 2 | **1** |
| Periodic presence update | 1 | 1 |

The two calls were made one after another. So if a round trip to Redis takes 1 ms, this part of a subscribe took about 2 ms, and now takes about 1 ms.

By default expired presence works as before: clients of a crashed node disappear from presence after `presence_ttl`, without a leave, and Redis does no extra work for them.

If your application needs those leaves, turn on the new [presence_leave_on_expire](/docs/server/engines#engineredispresence_leave_on_expire) option. Centrifugo nodes then periodically sweep expired presence: one script call removes expired entries of a channel and publishes their leaves. When a node crashes, its clients' entries expire, and the other nodes publish their leaves. Nodes share this work, and a leave is not published twice.

<PresenceSweepDiagram />

With this option, presence and presence stats calls only skip expired entries and no longer write to Redis. Without it, they delete expired entries, as before.

## What changes for your application

Your application code and client SDKs don't need changes. With the default configuration, the Redis cost of presence updates stays close to v6.10.

Some setups need attention during the upgrade:

* While nodes of the old version and v6.11.0 nodes run together, they don't see each other's join and leave events.
* If you limit permissions with Redis ACL or in Nats, the Centrifugo user may need more of them.
* With several nodes and `presence_manager` of the type `memory`, join and leave reach only clients of the same node. Use a Redis presence manager.
* With a Redis `broker` and no `presence_manager`, presence is now kept in the Redis of the broker, not in the memory of each node.

See the upgrade notes in the [v6.11.0 release](https://github.com/centrifugal/centrifugo/releases/tag/v6.11.0) for the details.

With `presence_leave_on_expire`, clients of a crashed node get a leave, usually within 30 seconds after `presence_ttl` (default `60s`). If Redis loses presence data, connections still subscribed send their join again on the next presence update. The price is about 1.5 times the Redis CPU per presence update and about 30% more Redis memory for presence. That is why the option is off by default. It is not supported in Redis Cluster, except in Centrifugo PRO with [sharded PUB/SUB partitions](/docs/pro/scalability#redis-cluster-sharded-pubsub) or [channel state events](/docs/pro/channel_state_events).

## Presence page by page

Returning a big channel's presence in one response does not scale, so the [presence server API](/docs/server/server_api#presence) now reads it in pages. Set `limit`, then pass the `next_cursor` of each response as `cursor` of the next request, until `next_cursor` is empty. These pages work like Redis `SCAN`: a client present during the whole paging is returned at least once, possibly twice, so deduplicate by client ID.

## Ordered presence

Some applications need an order, for example to show the first members of a room or the latest arrivals. For them there is a new channel option, [presence_ordered](/docs/server/channels#presence_ordered). With it, Centrifugo keeps the time each client joined, and a presence request with `ordered` returns clients oldest first, or newest first with `reverse`:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "ordered": true, "reverse": true, "limit": 100}' \
  http://localhost:8000/api/presence
```

Each entry carries `joined_at`, the join time in Unix milliseconds. It is set when the client subscribes and kept by its presence updates, so a page shows how long each member has been in the channel. Ordered pages are exact: each has `limit` clients except the last (rarely, a page has fewer if it skipped expired clients, so always continue until `next_cursor` is empty), and no client is returned twice.

Ordered presence costs one more Redis sorted set per channel, written when clients subscribe and unsubscribe. It works with presence in Redis and in node memory. With Redis it requires `presence_leave_on_expire`, and is not available with `presence_hash_field_ttl`, nor in Redis Cluster without sharded PUB/SUB partitions or channel state events of Centrifugo PRO. Centrifugo refuses to start with such a config.

Paging and ordering are for your backend, through the server API: that is where we recommend reading the presence of large channels. We don't recommend exposing it to clients directly. The client protocol presence call keeps returning the whole channel in one reply, and paging or ordering are unlikely to be added to it.

## Centrifugo PRO: presence at half the cost

Centrifugo PRO v6.11.0 makes presence and join/leave with Redis much cheaper. There is nothing to configure: it works after the upgrade.

Connections update their presence periodically, so channels with presence use CPU also when nothing happens in them. With 10,000 idle connections, each subscribed to 10 channels with presence, CPU usage dropped from 28% to 15% of a core in Centrifugo, and from 14% to 6–7% in Redis.

Under load the difference is larger. Measured on Linux, with Redis on one core, a 0.6 ms round trip to it and 256 concurrent operations, CPU per operation and throughput before and after v6.11.0:

| operation | Redis CPU | Centrifugo CPU | throughput |
|---|---|---|---|
| add presence (with join) | 7.7 → 3.9 µs (2.0x) | 6.8 → 3.3 µs (2.1x) | 105k → 183k/s (1.7x) |
| update presence | 6.5 → 2.3 µs (2.8x) | 4.0 → 3.1 µs (1.3x) | 154k → 244k/s (1.6x) |
| remove presence (with leave) | 5.9 → 3.3 µs (1.8x) | 6.7 → 3.1 µs (2.2x) | 124k → 207k/s (1.7x) |

Redis spends 44–65% less CPU per operation.

With 64 concurrent operations, CPU per operation drops by 37–53%, adding and removing presence go from about 40k/s to 66–68k/s, and updating presence stays at about 70k/s. A client in 8 channels uses 1.5–3x less CPU to update its presence, and the update takes 1–4 ms instead of 6–8 ms.

[Channel state events](/docs/pro/channel_state_events) (`occupied` and `vacated`) also take 35–45% less CPU per operation in large channels.

The gain for idle connections is small when clients have only one channel, and with Redis Cluster it is smaller without sharded PUB/SUB.

Two other Centrifugo PRO features got better too. [presence_read_from_replica](/docs/pro/scalability#read-presence-from-replica) now also works with `presence_leave_on_expire`, without `presence_hash_field_ttl`. And [sharded PUB/SUB](/docs/pro/scalability#redis-cluster-sharded-pubsub) now works for join and leave too, so with it `presence_leave_on_expire` and ordered presence are available in Redis Cluster.

## Summary

Presence and join/leave are now changed by one Redis call: more robust, and one round trip instead of two. Clients of crashed nodes can get a leave with a new option, and the server API reads large channels page by page, optionally in join order. Centrifugo PRO makes presence about twice cheaper. See [channels](/docs/server/channels#join_leave) and [presence](/docs/server/presence) docs for the details.
