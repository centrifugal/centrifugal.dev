---
description: "Centrifugo delta compression reduces bandwidth by sending only differences between successive channel messages using the Fossil delta algorithm."
id: delta_compression
sidebar_label: Delta compression
title: Delta compression in channels
---

Delta compression feature allows a client to subscribe to a channel in a way so that message payloads contain only the differences between the current message and the previous one sent on the channel.

Delta compression is beneficial for channels that send a series of updates to a particular object or document with high similarity between successive publications. A client can apply the delta to the previous message to reconstruct the full payload.

Using delta mode can significantly reduce the size of each message when the differences between successive payloads are small compared to their overall size. This reduction **can lower bandwidth costs**, decrease transit latencies, and increase message throughput on a connection.

![delta frames](/img/delta_abstract.png)

In the scenario we used to evaluate the usefulness of the delta compression feature, we were able to achieve a 10x reduction of traffic going through the network interface by enabling delta compression in the channel. This heavily depends on the nature of data you publish, but proves that deltas make a perfect sense in some scenarios.

The diff is calculated using [Fossil](https://fossil-scm.org/home/doc/tip/www/delta_format.wiki) delta algorithm. Delta compression via Fossil supports all payloads, whether binary, or JSON-encoded. The delta algorithm processes message payloads as opaque binaries and has no dependency on the structure of the payload.

:::tip

At this point delta compression is supported by all official Centrifugo SDKs. See [SDK feature matrix](../transports/client_sdk.md#sdk-feature-matrix).

:::

Deltas apply only to the `data` property of a Publication. Publications retrieved via history calls are not compressed – deltas are applied only for client protocol publications travelling to real-time connections.

How it may look in practice? Here is a screenshot of WebSocket frames in case of using our JSON protocol format. Note that the connection receives publication push with full payload first, then only deltas are sent which are much smaller in size:

![delta frames](/img/delta_frames.png)

### Subscribe using delta

To successfully negotiate delta compression for a subscriber several conditions should be met:

* subscriber provides `delta: "fossil"` option when creating a client-side Subscription
* server uses `"allowed_delta_types": ["fossil"]` for a channel namespace a client subscribes to
* server uses history for a channel (with Redis engine, history must be kept in Streams – the default, delta compression is not supported with [`history_use_lists`](./engines.md#engineredishistory_use_lists))
* positioning or recovery are used for channel subscription
* subscription does not use a [tags filter](./publication_filtering.md) – client-side or server-side

Example of subscription creation on the client side:

```javascript
const sub = centrifuge.newSubscription('example:updates', {
  delta: 'fossil'
});
```

And the example of Centrifugo configuration:

```json title="config.json"
{
  "channel": {
    "namespaces": [
      {
        "name": "example",
        "allowed_delta_types": [
          "fossil"
        ],
        "force_positioning": true,
        "history_size": 1,
        "history_ttl": "60s"
      }
    ]
  }
}
```

:::tip

If you want to use delta compression without history, positioning and recovery on, i.e. in at most once scenario – then Centrifugo PRO [provides such a possibility](../pro/delta_at_most_once.md) with its option to keep latest publication in channel in the node's memory.

:::

Delta compression is negotiated (the subscribe reply confirms it) when the type is allowed in the namespace and no tags filter is used, but publications come as deltas only when all the conditions above are met – otherwise they carry the full payload. If the SDK does not support delta compression – it can still subscribe to the channel, but will receive publications with the full payload. To let Centrifugo know that delta compression must be used for a particular publication, some configuration is required for the publisher as well. We will describe it shortly.

### Use delta when publishing

If subscriber successfully negotiated delta compression with Centrifugo, it will start receiving deltas for publications marked with delta flag by the publisher. It's possible to mark channel publications to use delta compression upon broadcasting to subscribers in the following ways:

* enable it for all publications in the channel namespace by setting a boolean channel option [delta_publish](./channels.md#delta_publish)
* `delta` flag may be set on a per call basis (in publish or broadcast server APIs). For example, see `delta` field in [publish request](./server_api.md#publishrequest) description.

For example, this means that to automatically use delta calculation for all publications in the namespace the configuration example above evolves to:

```json title="config.json"
{
  "channel": {
    "namespaces": [
      {
        "name": "example",
        "allowed_delta_types": [
          "fossil"
        ],
        "force_positioning": true,
        "history_size": 1,
        "history_ttl": "60s",
        "delta_publish": true
      }
    ]
  }
}
```

Again – subscribers which support delta compression and do not support it can co-exist in one channel.

In Centrifugo PRO, a namespace with `allowed_delta_types` can not use [`batch_flush_latest`](../pro/client_msg_batching.md#batch_flush_latest): skipping publications would leave subscribers applying deltas to data they never received.

:::caution

The `skip_history` option of publish and broadcast can't be used in channels with delta compression: subscribers fail to apply the delta of the publication following a publication not saved to history.

:::

### Example and further reading

* [Delta compression example](https://github.com/centrifugal/examples/tree/master/v6/delta_compression) - just `docker compose up` and then open https://localhost:8080
* [Delta compression in Centrifugo PRO](../pro/bandwidth_optimizations.md#delta-compression-for-at-most-once) – allows using delta compression in at most once scenario.
* Blog post [Experimenting with real-time data compression by simulating a football match events](/blog/2024/05/30/real-time-data-compression-experiments) showcases benefits which could be achieved with delta compression.
