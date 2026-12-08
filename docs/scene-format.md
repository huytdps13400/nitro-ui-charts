# Scene format

The native chart view draws a *scene*. JavaScript builds it (`buildCartesian`, `buildPie` in `src/chart/`) and sends it with one call:

```ts
setScene(scene: string, geometry: number[]): void
```

`scene` is JSON. `geometry` is one flat array of doubles that holds every coordinate; the JSON refers to slices of it with **ranges**, `[offset, length]`. Big data never goes through JSON, and native reads it without parsing.

`src/core/scene.ts` holds the TypeScript types and is the source of truth. The renderers are `ios/` (Core Graphics) and `android/` (`Canvas`). This document gives the rules a renderer must follow.

## Units and spaces

- **Sizes** (widths, radii, fonts, insets, gaps) are in points on iOS and dp on Android.
- **Colors** are `0xRRGGBBAA` numbers, as NitroUI's `processColor` returns them.
- **Coordinates** are normalized. In `plot` space, x goes from 0 (left) to 1 (right) and y from 0 (bottom) to 1 (top), across the plot rectangle. In `square` space, the same 0..1 box is the largest square centered in the plot, so pies stay round.
- With `fontScaling` (default true), every text size is multiplied by the system text size (iOS Dynamic Type for the body style, Android `fontScale`), clamped to 0.5–2.
- With `rtl: true`, x is mirrored: `viewX = plot.maxX − x · plot.width`.
- `NaN` in geometry means *missing*: skip the point, bar or segment. Path numbers (below) must be finite; a command code that is not 0–3 ends the path.
- Any number may arrive as anything JSON can carry (`JSON.stringify` turns `NaN` into `null`); renderers must not crash on non-finite or out-of-range numbers, negative ranges or ranges past the end of `geometry`.

## Layout

Native, not JavaScript, computes the plot rectangle, because only native can measure text:

1. Start from the view bounds minus `insets` (top, right, bottom, left).
2. For each axis that is not `inside`, reserve a gutter on its side: the widest label (vertical axes) or the label height (horizontal axes), plus `labelGap`, `tickLength`, and the title height plus 4 when the axis has a title. A fixed `size` replaces the measurement.
3. Reserve half a label height above and below the plot when a vertical axis exists, so the top and bottom labels are not cut off.
4. Report the plot rectangle with `onPlotLayout(width, height, plotX, plotY, plotWidth, plotHeight)`, after the layout pass (asynchronously), and again whenever JavaScript sets a new `onPlotLayout` listener. JavaScript uses it to pick tick counts and decimation and sends a new scene.

Axis labels are centered on their tick (labels of an `inside` vertical axis sit just above it), moved back inside the view if they would be cut off, and, when `hideOverlapping`, thinned: keep every *k*-th label for the smallest *k* at which no two kept labels are closer than `minLabelGap` (only the first when none fits). Labels therefore stay evenly spaced.

## Paths

A path layer's numbers are commands:

| Code | Command | Numbers |
| --- | --- | --- |
| 0 | move | `0, x, y` |
| 1 | line | `1, x, y` |
| 2 | cubic Bézier | `2, c1x, c1y, c2x, c2y, x, y` |
| 3 | close | `3` |

Arcs are already converted to cubic Béziers (four per arc, whatever the angle), so every slice of a pie has the same command sequence and can morph.

## Layers

Layers are drawn in order, between the grid (below) and the axis lines and labels (above). Each has a stable `id` (unique in the scene), `clip` (clip to the plot, outset by half the stroke width plus 1), `opacity` and `space`. When the chart is zoomed, every `plot`-space layer is clipped.

| Kind | Numbers | Notes |
| --- | --- | --- |
| `path` | `d` | `fill` then `stroke`. A path stroke can have a `gradient` (threshold lines); other layers ignore stroke gradients. Zoomed in, an unfilled path may drop the segments outside the plot. |
| `rects` | `r`: 4 per bar | `position, thickness` across the bar and `base, end` along it. `horizontal` swaps the axes. The corners at the `end` are rounded by `radius`, both ends when `radiusBase`. `minLength` keeps zero-length bars visible. `colors` overrides `fill` per bar. |
| `points` | `p`: 2 per point | `radius`, or one radius per point in `sizes`. `shape`: circle, square, diamond, triangle. |
| `segments` | `s`: 4 per segment | `x1, y1, x2, y2`, one `stroke`, optional per-segment `colors`. |
| `labels` | (in JSON) | Text at a point with `dx`/`dy` offsets, alignment, optional background pill. `keepInside` moves labels back into the view. |

Gradient `from`/`to` points are in the layer's space; `stops` are `[offset, color]` pairs.

## Animation

When a scene arrives, each layer animates for `animation.duration` milliseconds with `animation.easing`:

