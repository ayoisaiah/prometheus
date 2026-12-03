// Copyright The Prometheus Authors

import { StrictMode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import uPlot from "uplot";
import { computePosition } from "@floating-ui/dom";
import UPlotChart, { UPlotChartProps } from "./UPlotChart";
import { getUPlotOptions } from "./uPlotChartHelpers";
import { setStackedOpts } from "./uPlotStackHelpers";
import { createExemplarLayer, flattenExemplars } from "./uPlotExemplarHelpers";
import { GraphDisplayMode } from "../../state/queryPageSlice";

const { charts, settings } = vi.hoisted(() => ({
  charts: [] as {
    options: uPlot.Options;
    data: uPlot.AlignedData;
    destroy: ReturnType<typeof vi.fn>;
  }[],
  settings: { theme: "light", useLocalTime: false },
}));
vi.mock("../../state/settingsSlice", () => ({ useSettings: () => settings }));
vi.mock("@mantine/core", async (original) => ({
  ...(await original<typeof import("@mantine/core")>()),
  useComputedColorScheme: () => settings.theme,
  Text: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
vi.mock("uplot", () => ({
  default: Object.assign(
    vi.fn(function (options: uPlot.Options, data: uPlot.AlignedData) {
      expect(options.series).toHaveLength(data.length);
      const chart = { options, data, destroy: vi.fn() };
      charts.push(chart);
      return chart;
    }),
    // Return the data range without padding, so that tests can check which
    // values the Y axis range is computed from.
    { rangeNum: (min: number, max: number) => [min, max] },
  ),
}));
vi.mock("@floating-ui/dom", async (original) => ({
  ...(await original<typeof import("@floating-ui/dom")>()),
  computePosition: vi.fn(),
}));

afterEach(() => {
  cleanup();
  charts.length = 0;
  settings.theme = "light";
  settings.useLocalTime = false;
  vi.clearAllMocks();
});

const props: UPlotChartProps = {
  data: [
    {
      metric: { __name__: "up" },
      values: [
        [0, "1"],
        [10, "2"],
      ],
    },
  ],
  range: { startTime: 0, endTime: 10, resolution: 10 },
  width: 800,
  exemplars: null,
  displayMode: GraphDisplayMode.Lines,
  yAxisMin: null,
  onSelectRange: vi.fn(),
};

function runHook<A extends unknown[]>(
  hook:
    ((...args: A) => void) | (((...args: A) => void) | undefined)[] | undefined,
  ...args: A
) {
  for (const callback of Array.isArray(hook) ? hook : [hook])
    callback?.(...args);
}

describe("uPlot lifecycle", () => {
  it.each([GraphDisplayMode.Lines, GraphDisplayMode.Stacked])(
    "emphasizes only the focused series and restores widths in %s mode",
    (displayMode) => {
      const data: uPlot.AlignedData = [
        [0, 10],
        [1, 2],
        [3, 4],
      ];
      const options = getUPlotOptions(
        data,
        800,
        [
          ...props.data,
          {
            metric: { job: "second" },
            values: [
              [0, "3"],
              [10, "4"],
            ],
          },
        ],
        false,
        null,
        true,
        vi.fn(),
      );
      if (displayMode === GraphDisplayMode.Stacked) {
        setStackedOpts(options, data);
      }
      const chart = {
        series: options.series.map((series) => ({ ...series, show: true })),
        redraw: vi.fn(),
        delBand: vi.fn(),
        addBand: vi.fn(),
        setData: vi.fn(),
      };
      const focusOptions: Parameters<uPlot["setSeries"]>[1] = { focus: true };
      const focus = (seriesIdx: number | null) =>
        runHook(
          options.hooks!.setSeries,
          chart as unknown as uPlot,
          seriesIdx,
          focusOptions,
        );
      const widths = () => chart.series.map((series) => series.width);

      expect(widths()).toEqual([undefined, 1.5, 1.5]);
      focus(1);
      expect(widths()).toEqual([undefined, 3, 1.5]);
      expect(chart.redraw).toHaveBeenLastCalledWith(false, false);
      focus(1);
      expect(chart.redraw).toHaveBeenCalledTimes(1);
      focus(2);
      expect(widths()).toEqual([undefined, 1.5, 3]);
      expect(chart.setData).not.toHaveBeenCalled();
      expect(chart.delBand).not.toHaveBeenCalled();
      focus(null);
      expect(widths()).toEqual([undefined, 1.5, 1.5]);
      expect(chart.redraw).toHaveBeenCalledTimes(3);

      chart.redraw.mockClear();
      runHook(options.hooks!.setSeries, chart as unknown as uPlot, 1, {
        show: false,
      });
      expect(widths()).toEqual([undefined, 1.5, 1.5]);
      expect(chart.redraw).not.toHaveBeenCalled();
    },
  );

  it("constructs matching data and options through series, range, width, and theme changes", () => {
    const { rerender, unmount } = render(
      <StrictMode>
        <UPlotChart {...props} />
      </StrictMode>,
    );
    expect(charts).toHaveLength(2);
    expect(charts[0].destroy).toHaveBeenCalledTimes(1);
    const data = [
      ...props.data,
      {
        metric: { job: "second" },
        values: [
          [0, "3"],
          [10, "4"],
        ] as [number, string][],
      },
    ];
    rerender(
      <StrictMode>
        <UPlotChart {...props} data={data} />
      </StrictMode>,
    );
    expect(charts[charts.length - 1].data).toEqual([
      [0, 10],
      [1, 2],
      [3, 4],
    ]);
    rerender(
      <StrictMode>
        <UPlotChart
          {...props}
          data={data}
          range={{ startTime: 10, endTime: 20, resolution: 10 }}
        />
      </StrictMode>,
    );
    expect(charts[charts.length - 1].data[0]).toEqual([10, 20]);
    settings.theme = "dark";
    settings.useLocalTime = true;
    rerender(
      <StrictMode>
        <UPlotChart {...props} width={600} />
      </StrictMode>,
    );
    expect(charts[charts.length - 1].options.width).toBe(570);
    expect(charts[charts.length - 1].options.axes![0].stroke).toBe("#eee");
    expect(charts[charts.length - 1].options.tzDate).toBeUndefined();
    rerender(
      <StrictMode>
        <UPlotChart {...props} width={0} />
      </StrictMode>,
    );
    expect(charts.every((chart) => chart.destroy.mock.calls.length === 1)).toBe(
      true,
    );
    rerender(
      <StrictMode>
        <UPlotChart {...props} />
      </StrictMode>,
    );
    unmount();
    expect(charts.every((chart) => chart.destroy.mock.calls.length === 1)).toBe(
      true,
    );
  });

  it("stacks fresh data without modifying input samples and preserves zoom callbacks", () => {
    const data = [
      ...props.data,
      {
        metric: {},
        values: [
          [0, "3"],
          [10, "4"],
        ] as [number, string][],
      },
    ];
    const before = structuredClone(data);
    render(
      <UPlotChart
        {...props}
        data={data}
        displayMode={GraphDisplayMode.Stacked}
      />,
    );
    const chart = charts[0];
    expect(chart.data).toEqual([
      [0, 10],
      [1, 2],
      [4, 6],
    ]);
    expect(data).toEqual(before);
    const selection = {
      select: { left: 10, width: 30 },
      posToVal: (pos: number) => pos * 2,
    } as unknown as uPlot;
    runHook(chart.options.hooks!.setSelect, selection);
    expect(props.onSelectRange).toHaveBeenCalledWith(20, 80);
  });

  it("allocates tooltips only on init and cleans up each instance and pending positioning", async () => {
    const data: uPlot.AlignedData = [[0], [1]];
    const options = getUPlotOptions(
      data,
      800,
      props.data,
      false,
      null,
      true,
      vi.fn(),
    );
    expect(document.querySelectorAll(".u-tooltip")).toHaveLength(0);
    const hooks = options.plugins![0].hooks!;
    const makeChart = () =>
      ({
        over: document.createElement("div"),
        cursor: { left: 1, top: 2, idx: 0 },
        data,
        series: [{}, { labels: { __name__: "up" }, stroke: () => "red" }],
      }) as unknown as uPlot;
    const first = makeChart();
    const second = makeChart();
    runHook(hooks.init, first, options, data);
    runHook(hooks.init, second, options, data);
    const overlays = document.querySelectorAll<HTMLDivElement>(".u-tooltip");
    expect(overlays).toHaveLength(2);
    first.over.dispatchEvent(new Event("mouseenter"));
    expect(overlays[0].style.display).toBe("block");
    expect(overlays[1].style.display).toBe("none");
    let finish!: (result: Awaited<ReturnType<typeof computePosition>>) => void;
    vi.mocked(computePosition).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    runHook(hooks.setSeries, first, 1, {});
    runHook(hooks.setCursor, first);
    expect(overlays[0].textContent).toContain("up");
    runHook(hooks.destroy, first);
    first.over.dispatchEvent(new Event("mouseleave"));
    expect(overlays[0].style.display).toBe("block");
    await act(async () =>
      finish({
        x: 99,
        y: 99,
        placement: "right-start",
        strategy: "absolute",
        middlewareData: {},
      }),
    );
    expect(overlays[0].style.left).toBe("");
    expect(document.querySelectorAll(".u-tooltip")).toHaveLength(1);
    runHook(hooks.destroy, second);
    expect(document.querySelectorAll(".u-tooltip")).toHaveLength(0);
  });
});

describe("exemplars", () => {
  const series = [
    ...props.data,
    {
      metric: { job: "second" },
      values: [
        [0, "3"],
        [10, "4"],
      ] as [number, string][],
    },
  ];
  const exemplars = flattenExemplars([
    {
      seriesLabels: { __name__: "up", instance: "a" },
      exemplars: [
        { labels: { trace_id: "abc123" }, value: "0.5", timestamp: 5 },
        // Exemplars that can't be graphed are dropped.
        { labels: { trace_id: "inf" }, value: "+Inf", timestamp: 5 },
      ],
    },
    {
      seriesLabels: { job: "second", instance: "b" },
      exemplars: [
        { labels: { trace_id: "def456" }, value: "20", timestamp: 5 },
      ],
    },
  ]);
  const getOptions = (yAxisMin: number | null = null) =>
    getUPlotOptions(
      [
        [0, 10],
        [1, 2],
        [3, 4],
      ],
      800,
      series,
      false,
      yAxisMin,
      true,
      vi.fn(),
      createExemplarLayer(exemplars),
    );

  it("extends the Y axis to include exemplars in all display modes", () => {
    const chart = {} as uPlot;
    expect(getOptions().scales!.y.range).toBeTypeOf("function");
    const yRange = (options: uPlot.Options, min: number, max: number) =>
      (options.scales!.y.range as uPlot.Range.Function)(chart, min, max, "y");

    expect(yRange(getOptions(), 1, 4)).toEqual([0.5, 20]);
    expect(yRange(getOptions(), 0, 30)).toEqual([0, 30]);
    expect(yRange(getOptions(0), 1, 4)).toEqual([0, 20]);
    const stacked = getOptions();
    setStackedOpts(stacked, [[0], [1], [3]], 20);
    expect(yRange(stacked, 0, 4)).toEqual([0, 20]);

    // Charts without exemplars keep uPlot's default Y axis range.
    expect(
      getUPlotOptions([[0], [1]], 800, props.data, false, null, true, vi.fn())
        .scales,
    ).toBeUndefined();
  });

  it("draws exemplars of shown series and shows their labels on hover", () => {
    const options = getOptions();
    const ctx = Object.fromEntries(
      [
        "save",
        "restore",
        "beginPath",
        "rect",
        "clip",
        "moveTo",
        "lineTo",
        "closePath",
        "fill",
        "stroke",
      ].map((method) => [method, vi.fn()]),
    );
    const chart = {
      ctx,
      bbox: { left: 0, top: 0, width: 100, height: 100 },
      over: document.createElement("div"),
      // The X axis maps timestamp 5 to 50px, the Y axis maps value 0.5 to 1px
      // and value 20 to 40px.
      valToPos: (val: number, scale: string) =>
        scale === "x" ? val * 10 : val * 2,
      cursor: { left: 50, top: 2, idx: 0 },
      data: [
        [0, 10],
        [1, 2],
        [3, 4],
      ],
      // uPlot turns the stroke option into a function.
      series: options.series.map((s) => ({
        ...s,
        show: true,
        stroke: () => s.stroke,
      })),
    } as unknown as uPlot;
    const draw = () => runHook(options.hooks!.draw, chart);
    const tooltip = options.plugins![0].hooks!;
    runHook(tooltip.init, chart, options, chart.data);
    const overlay = document.querySelector<HTMLDivElement>(".u-tooltip")!;

    draw();
    expect(ctx.fill).toHaveBeenCalledTimes(2);
    expect(ctx.clip).toHaveBeenCalledTimes(1);

    // Hovering an exemplar shows its labels and those of its series.
    runHook(tooltip.setSeries, chart, 2, {});
    runHook(tooltip.setCursor, chart);
    expect(overlay.textContent).toContain("trace_id: abc123");
    expect(overlay.textContent).toContain("Associated series:");
    expect(overlay.textContent).toContain("instance: a");

    // Away from exemplars, the focused series is shown instead.
    chart.cursor.top = 90;
    runHook(tooltip.setCursor, chart);
    expect(overlay.textContent).not.toContain("trace_id");
    expect(overlay.textContent).toContain("job: second");

    // Hiding a series in the legend hides the exemplars that don't belong to
    // any shown series.
    chart.series[2].show = false;
    ctx.fill.mockClear();
    draw();
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    chart.cursor.top = 40;
    runHook(tooltip.setCursor, chart);
    expect(overlay.textContent).not.toContain("def456");
    chart.series[2].show = true;
    draw();
    runHook(tooltip.setCursor, chart);
    expect(overlay.textContent).toContain("trace_id: def456");

    runHook(tooltip.destroy, chart);
  });
});
