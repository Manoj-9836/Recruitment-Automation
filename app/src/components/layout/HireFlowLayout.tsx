import type { ReactNode } from "react";
import HireFlowSidebar from "./HireFlowSidebar";
import HireFlowHeader from "./HireFlowHeader";
import type { CandidateGender } from "@/types/recruitment";

interface HireFlowLayoutProps {
  children: ReactNode;
  activeNav: string;
  onNavChange: (nav: string) => void;
  onLogout: () => void;
  userName?: string;
  userRole?: string;
  userInitials?: string;
  userGender?: CandidateGender | null;
}

export default function HireFlowLayout({
  children,
  activeNav,
  onNavChange,
  onLogout,
  userName = "Manoj Kumar",
  userRole = "Recruiter",
  userInitials = "MK",
  userGender = "male",
}: HireFlowLayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50">
      <HireFlowSidebar
        activeNav={activeNav}
        onNavChange={onNavChange}
        onLogout={onLogout}
        userName={userName}
        userRole={userRole}
        userInitials={userInitials}
        userGender={userGender}
      />
      <HireFlowHeader
        userName={userName}
        userRole={userRole}
        userInitials={userInitials}
        userGender={userGender}
        onLogout={onLogout}
      />
      <main className="ml-[235px] mt-16 p-8">
        <div className="max-w-7xl mx-auto">{children}</div>
      </main>
    </div>
  );
}
