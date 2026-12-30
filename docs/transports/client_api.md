---
description: "Centrifugo client SDK specification: connection states, subscriptions, token auth, presence, history, RPC, and real-time event handling across all SDKs."
id: client_api
title: Client SDK specification
---

Centrifugo has several client SDKs to establish a real-time connection with a server. Centrifugo SDKs use WebSocket as the main data transport and send/receive messages encoded according to our bidirectional protocol. That protocol is built on top of the [Protobuf schema](https://github.com/centrifugal/protocol/blob/master/definitions/client.proto) (both JSON and binary Protobuf formats are supported). It provides asynchronous communication, sending RPC, multiplexing subscriptions to channels, etc. Client SDK wraps the protocol and exposes a set of APIs to developers.

This chapter describes the core concepts of client SDKs API. All our [official real-time SDKs](./client_sdk.md#list-of-client-sdks) follow this specification. This document describes behavior visible to SDK user; if you want to find out low-level client protocol framing details – look at [client protocol](client_protocol.md) document.

Most examples here are written using our Javascript real-time SDK (`centrifuge-js`), but all other Centrifugo connectors have very similar semantics and APIs very close to each other.

## Client connection states

Client connection has 4 states:

* `disconnected`
* `connecting`
* `connected`
* `closed`

:::note

`closed` state is only implemented by SDKs where it makes sense (need to clean up allocated resources when app gracefully shuts down – for example in Java SDK we close thread executors used internally).

:::

When a new Client is created it has a `disconnected` state. To connect to a server `connect()` method must be called. After calling connect Client moves to the `connecting` state. If a Client can't connect to a server it attempts to create a connection with an exponential backoff algorithm (with [full jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)). If a connection to a server is successful then the state becomes `connected`.

If a connection is lost (due to a missing network for example, or due to reconnect advice received from a server, or due to some client-side error that can't be recovered without reconnecting) Client goes to the `connecting` state again. In this state Client tries to reconnect (again, with an exponential backoff algorithm).

The Client's state can become `disconnected`. This happens when Client's `disconnect()` method was called by a developer. Also, this can happen due to server advice from a server, or due to a terminal problem that happened on the client-side.

Here is a program where we create a Client instance, set callbacks to listen to state updates and establish a connection with a server:

````mdx-code-block
import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

<Tabs
  className="unique-tabs"
  defaultValue="javascript"
  values={[
    {label: 'Javascript', value: 'javascript'},
    {label: 'Dart', value: 'dart'},
    {label: 'Swift', value: 'swift'},
    {label: 'Java', value: 'java'},
    {label: 'Go', value: 'go'},
    {label: 'Rust', value: 'rust'},
  ]
}>
<TabItem value="javascript">

```javascript
const client = new Centrifuge('ws://localhost:8000/connection/websocket', {});

client.on('connecting', function(ctx) {
    console.log('connecting', ctx);
});

client.on('connected', function(ctx) {
    console.log('connected', ctx);
});

client.on('disconnected', function(ctx) {
    console.log('disconnected', ctx);
});

client.connect();
```

</TabItem>
<TabItem value="dart">

```dart
final onEvent = (dynamic event) {
    print('client event> $event');
};

final client = centrifuge.createClient(
    'ws://localhost:8000/connection/websocket',
    centrifuge.ClientConfig(),
);

client.connecting.listen(onEvent);
client.connected.listen(onEvent);
client.disconnected.listen(onEvent);

await client.connect();
```

</TabItem>
<TabItem value="swift">

```swift
import SwiftCentrifuge

class ClientDelegate : NSObject, CentrifugeClientDelegate {
    func onConnecting(_ c: CentrifugeClient, _ e: CentrifugeConnectingEvent) {
        print("connecting", e.code, e.reason)
    }
    func onConnected(_ client: CentrifugeClient, _ e: CentrifugeConnectedEvent) {
        print("connected with id", e.client)
    }
    func onDisconnected(_ client: CentrifugeClient, _ e: CentrifugeDisconnectedEvent) {
        print("disconnected", e.code, e.reason)
    }
}

let config = CentrifugeClientConfig()
let endpoint = "ws://localhost:8000/connection/websocket"
let clientDelegate = ClientDelegate() // the client holds its delegate weakly: keep a reference
let client = CentrifugeClient(endpoint: endpoint, config: config, delegate: clientDelegate)
client.connect()
```

</TabItem>
<TabItem value="java">

```java
EventListener listener = new EventListener() {
    @Override
    public void onConnected(Client client, ConnectedEvent event) {
        System.out.println("connected");
    }
    @Override
    public void onConnecting(Client client, ConnectingEvent event) {
        System.out.printf("connecting: %s%n", event.getReason());
    }
    @Override
    public void onDisconnected(Client client, DisconnectedEvent event) {
        System.out.printf("disconnected %d %s", event.getCode(), event.getReason());
    }
};

Options opts = new Options();

Client client = new Client("ws://localhost:8000/connection/websocket", opts, listener);

client.connect();
```

</TabItem>
<TabItem value="go">

```go
client := centrifuge.NewJsonClient(
    "ws://localhost:8000/connection/websocket",
    centrifuge.Config{},
)
defer client.Close()

client.OnConnecting(func(e centrifuge.ConnectingEvent) {
    log.Printf("Connecting - %d (%s)", e.Code, e.Reason)
})
client.OnConnected(func(e centrifuge.ConnectedEvent) {
    log.Printf("Connected with ID %s", e.ClientID)
})
client.OnDisconnected(func(e centrifuge.DisconnectedEvent) {
    log.Printf("Disconnected: %d (%s)", e.Code, e.Reason)
})

_ = client.Connect()
```

</TabItem>
<TabItem value="rust">

```rust
use centrifuge::Client;

let client = Client::builder("ws://localhost:8000/connection/websocket")
    .on_connecting(|_, e| println!("connecting: {} ({})", e.code, e.reason))
    .on_connected(|_, e| println!("connected with ID {}", e.client_id))
    .on_disconnected(|_, e| println!("disconnected: {} ({})", e.code, e.reason))
    .build()?;

client.connect()?;
```

</TabItem>
</Tabs>
````

In case of successful connection Client states will transition like this:

`disconnected` (initial) -> `connecting` (`on('connecting')` called) -> `connected` (`on('connected')` called).

In case of an already connected Client temporarily losing a connection with a server and then successfully reconnecting:

`connected` -> `connecting` (`on('connecting')` called) -> `connected` (`on('connected')` called).

In case of an already connected Client temporarily losing a connection with a server, but getting a terminal error upon reconnection:

`connected` -> `connecting` (`on('connecting')` called) -> `disconnected` (`on('disconnected')` called).

In case of an already connected Client coming across a terminal condition (for example, if during a connection token refresh the application found that the user has no permission to connect anymore):

`connected` -> `disconnected` (`on('disconnected')` called).

Both `connecting` and `disconnected` events have numeric `code` and human-readable string `reason` in their context, so you can look at them and find the exact reason why the Client went to the `connecting` state or to the `disconnected` state.

This diagram demonstrates possible Client state transitions:

![Centrifugo scheme](/img/client_state.png)

You can also listen for all errors happening internally (which are not reflected by state changes, for example, transport errors happening on initial connect, transport during reconnect, connection token refresh related errors, etc) while the client works by using `error` event:

```javascript
client.on('error', function(ctx) {
    console.log('client error', ctx);
});
```

If you want to disconnect from a server call `.disconnect()` method:

```javascript
client.disconnect();
```

In this case `on('disconnected')` will be called. You can call `connect()` again when you need to establish a connection.

`closed` state implemented in SDKs where resources like internal queues, thread executors, etc must be cleaned up when the Client is not needed anymore. All subscriptions should automatically go to the `unsubscribed` state upon closing. The client is not usable after going to a `closed` state.

## Client common options

There are several common options available when creating Client instance.

* option to set connection token and callback to get connection token upon expiration (see [more details below](#client-connection-token))
* option to set connect data
* option to configure operation timeout
* tweaks for reconnect backoff algorithm (min delay, max delay)
* configure max delay of server pings (to detect broken connection)
* configure headers to send in WebSocket upgrade request (not applicable to `centrifuge-js`)
* configure client name and version for analytics purposes

## Client methods

* `connect()` – connect to a server
* `disconnect()` - disconnect from a server
* `close()` - close Client if not needed anymore
* `send(data)` - send asynchronous message to a server
* `rpc(method, data)` - send arbitrary RPC and wait for response

## Client connection token

All SDKs support connecting to Centrifugo with JWT. Initial connection token can be set in Client option upon initialization. Example:

```javascript
const client = new Centrifuge('ws://localhost:8000/connection/websocket', {
    token: 'JWT-GENERATED-ON-BACKEND-SIDE'
});
```

If the token sets connection expiration then the client SDK will keep the token refreshed. It does this by calling a special callback function. This callback must return a new token. If a new token with updated connection expiration is returned from callback then it's sent to Centrifugo. In case of error returned by your callback SDK will retry the operation after some jittered time.

An example:

```javascript
async function getToken() {
    if (!loggedIn) {
        return ""; // Empty token or pre-generated token for anonymous users.
    }
    // Fetch your application backend.
    const res = await fetch('http://localhost:8000/centrifugo/connection_token');
    if (!res.ok) {
        if (res.status === 403) {
            // Return special error to not proceed with token refreshes,
            // client will be disconnected.
            throw new Centrifuge.UnauthorizedError('unauthorized');
        }
        // Any other error thrown will result into token refresh re-attempts.
        throw new Error(`Unexpected status code ${res.status}`);
    }
    const data = await res.json();
    return data.token;
}

const client = new Centrifuge(
    'ws://localhost:8000/connection/websocket',
    {
        token: 'JWT-GENERATED-ON-BACKEND-SIDE', // Optional, getToken is enough.
        getToken: getToken
    }
);
```

:::tip

If initial token is not provided, but `getToken` is specified – then SDK should assume that developer wants to use token authentication. In this case SDK should attempt to get a connection token before establishing an initial connection.

:::

## Connection PING/PONG

PINGs sent by a server, a client should answer with PONGs upon receiving PING. If a client does not receive PING from a server for a long time (ping interval + configured delay) – the connection is considered broken and will be re-established.

## Subscription states

Client allows subscribing on channels. This can be done by creating `Subscription` object.

```javascript
const sub = centrifuge.newSubscription(channel);
sub.subscribe();
```

When the `newSubscription` method is called Client allocates a new Subscription instance and saves it in the internal subscription registry. Having a registry of allocated subscriptions allows SDK to manage resubscribes upon reconnecting to a server. Centrifugo connectors do not allow creating two subscriptions to the same channel – in this case, `newSubscription` can throw an exception.

Subscription has 3 states:

* `unsubscribed`
* `subscribing`
* `subscribed`

When a new Subscription is created it has an `unsubscribed` state.

To initiate the actual process of subscribing to a channel `subscribe()` method of Subscription instance should be called. After calling `subscribe()` Subscription moves to `subscribing` state.

If subscription to a channel is not successful then depending on error type subscription can automatically resubscribe (with exponential backoff) or go to an `unsubscribed` state (upon non-temporary error). If subscription to a channel is successful then the state becomes `subscribed`.

````mdx-code-block
<Tabs
  className="unique-tabs"
  defaultValue="javascript"
  values={[
    {label: 'Javascript', value: 'javascript'},
    {label: 'Dart', value: 'dart'},
    {label: 'Swift', value: 'swift'},
    {label: 'Java', value: 'java'},
    {label: 'Go', value: 'go'},
    {label: 'Rust', value: 'rust'},
  ]
}>
<TabItem value="javascript">

```javascript
const sub = client.newSubscription(channel);

sub.on('subscribing', function(ctx) {
    console.log('subscribing');
});

sub.on('subscribed', function(ctx) {
    console.log('subscribed');
});

sub.on('unsubscribed', function(ctx) {
    console.log('unsubscribed');
});

sub.subscribe();
```

</TabItem>
<TabItem value="dart">

```dart
final onSubscriptionEvent = (dynamic event) async {
  print('subscription $channel> $event');
};

final subscription = client.newSubscription(channel);

subscription.subscribing.listen(onSubscriptionEvent);
subscription.subscribed.listen(onSubscriptionEvent);
subscription.unsubscribed.listen(onSubscriptionEvent);

await subscription.subscribe();
```

</TabItem>
<TabItem value="swift">

```swift
class SubscriptionDelegate : NSObject, CentrifugeSubscriptionDelegate {
    func onSubscribing(_ s: CentrifugeSubscription, _ e: CentrifugeSubscribingEvent) {
        print("subscribing", e.code, e.reason)
    }
    func onSubscribed(_ s: CentrifugeSubscription, _ e: CentrifugeSubscribedEvent) {
        print("subscribed")
    }
    func onUnsubscribed(_ s: CentrifugeSubscription, _ e: CentrifugeUnsubscribedEvent) {
        print("unsubscribed", e.code, e.reason)
    }
}

let subscriptionDelegate = SubscriptionDelegate() // held weakly too: keep a reference

do {
    sub = try self.client?.newSubscription(channel: "example", delegate: subscriptionDelegate)
    sub!.subscribe()
} catch {
    print("Can not create subscription: \(error)")
}
```

</TabItem>
<TabItem value="java">

```java
SubscriptionEventListener subListener = new SubscriptionEventListener() {
    @Override
    public void onSubscribed(Subscription sub, SubscribedEvent event) {
        System.out.println("subscribed to " + sub.getChannel());
    }
    @Override
    public void onSubscribing(Subscription sub, SubscribingEvent event) {
        System.out.printf("subscribing " + sub.getChannel());
    }
    @Override
    public void onUnsubscribed(Subscription sub, UnsubscribedEvent event) {
        System.out.println("unsubscribed " + sub.getChannel());
    }
};

Subscription sub;
try {
    sub = client.newSubscription("example", subListener);
    sub.subscribe();
} catch (DuplicateSubscriptionException e) {
    e.printStackTrace();
}
```

</TabItem>
<TabItem value="go">

```go
sub, err := client.NewSubscription("example")
if err != nil {
	log.Fatalln(err)
}

sub.OnSubscribing(func(e centrifuge.SubscribingEvent) {
	log.Printf("Subscribing on channel %s - %d (%s)", sub.Channel, e.Code, e.Reason)
})
sub.OnSubscribed(func(e centrifuge.SubscribedEvent) {
	log.Printf("Subscribed on channel %s", sub.Channel)
})
sub.OnUnsubscribed(func(e centrifuge.UnsubscribedEvent) {
	log.Printf("Unsubscribed from channel %s - %d (%s)", sub.Channel, e.Code, e.Reason)
})

err = sub.Subscribe()
if err != nil {
	log.Fatalln(err)
}
```

</TabItem>
<TabItem value="rust">

```rust
let sub = client
    .new_subscription("example")
    .on_subscribing(|sub, e| {
        println!("subscribing to {}: {} ({})", sub.channel(), e.code, e.reason)
    })
    .on_subscribed(|sub, _| println!("subscribed to {}", sub.channel()))
    .on_unsubscribed(|sub, e| {
        println!("unsubscribed from {}: {} ({})", sub.channel(), e.code, e.reason)
    })
    .build()?;

sub.subscribe();
```

</TabItem>
</Tabs>
````

Subscriptions also go to `subscribing` state when Client connection (i.e. transport) becomes unavailable. Upon connection re-establishment all subscriptions which are not in `unsubscribed` state will resubscribe automatically.

In case of successful subscription states will transition like this:

`unsubscribed` (initial) -> `subscribing` (`on('subscribing')` called) -> `subscribed` (`on('subscribed')` called).

In case of a connected and subscribed Client temporarily losing a connection with a server and then successfully reconnecting and resubscribing:

`subscribed` -> `subscribing` (`on('subscribing')` called) -> `subscribed` (`on('subscribed')` called).

Both `subscribing` and `unsubscribed` events have numeric `code` and human-readable string `reason` in their context, so you can look at them and find the exact reason why Subscription went to subscribing state or to unsubscribed state.

This diagram demonstrates possible Subscription state transitions:

![Centrifugo scheme](/img/sub_state.png)

You can listen for all errors happening internally in Subscription (which are not reflected by state changes, for example, temporary subscribe errors, subscription token related errors, etc) by using `error` event:

```javascript
sub.on('error', function(ctx) {
    console.log("subscription error", ctx);
});
```

If you want to unsubscribe from a channel call `.unsubscribe()` method:

```javascript
sub.unsubscribe();
```

In this case `on('unsubscribed')` will be called. Subscription still kept in Client's registry, but no resubscription attempts will be made. You can call `subscribe()` again when you need Subscription again. Or you can remove Subscription from Client's registry (see below).

## Subscription management

The client SDK provides several methods to manage the internal registry of client-side subscriptions.

`newSubscription(channel, options)` allocates a new Subscription in the registry or throws an exception if the Subscription is already there. We will discuss common Subscription options below. 

`getSubscription(channel)` returns the existing Subscription by a channel from the registry (or null if it does not exist).

`removeSubscription(sub)` removes Subscription from Client's registry. Subscription is automatically unsubscribed before being removed. Use this to free resources if you don't need a Subscription to a channel anymore.

`subscriptions()` returns all registered subscriptions, so you can iterate over all and do some action if required (for example, you want to unsubscribe/remove all subscriptions).

## Listen to channel publications

Of course the main point of having Subscriptions is the ability to listen for publications (i.e. messages published to a channel).

```javascript
sub.on('publication', function(ctx) {
    console.log("received publication", ctx);
});
```

Publication context has several fields:

* `data` - publication payload, this can be JSON or binary data
* `offset` - optional offset inside history stream, this is an incremental number
* `tags` - optional tags, this is a map with string keys and string values
* `info` - optional information about the client connection that published this (only exists if publication comes from client-side `publish()` API).

So minimal code where we connect to a server and listen for messages published into `example` channel may look like:

````mdx-code-block
<Tabs
  className="unique-tabs"
  defaultValue="javascript"
  values={[
    {label: 'Javascript', value: 'javascript'},
    {label: 'Dart', value: 'dart'},
    {label: 'Swift', value: 'swift'},
    {label: 'Java', value: 'java'},
    {label: 'Go', value: 'go'},
    {label: 'Rust', value: 'rust'},
  ]
}>
<TabItem value="javascript">

```javascript
const client = new Centrifuge('ws://localhost:8000/connection/websocket', {});

const sub = client.newSubscription('example').on('publication', function(ctx) {
    console.log("received publication from a channel", ctx.data);
});

sub.subscribe();

client.connect();
```

</TabItem>
<TabItem value="dart">

```dart
final client = centrifuge.createClient(
    'ws://localhost:8000/connection/websocket',
    centrifuge.ClientConfig(),
);

final subscription = client.newSubscription(channel);
subscription.publication.listen((event) {
    print(event);
});
await subscription.subscribe();

await client.connect();
```

</TabItem>
<TabItem value="swift">

```swift
import SwiftCentrifuge

class ClientDelegate : NSObject, CentrifugeClientDelegate {}

let config = CentrifugeClientConfig()
let endpoint = "ws://localhost:8000/connection/websocket"
let clientDelegate = ClientDelegate() // the client holds its delegate weakly: keep a reference
let client = CentrifugeClient(endpoint: endpoint, config: config, delegate: clientDelegate)

class SubscriptionDelegate : NSObject, CentrifugeSubscriptionDelegate {
    func onPublication(_ s: CentrifugeSubscription, _ e: CentrifugePublicationEvent) {
        print("publication", e.data)
    }
}

let subscriptionDelegate = SubscriptionDelegate() // held weakly too: keep a reference

do {
    sub = try self.client?.newSubscription(channel: "example", delegate: subscriptionDelegate)
    sub!.subscribe()
} catch {
    print("Can not create subscription: \(error)")
}

client.connect()
```

</TabItem>
<TabItem value="java">

```java
EventListener listener = new EventListener() {};
Options opts = new Options();
Client client = new Client("ws://localhost:8000/connection/websocket", opts, listener);

SubscriptionEventListener subListener = new SubscriptionEventListener() {
    @Override
    public void onPublication(Subscription sub, PublicationEvent event) {
        System.out.println("publication from " + sub.getChannel());
    }
};

Subscription sub;
try {
    sub = client.newSubscription("example", subListener);
    sub.subscribe();
} catch (DuplicateSubscriptionException e) {
    e.printStackTrace();
}

client.connect();
```

</TabItem>
<TabItem value="go">

```go
client := centrifuge.NewJsonClient(
    "ws://localhost:8000/connection/websocket",
    centrifuge.Config{},
)
// defer client.Close()

sub, err := client.NewSubscription("example")
if err != nil {
	log.Fatalln(err)
}

sub.OnPublication(func(e centrifuge.PublicationEvent) {
	log.Printf("Publication from channel")
})

err = sub.Subscribe()
if err != nil {
	log.Fatalln(err)
}

if err = client.Connect(); err != nil {
    log.Fatalln(err)
}
```

</TabItem>
<TabItem value="rust">

```rust
use centrifuge::Client;

let client = Client::builder("ws://localhost:8000/connection/websocket").build()?;

let sub = client
    .new_subscription("example")
    .on_publication(|_, e| println!("publication: {}", String::from_utf8_lossy(&e.data)))
    .build()?;

sub.subscribe();
client.connect()?;
```

</TabItem>
</Tabs>
````

Note that we can call `subscribe()` before making a connection to a server – and this will work just fine, subscription goes to `subscribing` state and will be subscribed upon successful connection. And of course, it's possible to call `.subscribe()` after `.connect()`.

## Subscription recovery state

Subscriptions to channels with recovery option enabled maintain stream position information internally. On every publication received, this information is updated and used to recover missed publications upon resubscribe (caused by reconnect for example).

When you call `unsubscribe()` Subscription position state is not cleared. So it's possible to call `subscribe()` later and catch up a state.

The recovery process result – i.e. whether all missed publications recovered or not – can be found in `on('subscribed')` event context. Centrifuge protocol provides two fields:

* `wasRecovering` - boolean flag that tells whether recovery was used during the subscription process that resulted in subscribed state. Can be useful if you want to distinguish the first subscribe attempt (when subscription does not have any position information yet)
* `recovered` - boolean flag that tells whether Centrifugo thinks that all missed publications can be successfully recovered and there is no need to load state from the main application database. It's always `false` when `wasRecovering` is `false`.

## Subscription common options

There are several common options available when creating Subscription instance.

* option to set subscription token and callback to get subscription token upon expiration (see [more details below](#subscription-token))
* option to set subscription `data` (attached to every subscribe/resubscribe request)
* options to tweak resubscribe backoff algorithm
* option to start Subscription `since` known Stream Position (i.e. attempt recovery on first subscribe)
* option to set `getState` callback for stream subscriptions (see [below more details](#subscription-getstate))
* option to ask server to make subscription `positioned` (if not forced by a server)
* option to ask server to make subscription `recoverable` (if not forced by a server)
* option to ask server to push Join/Leave messages (if not forced by a server)

## Subscription methods

* `subscribe()` – start subscribing to a channel
* `unsubscribe()` - unsubscribe from a channel
* `publish(data)` - publish data to Subscription channel
* `history(options)` - request Subscription channel history
* `presence()` - request Subscription channel online presence information
* `presenceStats()` - request Subscription channel online presence stats information (number of client connections and unique users in a channel).

## Subscription token

All SDKs support subscribing to Centrifugo channels with JWT. Channel subscription token can be set as a Subscription option upon initialization. Example:

```javascript
const sub = centrifuge.newSubscription(channel, {
    token: 'JWT-GENERATED-ON-BACKEND-SIDE'
});
sub.subscribe();
```

If the token sets subscription expiration, the client SDK will keep the token refreshed. It does this by calling a special callback function. This callback must return a new token. If a new token with updated subscription expiration is returned from a callback then it's sent to Centrifugo. If your callback returns an empty string – this means the user has no permission to subscribe to a channel anymore and the subscription will be unsubscribed. In case of an error returned by your callback, the SDK will retry the operation after some jittered time.

An example:

```javascript
async function getToken(ctx) {
    // Fetch your application backend.
    const res = await fetch('http://localhost:8000/centrifugo/subscription_token', {
        method: 'POST',
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
            channel: ctx.channel
        })
    });
    if (!res.ok) {
        if (res.status === 403) {
            // Return special error to not proceed with token refreshes,
            // the subscription will be unsubscribed.
            throw new Centrifuge.UnauthorizedError('unauthorized');
        }
        // Any other error thrown will result into token refresh re-attempts.
        throw new Error(`Unexpected status code ${res.status}`);
    }
    const data = await res.json();
    return data.token;
}

const client = new Centrifuge('ws://localhost:8000/connection/websocket', {});

const sub = centrifuge.newSubscription(channel, {
    token: 'JWT-GENERATED-ON-BACKEND-SIDE', // Optional, getToken is enough.
    getToken: getToken
});
sub.subscribe();
```

:::tip

If initial token is not provided, but `getToken` is specified – then SDK should assume that developer wants to use token authorization for a channel subscription. In this case SDK should attempt to get a subscription token before initial subscribe.

:::

## Subscription getState

For stream subscriptions where the application owns the state (e.g., data lives in your database and Centrifugo delivers real-time updates), the `getState` option provides automatic state recovery without manual reconciliation.

When `getState` is set, the SDK calls it before the initial subscribe to load the application's current state and capture the stream position. On reconnect, the SDK first attempts recovery from its saved position. If recovery fails (the stream no longer contains the required publications), the SDK calls `getState` again — the application reloads its state from the database and returns a fresh stream position.

```javascript
const sub = client.newSubscription('updates', {
  getState: async () => {
    // 1. Read the current stream position FIRST.
    const position = await fetchStreamPosition('updates');
    // 2. Load and render your application state.
    const data = await fetchDataFromDB();
    renderUI(data);
    // 3. Return the position — SDK subscribes from here.
    return { offset: position.offset, epoch: position.epoch };
  },
});
```

The order matters: read the stream position **before** loading data. This ensures the position is a lower bound — publications between the captured position and the moment data was loaded may be returned by Centrifugo during recovery. Your application must handle replaying these publications without corrupting its state — the exact approach depends on your data model (e.g., offset-based dedup, last-write-wins, or idempotent updates).

Without `getState`, a failed recovery results in a `subscribed` event with `recovered: false`, and the application must handle the gap manually. With `getState`, the SDK handles it automatically — the application just reloads its state and the SDK re-subscribes from the correct position.

See the [App-owned state with stream subscriptions](/blog/2026/07/27/app-owned-state-stream-subscriptions) blog post for the reasoning behind the callback and two worked examples — a Kafka aggregator and per-tenant kitchen orders.

## Server-side subscriptions

We encourage using client-side subscriptions where possible as they provide a better control and isolation from connection. But in some cases you may want to use server-side subscriptions (i.e. subscriptions created by server upon connection establishment).

Technically, client SDK keeps server-side subscriptions in internal registry (similar to client-side subscriptions but without possibility to control them).

To listen for server-side subscription events use callbacks as shown in example below:

```javascript
const client = new Centrifuge('ws://localhost:8000/connection/websocket', {});

client.on('subscribed', function(ctx) {
    // Called when subscribed to a server-side channel upon Client moving to
    // connected state or during connection lifetime if server sends Subscribe
    // push message.
    console.log('subscribed to server-side channel', ctx.channel);
});

client.on('subscribing', function(ctx) {
    // Called when existing connection is lost (Client reconnects) or Client
    // is explicitly disconnected. Client continues keeping server-side subscription
    // registry with stream position information where applicable.
    console.log('subscribing to server-side channel', ctx.channel);
});

client.on('unsubscribed', function(ctx) {
    // Called when server sent unsubscribe push or server-side subscription
    // previously existed in SDK registry disappeared upon Client reconnect.
    console.log('unsubscribed from server-side channel', ctx.channel);
});

client.on('publication', function(ctx) {
    // Called when server sends Publication over server-side subscription.
    console.log('publication received from server-side channel', ctx.channel, ctx.data);
});

client.connect();
```

Server-side subscription events mostly mimic events of client-side subscriptions. But again – they do not provide control to the client and are managed entirely by the server side.

Additionally, Client has several top-level methods for server-side subscription related operations:

* `publish(channel, data)`
* `history(channel, options)`
* `presence(channel)`
* `presenceStats(channel)`

## Error codes

Server can return error codes in range 100-1999. Error codes in interval 0-399 reserved by Centrifuge/Centrifugo server. Codes in range [400, 1999] may be returned by application code built on top of Centrifuge/Centrifugo.

Server errors contain a `temporary` boolean flag which works as a signal that the error may be fixed by a later retry.

Errors with codes 0-100 can be used by client-side implementation. Client-side errors may not have a code attached at all since in many languages an error can be distinguished by its type.

## Unsubscribe codes

Server may return unsubscribe codes. Server unsubscribe codes must be in range `[2000, 2999]`.

Unsubscribe codes >= 2500 coming from server to client result in an automatic resubscribe attempt (i.e. client goes to `subscribing` state). Codes < 2500 result in going to `unsubscribed` state.

Client implementation can use codes < 2000 for client-side specific unsubscribe reasons. 

## Disconnect codes

Server may send custom disconnect codes to a client. Custom disconnect codes must be in range `[3000, 4999]`.

Client automatically reconnects upon receiving a code in range 3000-3499, 4000-4499 (i.e. Client goes to `connecting` state). Codes in range 3500-3999, 4500-4999 result in going to `disconnected` state.

Client implementation can use codes < 3000 for client-side specific disconnect reasons. 

## RPC

An SDK provides a way to send RPC to a server. RPC is sent over the real-time connection - i.e. if your client uses WebSocket, then RPC will be sent over WebSocket, just like any other Centrifugo protocol command. In most cases RPC is only useful when [RPC proxy](../server/proxy.md#client-rpc-proxy) is configured – so Centrifugo proxies the RPC to your application backend to be processed (otherwise, Centrifugo simply does not know how to react on such custom RPCs).

RPC is not related to channels – it's a generic way to call the backend with some custom method and custom payload in the context of client real-time connection.

```javascript
const rpcRequest = {'key': 'value'};
const data = await centrifuge.rpc('example_method', rpcRequest);
```

## Channel history API

SDK provides a method to call publication history inside a channel (only for channels where history is enabled) to get last publications in a channel.

Get stream current top position:

```javascript
const resp = await subscription.history({limit: 0});
console.log(resp.offset);
console.log(resp.epoch);
```

Get up to 10 publications from history since known stream position:

```javascript
const resp = await subscription.history({limit: 10, since: {offset: 0, epoch: '...'}});
console.log(resp.publications);
```

Get up to 10 publications from history since current stream beginning:

```javascript
const resp = await subscription.history({limit: 10});
console.log(resp.publications);
```

Get up to 10 publications from history since current stream end in reversed order (last to first):

```javascript
const resp = await subscription.history({limit: 10, reverse: true});
console.log(resp.publications);
```

## Presence and presence stats API

Once subscribed client can call presence and presence stats information inside channel (only for channels where [presence configured](../server/channels.md#channel-options)):

For presence (full information about active subscribers in channel):

```javascript
const resp = await subscription.presence();
// resp contains presence information - a map client IDs as keys 
// and client information as values.
```

For presence stats (just a number of clients and unique users in a channel):

```javascript
const resp = await subscription.presenceStats();
// resp contains a number of clients and a number of unique users.
```

## Optimistic subscriptions

Usually an SDK sends subscribe requests after the connection is established. Some SDKs send them together with the connect request instead, which saves one round trip, so the first messages arrive sooner. The SDK does this by itself, and your application code stays the same.

## Command batching

Several commands, such as subscribe requests, may be sent to a server in one message. This reduces the number of requests, which helps most with HTTP-based transports. In `centrifuge-js` you control it: commands are collected after `startBatching()` and sent together upon `stopBatching()`:

```javascript
centrifuge.startBatching();
// Several calls, for example subscribe to many channels.
centrifuge.stopBatching();
```

SDKs marked with `auto` in the [feature matrix](./client_sdk.md#sdk-feature-matrix) batch commands by themselves.

## SDK common best practices

* Callbacks must be fast. Avoid blocking operations inside event handlers. Callbacks caused by protocol messages received from a server are called synchronously and the connection read loop is blocked while such callbacks are being executed. Consider doing heavy work asynchronously.
* Do not blindly rely on the current Client or Subscription state when making client API calls – state can change at any moment, so don't forget to handle errors.
* Disconnect from a server when a mobile application goes to the background since a mobile OS can kill the connection at some point without any callbacks called.
