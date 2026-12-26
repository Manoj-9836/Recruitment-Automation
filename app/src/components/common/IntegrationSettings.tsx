import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Check, ExternalLink, RefreshCw, Settings, Video } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { connectAccount, disconnectAccount, getConnections, type ConnectionStatus, type Service } from "@/lib/api";
import "./integration-settings.css";

const providers = [
  {id: "google-calendar", label: "Google Calendar", Icon: CalendarDays},
  {id: "zoom", label: "Zoom", Icon: Video},
] as const;

function Connections() {
  const [status, setStatus] = useState<ConnectionStatus>();
  const [busy, setBusy] = useState<Service | "refresh" | null>("refresh");
  const [error, setError] = useState("");
  const popup = useRef<Window | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useCallback(async (expected?: Service) => {
    setBusy("refresh");
    setError("");
    try {
      const next = await getConnections();
      setStatus(next);
      if (expected && !next[expected].connected) setError("Connection incomplete. Check your permissions and try again.");
    } catch {
      setError("Could not load your accounts. Refresh to try again.");
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      window.clearInterval(timer.current);
      popup.current?.close();
    };
  }, [refresh]);

  async function connect(id: Service) {
    setError("");
    const child = window.open("about:blank", "_blank", "popup,width=530,height=700");
    if (!child) {
      setError("Allow pop-ups for HireFlow to connect this account.");
      return;
    }
    popup.current = child;
    child.opener = null;
    setBusy(id);
    try {
      const start = await connectAccount(id);
      if (!child.closed) {
        if ("launch_url" in start) {
          // Start the popup on Zoom's numeric loopback host. Send only the
          // short-lived ticket, never the HireFlow access token or PKCE proof.
          const form = child.document.createElement("form");
          form.method = "POST";
          form.action = start.launch_url;
          const input = child.document.createElement("input");
          input.type = "hidden";
          input.name = "ticket";
          input.value = start.ticket;
          form.append(input);
          child.document.body.append(form);
          form.submit();
        } else {
          child.location.href = start.authorization_url;
        }
      }
      timer.current = window.setInterval(() => {
        if (child.closed) {
          window.clearInterval(timer.current);
          void refresh(id);
        }
      }, 700);
    } catch {
      child.close();
      setError("Could not start the connection. Check the provider configuration.");
      setBusy(null);
    }
  }

  async function disconnect(id: Service) {
    if (!window.confirm("Disconnect this account? Existing meetings stay in place. Reconnect to sync future changes.")) return;
    setBusy(id);
    try {
      await disconnectAccount(id);
      await refresh();
    } catch {
      setError("Could not disconnect this account. Try again.");
      setBusy(null);
    }
  }

  return <DialogContent className="hf-settings">
    <div>
      <DialogTitle>Interview settings</DialogTitle>
      <DialogDescription>{status?.email ?? "Manage your connected accounts"}</DialogDescription>
    </div>
    {status ? <>
      <p className="hf-settings-note">Connect both accounts to schedule interviews for your team. If you connected before admin scheduling was added, reconnect both once to grant scheduling permissions.</p>
      {providers.map(({id,label,Icon})=>{
        const account = status[id];
        return <section key={id} className="hf-provider">
          <div className="hf-provider-heading">
            <span className="hf-provider-icon"><Icon size={21}/></span>
            <h3>{label}</h3>
            <span className={account.connected ? "is-linked" : ""}>
              {account.connected ? <><Check size={13}/>Connected</> : account.configured ? "Not connected" : "Setup needed"}
            </span>
          </div>
          <p>{id==="zoom" ? "Create a separate meeting for each session. Interviewers can join without you."
            : "Check your availability and add interviews to your primary calendar."}</p>
          {account.accountEmail && <strong>{account.accountEmail}</strong>}
          {account.configured ? <div className="hf-provider-actions">
            <button disabled={!!busy} onClick={()=>void connect(id)}>{busy===id ? "Working…" : account.connected ? "Reconnect" : "Connect"}<ExternalLink size={14}/></button>
            {account.connected && <button disabled={!!busy} onClick={()=>void disconnect(id)}>Disconnect</button>}
          </div> : account.setupError ? <div>
            <p>{account.setupError}</p>
            {account.redirectUri && <p>Register this redirect URL in Zoom<br/><code>{account.redirectUri}</code></p>}
          </div> : <p>Ask your administrator to configure {label} access.</p>}
        </section>;
      })}
    </> : busy && <p role="status">Loading accounts…</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button onClick={()=>void refresh()} disabled={busy==="refresh"}><RefreshCw size={14} className={busy==="refresh" ? "motion-safe:animate-spin" : ""}/>Refresh status</button>
      {status?.zoom.connected && status["google-calendar"].connected && <span>Both accounts connected</span>}
    </footer>
  </DialogContent>;
}

export default function IntegrationSettings({rail=false}:{rail?:boolean}) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <button type="button" aria-label="Settings" title="Interview settings" className={rail ? "rail-link" : "hf-settings-trigger"}>
        {rail ? <span className="rail-symbol"><Settings/></span> : <Settings size={16}/>}
        <span>Settings</span>
      </button>
    </DialogTrigger>
    {open && <Connections/>}
  </Dialog>;
}
