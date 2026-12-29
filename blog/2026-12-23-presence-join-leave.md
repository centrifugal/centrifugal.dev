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
import PresenceGroupingDiagram from '@site/src/components/PresenceGroupingDiagram';

Centrifugo can keep [presence](/docs/server/presence) of a channel, the list of clients subscribed to it right now, and send [join and leave events](/docs/server/channels#join_leave) when clients subscribe and unsubscribe. Starting from Centrifugo v6.11.0 the presence manager stores presence and publishes join/leave in one Redis call, which is more robust and takes one round trip instead of two. A new option also sends leaves for clients of a crashed node, and the presence server API reads large channels page by page, optionally ordered by join time.

<!--truncate-->

## How it worked before

When a client subscribed, its node did two independent things: it added the client to presence through the presence manager, and it published a join through the broker. Unsubscribe was the same in reverse. Each step could fail without the other, so subscribers could see a join for a client which was not in presence, or miss one for a client which was.

Presence entries expire unless the client's connection confirms them: a connection refreshes its entries every `client.presence_update_interval`, and an entry not refreshed within `presence_ttl` is gone. When a node crashed, its clients stopped being refreshed and disappeared from presence about a minute later. No leave was published for them, because the node which would have published it was the one that crashed. A member list built from joins and leaves kept those clients forever.

Expired entries were removed by whoever read presence next: the presence call and presence stats deleted them before answering. Every read was therefore a write, and could be served by a Redis replica only with `presence_hash_field_ttl`.

## How it works now

Presence and join/leave now sit behind one interface, the presence manager. Before, they were split: presence lived in the presence manager, join/leave in the broker. Now the broker no longer deals with join/leave at all, and each presence manager (memory, Redis, Nats, Postgres) keeps presence and its events together, which is a cleaner abstraction and lets every implementation change both at once.

With Redis, one Lua script adds the client to presence and publishes the join, and another removes it and publishes the leave. Both happen or neither does, and subscribe and unsubscribe take one round trip to Redis instead of two. Delivery of join and leave to subscribers stays at most once, as before.

<PresenceJoinBeforeAfterDiagram />

By default expired presence works as before: clients of a crashed node disappear from presence after `presence_ttl`, without a leave, and Redis does no extra work for them.

If your application needs those leaves, turn on the new [presence_leave_on_expire](/docs/server/engines#engineredispresence_leave_on_expire) option. Centrifugo nodes then periodically sweep expired presence: in one script call per channel, the sweep removes the channel's expired entries and publishes their leaves. When a node crashes, its clients' entries expire, and the other nodes publish their leaves. Nodes share this work, and each call removes what it publishes, so a second call finds nothing and every leave is published once.

<PresenceSweepDiagram />

With the sweep, reads only skip expired entries, so presence and presence stats calls no longer write to Redis.

## What changes for your application

Nothing needs to be changed. With the default configuration, the Redis cost of presence updates stays close to v6.10.

With `presence_leave_on_expire`, clients of a crashed node get a leave, usually within 30 seconds after `presence_ttl` (default `60s`). If Redis loses presence data, connections still subscribed send their join again on the next presence update. The price is about 1.5 times the Redis CPU per presence update and about 30% more Redis memory for presence. That is why the option is off by default. It is not supported in Redis Cluster, except in Centrifugo PRO with [sharded PUB/SUB partitions](/docs/pro/scalability#redis-cluster-sharded-pubsub) or [channel state events](/docs/pro/channel_state_events).

## Reading large channels

Returning a big channel's presence in one response does not scale, so the [presence server API](/docs/server/server_api#presence) now reads it in pages. Set `limit`, then pass the `next_cursor` of each response as `cursor` of the next request, until `next_cursor` is empty. These pages work like Redis `SCAN`: a client present during the whole paging is returned at least once, possibly twice, so deduplicate by client ID.

Some applications need an order, for example to show the first members of a room or the latest arrivals. For them there is a new channel option, [presence_ordered](/docs/server/channels#presence_ordered). With it, Centrifugo keeps the time each client joined, and a presence request with `ordered` returns clients oldest first, or newest first with `reverse`:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "ordered": true, "reverse": true, "limit": 100}' \
  http://localhost:8000/api/presence
```

Each entry carries `joined_at`, the join time in Unix milliseconds. It is set when the client subscribes and kept by its presence updates, so a page shows how long each member has been in the channel. Ordered pages are exact: each has `limit` clients except the last, and no client is returned twice.

Ordered presence costs one more Redis sorted set per channel, written when clients subscribe and unsubscribe. It works with the memory, Redis, Nats and Postgres presence managers. With Redis it requires `presence_leave_on_expire`, and is not available with `presence_hash_field_ttl`, nor in Redis Cluster without sharded PUB/SUB partitions or channel state events of Centrifugo PRO. Centrifugo refuses to start with such a config.

Paging and ordering are for your backend, through the server API: that is where we recommend reading the presence of large channels. We don't recommend exposing it to clients directly. The client protocol presence call keeps returning the whole channel in one reply, and paging or ordering are unlikely to be added to it.

## Centrifugo PRO: presence calls in groups

In Centrifugo every presence change is one script call for one client in one channel. Centrifugo PRO sends them in groups: while two calls are in flight, new ones wait (at most 250 µs) and then go together as one script call, with up to 256 clients in many channels. A node with nothing in flight sends a call at once, so grouping adds no latency at low load. Joins or leaves of one channel from one call go out as one PUB/SUB message.

<PresenceGroupingDiagram />

Clients' own work is grouped too. A client's periodic presence update covers all its channels in one call, and a disconnecting client removes its presence from all channels in one call.

Grouping saves on both sides: Redis runs one script and its per-call work once for many clients, and Centrifugo sends and parses one request instead of many. Measured on Linux, with Redis on one core, a 0.6 ms round trip to it and 256 operations in flight, CPU per operation and throughput before and after v6.11.0:

| operation | Redis CPU | Centrifugo CPU | throughput |
|---|---|---|---|
| add presence (with join) | 7.7 → 3.9 µs (2.0x) | 6.8 → 3.3 µs (2.1x) | 105k → 183k/s (1.7x) |
| update presence | 6.5 → 2.3 µs (2.8x) | 4.0 → 3.1 µs (1.3x) | 154k → 244k/s (1.6x) |
| remove presence (with leave) | 5.9 → 3.3 µs (1.8x) | 6.7 → 3.1 µs (2.2x) | 124k → 207k/s (1.7x) |

Redis spends 44–65% less CPU per operation.

With 64 operations in flight, CPU per operation drops by 37–53%, adding and removing presence go from about 40k/s to 66–68k/s, and updating presence stays at about 70k/s. With up to 64 updates in flight, a client in 8 channels, updating its presence in one call instead of one per channel, uses 1.5–3x less CPU for it, and the update takes 1–4 ms instead of 6–8 ms.

[Channel state events](/docs/pro/channel_state_events) (`occupied` and `vacated`) now run on top of the same presence manager, so their calls are grouped as well: with 256 operations in flight, 35–45% less CPU per operation in large channels.

The new design also helps two Centrifugo PRO features. Since presence reads don't write with `presence_leave_on_expire`, [presence_read_from_replica](/docs/pro/scalability#read-presence-from-replica) then works without `presence_hash_field_ttl` too. And [sharded PUB/SUB](/docs/pro/scalability#redis-cluster-sharded-pubsub) options of the engine now apply to its presence manager: join and leave go over sharded PUB/SUB, and in Redis Cluster `presence_leave_on_expire` and ordered presence are available.

## Summary

Presence and join/leave are now changed by one Redis call: more robust, and one round trip instead of two. Clients of crashed nodes can get a leave with a new option, and the server API reads large channels page by page, optionally in join order. Centrifugo PRO groups presence calls of many clients, which halves their cost. See [channels](/docs/server/channels#join_leave) and [presence](/docs/server/presence) docs for the details.