- If the new layer has `morph: true` and `from` numbers, animate from `from` even though the previous scene has the layer. JavaScript sets it when items were added or removed: `from` holds the old positions of matched items and the entry pose of new ones, laid out like the new numbers.
- If the previous scene has a layer with the same `kind:id` and **compatible** numbers, interpolate each number from what is on screen now (not from the previous target), so an interrupted animation continues smoothly. Numbers are compatible when the arrays have the same length and, for paths, the same command codes in the same places.
- A new layer with `from` numbers animates from them (bars growing from the baseline, lines rising from zero).
- Otherwise the old layer fades out and the new one fades in.
- If the new layer's numbers equal the running animation's target (and the layer list did not change), the animation keeps going: a re-sent scene does not restart it.
- Fades are linear.
- `spring` is a damped spring with damping ratio `damping` (0.9 by default) that settles at the end of the duration.
- When the system asks for reduced motion, apply scenes without animation (iOS: Reduce Motion; Android: animator duration scale 0).

## Interaction

`interaction.mode`:

- `x`: snap to the nearest of `positions` (sorted, normalized x, one per **slot**). Draws the `crosshair.x` line, the `band` behind a category and one dot per `markers` entry (`values`: the normalized value-axis position per slot, NaN hides it). Slots are not data indices: JavaScript maps between them (long or zoomed series have fewer slots than data).
- `y`: the same along y, for horizontal bars.
- `sector`: the slice under the finger, from `sector.angles` (start and end per slice, radians clockwise from 12 o'clock) and the `inner`/`outer` radii. The selected slice is redrawn 6 pt larger.
- `xy`: the nearest point in two dimensions, `positions` (x) and `positions2` (y), within `maxDistance` points. Crosshairs are drawn through the point (the horizontal one through its marker); with `persist`, a tap toggles the selection.
- `none`.

Activation: `pan` starts when the finger moves mostly along the snapping axis, so a parent scroll view keeps vertical drags. `longPress` starts after `longPressMs`. `immediate` starts at touch down. With `persist`, the selection stays after the finger lifts and a tap selects; otherwise it clears on lift. `haptics` plays a selection tick per change.

On each change native calls `onSelectionChange(slot, x, y)` **synchronously** (−1 when cleared; x, y is the anchor in view coordinates). JavaScript answers in the same call with `setCallout(json)`: a title and rows of `{ color, name, value }`, drawn with the `callout` style at the top of the view (`top`) or next to the point (`point`), beside the selection where it fits. `setCallout('')` hides it. `select(slot)` selects from JavaScript; a slot outside the scene clears the selection. A new scene keeps the selected slot when it still exists.

With `range`, two fingers select a range: native calls `onRangeSelectionChange(start, end)` with two slots (−1, −1 when it ends), shades the plot between them with `rangeFill` and draws both selections; JavaScript answers with `setCallout`.

## Viewport

`viewport` makes the chart zoomable: `{ axis, start, end, scrollable, zoomable, doubleTapReset, minSpan, revision }`. Geometry stays in full-domain coordinates; native maps plot-space layers through the window (`x' = (x − start) / (end − start)` along `axis`) and clips them to the plot, so scrolling and pinching need no new scene. Axis labels are not remapped: JavaScript places them for the window and native drops the ones outside the plot.

Native owns the window during gestures and reports it with `onViewportChange(start, end)`, at most once per frame and only when it changed. It adopts `start`/`end` from a scene only when `revision` changed (JavaScript moved the window: the initial window, a controlled `viewport`, `resetZoom`), so a scene rebuilt for the user's window never fights the gesture in progress. Even then, a window that is already shown, or that arrives while a pinch or scroll is in progress, does not move the chart. A window outside 0..1 or narrower than `minSpan` is clamped and the clamped window is reported back. While zoomed, a drag scrolls and scrubbing needs a press; with `zoomable`, two fingers pinch, so `range` is off.

## Measuring

`measure()` returns `[width, height, plotX, plotY, plotWidth, plotHeight]` for the last scene, or an empty array before the view has a size. JavaScript calls it from a layout effect so the first frame is built for the real plot.

## Accessibility

`accessibility.label` and `summary` form the chart's description. `valueCount` is the number of slots VoiceOver and TalkBack step through. The scene carries no spoken text per slot: when the selection changes, JavaScript formats the selected slot and passes it to `setAccessibilityValue` from `onSelectionChange` (and again when a new scene changes the selected datum). iOS reads it as the adjustable value while swiping up and down; Android sets it as the state description and announces it on change. `series`, `xAxis` and `yAxis` describe the data for iOS Audio Graphs (`AXChartDescriptor`); Android ignores them.

## Parsing

Both renderers parse leniently and fill the same defaults: a missing field, a `null` (what `JSON.stringify` makes of `NaN`) or a value of the wrong type takes its default instead of rejecting the scene. Only text that is not a JSON object is rejected (`setScene` throws to JavaScript). The defaults are listed in `ios/ChartScene.swift` and `android/…/ChartScene.kt`.

