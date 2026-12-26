# Event Modeling Viewer

The viewer is a local React/XYFlow application for exploring an Event Modeling workspace served by the `em` CLI.

## Development

From the repository root:

```bash
npm ci
npm run up:example
```

This starts the CLI API and viewer together with the hotel-booking example. The viewer proxies `/api` requests to the CLI API on port `5198` by default. To override both ports:

```bash
EM_API_PORT=5298 EM_VIEWER_PORT=5273 npm run up:example
```

The viewer consumes the CLI's public `event-modeling-spec-cli/viewer-contract` and related package subpaths. It is not published as an npm package.
