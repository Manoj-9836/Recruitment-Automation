import { Search, Bell, ChevronDown } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import type { CandidateGender } from "@/types/recruitment";

interface HireFlowHeaderProps {
  userName?: string;
  userRole?: string;
  userInitials?: string;
  userGender?: CandidateGender | null;
  onLogout?: () => void;
}

export default function HireFlowHeader({
  userName = "Manoj Kumar",
  userRole = "Recruiter",
  userInitials = "MK",
  userGender = "male",
  onLogout,
}: HireFlowHeaderProps) {
  return (
    <header className="fixed top-0 left-[235px] right-0 h-16 bg-white border-b border-slate-200 flex items-center justify-between px-8 z-40">
      {/* Search Bar */}
      <div className="flex-1 max-w-xl">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <Input
            type="text"
            placeholder="Search candidates, jobs, or anything..."
            className="pl-10 pr-4 h-10 bg-slate-50 border-slate-200 placeholder:text-slate-400 focus:bg-white"
          />
          <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">⌘K</div>
        </div>
      </div>

      {/* Right Section */}
      <div className="flex items-center gap-4 ml-8">
        {/* Notification Bell */}
        <Button
          variant="ghost"
          size="icon"
          className="relative w-10 h-10 text-slate-600 hover:bg-slate-100"
        >
          <Bell className="w-5 h-5" />
          <span className="absolute top-2 right-2 w-2 h-2 bg-red-500 rounded-full"></span>
        </Button>

        {/* User Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="flex items-center gap-2 px-2 h-10 hover:bg-slate-100"
            >
              <Avatar className="w-8 h-8">
                <AvatarImage src={userGender === "female" ? "/images/female.jpg" : "/images/male.jpg"} />
                <AvatarFallback className="bg-blue-600 text-white text-xs font-bold">
                  {userInitials}
                </AvatarFallback>
              </Avatar>
              <div className="text-left min-w-0 hidden sm:block">
                <div className="text-sm font-medium text-slate-900 truncate">{userName}</div>
                <div className="text-xs text-slate-500 truncate">{userRole}</div>
              </div>
              <ChevronDown className="w-4 h-4 text-slate-400" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>{userName}</DropdownMenuLabel>
            <div className="px-2 py-1.5 text-xs text-slate-500">{userRole}</div>
            <DropdownMenuSeparator />
            <div
              onClick={onLogout}
              className="px-2 py-1.5 text-sm text-red-600 cursor-pointer hover:bg-slate-100 rounded"
            >
              Sign Out
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
