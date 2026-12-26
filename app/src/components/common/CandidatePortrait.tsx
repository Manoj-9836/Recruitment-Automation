import type { CandidateGender } from "@/types/recruitment";
import { UserRound } from "lucide-react";

const illustrations = {
  male: "/images/male.jpg",
  female: "/images/female.jpg",
};

export default function CandidatePortrait({
  name,
  gender,
}: {
  name: string;
  gender?: CandidateGender | null;
}) {
  const src =
    gender === "male" || gender === "female" ? illustrations[gender] : null;
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <span className={"desk-portrait"+(!src?" neutral-portrait":"")} aria-hidden="true">
      {src && <img key={src} src={src} alt="" />}
      {!src && <UserRound strokeWidth={1.4}/>}
      <span>{initials || "—"}</span>
    </span>
  );
}
