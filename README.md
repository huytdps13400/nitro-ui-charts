# nitro-ui-charts

Native charts for [NitroUI](https://github.com/margelo/nitro). Line, area, bar, scatter, bubble, candlestick, pie, donut and sparkline charts, drawn with Core Graphics on iOS and `Canvas` on Android.

- **Declarative marks.** Compose `<Line>`, `<Area>`, `<Bar>`, `<Scatter>`, `<Candlestick>`, `<ReferenceLine>` and `<ReferenceArea>` inside one chart, on one or two value axes.
- **Scrubbing.** A drag along the chart snaps to the nearest datum with a crosshair, markers, a callout and a haptic tick. A parent `ScrollView` keeps scrolling: by default the chart only takes drags along its axis.
- **Zoom and scroll.** Pinch, drag with momentum and double tap run natively at the display's frame rate.
- **Animation.** Every change animates from what is on screen, so a new range or a stacked/grouped switch morphs instead of jumping, even when interrupted. Spring, ease-out, ease-in-out or linear. Reduce Motion is respected.
- **Large data.** Lines and areas longer than the plot is wide are reduced with min–max (M4) decimation: every pixel column keeps its first, last, lowest and highest point, so peaks and dips survive.
- **Correct axes.** Ticks are round numbers (the d3 algorithm) and calendar steps on time axes (hours, days, months, years). Labels are measured natively, thinned evenly so they never overlap, and kept inside the view.
- **Accessibility.** Every chart has a spoken summary ("Revenue rises from $50.2K to $96.4K, between …") and can be stepped through value by value (VoiceOver adjustable, TalkBack slider). iOS also exposes an Audio Graph through `AXChartDescriptor`.
- **Light and dark themes**, right-to-left layout (`rtl`) and localized dates (`locale`).

[Why the charts work this way](https://huytran.cv/open-source/nitro-ui-charts/) covers the drawing, the accessibility support and the limits.

## Install

```sh
bun add nitro-ui-charts
```

Peer dependencies: `react` 19, `nitro-ui-renderer` 0.4 or later, and the `nitro-core` that renderer uses (the bindings are generated with Nitrogen `1.0.0-alpha.nightly.137`). The package ships TypeScript source and the generated native bindings; after installing, rebuild the app (`nitro-ui prepare`, then `nitro-ui ios` / `nitro-ui android`). The CLI copies each native package into `.nitro/native/`, next to `nitro-core` and `nitro-ui-renderer`, which is where `Package.swift` looks for them.

## Line and area

```tsx
import { CartesianChart, Area, ReferenceLine } from 'nitro-ui-charts'

// Outside the component: a function prop with a new identity rebuilds the chart.
const formatPrice = (v: number) => `$${v.toFixed(2)}`

<CartesianChart
  data={prices}
  x="date"
  layout={{ height: 220 }}
  yDomain={{ zero: false }}
  onSelect={(s) => setPrice(s?.values[0]?.formatted ?? null)}
>
  <Area y="close" name="Close" color="#16A34A" format={formatPrice} />
  <ReferenceLine y={prices[0].close} label="Open" dash={[4, 4]} />
</CartesianChart>
```

`x` and `y` take a field name or a function `(datum, index) => value`. Field names are cached per `data` array; functions are called on every rebuild. The x scale follows the data unless `xScale` says otherwise:

| x values | Without bars | With bars |
| --- | --- | --- |
| strings | category (`band`) | category |
| `Date`s | time | category (time with candlesticks) |
| numbers | linear | category |

`xScale` also takes `'log'`; `yScale` is `'linear'` or `'log'` (both value axes). Without a height or flex, a chart is 220 pt tall.

`null`, `undefined` and `NaN` values leave a gap (`connectGaps` draws across). Rows whose x is missing are skipped.

## Bars

```tsx
<CartesianChart data={revenue} x="month" layout={{ height: 220 }}>
  <Bar y="ios" name="iOS" stack={stacked ? 'total' : undefined} radius={4} />
  <Bar y="android" name="Android" stack={stacked ? 'total' : undefined} radius={4} />
</CartesianChart>
```

Bars without `stack` are grouped. `stackOffset` is `'diverging'` for bars by default (negatives stack down) and `'none'` for areas; `'expand'` stacks to 100 % and `'silhouette'` centers the stack. `orientation="horizontal"` turns every mark sideways. `labels` prints values past the bar ends, or inside them with `labels={{ position: 'inside' }}`.

## Marks

Every series mark takes `name`, `color`, `axis` (`'y'`, or `'y2'` for a second value axis: on the right, or on top in a horizontal chart), `format` (callout and VoiceOver), `hidden` and `excludeFromSelection`.

| Mark | Props |
| --- | --- |
| `<Line>` | `y`, `width`, `dash`, `curve`, `connectGaps`, `points` (dots), `threshold={{ value, above, below }}` (colors the line on either side of a value). |
| `<Area>` | `y`, `y0` (a lower edge: a number or a field, for bands), `fill` (a color or `{ colors, positions }` gradient; a fading gradient by default), `fillOpacity`, `line`, `curve`, `connectGaps`, `stack`, `stackOffset`. |
| `<Bar>` | `y`, `fill`, `colors` (per bar), `radius`, `thickness`, `labels`, `base`, `stack`, `stackOffset`. |
| `<Scatter>` | `y`, `size` (a radius, or a field scaled by area into `sizeRange`, `[3, 14]` by default: bubbles), `shape` (`circle`, `square`, `diamond`, `triangle`), `colors`, `opacity`. |
| `<Candlestick>` | `open`, `high`, `low`, `close`, `upColor`, `downColor`, `thickness`, `wickWidth`, `ohlc` (ticks instead of bodies). |
| `<ReferenceLine>` | `y` (horizontal) or `x` (vertical), `label`, `labelPosition`, `color`, `width`, `dash`, `extendDomain` (default true). |
| `<ReferenceArea>` | `y1`/`y2` or `x1`/`x2`, `color`, `opacity`, `label`. |

Curves: `monotone` (default, never overshoots), `linear`, `natural`, `step`, `stepBefore`, `stepAfter`, `catmullRom`.

Mark components accept any data type; to check field names against your data, give the type: `<Line<Price> y="close" />`.

## Axes and domains

`xAxis`, `yAxis` and `y2Axis` take `hidden`, `position`, `tickCount`, `tickValues`, `format`, `grid`, `line`, `ticks`, `labelColor`, `labelSize`, `inside` (labels inside the plot, no gutter), `title`, `labelGap` and `size` (a fixed gutter). In a horizontal chart `xAxis` is the category axis on the left and `yAxis` the value axis along the bottom.

`xDomain`, `yDomain` and `y2Domain` take `min`, `max`, `zero`, `nice` and `padding`. Value axes include zero for bars and areas and round to ticks; the x axis runs edge to edge (rounded for scatter-only charts).

## Pie and donut

```tsx
import { PieChart } from 'nitro-ui-charts'

<PieChart data={languages} value="share" label="name" innerRadius={0.6} gap={2} legend layout={{ height: 220 }} />
```

Tap or long-press a slice to select it: it grows and the callout shows its value and percentage (`onSelect` receives `{ index, datum, label, value, fraction }`). `gap` separates slices by an even gap in points at every radius. `startAngle`/`endAngle` (degrees clockwise from 12 o'clock; `-90` and `90` for a half donut), `sort`, `colors` and `format` complete it. `sliceLabels` prints percentages on slices of at least `minFraction` (0.06) of the total, with an optional `format` and `color`. `legend` (`true` or `'bottom'`, or `'top'`) lists the slices; tapping one hides it and the others grow to fill the circle.

## Sparkline

```tsx
<Sparkline data={closes} area baseline={closes[0]} layout={{ flex: 1, height: 36 }} />
```

A line (or `area`) over an array of numbers, with no axes and 2 pt insets. `baseline` draws a dashed reference line. `color`, `curve`, `width`, `animation` and `accessibilityLabel` are optional; it is not interactive unless `interactive`.

## Selection

```tsx
<CartesianChart selection={{ activation: 'pan', haptics: true, persist: false, callout: 'top' }} onSelect={…} />
```

- `activation`: `'pan'` (default: starts on a drag along the axis, so the page still scrolls), `'longPress'` (250 ms), or `'immediate'` (starts at touch down and keeps the touch: for charts outside a scroll view).
- `persist`: keep the selection after the finger lifts; a tap then selects.
- `callout`: `'top'` (pinned to the top of the chart, beside the selection), `'point'` (next to the datum) or `false` to drive your own UI from `onSelect`.
- `haptics`: a selection tick per change (default on). `selection={false}` turns scrubbing off.
- `onSelect` receives `{ index, datum, x, xLabel, values: [{ name, value, formatted, color }], position }`, or `null` when the selection clears. It runs synchronously on the main thread during the gesture: a header updated through a ref changes in the same frame.
- `ref.current.select(index | null)` selects a datum from code.
- Scatter-only charts snap in two dimensions, to the nearest point within 32 pt, and the callout always sits next to the point. They default to `activation: 'longPress'` and `persist: true`, so a tap selects a point and a second tap clears it.
- Zoomed in, a drag scrolls, so scrubbing starts with a long press.

### Range

```tsx
<CartesianChart selection={{ range: true }} onRangeSelect={(r) => …} />
```

Two fingers on the plot select everything between them. The callout shows each series' change, e.g. `-90 ms (−57.1%)`, and `onRangeSelect` receives `{ start, end, values: [{ name, color, from, to, change, changeRatio, formatted }] }`, then `null` when the fingers lift. With pinch zoom on, two fingers zoom instead.

## Zoom and scroll

```tsx
<CartesianChart zoom={{ initial: { start: 0.75, end: 1 } }} onViewportChange={(v) => …} />
```

Pinch along the x axis to zoom, drag to scroll (with momentum), double tap to zoom out. Native moves the window itself, at the display's frame rate, and reports each new window. JavaScript then rebuilds the scene for it: the value axis fits the visible data (`autoScaleY`), ticks match the zoom level and long series are decimated at the new resolution. Only the data near the window is drawn.

- `zoom`: `true` or `{ pinch, scroll, doubleTapReset, minPoints, autoScaleY, initial }`, all on by default; `minPoints` (4) limits how far it zooms in. `initial` is read once.
- `viewport={{ start, end }}` (fractions of the x domain, needs `zoom`) moves the window when it changes. Passing back what `onViewportChange` reported is safe: it does not interrupt the gesture.
- `ref.current.resetZoom()` animates back to the whole domain.
- A vertical drag on a zoomable chart still scrolls the page.

## Legend

`legend` (`true` or `'top'`, or `'bottom'`) adds a row of series names above the chart. Tapping an entry hides or shows its series; the others rescale and morph into place. Colors and the x axis stay as they were.

## Transitions

Every scene change animates from what is on screen. When points or bars are added or removed (a new time range, a live feed, a hidden series), they are matched by their x value, so the points that stay slide into place and the new ones grow in, instead of the whole chart cross-fading. `animation={{ duration, easing, damping }}` tunes it (450 ms spring with damping 0.9 by default); `animation={false}` turns it off.

## Styling

`colorScheme` follows the system by default. `theme` overrides any token of `lightTheme` / `darkTheme`: `palette`, `labelColor`, `labelSize`, `gridColor`, `gridWidth`, `gridDash`, `axisColor`, `crosshairColor`, `background`, `positive`, `negative`, `tooltipBackground`, `tooltipText`, `tooltipSecondaryText`. `insets` (top, right, bottom, left; `[8, 4, 0, 0]` by default) adds space around the plot; axis gutters are measured from the labels.

`locale` formats dates in the callout and on time axes with `Intl`. Numbers use `formatNumber` (exported, with `compact`, `prefix`, `suffix`, `signed` and separator options); pass `format` to a mark or an axis for other number formats.

Chart text (axis labels, value labels, the callout) follows the system text size: Dynamic Type on iOS, the font size setting on Android, up to twice the given size, and changes while the app runs. `allowFontScaling={false}` keeps the sizes as given.

## Performance

- The scene is rebuilt only when something it reads changes. Props are compared by content three levels deep, so inline objects and short arrays (`zoom={{ … }}`, `dash={[4, 4]}`, `theme`) are fine. Functions (`format`, accessor functions, `formatX`) compare by identity: define them outside the component or memoize them, or every parent render rebuilds the chart.
- Treat `data` as immutable and pass a new array when it changes. Columns, x positions, stacks, extents and decimation are cached per array; an array that grows in place is noticed by its length, an element changed in place is not.
- Zooming rebuilds the scene once per new window on the main thread, so that work is kept per window: the window's extent comes from block minima and maxima, coarser decimation levels are derived from one shared level, and only the data near the window is drawn. On a Mac without a JIT (close to Hermes), a 100,000-point line rebuilds in about 1 ms zoomed out and 5 ms zoomed in.
- Native measures label text once per string and font. A scroll or pinch frame only moves the measured labels to the new window; text is measured again only when JavaScript's scene for that window arrives. The Audio Graph descriptor is built only when VoiceOver asks for it.

## Using the engine directly

`nitro-ui-charts/core` exports the scale, tick, time, curve, path, stacking, decimation (`decimateMinMax`, `decimateLTTB`) and formatting code, plus `buildCartesian` and `buildPie`. It has no React or native dependency, so it can build a scene on any thread or in tests. See [docs/scene-format.md](docs/scene-format.md) for the scene the native views draw.

## Architecture

JavaScript turns the chart's props into a *scene*: a small JSON description (layers, axes, styles, interaction) plus one flat `number[]` of geometry in normalized plot space. The native view lays out axes with real text metrics, draws the layers, interpolates between scenes and runs every gesture. JavaScript hears about a gesture only when it changes something: a new selected datum, a new range, a new zoom window.

## Notes on NitroUI

- The first frame already has the right axes: the chart measures its native view in a layout effect (NitroUI sets native frames before layout effects run) and re-renders for the real plot size before anything is drawn.
- Selection callbacks run synchronously on the main thread, so a header updated from `onSelect` through a ref changes in the same frame. A React state update made there renders one task later.
- Charts inside a recycling `List` keep their state between rows: give each row's chart a `key` tied to its data.

## Development

```sh
bun install
bun test          # engine tests (ticks, curves, stacking, decimation, builders)
bun run typecheck
bun run example:prepare
bun run example:ios       # or example:android
```

## License

MIT

Made by [Huy Tran](https://huytran.cv), a React Native developer.
