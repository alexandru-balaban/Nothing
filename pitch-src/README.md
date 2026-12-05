# Pitch deck (3D stage)

Source for `public/pitch/index.html`, a single self-contained file (three.js, font, images inlined).

Use the Node.js requirement and `npm ci` setup in the [main README](../README.md#run). Then rebuild from the repository root:

```sh
npm install --no-save --package-lock=false esbuild qrcode
cd pitch-src
node build.mjs
```

Keys: → / Space / clicker next, ← back, F fullscreen, S presenter view (notes + timer), R replay, Esc back to the app.
`?still=1#/N` renders slide N in its final state for screenshots.
