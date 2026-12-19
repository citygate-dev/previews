# Citygate previews

Preview pictures of the worlds connected to [Citygate](https://citygate.dev), the metaverse router. Citygate shows them in search, in the world directory and at gates where travelers choose where to go.

Worlds do nothing to get one. Every hour a job opens each new world's arrival page in a headless browser, waits for it to draw and keeps one frame (800×450, WebP). Pictures are refreshed once a week. If the page draws nothing, the job uses the page's `og:image` instead.

The browser identifies itself with `CitygatePreview/1` in its user agent.

- Manifest: https://citygate-dev.github.io/previews/index.json
- Pictures: `https://citygate-dev.github.io/previews/w/<world-id>.webp`

To ask for a new picture of your world now, or to have one removed, open an issue here or write to hello@citygate.dev.
