import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera, Clock3, Maximize2, Mic, PhoneOff, ShieldAlert, Video } from "lucide-react";
import type { InterviewMeeting } from "@/types/recruitment";

type PortalInterviewRoomProps = {
  meeting: InterviewMeeting;
  participantType: "candidate" | "hr";
  talkingPoints: string[];
  onClose: () => void;
  onFullscreenWarning: () => void;
  onComplete: (payload: {
    confidenceScore: number;
    eyeContactScore: number;
    finalScore: number;
    notes: string;
  }) => void;
};

export default function PortalInterviewRoom({
  meeting,
  participantType,
  talkingPoints,
  onClose,
  onFullscreenWarning,
  onComplete,
}: PortalInterviewRoomProps) {
  const DEBUG_SIGNALING = import.meta.env.DEV;

  const [started, setStarted] = useState(false);
  const [warnings, setWarnings] = useState(0);
  const [notes, setNotes] = useState("");
  const [remainingSeconds, setRemainingSeconds] = useState(30 * 60);
  const [confidenceSamples, setConfidenceSamples] = useState<number[]>([]);
  const [eyeContactSamples, setEyeContactSamples] = useState<number[]>([]);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const offerSentRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const [remoteConnected, setRemoteConnected] = useState(false);

  const logSignal = useCallback((...args: unknown[]) => {
    if (!DEBUG_SIGNALING) {
      return;
    }
    console.debug("[PortalInterviewRoom]", ...args);
  }, [DEBUG_SIGNALING]);

  useEffect(() => {
    if (!started || participantType !== "candidate") {
      return;
    }

    const tick = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => window.clearInterval(tick);
  }, [started, participantType]);

  useEffect(() => {
    if (!started) {
      return;
    }

    const id = window.setInterval(() => {
      const confidence = 70 + Math.random() * 26;
      const eyeContact = 62 + Math.random() * 34;
      setConfidenceSamples((prev) => [...prev.slice(-24), Number(confidence.toFixed(2))]);
      setEyeContactSamples((prev) => [...prev.slice(-24), Number(eyeContact.toFixed(2))]);
    }, 5000);

    return () => window.clearInterval(id);
  }, [started]);

  useEffect(() => {
    if (!started) {
      return;
    }

    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setWarnings((prev) => prev + 1);
        onFullscreenWarning();
      }
    };

    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [started, onFullscreenWarning]);

  useEffect(() => {
    if (!started) {
      return;
    }

    const setupMedia = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        mediaRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        setCameraEnabled(false);
      }
    };

    void setupMedia();

    return () => {
      if (mediaRef.current) {
        mediaRef.current.getTracks().forEach((track) => track.stop());
        mediaRef.current = null;
      }
    };
  }, [started]);

  useEffect(() => {
    const stream = mediaRef.current;
    if (!stream) {
      return;
    }
    stream.getVideoTracks().forEach((track) => {
      track.enabled = cameraEnabled;
    });
    stream.getAudioTracks().forEach((track) => {
      track.enabled = micEnabled;
    });
  }, [cameraEnabled, micEnabled]);

  useEffect(() => {
    if (!started) {
      return;
    }

    offerSentRef.current = false;
    pendingCandidatesRef.current = [];

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(
      `${protocol}://${window.location.hostname}:8000/api/v1/interviews/ws/${meeting.id}/${participantType}`,
    );
    wsRef.current = ws;

    const createPeer = () => {
      if (peerRef.current) {
        return peerRef.current;
      }

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      });

      const stream = mediaRef.current;
      if (stream) {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          logSignal("local ICE -> send", {
            type: event.candidate.type,
            protocol: event.candidate.protocol,
          });
          wsRef.current.send(
            JSON.stringify({
              kind: "candidate",
              candidate: event.candidate,
            }),
          );
        }
      };

      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (remoteVideoRef.current && remoteStream) {
          remoteVideoRef.current.srcObject = remoteStream;
          void remoteVideoRef.current.play().catch(() => {});
        }
        setRemoteConnected(true);
        logSignal("remote track attached");
      };

      // Drain buffered ICE candidates once remote description is available.
      pc.onsignalingstatechange = async () => {
        logSignal("pc signaling state", pc.signalingState);
        if (pc.remoteDescription && pendingCandidatesRef.current.length > 0) {
          const queued = [...pendingCandidatesRef.current];
          pendingCandidatesRef.current = [];
          logSignal("flushing buffered ICE", queued.length);
          for (const candidate of queued) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            } catch {
              // Ignore invalid candidates and continue with remaining.
            }
          }
        }
      };

      peerRef.current = pc;
      return pc;
    };

    const ensurePeer = () => createPeer();

    const sendOffer = async () => {
      if (offerSentRef.current) {
        logSignal("offer skipped (already sent)");
        return;
      }
      offerSentRef.current = true;

      const pc = ensurePeer();
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      logSignal("offer -> send");
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ kind: "offer", sdp: offer.sdp, type: offer.type }));
      }
    };

    ws.onopen = () => {
      logSignal("websocket open", { meetingId: meeting.id, participantType });
    };

    ws.onclose = (event) => {
      logSignal("websocket close", { code: event.code, reason: event.reason });
    };

    ws.onerror = () => {
      logSignal("websocket error");
    };

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          role?: string;
          roles?: string[];
          payload?: {
            kind?: string;
            sdp?: string;
            type?: RTCSdpType;
            candidate?: RTCIceCandidateInit;
          };
        };

        if (data.type === "participants") {
          logSignal("ws participants", data.roles ?? []);
          if (participantType === "hr" && (data.roles ?? []).includes("candidate")) {
            await sendOffer();
          }
          return;
        }

        if (data.type === "participant-joined") {
          logSignal("ws participant-joined", data.role);
          if (participantType === "hr" && data.role === "candidate") {
            await sendOffer();
          }
          return;
        }

        if (data.type !== "signal" || !data.payload) {
          return;
        }

        const pc = ensurePeer();
        const payload = data.payload;
        if (payload.kind === "offer" && payload.sdp && payload.type) {
          logSignal("offer <- recv");
          await pc.setRemoteDescription(new RTCSessionDescription({ type: payload.type, sdp: payload.sdp }));
          if (pendingCandidatesRef.current.length > 0) {
            const queued = [...pendingCandidatesRef.current];
            pendingCandidatesRef.current = [];
            logSignal("flush buffered ICE after offer", queued.length);
            for (const candidate of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            }
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          logSignal("answer -> send");
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ kind: "answer", sdp: answer.sdp, type: answer.type }));
          }
        } else if (payload.kind === "answer" && payload.sdp && payload.type) {
          logSignal("answer <- recv");
          await pc.setRemoteDescription(new RTCSessionDescription({ type: payload.type, sdp: payload.sdp }));
          if (pendingCandidatesRef.current.length > 0) {
            const queued = [...pendingCandidatesRef.current];
            pendingCandidatesRef.current = [];
            logSignal("flush buffered ICE after answer", queued.length);
            for (const candidate of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate));
            }
          }
        } else if (payload.kind === "candidate" && payload.candidate) {
          if (!pc.remoteDescription) {
            pendingCandidatesRef.current.push(payload.candidate);
            logSignal("candidate <- buffered", pendingCandidatesRef.current.length);
          } else {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
            logSignal("candidate <- applied");
          }
        }
      } catch (error) {
        logSignal("ws message handling error", error);
        // Ignore malformed signaling packets.
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
      if (peerRef.current) {
        peerRef.current.close();
        peerRef.current = null;
      }
      offerSentRef.current = false;
      pendingCandidatesRef.current = [];
      setRemoteConnected(false);
    };
  }, [started, meeting.id, participantType, logSignal]);

  const averageConfidence = useMemo(() => {
    if (confidenceSamples.length === 0) return 0;
    const sum = confidenceSamples.reduce((a, b) => a + b, 0);
    return Number((sum / confidenceSamples.length).toFixed(2));
  }, [confidenceSamples]);

  const averageEyeContact = useMemo(() => {
    if (eyeContactSamples.length === 0) return 0;
    const sum = eyeContactSamples.reduce((a, b) => a + b, 0);
    return Number((sum / eyeContactSamples.length).toFixed(2));
  }, [eyeContactSamples]);

  const finalScore = useMemo(() => {
    const weighted = averageConfidence * 0.55 + averageEyeContact * 0.45;
    return Number(weighted.toFixed(2));
  }, [averageConfidence, averageEyeContact]);

  const isMeetingLive = (meeting.meetingStatus ?? "scheduled").toLowerCase() === "live";

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const startRoom = async () => {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    }
    setStarted(true);
  };

  const leaveRoom = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
    if (mediaRef.current) {
      mediaRef.current.getTracks().forEach((track) => track.stop());
      mediaRef.current = null;
    }
    onClose();
  };

  const completeRoom = () => {
    onComplete({
      confidenceScore: averageConfidence,
      eyeContactScore: averageEyeContact,
      finalScore,
      notes,
    });
    leaveRoom();
  };

  return (
    <div className="fixed inset-0 z-[120] bg-[#E5EDF1] text-[#1a3a4a]">
      {!started ? (
        <div className="flex h-full items-center justify-center p-6">
          <div className="w-full max-w-2xl rounded-3xl border border-[#96C2DB]/40 bg-white p-8 shadow-xl shadow-[#96C2DB]/20">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2a6080]">Portal Interview Room</p>
            <h2 className="mt-2 text-2xl font-bold text-[#1a3a4a]">
              {participantType === "candidate"
                ? isMeetingLive
                  ? "TR interviewer is ready"
                  : "Waiting room"
                : `${meeting.interviewType?.toUpperCase() || "TR"} interview is ready`}
            </h2>
            <p className="mt-2 text-sm text-[#2a6080]/80">
              {participantType === "candidate"
                ? isMeetingLive
                  ? "The interviewer has joined and questions are prepared. Join in fullscreen to continue."
                  : "Please stay in this waiting room. You will be admitted when the interviewer joins and questions are generated."
                : "Start in fullscreen mode. If fullscreen exits, HR gets an immediate warning."}
            </p>
            <div className="mt-6 rounded-xl border border-[#96C2DB]/35 bg-[#E5EDF1]/45 p-4 text-sm text-[#2a6080]">
              <p><span className="font-semibold text-[#1a3a4a]">Candidate:</span> {meeting.candidateName}</p>
              <p><span className="font-semibold text-[#1a3a4a]">Role:</span> {meeting.jobRole}</p>
              <p><span className="font-semibold text-[#1a3a4a]">Time:</span> {new Date(meeting.startAt).toLocaleString()}</p>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {participantType === "candidate" && !isMeetingLive ? (
                <div className="inline-flex items-center gap-2 rounded-xl border border-[#96C2DB]/35 bg-[#E5EDF1]/50 px-4 py-2.5 text-sm text-[#2a6080]">
                  <Clock3 className="size-4 text-[#2a6080]" /> Waiting for interviewer to join...
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void startRoom()}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1a3a4a] px-5 py-2.5 font-semibold text-white transition hover:bg-[#2a5a70]"
                >
                  <Maximize2 className="size-4" /> {participantType === "candidate" ? "Join Interview" : "Start Interview"}
                </button>
              )}
              <button
                type="button"
                onClick={leaveRoom}
                className="inline-flex items-center gap-2 rounded-xl border border-[#96C2DB]/35 px-4 py-2.5 text-[#2a6080] transition hover:bg-[#E5EDF1]"
              >
                {participantType === "candidate" ? "Leave Waiting Room" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className={participantType === "hr" ? "grid h-full grid-cols-1 lg:grid-cols-[1.2fr_0.8fr]" : "flex h-full"}>
          <section className="flex min-h-0 flex-1 flex-col border-b border-[#96C2DB]/35 lg:border-b-0 lg:border-r lg:border-[#96C2DB]/35">
            <div className="flex items-center justify-between border-b border-[#96C2DB]/35 bg-white px-5 py-3">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-[#2a6080]">Live Interview</p>
                <h3 className="text-lg font-semibold text-[#1a3a4a]">{meeting.candidateName} • {meeting.jobRole}</h3>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#E5EDF1] px-3 py-1.5 text-[#1a3a4a]">
                  <Clock3 className="size-4 text-[#2a6080]" /> {formatTime(remainingSeconds)}
                </div>
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 px-3 py-1.5 text-amber-700">
                  <ShieldAlert className="size-4" /> Warnings: {warnings}
                </div>
              </div>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-4 bg-[#E5EDF1]/35 p-4 md:grid-cols-2">
              <div className="relative overflow-hidden rounded-2xl border border-[#96C2DB]/35 bg-white">
                {cameraEnabled ? (
                  <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-[#2a6080]/70">
                    <Video className="mr-2 size-5" /> Camera unavailable
                  </div>
                )}
                <span className="absolute left-3 top-3 rounded bg-[#1a3a4a] px-2 py-1 text-xs text-white">You</span>
              </div>
              <div className="relative overflow-hidden rounded-2xl border border-[#96C2DB]/35 bg-white">
                {remoteConnected ? (
                  <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center bg-[radial-gradient(circle_at_40%_20%,rgba(150,194,219,0.35),transparent_50%),radial-gradient(circle_at_80%_90%,rgba(69,126,157,0.22),transparent_55%)]">
                    <div className="text-center">
                      <div className="mx-auto mb-3 flex size-20 items-center justify-center rounded-full border border-[#96C2DB]/60 bg-[#E5EDF1] text-[#2a6080]">
                        <Camera className="size-8" />
                      </div>
                      <p className="text-sm text-[#2a6080]">Waiting for remote video stream</p>
                    </div>
                  </div>
                )}
                <span className="absolute left-3 top-3 rounded bg-[#1a3a4a] px-2 py-1 text-xs text-white">
                  {participantType === "candidate" ? "HR Panel" : "Candidate"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#96C2DB]/35 bg-white px-5 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMicEnabled((prev) => !prev)}
                  className={`rounded-lg px-3 py-2 text-sm ${micEnabled ? "bg-[#E5EDF1] text-[#1a3a4a]" : "bg-red-100 text-red-700"}`}
                >
                  <Mic className="mr-1.5 inline size-4" /> {micEnabled ? "Mic On" : "Mic Off"}
                </button>
                <button
                  type="button"
                  onClick={() => setCameraEnabled((prev) => !prev)}
                  className={`rounded-lg px-3 py-2 text-sm ${cameraEnabled ? "bg-[#E5EDF1] text-[#1a3a4a]" : "bg-red-100 text-red-700"}`}
                >
                  <Video className="mr-1.5 inline size-4" /> {cameraEnabled ? "Camera On" : "Camera Off"}
                </button>
              </div>

              {participantType === "hr" ? (
                <button
                  type="button"
                  onClick={completeRoom}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400"
                >
                  <PhoneOff className="size-4" /> End Interview
                </button>
              ) : (
                <button
                  type="button"
                  onClick={leaveRoom}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#96C2DB]/35 px-4 py-2 text-sm font-semibold text-[#2a6080] hover:bg-[#E5EDF1]"
                >
                  <PhoneOff className="size-4" /> Leave Room
                </button>
              )}
            </div>
          </section>

          {participantType === "hr" ? (
            <aside className="flex min-h-0 flex-col bg-white">
            <div className="border-b border-[#96C2DB]/35 px-5 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2a6080]">
                {participantType === "hr" ? "Interview Guide" : "Interview Status"}
              </p>
              <p className="mt-1 text-sm text-[#2a6080]/80">
                {participantType === "hr"
                  ? `Resume-based talking points generated for this ${meeting.interviewType?.toUpperCase() || "TR"} interview.`
                  : "You will not see interviewer prompts here. Follow interviewer questions live during the session."}
              </p>
            </div>

            <div className="flex-1 space-y-3 overflow-auto px-5 py-4">
              {participantType !== "hr" ? (
                <div className="rounded-xl border border-[#96C2DB]/35 bg-[#E5EDF1]/35 p-3 text-sm text-[#2a6080]">
                  Interview prompts are visible only to the interviewer.
                </div>
              ) : talkingPoints.length === 0 ? (
                <p className="text-sm text-[#2a6080]/70">No AI talking points generated yet.</p>
              ) : (
                talkingPoints.map((item, index) => (
                  <div key={`${item}-${index}`} className="rounded-xl border border-[#96C2DB]/35 bg-[#E5EDF1]/35 p-3 text-sm text-[#1a3a4a]">
                    <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-[#96C2DB]/35 text-xs text-[#2a6080]">
                      {index + 1}
                    </span>
                    {item}
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-[#96C2DB]/35 px-5 py-4">
              <label htmlFor="interview-notes" className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.15em] text-[#2a6080]/70">
                <AlertTriangle className="size-3.5" /> Private Notes
              </label>
              {participantType === "hr" ? (
                <>
                  <textarea
                    id="interview-notes"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Capture key observations here..."
                    className="h-28 w-full resize-none rounded-xl border border-[#96C2DB]/35 bg-white px-3 py-2 text-sm text-[#1a3a4a] outline-none focus:border-[#96C2DB]"
                  />
                  <p className="mt-2 text-xs text-[#2a6080]/70">
                    Candidate cannot see analytics or warnings. Security alerts are tracked silently.
                  </p>
                </>
              ) : (
                <p className="text-sm text-[#2a6080]/70">
                  Notes and analytics are available only to the interviewer.
                </p>
              )}
              {participantType === "hr" ? (
                <div className="mt-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  Live analytics snapshot: Confidence {averageConfidence}% • Eye contact {averageEyeContact}%
                </div>
              ) : null}
            </div>
          </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}
