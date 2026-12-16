# Credits and licenses

The **code** in this project is under the [MIT license](LICENSE). The files below came from other people and keep their own
licenses. If you share the game or a changed version, keep these credits with it.

## Models

Cars and the plane, from Sketchfab, all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They were simplified,
compressed and recolored for the game.

| In the game | Model | By |
|---|---|---|
| `sedan` | [Toyota Camry 2020](https://sketchfab.com/3d-models/toyota-camry-2020-236a5a6e2fa6420fbdf641f4800cd544) | [ItsDiyor](https://sketchfab.com/ItsDiyor) |
| `hatch` | [Toyota Prius 2020](https://sketchfab.com/3d-models/toyota-prius-2020-ad0d925cb51040798d96f166db8c7f80) | [ItsDiyor](https://sketchfab.com/ItsDiyor) |
| `suv` | [2021 Toyota RAV4 Hybrid](https://sketchfab.com/3d-models/2021-toyota-rav4-hybrid-de74fe4e98004c92b1103947597d1b53) | [tonielpro520](https://sketchfab.com/tonielpro520) |
| `sports` | [Ford Mustang Shelby GT500](https://sketchfab.com/3d-models/ford-mustang-shelby-gt500-0eaa7a16796540f29461ddae05ecdeb3) | [Jiaxing](https://sketchfab.com/saitoyang) |
| `pickup` | [2018 Ford F-150 Raptor](https://sketchfab.com/3d-models/2018-ford-f-150-raptor-096aa1ba46984eeeb196b75f4d213a0a) | [Galaxy Car Showroom](https://sketchfab.com/adrianaflak09) |
| `van` | [2022 Kia Carnival](https://sketchfab.com/3d-models/2022-kia-carnival-d7c438d0d2d64ce092e396fa802d7830) | [tonielpro520](https://sketchfab.com/tonielpro520) |
| `taxi` | [2001 Crown Victoria Taxi Game Prop](https://sketchfab.com/3d-models/2001-crown-victoria-taxi-game-prop-2429a825ff1646568e8e6e1453f9c501) | [8sianDude](https://sketchfab.com/haoliu95) |
| `police` | [Police car](https://sketchfab.com/3d-models/police-car-9166b13b6ae341f4bfc093edb71d74f4) | [SpatialNeglect](https://sketchfab.com/jeandiz) |
| `plane` | [Cessna172](https://sketchfab.com/3d-models/cessna172-d1b15841c29c43d0862667300bad55a4) | [KOG_THORNS](https://sketchfab.com/ioai25312) |
| `selva` | [Selva Hypercar concept by Max Hordin 2019](https://sketchfab.com/3d-models/selva-hypercar-concept-by-max-hordin-2019-e426a6e57b364b3fa6c29775c72cac05) | [Max Hordin](https://sketchfab.com/maxhordin) |
| `goblin` | [Fictional supercar - V12 Goblin](https://sketchfab.com/3d-models/fictional-supercar-v12-goblin-0a20e49ad5774d778567cb5c3f345786) | [ollitei](https://sketchfab.com/ollitei) |

- **Shop interior** (`public/city/v1/shops/store1.glb`): "Convenience store 2" by Pasha, on Sketchfab, CC BY 4.0, with our own signs, ads and packets.
- **People** (`public/city/v1/people/`): [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), MIT license, Copyright (c) Microsoft Corporation. The motion capture in `anims_*.glb` and `moves.bin` is from there too.
- **More animations** (in `moves.bin`): Universal Animation Library by [Quaternius](https://quaternius.com), CC0.
- **Furniture, props, trees, ground and wall textures, sky**: [Poly Haven](https://polyhaven.com), CC0.

Car makers' names and shapes belong to their makers. This project has nothing to do with them.

## Maps and measurements

- **Streets and buildings** (`rocklin.json` and other map files): © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). Data files made from it stay under the ODbL.
- **The rest of the world**, streamed while you play: [Overture Maps Foundation](https://overturemaps.org), which includes OpenStreetMap, Esri Community Maps, Google Open Buildings, Microsoft ML Buildings, TomTom, USGS 3DEP and ESA WorldCover.
- **Map screen**: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from OpenStreetMap.
- **Ground heights**: USGS 3DEP lidar (public domain), and Mapzen / AWS Terrain Tiles.
- **Aerial photos**: USDA NAIP and USGS (public domain).
- **Runways**: OurAirports (public domain). **Famous places**: Wikidata (CC0).
- **Google Photorealistic 3D Tiles**: streamed through Cesium ion with your own token. No Google data is in this project. Google's terms apply, and its credit must stay on the screen.

## The AI look

`public/look/*.bin` are small neural networks made for this game. They learned from street photos by
[Mapillary](https://www.mapillary.com) contributors (CC BY-SA 4.0), and are shared under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Made for this game

The music (`scripts/music/compose.py`), the shop window pictures, the signs and the guns on screen were made for this game
and are under the MIT license like the code.

## Decoder

`public/city/draco/`: [Draco](https://github.com/google/draco) by Google, Apache License 2.0.
