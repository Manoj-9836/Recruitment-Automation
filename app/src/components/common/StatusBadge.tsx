import { Badge } from "@/components/ui/badge";

interface StatusBadgeProps {
  status: string;
  variant?: "compact" | "default";
}

const statusConfig: Record<string, { bg: string; text: string; label: string }> = {
  active: { bg: "bg-green-50", text: "text-green-700", label: "Active" },
  pending: { bg: "bg-yellow-50", text: "text-yellow-700", label: "Pending" },
  selected: { bg: "bg-blue-50", text: "text-blue-700", label: "Selected" },
  interview_completed: { bg: "bg-emerald-50", text: "text-emerald-700", label: "Completed" },
  rejected: { bg: "bg-red-50", text: "text-red-700", label: "Rejected" },
  "on-hold": { bg: "bg-slate-50", text: "text-slate-700", label: "On Hold" },
  closed: { bg: "bg-slate-100", text: "text-slate-700", label: "Closed" },
  "full-time": { bg: "bg-blue-50", text: "text-blue-700", label: "Full-time" },
  "part-time": { bg: "bg-purple-50", text: "text-purple-700", label: "Part-time" },
  contract: { bg: "bg-orange-50", text: "text-orange-700", label: "Contract" },
  internship: { bg: "bg-indigo-50", text: "text-indigo-700", label: "Internship" },
};

export default function StatusBadge({ status, variant = "default" }: StatusBadgeProps) {
  const config = statusConfig[status] || statusConfig.pending;

  if (variant === "compact") {
    return (
      <span className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-semibold ${config.bg} ${config.text}`}>
        {config.label}
      </span>
    );
  }

  return (
    <Badge className={`${config.bg} ${config.text} border-0 hover:${config.bg}`}>
      {config.label}
    </Badge>
  );
}
