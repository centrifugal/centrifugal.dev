---
description: "Centrifugo server API reference for HTTP and GRPC. Publish messages, manage channels, disconnect users, query presence and history from your backend."
id: server_api
title: Server API walkthrough
---

Server API provides various methods to interact with Centrifugo from your application backend. Specifically, in most cases the server API is the entry point for publications into channels (see [publish](#publish) method). It also allows getting information about the Centrifugo cluster, disconnecting users, extracting channel online presence information, channel history, and so on.

There are two kinds of server API available at the moment:

* HTTP API
* GRPC API

Both are similar in terms of request/response structures as they share the same schema under the hood.

:::tip

Centrifugo PRO extends the server API with [additional methods](../pro/server_api_enhancements.md) and a [Connections API](../pro/connections.md) to query active connections and their attached metadata without enabling channel presence.

:::

## HTTP API

HTTP API is the simplest way to communicate with Centrifugo from your application backend or from terminal.

Centrifugo HTTP API works on `/api` path prefix (by default). The request format is super-simple: HTTP POST request to a specific method API path with `application/json` Content-Type, `X-API-Key` header and with JSON body (specific for each API method).

Instead of many words, here is an example how to call `publish` method to send some data to Centrifugo channel so that all active channel subscribers will receive the data:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "test", "data": {"value": "test_value"}}' \
  http://localhost:8000/api/publish
```

:::tip

You can just use one of the official [server SDKs](./server_sdks.md) - for Go, Python, JavaScript and TypeScript, PHP, Ruby, Rust and .NET - or use Centrifugo [GRPC API](#grpc-api) to avoid manually constructing requests structures.

:::

Request keys are the snake_case field names of each method, such as `idempotency_key`. They are matched without regard to ASCII letter case, so `Channel` works, but a key matching no field is ignored without an error: a camelCase `idempotencyKey` is dropped, and the publication goes out without an idempotency key. In Centrifugo PRO since v6.10.0 request bodies of `/api/<method>` endpoints are otherwise decoded strictly per RFC 8259: a key given twice, invalid UTF-8 or data after the JSON value make the request a bad request. The same applies to proxy responses and to JWT claims in PRO.

Below we look at all aspects of Centrifugo HTTP API in detail, starting with information about authorization.

## HTTP API authorization

### `http_api.key`

String. Default: `""`.

HTTP API is protected by `http_api.key` option set in Centrifugo configuration. I.e. `http_api.key` option must be added to the config, like:

```json title="config.json"
{
  ...
  "http_api": {
    "key": "<YOUR_API_KEY>"  
  }
}
```

This API key must be then set in the request `X-API-Key` header in this way:

```
X-API-Key: <YOUR_API_KEY>
```

It's also possible to pass API key over URL query param. Simply add `?api_key=<YOUR_API_KEY>` query param to the API endpoint. Keep in mind that passing the API key in the `X-API-Key` header is a recommended way as it is considered more secure.

A request without a valid key is answered with HTTP 401 and an empty body. A request with a method other than `POST` is answered with 405.

### `http_api.insecure`

:::danger INSECURE OPTION.

This option is insecure and mostly intended for development. In case of using in production – please make sure you understand the possible security risks.

:::

Boolean. Default: `false`.

To disable API key check on Centrifugo side you can use `http_api.insecure` configuration option (boolean, default `false`). Use it in development only or make sure to protect the API endpoint by proxy or firewall rules in production – to prevent anyone with access to the endpoint to send commands over your unprotected Centrifugo API.

We also recommend protecting the Centrifugo API with a TLS layer.

### `http_api.max_request_body_size`

Integer. Default: `33554432` (32 MB). New in Centrifugo v6.10.4

Maximum size in bytes of a server HTTP API request body, for `/api/<method>` endpoints and the legacy `/api` endpoint. A larger request is answered with HTTP 413. A value of `0` or less means the default. Raise it if you send larger publications or batches over the HTTP API.

## API methods

Server API supports many methods. Let's describe them starting with the most important `publish` operation.

### publish

Publish method allows publishing data into a channel (we call this message `publication` in Centrifugo). Most probably this is a command you'll use most of the time.

Here is an example of publishing message to Centrifugo:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "data": {"text": "hello"}}' \
  http://localhost:8000/api/publish
```  

In case of successful publish you will get a response like this:

```json
{
    "result": {}
}
```

As an additional example, let's take a look at how to publish to Centrifugo with the `requests` library for Python: 

```python
import json
import requests

api_key = "YOUR_API_KEY"
data = json.dumps({
    "channel": "docs", 
    "data": {
        "content": "1"
    }
})
headers = {'Content-type': 'application/json', 'X-API-Key': api_key}
resp = requests.post("https://centrifuge.example.com/api/publish", data=data, headers=headers)
print(resp.json())
```

In case of publication error, response object will contain `error` field. For example, let's publish to an unknown namespace (not defined in Centrifugo configuration):

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "unknown:chat", "data": {"text": "hello"}}' \
  http://localhost:8000/api/publish
