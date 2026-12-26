import { useState } from "react";
import { Home, Briefcase, Users, Video, FileText, Zap, BarChart3, Layout, Settings, LogOut, ChevronDown } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { CandidateGender } from "@/types/recruitment";

interface HireFlowSidebarProps {
  activeNav: string;
  onNavChange: (nav: string) => void;
  onLogout: () => void;
  userName?: string;
  userRole?: string;
  userInitials?: string;
  userGender?: CandidateGender | null;
}

const navItems = [
  { id: "home", label: "Home", icon: Home },
  { id: "jobs", label: "Jobs", icon: Briefcase },
  { id: "candidates", label: "Candidates", icon: Users },
  { id: "interviews", label: "Interviews", icon: Video },
  { id: "assessments", label: "Assessments", icon: FileText },
  { id: "automation", label: "Automation", icon: Zap },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "templates", label: "Templates", icon: Layout },
  { id: "settings", label: "Settings", icon: Settings },
];

export default function HireFlowSidebar({
  activeNav,
  onNavChange,
  onLogout,
  userName = "Manoj Kumar",
  userRole = "Recruiter",
  userInitials = "MK",
  userGender = "male",
}: HireFlowSidebarProps) {
  const [showUserMenu, setShowUserMenu] = useState(false);

  return (
    <aside className="fixed left-0 top-0 h-screen w-[235px] bg-white border-r border-slate-200 flex flex-col overflow-hidden">
      {/* Logo Section */}
      <div className="px-6 py-8 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center">
            <Briefcase className="w-6 h-6 text-white" />
          </div>
          <div>
            <div className="font-bold text-slate-900 text-sm">HireFlow</div>
            <div className="text-xs text-slate-500">Automate. Evaluate. Hire.</div>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-6 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onNavChange(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
                isActive
                  ? "bg-blue-50 text-blue-600"
                  : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* User Profile Section */}
      <div className="border-t border-slate-100 p-4">
        <button
          onClick={() => setShowUserMenu(!showUserMenu)}
          className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-slate-50 transition-all"
        >
          <Avatar className="w-10 h-10 flex-shrink-0">
            <AvatarImage src={userGender === "female" ? "/images/female.jpg" : "/images/male.jpg"} />
            <AvatarFallback className="bg-blue-600 text-white font-bold">{userInitials}</AvatarFallback>
          </Avatar>
          <div className="flex-1 text-left min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">{userName}</div>
            <div className="text-xs text-slate-500 truncate">{userRole}</div>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400 flex-shrink-0" />
        </button>

        {showUserMenu && (
          <div className="mt-2 p-2 bg-slate-50 rounded-lg">
            <Button
              variant="ghost"
              className="w-full justify-start text-slate-700 hover:bg-white"
              onClick={() => {
                onLogout();
                setShowUserMenu(false);
              }}
            >
              <LogOut className="w-4 h-4 mr-2" />
              Sign Out
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}
