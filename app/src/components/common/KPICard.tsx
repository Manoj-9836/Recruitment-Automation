import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

interface KPICardProps {
  icon: ReactNode;
  iconBgColor: string;
  label: string;
  value: string | number;
  subtext?: string;
  trend?: {
    direction: "up" | "down";
    percentage: number;
  };
}

export default function KPICard({
  icon,
  iconBgColor,
  label,
  value,
  subtext = "This month",
  trend,
}: KPICardProps) {
  return (
    <Card className="bg-white border-slate-200 shadow-sm">
      <CardContent className="p-6">
        <div className="flex items-start justify-between mb-4">
          <div className={`w-12 h-12 rounded-lg flex items-center justify-center ${iconBgColor}`}>
            {icon}
          </div>
          {trend && (
            <div
              className={`text-xs font-semibold px-2 py-1 rounded-md ${
                trend.direction === "up"
                  ? "bg-green-50 text-green-700"
                  : "bg-red-50 text-red-700"
              }`}
            >
              {trend.direction === "up" ? "↑" : "↓"} {trend.percentage}%
            </div>
          )}
        </div>
        <div className="text-xs font-medium text-slate-500 uppercase tracking-wide mb-1">
          {label}
        </div>
        <div className="text-3xl font-bold text-slate-900 mb-2">{value}</div>
        <div className="text-xs text-slate-500">{subtext}</div>
      </CardContent>
    </Card>
  );
}
