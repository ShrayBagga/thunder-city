# Thunder City

An open-world driving game on the real map of the world, in your browser. It starts in Rocklin, California, and you can
drive, fly or travel anywhere else: the streets and buildings come from real maps.

**Play it: [rocklinai.web.app/thunder-city](https://rocklinai.web.app/thunder-city)**

- Drive, crash and get dents shaped like whatever you hit
- Garages that open, shops to walk into, jobs, police who arrest you, and small planes at real airports
- Up to 4 players on one screen, with PlayStation controllers or a keyboard
- A light version for Chromebooks

## Run it yourself

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:3000.

### Google's 3D city (optional)

Without a token, the game draws its own buildings. To see Google's photorealistic city like on the website:

1. Make a free [Cesium ion](https://ion.cesium.com) account and copy your access token.
2. Copy `.env.example` to `.env.local` and paste the token after `VITE_CESIUM_ION_TOKEN=`.
3. Start the game again.

The token ends up in the built site where visitors can see it, so limit it to your own web address in Cesium's settings.

## What's where

| Folder | What's in it |
|---|---|
| `src/games/city/` | The game: `sim.ts` is the world and its rules, `render3d.ts` draws it |
| `src/pages/SunsetCityPage.tsx` | The page round it: menu, controls, screen |
| `public/city/` | Models, textures, map data, music |
| `scripts/` | The tools that made those files. Most need big downloads that aren't included, and were only ever run on one Mac |

```bash
npm test
```

## Different from the website

The website also has 15 blocks of Rocklin rebuilt from street photos, and one rebuilt boulevard. They show real people's
houses, so they're not here. You get the ordinary city in those places.

## License

The code is [MIT](LICENSE). The cars, people, textures and map data are by other people, under their own licenses:
see [CREDITS.md](CREDITS.md).
