# Add a room to Home

Add a day image, a night image and three small entries. Botroom shows the new room in the picker on Home and includes it in the daily rotation.

These steps use a greenhouse as the example. Run Botroom [from source](../README.md#work-on-the-web-app) first, so that you can see each change at [localhost:5310](http://localhost:5310).

## 1. Draw the empty room twice

Save two images in `web/src/world/assets/rooms/`:

- `greenhouse-day.webp`
- `greenhouse-night.webp`

Make both images 1440 × 1000 pixels, with every object in the same place. Botroom fades between them when the light changes.

The floor must meet the back wall 440 pixels from the top. That is 44% of the height, the value of `FLOOR_LINE` in `web/src/world/scenes/room-layout.ts`. If your floor starts higher or lower, the bots and furniture look out of place.

Leave out the desks, sofa, armchair, television, floor lamp and cushions. Botroom draws those on top. Include a ceiling light and a water cooler, because Botroom animates both. Open `lounge-day.webp` in the same folder to compare.

## 2. Tell Botroom where the light and cooler are

Add the images and positions to `ROOM_PLATES` in `web/src/world/scenes/room-assets.ts`:

```ts
greenhouse: {
  day: new URL('../assets/rooms/greenhouse-day.webp', import.meta.url).href,
  night: new URL('../assets/rooms/greenhouse-night.webp', import.meta.url).href,
  coolerX: 0.096,
  coolerY: 0.49,
  pendantX: 0.314,
},
```

Measure your own image for these values:

| Value | How to work it out |
| --- | --- |
| `coolerX` | Left edge of the cooler's bottle, divided by 1440 |
| `coolerY` | Top of the bottle, divided by 440 |
| `pendantX` | Centre of the ceiling light, divided by 1440 |

If the key here differs from the `id` in the next step, Home shows the lounge image instead.

## 3. Add the room to the list

Add an entry to `ROOM_LOOKS` in `web/src/world/scenes/rooms.tsx`:

```ts
{ id: 'greenhouse', name: 'Greenhouse', window: 'grid', counter: 'bench' },
```

`window` and `counter` are required. The web app takes the window and counter you see from your images, so choose the closest match.

Then give the room a [Lucide icon](https://lucide.dev/icons/) in `ROOM_ICONS` in `web/src/world/Home.tsx`:

```ts
greenhouse: Sprout,
```

Import the icon at the top of that file. A room without an entry uses the armchair icon.

Open Home and choose the new icon. Turn the ceiling light on and off by selecting it. The glow must sit under the light, and the bubbles must rise inside the bottle. The browser remembers your choice until you close the tab.

## 4. Keep the iPhone and Mac apps in step

The room of the day depends on how many rooms there are. A room that exists only on the web makes the web, iPhone and Mac apps choose different rooms on the same day.

The web tests catch this. Run them from `web/`:

```sh
npx vitest run test/world/room-fixtures.test.ts
```

After you add a room, the test fails with `sky.json is stale`. To fix it for a change you plan to contribute:

1. Add the room in the same position to `RoomLook` in `apple/Packages/BotroomKit/Sources/BotroomRoom/RoomLooks.swift`. The Apple apps draw their rooms in Swift, so check the drawing code for places that need your room.
2. Run `npm run room:fixtures` from the repository root.
3. Run the web test again, then the [Apple package tests](../apple/README.md).

For a room only you will use on the web, you can skip the Swift work. Expect that test to fail in your copy.
