# Storm

A looping 20 second thunderstorm, recreated after [this post](https://x.com/yynill/status/2136950849943511254).
WebGL2 and GLSL; needs Node and a recent Chrome or Edge. Exports go to `output/`.

![Thundercloud lit from inside by a branching lightning strike](docs/storm.png)

The same frame with the measuring box switched on:

![The same thundercloud inside a measuring box with ticks and X, Y and Z labels](docs/storm-axes.png)

The commands that made them:

    npm run still -- --time 5.1 --size 1920x1080
    npm run still -- --time 5.1 --size 1920x1080 --axes

On the page, press `A` to switch the axes on or off.

## Interactive

    npm install
    npm start

Open http://localhost:5173.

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

Exports use a finer cloud than the live preview (1024 instead of 640 voxels per side), so they look crisper.
They need about 2 GB of free video memory.

Without flags you get a 2560x1440 still at 15.2 s, or a 2560x1440 video at 60 fps, both of cloud 8 without axes.

| Flag | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `--time` | still, `--loop` | `15.2` | moment in seconds, 0 to 20; separate several with commas |
| `--loop` | video | off | make a short looping video of 3 to 15 whole seconds |
| `--seed` | both | `8` | cloud shape, 0 to 999999 |
| `--size` | both | `2560x1440` | width x height in pixels |
| `--zoom` | both | `1` | above 1 is closer, below 1 is further away |
| `--axes` | both | off | draw the measuring box |
| `--samples` | both | still `64`, video `6` | passes per frame; more is smoother and slower |
| `--fps` | video | `60` | frames per second |
| `--megabits` | video | `40` | bitrate limit in Mbit/s; lower it for a smaller file |
| `--name` | both | automatic | file name, with its extension |

### `--time`

    npm run still -- --time 5.1
    npm run still -- --time "2.16,5.1,16.94"

The page shows a frame number: divide it by 60 to get the time (frame 306 is 5.1 s).

### `--loop`

    npm run render -- --loop 5
    npm run render -- --loop 10 --seed 42
    npm run render -- --loop 5 --time 16.94

Instead of circling the cloud, the camera sways gently and ends where it began. There is one strike to the ground
and two flashes inside the cloud for about every 5 seconds. `--time` picks the side you look from: the one the full
video shows at that moment (5.1 s if left out). To preview it on the page, open
http://localhost:5173/?loop=5&view=16.94.

### `--seed`

    npm run still -- --seed 42
    npm run render -- --seed 42

### `--size`

    npm run still -- --size 3840x2160
    npm run still -- --size 3440x1440
    npm run still -- --size 1440x2560 --zoom 0.8
    npm run render -- --size 1920x1080

The third one is an upright phone wallpaper; the smaller zoom keeps the whole cloud inside the narrow frame.

### `--zoom`

    npm run still -- --zoom 1.5
    npm run render -- --zoom 1.25

### `--axes`

    npm run still -- --axes
    npm run render -- --axes

### `--samples`

    npm run still -- --samples 128
    npm run render -- --samples 12

### `--fps`

    npm run render -- --fps 30

### `--megabits`

    npm run render -- --megabits 4

This is a ceiling, not a target. The default video only needs about 16 Mbit/s (40 MB), so values above that
change little.

### `--name`

    npm run still -- --name my-storm.png
    npm run render -- --name my-storm.mp4

Use letters, digits, dots, dashes and underscores only. An existing file with the same name is replaced.
Automatic names contain the seed, zoom and axes, plus time and size (stills) or height and fps (video), but not
`--samples` or `--megabits`.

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

Three wallpapers for a Galaxy S25, each with a different cloud and lightning strike:

    npm run still -- --seed 8 --time 5.1 --size 1080x2340 --zoom 0.75
    npm run still -- --seed 12 --time 16.94 --size 1080x2340 --zoom 0.75
    npm run still -- --seed 5 --time 2.16 --size 1080x2340 --zoom 0.75

A phone screen is narrow, so `--zoom 0.75` keeps the whole cloud in view; use `1` for a closer crop. For another
phone, use its screen resolution as width x height.

On the page: pause on a frame you like, set Zoom to about 0.75, choose the phone under "Still size" and press
Save still. The preview stays widescreen; only the saved picture is upright.

### Moving wallpaper

A 5 second loop for a Galaxy S25, for any cloud:

    npm run render -- --loop 5 --size 1080x2340 --zoom 0.75
    npm run render -- --loop 5 --size 1080x2340 --zoom 0.75 --seed 12

Copy the MP4 to the phone, touch and hold the home screen, then choose Wallpaper and style, Change wallpapers,
Gallery. Pick the video, then the lock screen, home screen or both. Keep videos under 15 seconds and 100 MB:
Samsung gives those limits for older Galaxy phones.

### Setting a still

Copy the PNG from `output/` to the phone, open it in Gallery and choose "Set as wallpaper" from the menu.

## Cloud seed

The seed (0 to 999999) decides the shape of the cloud: tower, lean, shelf and every billow. The same seed
always gives the same cloud. Set it on the page, in the address (`?seed=42`) or with `--seed 42`; it is
part of every automatic file name. The default is `DEFAULT_SEED` in `src/storm.js`.

## Where things are

- `src/storm.js`: cloud shape, lightning schedule (`STRIKES`) and branching (`CHANNELS`), sun direction, camera
- `src/shaders.js`: density, lighting, rain, tone mapping
- `src/renderer.js`: bakes the 3D volumes once per cloud, then ray-marches each frame; `SHARPEN`, `PREVIEW_GRID`
  and `EXPORT_GRID` set the crispness
- `src/axes.js`: the measuring box

## Licence

[MIT](LICENSE)