```

In response, you will also get 200 OK, but payload will contain `error` field instead of `result`:

```json
{
    "error": {
        "code": 102,
        "message": "unknown channel"
    }
}
```

`error` object contains error code and message - this is also the same for other commands described below.

Since v6.9.7, Centrifugo PRO may send a publication to the broker together with concurrent ones when under load, which makes publishing cheaper. See [grouped publications](../pro/server_api_enhancements.md#grouped-publications).

#### PublishRequest

| Field name        | Field type          | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                  |
|-------------------|---------------------|----------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `channel`         | `string`            | yes      | Name of channel to publish                                                                                                                                                                                                                                                                                                                                                                                                   |
| `data`            | any `JSON`          | yes      | Custom JSON data to publish into a channel                                                                                                                                                                                                                                                                                                                                                                                   |
| `skip_history`    | `bool`              | no       | Skip adding publication to history for this request. Can't be used in channels with [delta compression](./delta_compression.md)                                                                                                                                                                                                                                                                                                                                                                          |
| `tags`            | `map[string]string` | no       | Publication tags - map with arbitrary string keys and values which is attached to publication and will be delivered to clients                                                                                                                                                                                                                                                                                               |
| `b64data`         | `string`            | no       | Custom binary data to publish into a channel encoded to base64 so it's possible to use HTTP API to send binary to clients. Centrifugo will decode it from base64 before publishing. In case of GRPC you can publish binary using `data` field.                                                                                                                                                                               |
| `idempotency_key` | `string`            | no       | Optional idempotency key to drop duplicate publications upon retries. It acts per channel. Centrifugo currently keeps the cache of idempotent publish results during 5 minutes window. Supported by the Memory, Redis and PostgreSQL brokers; the NATS broker ignores it, so a retry publishes again                                                                                                                                                                                            |
| `delta`           | `boolean`           | no       | When set to true tells Centrifugo to construct delta update if possible when broadcasting message to subscribers.                                                                                                                                                                                                                                                                                                            |
| `version`         | `integer`           | no       | When >0 gives Centrifugo a tip about the version of real-time document being sent, Centrifugo will check the version and ignore publications with versions less or equal than already seen. **Checking version only works in channels with history enabled** and mostly useful when publications in channel contain the entire state, so skipping intermediate publications is safe and beneficial. New in Centrifugo v6.2.0 |
| `version_epoch`   | `string`            | no       | When set tells Centrifugo the epoch of version. When it changes – it tells Centrifugo that version has another epoch and even if it is less than previous - Centrifugo will accept the publication.                                                                                                                                                                                                                          |

#### PublishResponse

| Field name | Field type                        | Required | Description         |
|------------|-----------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                 | no       | Error of operation  |
| `result`   | [`PublishResult`](#publishresult) | no       | Result of operation |

Always check whether `error` is set, otherwise consider publish successful and can use `result`.

#### Error

`Error` type represents Centrifugo-level API call error and it has common structure for all server API responses:

| Field name  | Field type | Required | Description   |
|-------------|------------|----------|---------------|
| `code`      | `integer`  | yes      | Error code: 100 (internal error), 102 (unknown channel), 104 (not found), 107 (bad request), 108 (not available), 111 (too many requests), 112 (unrecoverable position) or 113 (conflict) |
| `message`   | `string`   | no       | Error message |
| `temporary` | `bool`     | no       | Since Centrifugo v6.10.0. `true` when the same request may succeed if retried later: the error came from a temporary condition, such as a broker being unavailable or a rate limit, not from the request itself. Omitted when `false`. Currently set for 100 and 111 (111 since v6.10.0) |

A temporary error does not mean nothing was done: a publication may have happened despite the error. Retry a publication with the same `idempotency_key`, so it is not published twice.

Since Centrifugo v6.10.0 an error returned for a request which can never succeed is reported with its meaning, not as the internal error 100. For example, a publication into a channel name the broker can't accept returns 107 bad request, and a call for which no presence manager or map broker is configured returns 108 not available.

#### PublishResult

| Field name | Field type | Required | Description                             |
|------------|------------|----------|-----------------------------------------|
| `offset`   | `integer`  | no       | Offset of publication in history stream |
| `epoch`    | `string`   | no       | Epoch of current stream                 |

### broadcast

`broadcast` is similar to `publish` but allows to efficiently send the **same data** into **many channels**:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channels": ["user:1", "user:2"], "data": {"text": "hello"}}' \
  http://localhost:8000/api/broadcast
```

This command may be very useful when implementing messenger application, like we show in [Grand Tutorial](../tutorial/intro.md).

