# Storm

A looping 20 second thunderstorm, recreated after [this post](https://x.com/yynill/status/2136950849943511254).
WebGL2 and GLSL; needs Node and a recent Chrome or Edge. Exports go to `output/`.

![Thundercloud with rain falling below it, lit by a branching lightning strike](docs/storm.png)

The same frame with the measuring box switched on:

![The same thundercloud inside a measuring box with ticks and X, Y and Z labels](docs/storm-axes.png)

The anvil shape in the vertical layout:

<img src="docs/storm-anvil.png" alt="Upright picture of a thunderhead with a flat anvil top, rain and lightning" width="270">

The commands that made them:

    npm run still -- --time 5.1 --size 1920x1080 --zoom 0.85
    npm run still -- --time 5.1 --size 1920x1080 --zoom 0.85 --axes
    npm run still -- --time 5.1 --size 540x1170 --form anvil --seed 12 --shift 0.05

On the page, press `A` to switch the axes on or off.

## Interactive

    npm install
    npm start

Open http://localhost:5173.

Everything is composed at screen resolution, which is quick; only Save still and Export use the full size.

- **Size** picks horizontal or vertical. Vertical shows the upright picture and starts with a narrower cloud.
- **Cloud width**, **Zoom** and **Move down / up** adjust the composition.
- **Shape** switches between a broad heap and a thunderhead with an anvil top. **Rain** goes from none to a downpour.
- **Video** switches between the full circle and a short loop seen from the side that is on screen.

The address keeps all of these, so you can bookmark a composition.

| Key | Action |
| --- | --- |
| Space | play / pause |
| Left, Right (+ Shift) | step 1 (10) frames |
| N | jump to the next lightning |
| R | new random cloud |
| A | axes on / off |
| S | save the current frame as PNG |
| H | hide / show the controls |

## Command line

`npm run still` saves PNG wallpapers and `npm run render` saves the 20 second video. Everything lands in
`output/`. Put flags after `--`:

    npm run still
    npm run render

Exports use a finer cloud than the live preview, so they look crisper. They need about 3 GB of free video memory.

Without flags you get a 2560x1440 still at 15.2 s, or a 2560x1440 video at 60 fps, both of cloud 8 without axes.

To save time, add `--draft` while you look for a good moment, then run the same command without it.

| Flag | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `--draft` | both | off | small, rough and quick, for trying things out |
| `--layout` | both | from `--size` | `horizontal` or `vertical` |
| `--shift` | both | `0` | move the picture up (or down, if negative), -0.4 to 0.4 |
| `--cloud-width` | both | `1.6`, vertical `1` | 1 to 2 |
| `--form` | both | `heap` | `heap` or `anvil`, the shape of the cloud |
| `--rain` | both | `1` | strength of the rain, 0 (dry) to 2 |
| `--time` | still, `--loop` | `15.2` | moment in seconds, 0 to 20; separate several with commas |
| `--loop` | video | off | make a short looping video of 3 to 15 whole seconds |
| `--seed` | both | `8` | cloud shape, 0 to 999999 |
| `--size` | both | `2560x1440`, vertical `1080x2340` | width x height in pixels |
| `--zoom` | both | `1`, vertical `0.75` | above 1 is closer, below 1 is further away |
| `--axes` | both | off | draw the measuring box |
| `--samples` | both | still `64` (draft `16`), video `6` (draft `2`) | passes per frame; more is smoother and slower |
| `--fps` | video | `60` (draft `30`) | frames per second |
| `--megabits` | video | `40` | bitrate limit in Mbit/s; lower it for a smaller file |
| `--name` | both | automatic | file name, with its extension |

### `--draft`

    npm run still -- --draft --time "1.4,5.1,9.08,14.38,17.76"
    npm run render -- --draft --loop 5 --layout vertical
    npm run render -- --draft

A draft has the same framing and lightning as the final picture, with about 960x540 pixels. On an RTX 4070 the
5 second loop takes about 4 seconds as a draft and about a minute in full.

### `--layout`

    npm run still -- --layout horizontal
    npm run still -- --layout vertical

Horizontal has a wide cloud with extra side towers. Vertical is 1080x2340 with a slimmer cloud and a smaller zoom
that keeps it inside the narrow frame. `--size`, `--zoom` and `--cloud-width` still override each of these, and
with only `--size` the layout follows from its shape.

### `--shift`

    npm run still -- --layout vertical --shift 0.15
    npm run still -- --layout vertical --shift -0.1
    npm run render -- --layout vertical --loop 5 --shift 0.15

0.15 moves everything up by 15% of the picture's height.

### `--cloud-width`

    npm run still -- --cloud-width 1
    npm run still -- --cloud-width 1.9 --time 5.1

### `--form`

    npm run still -- --form anvil
    npm run still -- --form anvil --layout vertical --time 5.1 --seed 12

`anvil` is a fully grown thunderhead: its top has spread out flat, with a small dome in the middle. It suits the
vertical layout. The seed works for both shapes.

### `--rain`

    npm run still -- --rain 0
    npm run still -- --rain 0.5
    npm run render -- --rain 2 --loop 5

### `--time`

    npm run still -- --time 5.1
    npm run still -- --time "2.16,5.1,16.94"

Good moments for lightning on the near side of the rain are 3.16, 10.56 and 17.76; in the middle 2.16, 5.1, 8.1, 11.4,
15.2 and 16.94; and on the far side 1.4, 9.08 and 14.38. The cloud glows from inside at almost any moment.

The page shows a frame number: divide it by 60 to get the time (frame 306 is 5.1 s).

### `--loop`

    npm run render -- --loop 5
    npm run render -- --loop 10 --seed 42
    npm run render -- --loop 5 --time 16.94

Instead of circling the cloud, the camera sways gently and ends where it began. About every
5 seconds there is one strike in the middle of the rain, one on its far side and one on its near side. The cloud keeps
flickering in between.
`--time` picks the side you look from: the one the full
video shows at that moment (5.1 s if left out). On
the page, stop at a side you like and choose a loop under Video.

### `--seed`

    npm run still -- --seed 42
    npm run render -- --seed 42

### `--size`

    npm run still -- --size 3840x2160
    npm run still -- --size 3440x1440
    npm run still -- --size 1440x2560
    npm run render -- --size 1920x1080

### `--zoom`

    npm run still -- --zoom 1.5
    npm run render -- --zoom 1.25

### `--axes`

    npm run still -- --axes --zoom 0.85
    npm run render -- --axes --zoom 0.85

The box is as wide as the cloud, so with the usual wide cloud it only fits the frame at a zoom of 0.85 or less.

### `--samples`

    npm run still -- --samples 128
    npm run render -- --samples 12

### `--fps`

    npm run render -- --fps 30

### `--megabits`

    npm run render -- --megabits 4

This is a ceiling, not a target. The default video needs roughly 35 Mbit/s (about 90 MB), so values above that change
little.

### `--name`

    npm run still -- --name my-storm.png
    npm run render -- --name my-storm.mp4

Use letters, digits, dots, dashes and underscores only. An existing file with the same name is replaced.
Automatic names contain the seed, zoom, shift, cloud width, form, rain, axes and draft where they are not at their usual value, plus
time and size (stills) or height and fps (video), but not `--samples` or `--megabits`.

### Several flags together

    npm run still -- --seed 42 --time 5.1 --size 3840x2160 --zoom 1.5 --samples 128
    npm run render -- --seed 42 --axes --fps 30 --name storm-with-axes.mp4

### Another port for the page

`npm start` uses port 5173. To change it in PowerShell:

    $env:PORT=8080; npm start

## Phone wallpapers

| Phone | `--size` |
| --- | --- |
| Galaxy S25 | `1080x2340` |
| Galaxy S25+, S25 Ultra | `1440x3120` |

Try a few moments as drafts first, moved up a little to leave room for icons:

    npm run still -- --layout vertical --shift 0.15 --draft --time "3.16,5.1,9.08,17.76"

Then save the one you like at full size:

    npm run still -- --layout vertical --shift 0.15 --time 5.1
    npm run still -- --size 1440x3120 --shift 0.15 --time 5.1 --seed 12

The first is for a Galaxy S25, the second for an S25+ or Ultra with another cloud. For another phone, use its screen
resolution as `--size`.

On the page: choose the phone under Size, press N until you like the lightning, set Move down / up and press Save
still.

### Moving wallpaper

A 5 second loop for a Galaxy S25, for any cloud. Leave out `--draft` once you are happy with it:

    npm run render -- --layout vertical --loop 5 --shift 0.15 --draft
    npm run render -- --layout vertical --loop 5 --shift 0.15
    npm run render -- --layout vertical --loop 5 --shift 0.15 --seed 12

Copy the MP4 to the phone, touch and hold the home screen, then choose Wallpaper and style, Change wallpapers,
Gallery. Pick the video, then the lock screen, home screen or both. Keep videos under 15 seconds and 100 MB:
Samsung gives those limits for older Galaxy phones.

### Setting a still

Copy the PNG from `output/` to the phone, open it in Gallery and choose "Set as wallpaper" from the menu.

## How it follows real storms

- **Strikes to the ground** start with a faint leader that forks its way down. When it lands, the return stroke lights
  the channel and all its branches. Two to four weaker strokes follow about 60 ms apart and use only the main channel,
  and one of them may leave it glowing. The fading channel breaks up into beads.
- **Every strike stays inside**: it starts in the cloud and comes down through the rain, which dims it a little. It keeps
  at least 5% of the rain's width away from the edges, from whichever side you look (`LIGHTNING_MARGIN` in `src/storm.js`).
- **Flashes inside the cloud** are runs of mostly dim pulses that roll from one part of the cloud to another. A new one
  starts 4 to 5 times a second, so the cloud never rests (`GLOWS_PER_SECOND` in `src/lightning.js`).
- **Rain** falls in one heavy shaft with lighter ones beside it. The shafts lean with the wind, get heavier and
  lighter in surges, and spread out as spray at the ground. Lightning lights them up.
- **The cloud base** is flat, because clouds form at one height.

Some things are changed on purpose. The leader takes 70 ms, about twice as long as in nature, so that you can see it at
60 fps. Rain at this scale would need minutes to reach the ground; here it takes about 0.6 seconds. And only a
very busy storm flashes this often.

Sources: US National Weather Service on [return strokes](https://www.weather.gov/safety/lightning-science-return-stroke),
[dart leaders](https://www.weather.gov/safety/lightning-science-dart-leaders) and
[downbursts](https://www.weather.gov/spotterguide/downbursts); [Rakov](https://iee.usp.br/sites/default/files/biblioteca/producao/2013/Livros/Rakov.pdf)
on the number of strokes and the time between them; [Storm Highway](https://stormhighway.com/types.php) on types of lightning.

## Cloud seed

The seed (0 to 999999) decides the shape of the cloud (tower, lean, shelf and every billow) and where it rains. The same seed
always gives the same cloud. Set it on the page, in the address (`?seed=42`) or with `--seed 42`; it is
part of every automatic file name. The default is `DEFAULT_SEED` in `src/cloud.js`.

## Where things are

- `src/storm.js`: camera, sun direction and motion
- `src/cloud.js`: the two cloud shapes
- `src/lightning.js`: lightning schedule (`STRIKES`), glows inside the cloud, flicker, and branching (`CHANNELS`)
- `src/rain.js`: where it rains and how many drops (`DROPS`)
- `src/shaders.js`: density, lighting, rain, tone mapping
- `src/renderer.js`: bakes the 3D volumes once per cloud, then ray-marches each frame; `SHARPEN` and `QUALITY` set
  the crispness
- `src/layout.js`: what the horizontal and vertical layouts start out with
- `src/axes.js`: the measuring box

## Licence

[MIT](LICENSE)
