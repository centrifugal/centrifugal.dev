---
description: "Centrifugo ecosystem overview. Centrifuge Go library for custom servers and framework integrations for Laravel, Symfony, Django, and more."
id: ecosystem
title: Ecosystem notes
---

Some additional notes about our ecosystem which may help you develop with our tech.

## Centrifuge library for Go

Centrifugo is built on top of the [Centrifuge](https://github.com/centrifugal/centrifuge) library for the Go language.

Due to its standalone language-agnostic nature, Centrifugo dictates some rules developers should follow when integrating. If you need more freedom and a tighter integration of a real-time server with application business logic, you may consider using the Centrifuge library to build something similar to Centrifugo but with customized behavior. The Centrifuge library can be considered as an analogue of Socket.IO in the Go language ecosystem.

The library's [README](https://github.com/centrifugal/centrifuge#readme) has a detailed description, a link to examples, and an [introduction post](/blog/2021/01/15/centrifuge-intro).

Many Centrifugo features should be re-implemented when using Centrifuge - like the API layer, admin web UI, proxy, etc. (if you need those of course). And you need to write in the Go language. But the core functionality like a client-server protocol (all Centrifugo client SDKs work with a Centrifuge library-based server) and Redis engine to scale come out of the box – in most cases, this is enough to start building an app.

:::tip

Many things said in the Centrifugo doc can be considered as extra documentation for the Centrifuge library (for example, parts about infrastructure tuning or transport description). But not all of them.

:::

## Agent skill for coding agents

[Centrifugal agent skills](https://github.com/centrifugal/skills) help coding agents (Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI and others reading `SKILL.md`) build, configure and debug apps with Centrifugo. The `centrifugo` skill covers v6 configuration, channels and permissions, authentication and proxies, client SDKs and server SDKs, Centrifugo PRO features, and a probe for debugging a running server. It is checked against released Centrifugo and SDK versions.

```bash
# any agent
npx skills add centrifugal/skills
# or, without Node.js
curl -fsSL https://raw.githubusercontent.com/centrifugal/skills/main/install.sh | sh
```

In Claude Code you can also install it as a plugin: `/plugin marketplace add centrifugal/skills`, then `/plugin install centrifugo@centrifugal`.

## Framework integrations

There are some community-driven projects that provide integration with backend frameworks for more native experience. For frontend tools built on top of client SDKs see the [client SDKs](../transports/client_sdk.md#list-of-client-sdks) page.

:::tip

In general, integrating Centrifugo can be done in several steps even without third-party libraries – see our [integration guide](integration.md). Integrating directly may allow using all Centrifugo features without limitations which can be introduced by a third-party wrapper.

:::

* [laravel-centrifugo](https://github.com/denis660/laravel-centrifugo) integration with Laravel framework
* [laravel-centrifugo-broadcaster](https://github.com/opekunov/laravel-centrifugo-broadcaster) one more integration with Laravel framework to consider
* [CentrifugoBundle](https://github.com/fre5h/CentrifugoBundle) integration with Symfony framework
* [Django-instant](https://github.com/synw/django-instant) integration with Django framework
* [roadrunner-php/centrifugo](https://github.com/roadrunner-php/centrifugo) integration with [RoadRunner](https://roadrunner.dev)
* [spiral/roadrunner-bridge](https://github.com/spiral/roadrunner-bridge) integration with [Spiral Framework](https://spiral.dev)
