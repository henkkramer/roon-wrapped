import { useEffect, useRef } from "react";
import { init, use } from "echarts/core";
import { BarChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Grain, Summary } from "./model";
use([BarChart, GridComponent, TooltipComponent, CanvasRenderer]);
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
  useEffect(() => {
    if (!ref.current) return;
    const chart = init(ref.current),
      bins = data.periods[grain];
    const labels =
      grain === "year"
        ? bins.map((b) => String(b.year))
        : grain === "weekday"
          ? days
          : grain === "month"
            ? months
            : bins.map((_, i) =>
                grain === "hour"
                  ? String(i).padStart(2, "0") + ":00"
                  : "W" + (i + 1),
              );
    const values = bins.map((b) =>
        hours ? Math.round(b.seconds / 36) / 100 : b.plays,
      ),
      highest = Math.max(...values);
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: "DM Sans, sans-serif" },
      grid: { left: 44, right: 12, top: 15, bottom: 29 },
      tooltip: { trigger: "axis", confine: true },
      xAxis: {
        type: "category",
        data: labels,
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: { color: "#736a74", fontSize: 11 },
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
    chart.on("click", (p) =>
      choose(
        String(
          grain === "year"
            ? bins[Number(p.dataIndex)].year
            : Number(p.dataIndex) + (["month", "week"].includes(grain) ? 1 : 0),
        ),
      ),
    );
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [data, grain, hours, choose]);
  return (
    <div
      ref={ref}
      className="chart"
      role="img"
      aria-label={"Listening " + (hours ? "hours" : "plays") + " by " + grain}
    />
  );
}
