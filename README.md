# Fathom

Fathom is a browser maze chase set in a bioluminescent trench. You graze plankton, manage your glow, ping sonar through corners, drop ink to break sight-based hunters, and survive three predators that each track a different signal.

## Install

```bash
npm ci
```

## Run In Development

```bash
npm run dev
```

Vite will print the local development URL.

## Build

```bash
npm run build
```

The static production site is written to `dist/`.

## Controls

- `Arrow keys` or `WASD`: move
- `Space`: sonar pulse
- `Shift`: ink cloud
- `Esc` or `P`: pause
- Menus: `Up` / `Down` or `W` / `S`, then `Enter` or `Space`
- `M`: mute toggle

## Notes

- The build uses only browser-side code and npm-installed dependencies.
- Assets are loaded through Vite with a relative base so the build works from non-root sub-paths.
