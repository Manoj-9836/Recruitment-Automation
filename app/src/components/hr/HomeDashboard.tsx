import {
  Plus,
  Users,
  Calendar,
  Award,
  Activity,
  ArrowRight,
  Sparkles,
  Briefcase,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import KPICard from "@/components/common/KPICard";

interface HomeDashboardProps {
  onCreateJob: () => void;
}

export default function HomeDashboard({ onCreateJob }: HomeDashboardProps) {
  const today = new Date();
  const dateStr = today.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const getGreeting = () => {
    const hour = today.getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  };

  return (
    <div className="space-y-8">
      {/* Header Section */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">
            {getGreeting()}, Manoj! 👋
          </h1>
          <p className="text-slate-600 mb-1">
            Here's what's happening with your hiring today.
          </p>
          <p className="text-sm text-slate-500">{dateStr}</p>
        </div>
        <Button
          onClick={onCreateJob}
          className="bg-blue-600 hover:bg-blue-700 text-white gap-2 h-11 px-6"
        >
          <Plus className="w-5 h-5" />
          Create a New Job
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <KPICard
          icon={<Briefcase className="w-6 h-6 text-blue-600" />}
          iconBgColor="bg-blue-100"
          label="Active Jobs"
          value="12"
          trend={{ direction: "up", percentage: 8 }}
        />
        <KPICard
          icon={<Users className="w-6 h-6 text-green-600" />}
          iconBgColor="bg-green-100"
          label="Total Applicants"
          value="248"
          trend={{ direction: "up", percentage: 12 }}
        />
        <KPICard
          icon={<Calendar className="w-6 h-6 text-purple-600" />}
          iconBgColor="bg-purple-100"
          label="Interviews Scheduled"
          value="18"
          trend={{ direction: "up", percentage: 5 }}
        />
        <KPICard
          icon={<Award className="w-6 h-6 text-amber-600" />}
          iconBgColor="bg-amber-100"
          label="Offers Made"
          value="5"
          trend={{ direction: "up", percentage: 2 }}
        />
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column - Hiring Pipeline */}
        <Card className="lg:col-span-1 bg-white border-slate-200 shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-4">
            <CardTitle className="text-lg">Hiring Pipeline</CardTitle>
          </CardHeader>
          <CardContent className="pt-6 space-y-6">
            {[
              { stage: "Applied", count: 87, color: "bg-slate-100" },
              { stage: "Screening", count: 34, color: "bg-blue-100" },
              { stage: "Assessment", count: 18, color: "bg-purple-100" },
              { stage: "Interview", count: 12, color: "bg-yellow-100" },
              { stage: "Offer", count: 5, color: "bg-green-100" },
            ].map((item) => (
              <div key={item.stage}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-slate-900">
                    {item.stage}
                  </span>
                  <span className="text-sm font-semibold text-slate-700">
                    {item.count}
                  </span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-2">
                  <div
                    className={`h-full rounded-full ${item.color}`}
                    style={{ width: `${(item.count / 87) * 100}%` }}
                  ></div>
                </div>
              </div>
            ))}
            <Button variant="ghost" className="w-full mt-4 text-blue-600">
              View candidates <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </CardContent>
        </Card>

        {/* Middle Column - Recent Activity & AI Promo */}
        <div className="lg:col-span-1 space-y-6">
          {/* Recent Activity */}
          <Card className="bg-white border-slate-200 shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-4">
              <CardTitle className="text-lg flex items-center gap-2">
                <Activity className="w-5 h-5 text-slate-600" />
                Recent Activity
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              {[
                {
                  icon: "📨",
                  title: "Application received",
                  detail: "John Doe applied for Senior Developer",
                  time: "2 hours ago",
                },
                {
                  icon: "📅",
                  title: "Interview scheduled",
                  detail: "Sarah Chen - Backend Engineer round",
                  time: "4 hours ago",
                },
                {
                  icon: "✓",
                  title: "Assessment completed",
                  detail: "Mike Brown passed coding round",
                  time: "1 day ago",
                },
                {
                  icon: "🎉",
                  title: "Offer accepted",
                  detail: "Emma Wilson accepted offer",
                  time: "2 days ago",
                },
              ].map((activity, idx) => (
                <div key={idx} className="flex gap-3 pb-4 border-b border-slate-100 last:border-0 last:pb-0">
                  <div className="text-xl flex-shrink-0">{activity.icon}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {activity.title}
                    </p>
                    <p className="text-xs text-slate-600 truncate">
                      {activity.detail}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">{activity.time}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* AI Promo Card */}
          <Card className="bg-gradient-to-br from-purple-50 to-purple-100 border-purple-200 shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-start gap-3 mb-4">
                <Sparkles className="w-8 h-8 text-purple-600 flex-shrink-0 mt-1" />
                <div>
                  <h3 className="font-bold text-slate-900 mb-1">
                    Hire Smarter with AI
                  </h3>
                  <p className="text-sm text-slate-700 mb-4">
                    Automate candidate screening, generate job descriptions, and match candidates instantly.
                  </p>
                  <div className="flex gap-2">
                    <Button className="bg-purple-600 hover:bg-purple-700 text-white h-9 px-4 text-sm">
                      Explore AI Features
                    </Button>
                    <Button variant="outline" className="border-purple-300 text-purple-600 h-9 px-4 text-sm">
                      Generate JD
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column - Upcoming Interviews & Top Candidates */}
        <div className="lg:col-span-1 space-y-6">
          {/* Upcoming Interviews */}
          <Card className="bg-white border-slate-200 shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-4">
              <CardTitle className="text-lg">Upcoming Interviews</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              {[
                {
                  name: "Sarah Chen",
                  role: "Backend Engineer",
                  time: "Today at 2:00 PM",
                  round: "Technical Round",
                },
                {
                  name: "Mike Brown",
                  role: "Frontend Developer",
                  time: "Tomorrow at 10:00 AM",
                  round: "HR Round",
                },
                {
                  name: "Emma Wilson",
                  role: "DevOps Engineer",
                  time: "Sep 14 at 3:30 PM",
                  round: "Final Round",
                },
              ].map((interview, idx) => (
                <div key={idx} className="p-3 bg-slate-50 rounded-lg">
                  <p className="font-medium text-sm text-slate-900">
                    {interview.name}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">{interview.role}</p>
                  <p className="text-xs text-slate-500 mt-1">{interview.time}</p>
                  <Badge className="mt-2 bg-blue-50 text-blue-700 text-xs">
                    {interview.round}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Top Candidates */}
          <Card className="bg-white border-slate-200 shadow-sm">
            <CardHeader className="border-b border-slate-100 pb-4">
              <CardTitle className="text-lg">Top Candidates</CardTitle>
            </CardHeader>
            <CardContent className="pt-4 space-y-3">
              {[
                { name: "Alex Johnson", match: "98%", role: "Senior Developer" },
                { name: "Lisa Chen", match: "95%", role: "Product Manager" },
                { name: "James Smith", match: "92%", role: "DevOps Engineer" },
              ].map((candidate, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-3 bg-slate-50 rounded-lg"
                >
                  <div>
                    <p className="font-medium text-sm text-slate-900">
                      {candidate.name}
                    </p>
                    <p className="text-xs text-slate-600">{candidate.role}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-sm text-green-600">
                      {candidate.match}
                    </p>
                    <p className="text-xs text-slate-500">match</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
