import { useCallback, useEffect, useState } from "react";
import { getRecruiterDecisions, putRecruiterDecision } from "@/lib/api";
import { toast } from "react-toastify";

export const competencies = [
  "Role expertise",
  "Quality of work",
  "Ownership",
  "Collaboration",
  "Communication",
];
export type Scorecard = {
  kind: "scorecard";
  type?: "HR" | "TR";
  name?: string;
  candidateId: string;
  author: string;
  ratings: number[];
  note: string;
  updated: string;
};
export type OfferTerms = {
  kind: "offer";
  candidateId: string;
  author: string;
  salary: number | null;
  currency: string;
  startDate: string | null;
  status: "Draft" | "Approved" | "Sent";
  revision?: number;
  approvedBy?: string | null;
  updated: string;
};
export type Decision = Scorecard | OfferTerms;
export const shortName = (email: string) =>
  email.split("@")[0].replace(/[._-]/g, " ");
export function useRecruiterDecisions(preview: boolean) {
  const [items, setItems] = useState<Decision[]>([]);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(!preview);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (preview) return;
    let active = true;
    getRecruiterDecisions()
      .then((data) => {
        if (active) {
          setItems(data);
          setError(false);
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preview, retry]);
  const save = useCallback(
    async (item: Decision) => {
      try {
        const saved = preview ? item : await putRecruiterDecision(item);
        setItems((prev) => [
          ...prev.filter(
            (d) =>
              !(
                d.candidateId === saved.candidateId &&
                d.kind === saved.kind &&
                d.author === saved.author
              ),
          ),
          saved,
        ]);
        return true;
      } catch {
        toast.error("Could not save the change. Please try again.");
        return false;
      }
    },
    [preview],
  );
  return {
    items, save, error, loading: !preview && loading,
    reload: () => {
      setLoading(true);
      setRetry((v) => v + 1);
    },
  };
}
