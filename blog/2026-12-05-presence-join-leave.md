---
title: "Presence and join/leave in one place"
tags: [centrifugo, presence, redis]
description: "Join and leave events now always match who is online in a channel, also when a Centrifugo server crashes. Online presence of large channels can be read page by page, sorted by join time if needed. Centrifugo PRO makes presence about twice cheaper."
author: Alexander Emelin
authorTitle: Founder of Centrifugal Labs
authorImageURL: /img/alexander_emelin.jpeg
image: /img/blog_presence.jpg
hide_table_of_contents: false
---

import PresenceJoinBeforeAfterDiagram from '@site/src/components/PresenceJoinBeforeAfterDiagram';
import PresenceSweepDiagram from '@site/src/components/PresenceSweepDiagram';
import PresenceGroupingDiagram from '@site/src/components/PresenceGroupingDiagram';

Centrifugo can keep [presence](/docs/server/presence) of a channel, the list of clients subscribed to it right now, and send [join and leave events](/docs/server/channels#join_leave) when clients subscribe and unsubscribe. Applications often combine the two: read the presence once, then apply joins and leaves to keep a member list up to date. That only works if both describe the same clients. In the upcoming Centrifugo release they do, because the presence manager now stores presence and publishes join/leave together.

<!--truncate-->

## How it worked before

When a client subscribed, its node did two independent things: it added the client to presence through the presence manager, and it published a join through the broker. Unsubscribe was the same in reverse. Each step could fail without the other, so subscribers could see a join for a client which was not in presence, or miss one for a client which was.

Presence entries expire unless the client's connection confirms them: a connection refreshes its entries every `client.presence_update_interval`, and an entry not refreshed within `presence_ttl` is gone. When a node crashed, its clients stopped being refreshed and disappeared from presence about a minute later. No leave was published for them, because the node which would have published it was the one that crashed. A member list built from joins and leaves kept those clients forever.

Expired entries were removed by whoever read presence next: the presence call and presence stats deleted them before answering. Every read was therefore a write, and could not be served by a Redis replica.

## How it works now

With Redis, one Lua script adds the client to presence and publishes the join, and another removes it and publishes the leave. Both happen or neither does, and subscribe and unsubscribe take one round trip to Redis instead of two.

<PresenceJoinBeforeAfterDiagram />

Expired presence gets leaves too. Every Centrifugo node periodically sweeps expired presence: in one script call per channel, the sweep removes the channel's expired entries and publishes their leaves. When a node crashes, its clients' entries expire, and the other nodes publish their leaves. Several nodes sweep the same channels, but each call removes what it publishes, so a second call finds nothing and every leave is published once.

<PresenceSweepDiagram />

Since the sweep removes expired entries, reads only skip them. Presence reads and presence stats no longer write.

## What changes for your application

A client of a crashed node gets its leave about `presence_ttl` (default `60s`) after the crash. By then the client has usually reconnected with a new client ID, so subscribers see its new join before the old connection's leave. If you track members by user ID, count each user's connections instead of removing the user on a leave.

If Redis loses presence data, for example after a restart without persistence, every connection still subscribed sends a join again on its next presence update. In a channel with many subscribers this is a burst of joins, similar to all of them reconnecting.

Keep `presence_ttl` greater than `client.presence_update_interval` (default `27s`), otherwise entries expire between updates and clients leave and join over and over. Centrifugo logs a warning at start when the TTL is not greater.

The sweep needs presence keys and its index in the same Redis Cluster slot. That holds for standalone Redis and Sentinel, and for Redis Cluster when presence uses [sharded PUB/SUB partitions](/docs/pro/scalability#redis-cluster-sharded-pubsub) of Centrifugo PRO. In a Redis Cluster without them there is no sweep: reads delete expired entries as before, and clients of a crashed node get no leave.

The sweep keeps its own small index of entries to expire, so presence takes more Redis memory: about 30% more in the default storage mode.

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

Ordered presence costs one more Redis sorted set per channel, written when clients subscribe and unsubscribe. It works with the memory, Redis, Nats and Postgres presence managers. With Redis it is not available with `presence_hash_field_ttl`, nor in Redis Cluster without sharded PUB/SUB partitions, and Centrifugo refuses to start with such a config.

## Centrifugo PRO: presence calls in groups

In Centrifugo every presence change is one script call for one client in one channel. Centrifugo PRO sends them in groups: while calls to a Redis shard are in flight, new ones wait and then go together as one script call, with up to 256 clients in many channels. A node with nothing in flight sends a call at once, so grouping adds no latency at low load. Joins or leaves of one channel from one call go out as one PUB/SUB message.

<PresenceGroupingDiagram />

Clients' own work is grouped too. A client's periodic presence update covers all its channels in one call, and a disconnecting client removes its presence from all channels in one call.

Measured on Linux, with Redis on one core, a 0.6 ms round trip to it and 256 operations in flight, CPU per operation (Redis and Centrifugo together) and throughput against the previous release:

| operation | before | Centrifugo PRO now |
|---|---|---|
| subscribe | 14.4 µs, 105k/s | 7.1 µs, 183k/s |
| presence update | 10.5 µs, 154k/s | 5.4 µs, 244k/s |
| unsubscribe | 12.6 µs, 124k/s | 6.5 µs, 207k/s |

With 64 operations in flight, CPU per operation drops by 37–53%, subscribe and unsubscribe go from about 40k/s to 66–68k/s, and presence updates stay at about 70k/s. A client in 8 channels, updating its presence in one call instead of one per channel, uses 1.5–3x less CPU for it, and the update takes 1–4 ms instead of 6–8 ms.

[Channel state events](/docs/pro/channel_state_events) (`occupied` and `vacated`) now run on top of the same presence manager, so their calls are grouped as well: with 256 operations in flight, 35–45% less CPU per operation in large channels.

The new design also helps two Centrifugo PRO features. Since presence reads no longer write, [presence_read_from_replica](/docs/pro/scalability#read-presence-from-replica) works with Redis Sentinel in both presence storage modes, without `presence_hash_field_ttl`. And [sharded PUB/SUB](/docs/pro/scalability#redis-cluster-sharded-pubsub) options of the engine now apply to its presence manager: join and leave go over sharded PUB/SUB, and in Redis Cluster the sweep and ordered presence are available.

## Summary

Presence and join/leave are now changed by the same Redis call, so they no longer disagree. Clients of crashed nodes leave, presence reads stop writing, and large channels can be read page by page, in join order where it matters. Centrifugo PRO groups presence calls of many clients, which halves their cost. See [channels](/docs/server/channels#join_leave) and [presence](/docs/server/presence) docs for the details.
