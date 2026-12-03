import uPlot from "uplot";
import { ExemplarSeries, Metric } from "../../api/responseTypes/query";

// ExemplarPoint is a single exemplar together with the labels of the
// series it was recorded for.
export interface ExemplarPoint {
  seriesLabels: Metric;
  labels: Metric;
  value: number;
  timestamp: number;
}

// PlacedExemplar is an exemplar that was drawn on the chart, with its
// position in CSS pixels relative to the plotting area.
interface PlacedExemplar {
  exemplar: ExemplarPoint;
  left: number;
  top: number;
}

// ExemplarLayer draws exemplars onto a uPlot chart and finds the exemplar
// under the cursor.
export interface ExemplarLayer {
  // The minimum and maximum exemplar values, or null if there are none.
  valueRange: [number, number] | null;
  draw: (u: uPlot) => void;
  find: (u: uPlot, left: number, top: number) => ExemplarPoint | null;
}

// Side length of the (rotated) square marker in CSS pixels.
const exemplarMarkerSize = 7;
// Maximum distance in CSS pixels between the cursor and an exemplar's center
// for the exemplar to count as hovered.
const exemplarHoverRadius = 6;
const exemplarFill = "#92bce1";
export const exemplarStroke = "#0275d8";

// Flattens the /api/v1/query_exemplars response into a list of points,
// dropping exemplars whose value can't be graphed.
export const flattenExemplars = (data: ExemplarSeries[]): ExemplarPoint[] =>
  data.flatMap(({ seriesLabels, exemplars }) =>
    exemplars.flatMap(({ labels, value, timestamp }) => {
      const parsed = parseFloat(value);
      return Number.isFinite(parsed)
        ? [{ seriesLabels, labels, value: parsed, timestamp }]
        : [];
    }),
  );

// Returns the minimum and maximum exemplar values, or null if there are no
// exemplars.
const getExemplarValueRange = (
  exemplars: ExemplarPoint[],
): [number, number] | null => {
  if (exemplars.length === 0) {
    return null;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const { value } of exemplars) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return [min, max];
};

const matchesSeries = (seriesLabels: Metric, labels: Metric): boolean =>
  Object.entries(labels).every(([name, value]) => seriesLabels[name] === value);

// When some series are hidden via the legend, only show exemplars whose
// series labels contain all labels of at least one shown series. This keeps
// exemplars for queries like rate(foo_bucket[5m]) or
// histogram_quantile(0.9, sum by (le, job) (...)), where the graphed series
// have a subset of the labels of the series the exemplars belong to.
const getVisibleExemplars = (
  u: uPlot,
  exemplars: ExemplarPoint[],
): ExemplarPoint[] => {
  const graphed = u.series.slice(1);
  const shown = graphed.filter((s) => s.show !== false);
  if (shown.length === graphed.length) {
    return exemplars;
  }
  // @ts-expect-error - uPlot doesn't have a field for labels, but we attach some anyway.
  const shownLabels: Metric[] = shown.map((s) => s.labels ?? {});
  return exemplars.filter((e) =>
    shownLabels.some((labels) => matchesSeries(e.seriesLabels, labels)),
  );
};

// Creates a layer that draws exemplars as diamonds in a uPlot draw hook.
// Exemplars are drawn at their own value rather than snapped to a series,
// since their timestamps don't line up with the range query steps and their
// series is often not one of the graphed series.
export const createExemplarLayer = (
  exemplars: ExemplarPoint[],
): ExemplarLayer => {
  const placed = new WeakMap<uPlot, PlacedExemplar[]>();

  return {
    valueRange: getExemplarValueRange(exemplars),

    draw: (u: uPlot) => {
      const { ctx, bbox } = u;
      const visible: PlacedExemplar[] = [];
      const half = (exemplarMarkerSize / 2) * devicePixelRatio;
      // The marker is a square rotated by 45 degrees, so its corners are
      // further from the center than half of its side length.
      const reach = half * Math.SQRT2;

      ctx.save();
      ctx.beginPath();
      ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
      ctx.clip();
      ctx.fillStyle = exemplarFill;
      ctx.strokeStyle = exemplarStroke;
      ctx.lineWidth = devicePixelRatio;

      for (const exemplar of getVisibleExemplars(u, exemplars)) {
        const cx = u.valToPos(exemplar.timestamp, "x", true);
        const cy = u.valToPos(exemplar.value, "y", true);
        if (
          cx < bbox.left ||
          cx > bbox.left + bbox.width ||
          cy < bbox.top ||
          cy > bbox.top + bbox.height
        ) {
          continue;
        }

        ctx.beginPath();
        ctx.moveTo(cx, cy - reach);
        ctx.lineTo(cx + reach, cy);
        ctx.lineTo(cx, cy + reach);
        ctx.lineTo(cx - reach, cy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        visible.push({
          exemplar,
          left: u.valToPos(exemplar.timestamp, "x"),
          top: u.valToPos(exemplar.value, "y"),
        });
      }

      ctx.restore();
      placed.set(u, visible);
    },

    find: (u: uPlot, left: number, top: number) => {
      let closest: ExemplarPoint | null = null;
      let closestDist = exemplarHoverRadius;
      for (const p of placed.get(u) ?? []) {
        const dist = Math.hypot(p.left - left, p.top - top);
        if (dist <= closestDist) {
          closest = p.exemplar;
          closestDist = dist;
        }
      }
      return closest;
    },
  };
};
