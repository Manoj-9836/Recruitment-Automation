import { useEffect, useState } from "react";
import { Check, Link2 } from "lucide-react";
import { toast } from "react-toastify";

export default function CopyJobLink({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyLink() {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set("apply", slug);
    try {
      await navigator.clipboard.writeText(url.href);
      setCopied(true);
    } catch {
      toast.error("Open the application form in Job file to copy its link.");
    }
  }

  return (
    <button className="paper-button" onClick={copyLink} title="Copy application link" aria-live="polite">
      {copied ? <Check size={15} /> : <Link2 size={15} />}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}