Since v6.9.7, Centrifugo PRO sends the publications of a broadcast to the broker together, which makes broadcasting to many channels cheaper. See [grouped publications](../pro/server_api_enhancements.md#grouped-publications).

#### BroadcastRequest

| Field name        | Field type          | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                  |
|-------------------|---------------------|----------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `channels`        | `array[string]`     | yes      | List of channels to publish data to                                                                                                                                                                                                                                                                                                                                                                                          |
| `data`            | any `JSON`          | yes      | Custom JSON data to publish into each channel                                                                                                                                                                                                                                                                                                                                                                                |
| `skip_history`    | `bool`              | no       | Skip adding publications to channels' history for this request. Can't be used in channels with [delta compression](./delta_compression.md)                                                                                                                                                                                                                                                                                                                                                               |
| `tags`            | `map[string]string` | no       | Publication tags - map with arbitrary string keys and values which is attached to publication and will be delivered to clients                                                                                                                                                                                                                                                                                               |
| `b64data`         | `string`            | no       | Custom binary data to publish into a channel encoded to base64 so it's possible to use HTTP API to send binary to clients. Centrifugo will decode it from base64 before publishing. In case of GRPC you can publish binary using `data` field.                                                                                                                                                                               |
| `idempotency_key` | `string`            | no       | Optional idempotency key to drop duplicate publications upon retries. It acts per channel. Centrifugo currently keeps the cache of idempotent publish results during 5 minutes window. The NATS broker ignores it, as for publish.                                                                                                                                                                                                                                     |
| `delta`           | `boolean`           | no       | When set to true tells Centrifugo to construct delta update if possible when broadcasting message to subscribers.                                                                                                                                                                                                                                                                                                            |
| `version`         | `integer`           | no       | When >0 gives Centrifugo a tip about the version of real-time document being sent, Centrifugo will check the version and ignore publications with versions less or equal than already seen. **Checking version only works in channels with history enabled** and mostly useful when publications in channel contain the entire state, so skipping intermediate publications is safe and beneficial. New in Centrifugo v6.2.0 |
| `version_epoch`   | `string`            | no       | When set tells Centrifugo the epoch of version. When it changes – it tells Centrifugo that version has another epoch and even if it is less than previous - Centrifugo will accept the publication.                                                                                                                                                                                                                          |

#### BroadcastResponse

| Field name | Field type                            | Required | Description         |
|------------|---------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                     | no       | Error of operation  |
| `result`   | [`BroadcastResult`](#broadcastresult) | no       | Result of operation |

Always check whether `error` is set, otherwise consider publish successful and can use `result`.

#### BroadcastResult

| Field name  | Field type                                   | Required | Description                                                                    |
|-------------|----------------------------------------------|----------|--------------------------------------------------------------------------------|
| `responses` | [`array[PublishResponse]`](#publishresponse) | yes      | Responses for each individual publish (with possible error and publish result) |

### subscribe

`subscribe` allows subscribing active user's sessions to a channel. Note, it's mostly for dynamic [server-side subscriptions](./server_subs.md).

:::tip

This is not a real-time streaming subscription request – it's just a command to subscribe a specific online session to some channel.

:::

#### Subscribe request

| Field name      | Field type                          | Required | Description                                                                                                                   |
|-----------------|-------------------------------------|----------|-------------------------------------------------------------------------------------------------------------------------------|
| `user`          | `string`                            | yes      | User ID to subscribe. Empty `user` targets anonymous connections (or every connection when `all_users` is set in Centrifugo PRO)                                                 |
| `channel`       | `string`                            | yes      | Name of channel to subscribe user to                                                                                          |
| `info`          | any `JSON`                          | no       | Attach custom data to subscription (will be used in presence and join/leave messages)                                         |
| `b64info`       | `string`                            | no       | info in base64 for binary mode (will be decoded by Centrifugo)                                                                |
| `client`        | `string`                            | no       | Specific client ID to subscribe (user still required to be set, will ignore other user connections with different client IDs) |
| `session`       | `string`                            | no       | Specific client session to subscribe (user still required to be set)                                                          |
| `data`          | any `JSON`                          | no       | Custom subscription data (will be sent to client in Subscribe push)                                                           |
| `b64data`       | `string`                            | no       | Same as data but in base64 format (will be decoded by Centrifugo)                                                             |
| `recover_since` | [`StreamPosition`](#streamposition) | no       | Stream position to recover from                                                                                               |
| `expire_at`     | `int`                               | no       | Unix time (in seconds) in the future when the subscription will expire                                                        |
| `override`      | [`Override`](#override-object)      | no       | Allows dynamically override some channel options defined in Centrifugo configuration (see below available fields)             |
| `label_filter`  | `FilterNode`                        | no       | (**Centrifugo PRO**) Only act on connections whose [client labels](../pro/client_authentication.md#client-labels) match this filter. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |
| `all_users`     | `bool`                              | no       | (**Centrifugo PRO**) When `user` is empty, target every connection on every node instead of anonymous connections only. No effect when `user` is set. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |

#### Override object

| Field                   | Type                      | Required | Description                    |
|-------------------------|---------------------------|----------|--------------------------------|
| `presence`              | [`BoolValue`](#boolvalue) | no       | Override presence              |
| `join_leave`            | [`BoolValue`](#boolvalue) | no       | Override join_leave            |
| `force_push_join_leave` | [`BoolValue`](#boolvalue) | no       | Override force_push_join_leave |
| `force_positioning`     | [`BoolValue`](#boolvalue) | no       | Override force_positioning     |
| `force_recovery`        | [`BoolValue`](#boolvalue) | no       | Override force_recovery        |

#### BoolValue

BoolValue is an object like this:

```json
{
  "value": true/false
}
```

#### SubscribeResponse

| Field name | Field type                            | Required | Description         |
|------------|---------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                     | no       | Error of operation  |
| `result`   | [`SubscribeResult`](#subscriberesult) | no       | Result of operation |

Always check whether `error` is set, otherwise consider publish successful and can use `result`.

#### SubscribeResult

Empty object at the moment.

### unsubscribe

`unsubscribe` allows unsubscribing user from a channel.

#### UnsubscribeRequest

| Field name | Field type | Required | Description                                                            |
|------------|------------|----------|------------------------------------------------------------------------|
| `user`     | `string`   | yes      | User ID to unsubscribe. Empty `user` targets anonymous connections (or every connection when `all_users` is set in Centrifugo PRO) |
| `channel`  | `string`   | yes      | Name of channel to unsubscribe user to                                 |
| `client`   | `string`   | no       | Specific client ID to unsubscribe (user still required to be set)      |
| `session`  | `string`   | no       | Specific client session to disconnect (user still required to be set). |
| `label_filter` | `FilterNode` | no   | (**Centrifugo PRO**) Only act on connections whose [client labels](../pro/client_authentication.md#client-labels) match this filter. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |
| `all_users` | `bool`    | no       | (**Centrifugo PRO**) When `user` is empty, target every connection on every node instead of anonymous connections only. No effect when `user` is set. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |

#### UnsubscribeResponse

| Field name | Field type                                | Required | Description         |
|------------|-------------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                         | no       | Error of operation  |
| `result`   | [`UnsubscribeResult`](#unsubscriberesult) | no       | Result of operation |

#### UnsubscribeResult

Empty object at the moment.

### disconnect

`disconnect` allows disconnecting a user by ID.

#### DisconnectRequest

| Field name   | Field type                         | Required | Description                                                            |
|--------------|------------------------------------|----------|------------------------------------------------------------------------|
| `user`       | `string`                           | yes      | User ID to disconnect. Empty `user` targets anonymous connections (or every connection when `all_users` is set in Centrifugo PRO) |
| `client`     | `string`                           | no       | Specific client ID to disconnect (user still required to be set)       |
| `session`    | `string`                           | no       | Specific client session to disconnect (user still required to be set). |
| `whitelist`  | `array[string]`                    | no       | Array of client IDs to keep                                            |
| `disconnect` | [`Disconnect`](#disconnect-object) | no       | Provide custom disconnect object, see below                            |
| `label_filter` | `FilterNode`                     | no       | (**Centrifugo PRO**) Only act on connections whose [client labels](../pro/client_authentication.md#client-labels) match this filter. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |
| `all_users`  | `bool`                             | no       | (**Centrifugo PRO**) When `user` is empty, target every connection on every node instead of anonymous connections only. No effect when `user` is set. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |

#### Disconnect object

| Field name | Field type | Required | Description       |
|------------|------------|----------|-------------------|
| `code`     | `int`      | yes      | Disconnect code   |
| `reason`   | `string`   | yes      | Disconnect reason |

#### DisconnectResponse

| Field name | Field type                              | Required | Description         |
|------------|-----------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                       | no       | Error of operation  |
| `result`   | [`DisconnectResult`](#disconnectresult) | no       | Result of operation |

#### DisconnectResult

Empty object at the moment.

### refresh

`refresh` allows refreshing user connection (mostly useful when unidirectional transports are used).

:::caution

A `refresh` without `expire_at` (and without `expired`) makes the matched connections non-expiring: their previous expiration time is cleared.

:::

#### RefreshRequest

| Field name  | Field type | Required | Description                                                          |
|-------------|------------|----------|----------------------------------------------------------------------|
| `user`      | `string`   | yes      | User ID to refresh. Empty `user` targets anonymous connections (or every connection when `all_users` is set in Centrifugo PRO) |
| `client`    | `string`   | no       | Client ID to refresh  (user still required to be set)                |
| `session`   | `string`   | no       | Specific client session to refresh (user still required to be set).  |
| `expired`   | `bool`     | no       | Mark connection as expired and close with Disconnect Expired reason  |
| `expire_at` | `int`      | no       | Unix time (in seconds) in the future when the connection will expire. If not set, the connection becomes non-expiring. If in the past, the connection is disconnected as expired |
| `info`      | any `JSON` | no       | Attach/replace connection info on refresh. Only applied together with `expire_at` in the future |
| `label_filter` | `FilterNode` | no    | (**Centrifugo PRO**) Only act on connections whose [client labels](../pro/client_authentication.md#client-labels) match this filter. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |
| `all_users` | `bool`     | no       | (**Centrifugo PRO**) When `user` is empty, target every connection on every node instead of anonymous connections only. No effect when `user` is set. See [targeted ops by client labels](../pro/server_api_enhancements.md#targeted-ops-by-client-labels) |

#### RefreshResponse

| Field name | Field type                            | Required | Description         |
|------------|---------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                     | no       | Error of operation  |
| `result`   | [`RefreshResult`](#refreshresult)     | no       | Result of operation |

#### RefreshResult

Empty object at the moment.

### presence

`presence` allows getting channel online presence information (all clients currently subscribed on this channel).

:::tip

Presence in channels is not enabled by default. See how to enable it over [channel options](./channels.md#channel-options). Also check out [dedicated chapter about it](./presence.md).

:::

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat"}' \
  http://localhost:8000/api/presence
```

Example response:

```json
{
    "result": {
        "presence": {
            "c54313b2-0442-499a-a70c-051f8588020f": {
                "client": "c54313b2-0442-499a-a70c-051f8588020f",
                "user": "42"
            },
            "adad13b1-0442-499a-a70c-051f858802da": {
                "client": "adad13b1-0442-499a-a70c-051f858802da",
                "user": "42"
            }
        }
    }
}
```

For large channels, presence can be read in pages: set `limit`, then pass the `next_cursor` of each response as `cursor` of the next request, until `next_cursor` is empty. Pages come in `items` (the `presence` map stays empty), a list of [`PresenceItem`](#presenceitem). The cursor is opaque: pass it exactly as received, never build or change it, as its format may change between versions:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "limit": 1000}' \
  http://localhost:8000/api/presence
```

```json
{
    "result": {
        "presence": {},
        "items": [
            {"info": {"client": "c54313b2-0442-499a-a70c-051f8588020f", "user": "42"}},
            {"info": {"client": "adad13b1-0442-499a-a70c-051f858802da", "user": "42"}}
        ],
        "next_cursor": "..."
    }
}
```

Paging works like Redis `SCAN`: a client subscribed during the whole paging is returned at least once, but may be returned on more than one page (deduplicate by client ID). Clients subscribing or unsubscribing while you page may or may not be returned. `limit` is approximate: a page may have more or fewer clients, and small channels come in one page.

With Redis there is one exception: if a failover, a restart or resharding of Redis happens while you read the pages, some clients may be missing, without an error. Ordered pages, described below, continue correctly in this case. Clients whose presence Redis lost are missing from any presence read until their next presence update.

In channels with [presence_ordered](./channels.md#presence_ordered), presence can be read ordered by join time: set `ordered` to get the oldest clients first, and add `reverse` to get the newest first. Ordered results come in `items` too, in order, each with the join time:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "ordered": true, "reverse": true, "limit": 2}' \
  http://localhost:8000/api/presence
```

```json
{
    "result": {
        "presence": {},
        "items": [
            {
                "info": {"client": "adad13b1-0442-499a-a70c-051f858802da", "user": "42"},
                "joined_at": 1796451100512
            },
            {
                "info": {"client": "c54313b2-0442-499a-a70c-051f8588020f", "user": "42"},
                "joined_at": 1796451093001
            }
        ],
        "next_cursor": "..."
    }
}
```

Ordered pages are exact: each has `limit` clients, except the last one (or, rarely, a page which skipped many expired entries: keep paging while `next_cursor` is set). No client is returned twice, and paging is stable while clients come and go: a client subscribed during the whole paging is returned exactly once, a client which unsubscribed is not returned after that, and new clients come at the end of an oldest-first paging. The cursor is opaque, as for unordered pages, and only continues an ordered paging in the same direction.

`joined_at` is the time (Unix milliseconds) the client's presence entry was created, kept while it lives: a client which unsubscribes and subscribes again, or whose presence expired (its connection was lost), gets a new one. Clients which joined in the same millisecond are ordered by client ID.

An ordered request for a channel without `presence_ordered` is a bad request, and so is a `next_cursor` of an unordered paging passed to an ordered request, or the reverse. Pass a cursor only to the kind of request, and the direction, which returned it: other misuse is not always detected and gives unspecified results.

#### PresenceRequest

| Field name | Field type | Required | Description                           |
|------------|------------|----------|---------------------------------------|
| `channel`  | `string`   | yes      | Name of channel to call presence from |
| `limit`    | `int`      | no       | Approximate number of clients per page, returned in `items`. `0` (default) returns all clients at once in `presence`, without paging |
| `cursor`   | `string`   | no       | `next_cursor` of the previous page, passed as is (opaque); empty for the first page. Ignored without `limit` |
| `ordered`  | `bool`     | no       | Return clients ordered by join time, oldest first, in `items`. Only for channels with [presence_ordered](./channels.md#presence_ordered). With `limit`, pages are exact |
| `reverse`  | `bool`     | no       | With `ordered`: newest first |

#### PresenceResponse

| Field name | Field type                          | Required | Description         |
|------------|-------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                   | no       | Error of operation  |
| `result`   | [`PresenceResult`](#presenceresult) | no       | Result of operation |

#### PresenceResult

| Field name | Field type              | Required | Description                             |
|------------|-------------------------|----------|-----------------------------------------|
| `presence` | `map[string]ClientInfo` | yes      | Map where key is client ID and value is [`ClientInfo`](#clientinfo). Empty with `limit` or `ordered` |
| `next_cursor` | `string` | no | Opaque cursor of the next page. Empty on the last page, and when `limit` is not set |
| `items` | [`[]PresenceItem`](#presenceitem) | yes | Clients of a request with `limit` or `ordered`: a page, in join time order with `ordered`. Empty (`[]`) without both, and on an empty page |

#### PresenceItem

| Field name  | Field type                  | Required | Description |
|-------------|-----------------------------|----------|-------------|
| `info`      | [`ClientInfo`](#clientinfo) | yes      | Client information |
| `joined_at` | `int64`                     | no       | Join time, Unix milliseconds. Set with `ordered` |

#### ClientInfo

| Field name  | Field type | Required | Description              |
|-------------|------------|----------|--------------------------|
| `client`    | `string`   | yes      | Client ID                |
| `user`      | `string`   | yes      | User ID                  |
| `conn_info` | `JSON`     | no       | Optional connection info |
| `chan_info` | `JSON`     | no       | Optional channel info    |

### presence_stats

`presence_stats` allows getting short channel presence information - number of clients and number of unique users (based on user ID).

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat"}' \
  http://localhost:8000/api/presence_stats
```

Example response:

```json
{
    "result": {
        "num_clients": 0,
        "num_users": 0
    }
}
```

#### PresenceStatsRequest

| Field name | Field type | Required | Description                           |
|------------|------------|----------|---------------------------------------|
| `channel`  | `string`   | yes      | Name of channel to call presence from |

#### PresenceStatsResponse

| Field name | Field type                                    | Required | Description         |
|------------|-----------------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                             | no       | Error of operation  |
| `result`   | [`PresenceStatsResult`](#presencestatsresult) | no       | Result of operation |

#### PresenceStatsResult

| Field name    | Field type | Required | Description                             |
|---------------|------------|----------|-----------------------------------------|
| `num_clients` | `integer`  | yes      | Total number of clients in channel      |
| `num_users`   | `integer`  | yes      | Total number of unique users in channel |

### history

`history` allows getting channel history information (list of last messages published into the channel). By default if no `limit` parameter set in request `history` call will only return current stream position information - i.e. `offset` and `epoch` fields. To get publications you must explicitly provide `limit` parameter. See also history API description in [special doc chapter](./history_and_recovery.md#history-iteration-api).

:::tip

History in channels is not enabled by default. See how to enable it over [channel options](./channels.md#channel-options).

:::


```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"channel": "chat", "limit": 2}' \
  http://localhost:8000/api/history
```

Example response:

```json
{
    "result": {
        "epoch": "qFhv",
        "offset": 4,
        "publications": [
            {
                "data": {
                    "text": "hello"
                },
                "offset": 2
            },
            {
                "data": {
                    "text": "hello"
                },
                "offset": 3
            }
        ]
    }
}
```

#### HistoryRequest

| Field name | Field type       | Required | Description                                                                                                                                                  |
|------------|------------------|----------|--------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `channel`  | `string`         | yes      | Name of channel to call history from                                                                                                                         |
| `limit`    | `int`            | no       | Limit number of returned publications, if not set in request then only current stream position information will present in result (without any publications) |
| `since`    | `StreamPosition` | no       | To return publications after this position                                                                                                                   |
| `reverse`  | `bool`           | no       | Iterate in reversed order (from latest to earliest)                                                                                                          |

#### StreamPosition

| Field name | Field type | Required | Description        |
|------------|------------|----------|--------------------|
| `offset`   | `integer`  | yes      | Offset in a stream |
| `epoch`    | `string`   | yes      | Stream epoch       |

#### HistoryResponse

| Field name | Field type                        | Required | Description         |
|------------|-----------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                 | no       | Error of operation  |
| `result`   | [`HistoryResult`](#historyresult) | no       | Result of operation |

#### HistoryResult

| Field name     | Field type           | Required | Description                     |
|----------------|----------------------|----------|---------------------------------|
| `publications` | `array[Publication]` | no       | List of publications in channel |
| `offset`       | `integer`            | no       | Top offset in history stream    |
| `epoch`        | `string`             | no       | Epoch of current stream         |

### history_remove

`history_remove` allows removing publications in channel history. Current top stream position meta data kept untouched to avoid client disconnects due to insufficient state.

#### HistoryRemoveRequest

| Field name | Field type | Required | Description                       |
|------------|------------|----------|-----------------------------------|
| `channel`  | `string`   | yes      | Name of channel to remove history |

### HistoryRemoveResponse

| Field name | Field type                                    | Required | Description         |
|------------|-----------------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                             | no       | Error of operation  |
| `result`   | [`HistoryRemoveResult`](#historyremoveresult) | no       | Result of operation |

#### HistoryRemoveResult

Empty object at the moment.

### channels

`channels` returns active channels (with one or more active subscribers in them).

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{}' \
  http://localhost:8000/api/channels
```

#### ChannelsRequest

| Field name | Field type | Required | Description                                                                                                 |
|------------|------------|----------|-------------------------------------------------------------------------------------------------------------|
| `pattern`  | `string`   | no       | Pattern to filter channels, we are using [gobwas/glob](https://github.com/gobwas/glob) library for matching |

#### ChannelsResponse

| Field name | Field type                          | Required | Description         |
|------------|-------------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                   | no       | Error of operation  |
| `result`   | [`ChannelsResult`](#channelsresult) | no       | Result of operation |

#### ChannelsResult

| Field name | Field type               | Required | Description                                                   |
|------------|--------------------------|----------|---------------------------------------------------------------|
| `channels` | `map[string]ChannelInfo` | yes      | Map where key is channel and value is ChannelInfo (see below) |

#### ChannelInfo

| Field name    | Field type | Required | Description                                                   |
|---------------|------------|----------|---------------------------------------------------------------|
| `num_clients` | `integer`  | yes      | Total number of connections currently subscribed to a channel |

:::caution

Keep in mind that since the `channels` method by default returns all active channels it can be really heavy for massive deployments. Centrifugo does not provide a way to paginate over channels list. At the moment we mostly suppose that `channels` API call will be used in the development process or for administrative/debug purposes, and in not very massive Centrifugo setups (with no more than 10k active channels). For large deployments, channel insights can instead be obtained via the [analytics approach](../pro/analytics.md) in Centrifugo PRO.

:::

### info

`info` method allows getting information about running Centrifugo nodes.

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{}' \
  http://localhost:8000/api/info
```

Example response:

```json
{
    "result": {
        "nodes": [
            {
                "name": "Alexanders-MacBook-Pro.local_8000",
                "num_channels": 0,
                "num_clients": 0,
                "num_users": 0,
                "uid": "f844a2ed-5edf-4815-b83c-271974003db9",
                "uptime": 0,
                "version": ""
            }
        ]
    }
}
```

#### InfoRequest

Empty object at the moment.

#### InfoResponse

| Field name | Field type                        | Required | Description         |
|------------|-----------------------------------|----------|---------------------|
| `error`    | [`Error`](#error)                 | no       | Error of operation  |
| `result`   | [`InfoResult`](#inforesult)       | no       | Result of operation |

#### InfoResult

| Field name | Field type    | Required | Description                              |
|------------|---------------|----------|------------------------------------------|
| `nodes`    | [`array[Node]`](#node) | yes      | Information about all nodes in a cluster |

#### Node

| Field name     | Field type              | Required | Description                                                                                  |
|----------------|-------------------------|----------|----------------------------------------------------------------------------------------------|
| `uid`          | `string`                | yes      | Unique ID of the node                                                                        |
| `name`         | `string`                | yes      | Node name                                                                                    |
| `version`      | `string`                | yes      | Centrifugo version of the node                                                               |
| `num_clients`  | `integer`               | yes      | Number of clients connected to the node                                                      |
| `num_users`    | `integer`               | yes      | Number of unique users connected to the node                                                 |
| `num_subs`     | `integer`               | yes      | Number of subscriptions on the node                                                          |
| `num_channels` | `integer`               | yes      | Number of active channels on the node                                                        |
| `uptime`       | `integer`               | no       | Node uptime in seconds (omitted when 0)                                                                      |
| `metrics`      | [`Metrics`](#metrics)   | no       | Node metrics aggregated over the `node.info_metrics_aggregate_interval` (60s by default)     |
| `process`      | [`Process`](#process)   | no       | (**Centrifugo PRO**) CPU and memory usage of the node process                                |

#### Metrics

| Field name | Field type           | Required | Description                                                  |
|------------|----------------------|----------|--------------------------------------------------------------|
| `interval` | `float`              | yes      | Aggregation interval in seconds                              |
| `items`    | `map[string]float`   | yes      | Map where key is a metric name and value is the metric value |

#### Process

Centrifugo PRO only.

| Field name | Field type | Required | Description                                  |
|------------|------------|----------|----------------------------------------------|
| `cpu`      | `float`    | yes      | CPU usage of the process in percent          |
| `rss`      | `integer`  | yes      | Resident set size of the process in bytes    |

### batch

Batch allows sending many commands in one request. Commands processed sequentially by Centrifugo, users should check individual error in each returned reply. Useful to avoid RTT latency penalty for each command sent, this is an analogue of pipelining.

Sequential processing describes the order in which commands are processed, not a delivery guarantee. Publications to one channel keep their order, but subscribers of different channels may receive publications in a different order than they appear in the batch.

Since v6.9.7, Centrifugo PRO sends the publish commands of a batch to the broker together, see [grouped publications](../pro/server_api_enhancements.md#grouped-publications).

Example with two publications in one request:

```bash
curl --header "X-API-Key: <API_KEY>" \
  --request POST \
  --data '{"commands": [{"publish": {"channel": "test1", "data": {}}}, {"publish": {"channel": "x:test2", "data": {}}}]}' \
  http://localhost:8000/api/batch
```

Example response:

```json
{
    "replies":[
        {"publish":{}},
        {"error":{"code":102,"message":"unknown channel"}}
    ]
}
```
It's also possible to pass `"parallel": true` on `batch` data top level to make batch commands processing parallel on Centrifugo side. This may provide reduced latency (especially in case of using Redis engine).

#### BatchRequest

| Field name           | Field type       | Required | Description                                                                                                                  |
|----------------------|------------------|----------|------------------------------------------------------------------------------------------------------------------------------|
| `commands`           | `array[Command]` | yes      | Commands to execute. Each command is an object with one method name key (like `publish`) and the method request as value     |
| `parallel`           | `bool`           | no       | Process commands concurrently instead of one after another. No ordering guarantee between commands in this case              |

#### BatchResponse

| Field name | Field type     | Required | Description                                                       |
|------------|----------------|----------|-------------------------------------------------------------------|
| `replies`  | `array[Reply]` | yes      | Replies to the commands, in the same order as in `commands`       |

## HTTP API libraries

Sending an API request to Centrifugo is a simple task to do in any programming language - this is just a POST request with JSON payload in body and the `X-API-Key` header.

But the official [server SDKs](./server_sdks.md) do more than build the requests: they retry without publishing twice, report which channels of a broadcast failed, bound every call by a timeout, sign tokens and answer the proxy. There is one for each of these languages:

* [gocent](https://github.com/centrifugal/gocent) for Go
* [pycent](https://github.com/centrifugal/pycent) for Python
* [jscent](https://github.com/centrifugal/jscent) for JavaScript and TypeScript
* [phpcent](https://github.com/centrifugal/phpcent) for PHP
* [rubycent](https://github.com/centrifugal/rubycent) for Ruby
* [rustcent](https://github.com/centrifugal/rustcent) for Rust
* [csharpcent](https://github.com/centrifugal/csharpcent) for .NET

These call Centrifugo from your backend. To receive publications in real time, use a [client real-time SDK](../transports/client_sdk.md) instead.

See the [server SDKs](./server_sdks.md) page for installing them, what they share, and the libraries the community made.

:::tip

Also, keep in mind that Centrifugo [has GRPC API](#grpc-api) so you can automatically generate client API code for your language.

:::

## GRPC API

Centrifugo also supports [GRPC](https://grpc.io/) API. With GRPC it's possible to communicate with Centrifugo using a more compact binary representation of commands and use the power of HTTP/2 which is the transport behind GRPC.

GRPC API is also useful if you want to publish binary data to Centrifugo channels.

:::tip

GRPC API allows calling all commands described in [HTTP API doc](#http-api), actually both GRPC and HTTP API in Centrifugo based on the same Protobuf schema definition. So refer to the HTTP API description doc for the parameter and the result field description.

:::

You can enable GRPC API in Centrifugo using `grpc_api.enabled` option:

```json title="config.json"
{
    ...
    "grpc_api": {
        "enabled": true
    }
}
```

By default, GRPC will be served on port `10000` but you can change it using the `grpc_api.port` option.

:::caution GRPC API has no authentication by default

Unlike the HTTP API – which requires an [`http_api.key`](#http_apikey) by default – the GRPC API server runs **without any authentication by default**. As soon as `grpc_api.enabled` is set, anyone who can reach the GRPC port may call all API methods. Make sure to protect it in production using one of the following approaches:

* **API key** – set [`grpc_api.key`](#grpc_apikey) so clients must provide per-RPC credentials in metadata. This is similar to the default `X-API-Key` mechanism of the HTTP API. See [GRPC API key authorization](#grpc-api-key-authorization) below.
* **Mutual TLS (mTLS)** – configure [`grpc_api.tls`](#grpc_apitls) with client certificate verification so only clients presenting a trusted certificate can connect. See the [TLS config object](./configuration.md#tls-config-object) for available options.
* **JWKS-based authentication (Centrifugo PRO)** – validate JWT tokens issued by your identity provider against a JWKS endpoint using the `grpc_api.jwks` option. See [server API JWKS authentication](../pro/server_api_enhancements.md#jwks-authentication).

At the very least, make sure the GRPC API port is not exposed to the public network and is protected by firewall or network rules.

:::

Now, as soon as Centrifugo started – you can send GRPC commands to it. To do this get our API Protocol Buffer definitions [from this file](https://github.com/centrifugal/centrifugo/blob/master/internal/apiproto/api.proto).

Then see [GRPC docs specific to your language](https://grpc.io/docs/) to find out how to generate client code from definitions and use generated code to communicate with Centrifugo.

### GRPC API options

`grpc_api` is a configuration section for gRPC server API. It's disabled by default.

#### `grpc_api.enabled`

Type: `bool`

Env: `CENTRIFUGO_GRPC_API_ENABLED`

Enables GRPC API server.

#### `grpc_api.error_mode`

Type: `string`

Env: `CENTRIFUGO_GRPC_API_ERROR_MODE`

Allows setting `transport` as an error mode. See [Transport error mode](#transport-error-mode) for the details.

#### `grpc_api.address`

Type: `string`

Env: `CENTRIFUGO_GRPC_API_ADDRESS`

Custom address to run GRPC API server on.

#### `grpc_api.port`

Type: `int`. Default: `10000`

Env: `CENTRIFUGO_GRPC_API_PORT`

Port on which GRPC API server runs.

#### `grpc_api.key`

Type: `string`

Env: `CENTRIFUGO_GRPC_API_KEY`

Allows to enable per RPC auth. If key is set to a non-empty string then clients should provide per RPC credentials: set `authorization` key to metadata with a value `apikey <KEY>`.

#### `grpc_api.tls`

Type: [TLSConfig](./configuration.md#tls-config-object) object.

TLS config for GRPC server.

#### `grpc_api.reflection`

Type: `bool`

Env: `CENTRIFUGO_GRPC_API_REFLECTION`

Enables GRPC reflection API for introspection.

#### `grpc_api.max_receive_message_size`

Type: `int`

Env: `CENTRIFUGO_GRPC_API_MAX_RECEIVE_MESSAGE_SIZE`

If set to a value > 0 allows tuning the max size of message GRPC server can receive. By default, GRPC library's default is used which is 4194304 bytes (4MB).

### GRPC example for Python

For example, for Python you need to run something like this according to the GRPC docs:

```
pip install grpcio-tools
python -m grpc_tools.protoc -I ./ --python_out=. --grpc_python_out=. api.proto
```

As soon as you run the command you will have 2 generated files: `api_pb2.py` and `api_pb2_grpc.py`. Now all you need is to write a simple program that uses generated code and sends GRPC requests to Centrifugo:

```python
import grpc
import api_pb2_grpc as api_grpc
import api_pb2 as api_pb

channel = grpc.insecure_channel('localhost:10000')
stub = api_grpc.CentrifugoApiStub(channel)

try:
    resp = stub.Info(api_pb.InfoRequest())
except grpc.RpcError as err:
    # GRPC level error.
    print(err.code(), err.details())
else:
    if resp.error.code:
        # Centrifugo server level error.
        print(resp.error.code, resp.error.message)
    else:
        print(resp.result)
```

Note that you need to explicitly handle Centrifugo API level error which is not transformed automatically into GRPC protocol-level error.

### GRPC example for Go

Here is a simple example of how to run Centrifugo with the GRPC Go client.

You need `protoc`, `protoc-gen-go` and `protoc-gen-go-grpc` installed.

First start Centrifugo itself with GRPC API enabled:

```bash
CENTRIFUGO_GRPC_API=1 centrifugo --config config.json
```

In another terminal tab:

```bash
mkdir centrifugo_grpc_example
cd centrifugo_grpc_example/
touch main.go
go mod init centrifugo_example
mkdir apiproto
cd apiproto
wget https://raw.githubusercontent.com/centrifugal/centrifugo/master/internal/apiproto/api.proto -O api.proto
```

Run `protoc` to generate code:

```
protoc -I ./ api.proto --go_out=. --go-grpc_out=.
```

Put the following code to `main.go` file (created on the last step above):

```go
package main

import (
    "context"
    "log"
    "time"

    "centrifugo_example/apiproto"

    "google.golang.org/grpc"
)

func main() {
    conn, err := grpc.Dial("localhost:10000", grpc.WithInsecure())
    if err != nil {
        log.Fatalln(err)
    }
    defer conn.Close()
    client := apiproto.NewCentrifugoApiClient(conn)
    for {
        resp, err := client.Publish(context.Background(), &apiproto.PublishRequest{
            Channel: "chat:index",
            Data:    []byte(`{"input": "hello from GRPC"}`),
        })
        if err != nil {
            log.Printf("Transport level error: %v", err)
        } else {
            if resp.GetError() != nil {
                respError := resp.GetError()
                log.Printf("Error %d (%s)", respError.Code, respError.Message)
            } else {
                log.Println("Successfully published")
            }
        }
        time.Sleep(time.Second)
    }
}
```

Then run:

```bash
go run main.go
```

The program starts and periodically publishes the same payload into `chat:index` channel.

### Integration with Buf schema registry

We publish [Centrifugo GRPC API Protobuf definitions](https://buf.build/centrifugo/apiproto/docs/main:centrifugal.centrifugo.api) to [Buf Schema Registry](https://buf.build/product/bsr). This means that to use Centrifugo GRPC APIs it's possible to depend on pre-generated Protobuf definitions for your programming language instead of manually generating them from the schema file (see [SDKs supported by Buf registry here](https://buf.build/centrifugo/apiproto/sdks)).

The `main` label follows the latest stable Centrifugo release. Starting from Centrifugo v6.10.0, every release is also published under its version label, for example `buf.build/centrifugo/apiproto:v6.10.0`, so you can pin the definitions to the Centrifugo version you run.

:::caution

Note, Centrifugo is not compatible with Buf Connect HTTP protocol – i.e. you can use Buf tools to communicate with Centrifugo GRPC API only.

:::

### GRPC API key authorization

You can also set `grpc_api.key` option (string) in Centrifugo configuration to protect GRPC API with key. In this case, you should set per RPC metadata with key `authorization` and value `apikey <KEY>`. For example in Go language:

```go
package main

import (
    "context"
    "log"
    "time"

    "centrifugo_example/apiproto"
    
    "google.golang.org/grpc"
)

type keyAuth struct {
    key string
}

func (t keyAuth) GetRequestMetadata(ctx context.Context, uri ...string) (map[string]string, error) {
    return map[string]string{
        "authorization": "apikey " + t.key,
    }, nil
}

func (t keyAuth) RequireTransportSecurity() bool {
    return false
}

func main() {
    conn, err := grpc.Dial("localhost:10000", grpc.WithInsecure(), grpc.WithPerRPCCredentials(keyAuth{"xxx"}))
    if err != nil {
        log.Fatalln(err)
    }
    defer conn.Close()
    client := apiproto.NewCentrifugoClient(conn)
    for {
        resp, err := client.Publish(context.Background(), &PublishRequest{
            Channel: "chat:index",
            Data:    []byte(`{"input": "hello from GRPC"}`),
        })
        if err != nil {
            log.Printf("Transport level error: %v", err)
        } else {
            if resp.GetError() != nil {
                respError := resp.GetError()
                log.Printf("Error %d (%s)", respError.Code, respError.Message)
            } else {
                log.Println("Successfully published")
            }
        }
        time.Sleep(time.Second)
    }
}
```

For other languages refer to GRPC docs.

## Transport error mode

By default, Centrifugo server API does not return its errors as transport-level errors — for example, it returns 200 OK for HTTP API and never returns GRPC transport-level errors. Centrifugo returns its custom errors from API calls inside the optional `error` field of the response, as we showed above in this doc. A request which never reaches its API method is the exception, in either mode: one whose body is not valid JSON of the method's request is answered with HTTP 400 and a plain text body, one without a valid API key with 401, and a path which is no API method with 404. This means that an API call to Centrifugo API may return 200 OK, but in the `error` field you may find a Centrifugo-specific `100: internal error`.

Since Centrifugo v5.1.0, Centrifugo has an option to use transport-native error codes instead of the Centrifugo `error` field in the response. The main motivation is to make API calls friendly to integrate with the network ecosystem — for automatic retries, better logging, etc. In many situations this may also be more obvious for humans.

Let's show an example. Without any special options, an HTTP request to Centrifugo server API that contains an error in the response looks like this: 

```bash
❯ echo '{}' | http POST "http://localhost:8000/api/publish"
HTTP/1.1 200 OK
Content-Length: 46
Content-Type: application/json
Date: Sat, 19 Aug 2023 07:23:40 GMT

{
    "error": {
        "code": 107,
        "message": "bad request"
    }
}
```

Note - it returns 200 OK even though response contains `error` field. With `transport` error mode request-response may be transformed into the following: 

```bash
❯ echo '{}' | http POST "http://localhost:8000/api/publish" "X-Centrifugo-Error-Mode: transport"
HTTP/1.1 400 Bad Request
Content-Length: 36
Content-Type: application/json
Date: Sat, 19 Aug 2023 07:23:59 GMT

{
    "code": 107,
    "message": "bad request"
}
```

Transport error mode may be turned on globally:

* using `"http_api.error_mode"` option with `"transport"` value for HTTP server API
* using `"grpc_api.error_mode"` option with `"transport"` value for GRPC server API

Example:

```json title="config.json"
{
    "http_api": {
        "error_mode": "transport"
    }
}
```

Also, this mode may be used on per-request basis:

* by setting custom header `X-Centrifugo-Error-Mode: transport` for HTTP (as we just showed in the example)
* adding custom metadata key `x-centrifugo-error-mode: transport` for GRPC 

:::caution

Note, that `transport` error mode does not help a lot with `Batch` and `Broadcast` APIs which are quite special because these calls contain many independent operations. For these calls you still need to look at individual `error` objects in response.

:::

To achieve the goal we have an internal matching of Centrifugo API error codes to HTTP and GRPC error codes.

### Centrifugo error code to HTTP code

```go
func MapErrorToHTTPCode(err *Error) int {
	switch err.Code {
	case ErrorInternal.Code: // 100 -> HTTP 500
		return http.StatusInternalServerError
	case ErrorUnknownChannel.Code, ErrorNotFound.Code: // 102, 104 -> HTTP 404
		return http.StatusNotFound
	case ErrorBadRequest.Code, ErrorNotAvailable.Code: // 107, 108 -> HTTP 400
		return http.StatusBadRequest
	case ErrorTooManyRequests.Code: // 111 -> HTTP 429 (since v6.10.0)
		return http.StatusTooManyRequests
	case ErrorUnrecoverablePosition.Code: // 112 -> HTTP 416
		return http.StatusRequestedRangeNotSatisfiable
	case ErrorConflict.Code: // 113 -> HTTP 409
		return http.StatusConflict
	default:
		// Default to Internal Error for unmapped errors.
		// In general should be avoided - all new API errors must be explicitly described here.
		return http.StatusInternalServerError // HTTP 500
	}
}
```

### Centrifugo error code to GRPC code

```go
func MapErrorToGRPCCode(err *Error) codes.Code {
	switch err.Code {
	case ErrorInternal.Code: // 100
		return codes.Internal
	case ErrorUnknownChannel.Code, ErrorNotFound.Code: // 102, 104
		return codes.NotFound
	case ErrorBadRequest.Code, ErrorNotAvailable.Code: // 107, 108
		return codes.InvalidArgument
	case ErrorTooManyRequests.Code: // 111 (since v6.10.0)
		return codes.ResourceExhausted
	case ErrorUnrecoverablePosition.Code: // 112
		return codes.OutOfRange
	case ErrorConflict.Code: // 113
		return codes.AlreadyExists
	default:
		// Default to Internal Error for unmapped errors.
		// In general should be avoided - all new API errors must be explicitly described here.
		return codes.Internal
	}
}
```
