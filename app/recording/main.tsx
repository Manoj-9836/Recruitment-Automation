import { createRoot } from "react-dom/client";
import "@/index.css";
import "react-toastify/dist/ReactToastify.css";
import "@/App.css";
import "@/desk.css";
import "@/desk-panels.css";
import "@/compact-desk.css";
import "@/reference-workspace.css";
import "@/components/hr/recruiter-workspace.css";
import RecordingApp from "./RecordingApp";

createRoot(document.getElementById("root")!).render(<RecordingApp />);
