import { useEffect, useRef, useState, useMemo } from "react";
import {
  Chart,
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  ArcElement,
  PieController,
  type ChartConfiguration,
} from "chart.js";
import { useSettings } from "../contexts/SettingsContext";
import { formatCurrency, formatNumber, getCycleDateRange, HIDDEN_NOMINAL } from "../lib/helpers";
import type {
  TransactionWithDetails,
  WeekendBehavior,
} from "../types/database";

// Register Chart.js components
Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  ArcElement,
  PieController,
);

const MONTHS_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

const PIE_COLORS = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#0ea5e9",
  "#a855f7",
  "#f43f5e",
  "#10b981",
  "#3b82f6",
];

interface MonthlyData {
  month: number;
  year: number;
  income: number;
  expense: number;
  balance: number;
  cycle: { start: string; end: string };
}

interface ChartsTabProps {
  year: number;
  transactions: TransactionWithDetails[];
  loading: boolean;
  startDay: number;
  weekendBehavior: WeekendBehavior;
}

export function ChartsTab({
  year,
  transactions,
  loading,
  startDay,
  weekendBehavior,
}: ChartsTabProps) {
  const { showNominal } = useSettings();
  const barChartRef = useRef<HTMLCanvasElement>(null);
  const pieChartRef = useRef<HTMLCanvasElement>(null);
  const barChartInstance = useRef<Chart | null>(null);
  const pieChartInstance = useRef<Chart | null>(null);

  const [selectedMonth, setSelectedMonth] = useState<number>(
    () => new Date().getMonth() + 1,
  );

  const monthlyData = useMemo<MonthlyData[]>(() => {
    const today = new Date().toISOString().slice(0, 10);
    return Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const cycle = getCycleDateRange(year, i, startDay, weekendBehavior);
      const monthTxs = transactions.filter(
        (t) =>
          t.transaction_date >= cycle.start && t.transaction_date <= cycle.end,
      );
      const income = monthTxs
        .filter((t) => t.type === "income" && t.category_id !== null)
        .reduce((s, t) => s + Number(t.amount), 0);
      const expense = monthTxs
        .filter((t) => t.type === "expense" && t.category_id !== null)
        .reduce((s, t) => s + Number(t.amount), 0);
      const hasTx = monthTxs.length > 0;
      const isFuture = cycle.start > today;
      if (isFuture && !hasTx) return null;
      return { month, year, income, expense, balance: income - expense, cycle };
    }).filter(Boolean) as MonthlyData[];
  }, [year, transactions, startDay, weekendBehavior]);

  const pieData = useMemo(() => {
    const selected = monthlyData.find((d) => d.month === selectedMonth);
    if (!selected)
      return {
        labels: [] as string[],
        values: [] as number[],
        colors: [] as string[],
      };
    const monthTxs = transactions.filter(
      (t) =>
        t.transaction_date >= selected.cycle.start &&
        t.transaction_date <= selected.cycle.end &&
        t.type === "expense" &&
        t.category_id !== null,
    );
    const grouped: Record<
      string,
      { name: string; icon: string; total: number }
    > = {};
    for (const tx of monthTxs) {
      const key = tx.category?.name ?? "Lainnya";
      if (!grouped[key])
        grouped[key] = { name: key, icon: tx.category?.icon ?? "?", total: 0 };
      grouped[key].total += Number(tx.amount);
    }
    const sorted = Object.values(grouped).sort((a, b) => b.total - a.total);
    return {
      labels: sorted.map((c) => `${c.icon} ${c.name}`),
      values: sorted.map((c) => c.total),
      colors: sorted.map((_, i) => PIE_COLORS[i % PIE_COLORS.length]),
    };
  }, [selectedMonth, monthlyData, transactions]);

  useEffect(() => {
    if (!barChartRef.current || loading || monthlyData.length === 0) return;
    barChartInstance.current?.destroy();
    const labels = monthlyData.map((d) => MONTHS_ID[d.month - 1]);
    const incomeData = monthlyData.map((d) => d.income);
    const expenseData = monthlyData.map((d) => d.expense);
    const balanceData = monthlyData.map((d) => d.balance);

    // Original semantic colors: green=income, red=expense, blue=balance
    const clrIncome = "#22c55e"; // green-500
    const clrExpense = "#ef4444"; // red-500
    const clrBalance = "#3b82f6"; // blue-500

    // Compute Y suggestedMax: data max + 10% headroom, let Chart.js round to a nice tick
    const allValues = [
      ...incomeData,
      ...expenseData,
      ...balanceData.map(Math.abs),
    ].filter((v) => v > 0);
    const dataMax = allValues.length > 0 ? Math.max(...allValues) : 0;
    const yMax = dataMax * 1.1;

    const config: ChartConfiguration<"bar"> = {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Pemasukan",
            data: incomeData,
            backgroundColor: clrIncome,
            borderWidth: 0,
            borderRadius: 2,
            borderSkipped: false,
            barPercentage: 0.8,
            categoryPercentage: 0.75,
          },
          {
            label: "Pengeluaran",
            data: expenseData,
            backgroundColor: clrExpense,
            borderWidth: 0,
            borderRadius: 2,
            borderSkipped: false,
            barPercentage: 0.8,
            categoryPercentage: 0.75,
          },
          {
            label: "Sisa",
            data: balanceData.map((v) => Math.abs(v)),
            backgroundColor: balanceData.map((v) =>
              v >= 0 ? clrBalance : "#f43f5e",
            ),
            borderWidth: 0,
            borderRadius: 2,
            borderSkipped: false,
            barPercentage: 0.8,
            categoryPercentage: 0.75,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        interaction: { mode: "index", intersect: false },
        onClick: (_event, elements) => {
          if (elements.length > 0) {
            const dataIndex = elements[0].index;
            const clicked = monthlyData[dataIndex];
            if (clicked) setSelectedMonth(clicked.month);
          }
        },
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: "#94a3b8",
              font: { size: 11, family: "'Inter', sans-serif" },
              boxWidth: 10,
              boxHeight: 10,
              padding: 20,
              usePointStyle: true,
              pointStyle: "rectRounded",
            },
          },
          tooltip: {
            backgroundColor: "#0f0f1a",
            titleColor: "#e2e8f0",
            bodyColor: "#94a3b8",
            borderColor: "#312e81",
            borderWidth: 1,
            padding: 12,
            cornerRadius: 8,
            callbacks: {
              label: (ctx) =>
                ` ${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y ?? 0)}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { display: false },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "'Inter', sans-serif" },
              maxRotation: 0,
            },
          },
          y: {
            min: 0,
            max: yMax,
            grid: {
              color: "rgba(99,102,241,0.08)",
              lineWidth: 1,
            },
            border: { display: false, dash: [4, 4] },
            ticks: {
              color: "#64748b",
              font: { size: 10, family: "'Inter', sans-serif" },
              maxTicksLimit: 6,
              callback: (value) => {
                const num = Number(value);
                if (num >= 1_000_000)
                  return `${(num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 1)}jt`;
                if (num >= 1_000) return `${num / 1_000}rb`;
                return `${num}`;
              },
            },
          },
        },
      },
    };
    barChartInstance.current = new Chart(barChartRef.current, config);
    return () => {
      barChartInstance.current?.destroy();
      barChartInstance.current = null;
    };
  }, [monthlyData, loading, showNominal]);

  useEffect(() => {
    const chart = barChartInstance.current;
    if (!chart || monthlyData.length === 0) return;
    const selectedIndex = monthlyData.findIndex(
      (d) => d.month === selectedMonth,
    );
    // Dim unselected bars; highlight selected with full opacity
    chart.data.datasets[0].backgroundColor = monthlyData.map((_, i) =>
      i === selectedIndex ? "#22c55e" : "rgba(34,197,94,0.2)",
    );
    chart.data.datasets[1].backgroundColor = monthlyData.map((_, i) =>
      i === selectedIndex ? "#ef4444" : "rgba(239,68,68,0.2)",
    );
    chart.data.datasets[2].backgroundColor = monthlyData.map((d, i) => {
      if (i !== selectedIndex)
        return d.balance >= 0 ? "rgba(59,130,246,0.2)" : "rgba(244,63,94,0.2)";
      return d.balance >= 0 ? "#3b82f6" : "#f43f5e";
    });
    chart.update("none");
  }, [selectedMonth, monthlyData, loading, showNominal]);

  useEffect(() => {
    if (!pieChartRef.current) return;
    pieChartInstance.current?.destroy();
    if (pieData.values.length === 0) {
      pieChartInstance.current = null;
      return;
    }
    const config: ChartConfiguration<"pie"> = {
      type: "pie",
      data: {
        labels: pieData.labels,
        datasets: [
          {
            data: pieData.values,
            backgroundColor: pieData.colors.map((c) => `${c}cc`),
            borderColor: pieData.colors,
            borderWidth: 1.5,
            hoverOffset: 6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: "#a3a3a3",
              font: { size: 11, family: "'Inter', sans-serif" },
              boxWidth: 12,
              boxHeight: 12,
              padding: 12,
            },
          },
          tooltip: {
            backgroundColor: "rgba(18,18,30,0.95)",
            titleColor: "#e5e5e5",
            bodyColor: "#a3a3a3",
            borderColor: "rgba(99,102,241,0.3)",
            borderWidth: 1,
            padding: 12,
            cornerRadius: 10,
            callbacks: {
              label: (ctx) => {
                const total = pieData.values.reduce((a, b) => a + b, 0);
                const pct =
                  total > 0 ? ((ctx.parsed / total) * 100).toFixed(1) : "0";
                return ` ${formatCurrency(ctx.parsed)} (${pct}%)`;
              },
            },
          },
        },
      },
    };
    pieChartInstance.current = new Chart(pieChartRef.current, config);
    return () => {
      pieChartInstance.current?.destroy();
      pieChartInstance.current = null;
    };
  }, [pieData, loading, showNominal]);

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="glass rounded-lg p-5 h-64 bg-dark-800/40" />
        <div className="glass rounded-lg p-5 h-64 bg-dark-800/40" />
      </div>
    );
  }

  if (monthlyData.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="text-4xl mb-3">?</div>
        <p className="text-dark-300 font-medium">Belum ada data grafik</p>
        <p className="text-dark-500 text-sm mt-1">
          Tambahkan transaksi untuk melihat grafik
        </p>
      </div>
    );
  }

  const selectedMonthData = monthlyData.find((d) => d.month === selectedMonth);

  return (
    <div className="space-y-5 mb-8 animate-fade-in">
      <div className="glass rounded-lg p-4">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-dark-100">
              Ringkasan Tahunan
            </h3>
            {showNominal && (
              <p className="text-[11px] text-dark-500 mt-0.5">
                Ketuk bar untuk detail bulanan ↓
              </p>
            )}
          </div>
          <span className="text-xs font-semibold text-primary-400 bg-primary-500/10 border border-primary-500/20 rounded-lg px-2.5 py-1">
            {year}
          </span>
        </div>
        {showNominal ? (
          <canvas ref={barChartRef} />
        ) : (
          <p className="py-10 text-center text-sm text-dark-400">Nominal disembunyikan</p>
        )}
      </div>

      {selectedMonthData && (
        <div className="grid grid-cols-3 gap-2">
          <div className="glass rounded-xl p-3 text-center">
            <p className="text-[10px] text-dark-400 mb-1">Pemasukan</p>
            <p className="text-xs font-bold text-income truncate">
              {showNominal ? formatNumber(selectedMonthData.income) : HIDDEN_NOMINAL}
            </p>
          </div>
          <div className="glass rounded-xl p-3 text-center">
            <p className="text-[10px] text-dark-400 mb-1">Pengeluaran</p>
            <p className="text-xs font-bold text-expense truncate">
              {showNominal ? formatNumber(selectedMonthData.expense) : HIDDEN_NOMINAL}
            </p>
          </div>
          <div className="glass rounded-xl p-3 text-center">
            <p className="text-[10px] text-dark-400 mb-1">Sisa</p>
            <p
              className={`text-xs font-bold truncate ${selectedMonthData.balance >= 0 ? "text-primary-400" : "text-expense"}`}
            >
              {showNominal ? formatNumber(selectedMonthData.balance) : HIDDEN_NOMINAL}
            </p>
          </div>
        </div>
      )}

      <div className="glass rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-semibold text-dark-100">
              Pengeluaran per Kategori
            </h3>
            <p className="text-[11px] text-dark-500 mt-0.5">
              {MONTHS_ID[(selectedMonth ?? 1) - 1]} {year}
            </p>
          </div>
          <div className="flex gap-1 flex-wrap justify-end max-w-[160px]">
            {monthlyData.map((d) => (
              <button
                key={d.month}
                onClick={() => setSelectedMonth(d.month)}
                className={`text-[10px] px-2 py-0.5 rounded-md font-medium transition-all ${
                  selectedMonth === d.month
                    ? "bg-primary-500 text-white"
                    : "bg-dark-800 text-dark-400 hover:text-dark-200"
                }`}
              >
                {MONTHS_ID[d.month - 1]}
              </button>
            ))}
          </div>
        </div>
        {!showNominal ? (
          <p className="py-10 text-center text-sm text-dark-400">Nominal disembunyikan</p>
        ) : pieData.values.length > 0 ? (
          <div className="flex justify-center">
            <div className="w-full max-w-xs">
              <canvas ref={pieChartRef} />
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="text-3xl mb-2">?</div>
            <p className="text-dark-400 text-sm font-medium">
              Tidak ada pengeluaran
            </p>
            <p className="text-dark-600 text-xs mt-1">
              {MONTHS_ID[(selectedMonth ?? 1) - 1]} {year}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
