import { useEffect, useRef } from "react";
import { init, use } from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Grain, Summary } from "./model";
use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);
import { playCount, elapsed } from "./format";
import { formatDate } from "./timezone";
import { days, months } from "./labels";
export function Chart({
  data,
  grain,
  hours,
  choose,
}: {
  data: Summary;
  grain: Grain;
  hours: boolean;
  choose: (value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const bins = data.periods[grain];
  const labels = bins.map((b, i) => {
    switch (grain) {
      case "year":
        return String(b.year);
      case "month":
        return months[i];
      case "weekday":
        return days[i];
      case "hour":
        return String(i).padStart(2, "0") + ":00";
      case "week":
        return (
          formatDate(b.from!) +
          " – " +
          formatDate(b.to!) +
          (b.from !== b.weekStart ||
          Date.parse(b.to!) - Date.parse(b.from!) < 6 * 86400000
            ? " (partial)"
            : "")
        );
    }
  });
  const pick = (index: number) =>
    choose(
      bins[index].weekStart ??
        String(bins[index].year ?? index + (grain === "month" ? 1 : 0)),
    );
  useEffect(() => {
    if (!ref.current) return;
    const chart = init(ref.current);
    const values = bins.map((b) => (hours ? b.seconds / 3600 : b.plays)),
      highest = Math.max(...values);
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: "DM Sans, sans-serif" },
      grid: { left: 44, right: 12, top: 15, bottom: 29 },
      tooltip: {
        trigger: "axis",
        confine: true,
        valueFormatter: (v: unknown) =>
          hours ? elapsed(Number(v) * 3600) : playCount(Number(v)),
      },
      xAxis: {
        type: "category",
        data: labels,
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: {
          color: "#736a74",
          fontSize: 11,
          formatter: (s: string) => (grain === "week" ? s.split(" – ")[0] : s),
        },
      },
      yAxis: {
        type: "value",
        minInterval: hours ? undefined : 1,
        axisLabel: { color: "#736a74" },
        splitLine: { lineStyle: { color: "#eee8e2", type: "dashed" } },
      },
      series: [
        {
          name: hours ? "Hours" : "Plays",
          type: "bar",
          barMaxWidth: 45,
          data: values.map((value) => ({
            value,
            itemStyle: {
              color: value === highest ? "#c86d53" : "#ad99c2",
              borderRadius: [4, 4, 0, 0],
            },
          })),
        },
      ],
    });
    chart.on("click", (p) => pick(Number(p.dataIndex)));
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [data, grain, hours, choose]);
  return (
    <>
      <div
        ref={ref}
        className="chart"
        role="img"
        aria-label={"Listening " + (hours ? "hours" : "plays") + " by " + grain}
      />
      <details className="chart-list">
        <summary>Show values by {grain}</summary>
        <div>
          {bins.map((b, i) => (
            <button
              type="button"
              key={labels[i]}
              onClick={() => pick(i)}
              disabled={!b.plays && !b.seconds}
            >
              <span>{labels[i]}</span>
              <b>
                {hours
                  ? b.plays && !b.known && !b.seconds
                    ? "Duration unavailable"
                    : elapsed(b.seconds)
                  : playCount(b.plays)}{" "}
                ↗
              </b>
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
