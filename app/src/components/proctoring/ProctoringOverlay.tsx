import { useEffect, useRef, useState } from "react";
import * as tf from "@tensorflow/tfjs";
import * as blazeface from "@tensorflow-models/blazeface";
import * as cocoSsd from "@tensorflow-models/coco-ssd";

import {
  cameraConstraints, cameraFailure, InputTimeout, isLive, microphoneLevel, micThreshold, monitorVideo, waitForInput,
} from "./mediaChecks";
import "./proctoring.css";

type ProctoringOverlayProps = {
  onWarningTriggered: (warningCount: number, reason: string) => void;
  onAutoSubmit: () => void;
  maxWarnings?: number;
  detectNoise?: boolean;
  autoSubmitOnMaxWarnings?: boolean;
  stream?: MediaStream | null;
  audioContext?: AudioContext | null;
  onSetupStatus?: (state: "ready" | "error", message?: string) => void;
  onSignal?: (signal: {
    type: "noise" | "multiple_people" | "mobile_phone";
    occurredAt: string;
    message: string;
  }) => void;
};

async function loadModels() {
  await tf.ready();
  const base = import.meta.env.BASE_URL + "models/";
  return Promise.all([
    blazeface.load({ modelUrl: base + "blazeface/model.json" }),
    cocoSsd.load({ modelUrl: base + "coco-ssd/model.json" }),
  ]);
}

let models: ReturnType<typeof loadModels> | undefined;

export default function ProctoringOverlay({
  onWarningTriggered,
  onAutoSubmit,
  maxWarnings = 3,
  detectNoise = false,
  autoSubmitOnMaxWarnings = true,
  stream,
  audioContext: suppliedAudioContext,
  onSetupStatus,
  onSignal,
}: ProctoringOverlayProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraStatus, setCameraStatus] = useState("Checking camera");
  const [micLevel, setMicLevel] = useState<number | null>(null);
  const [resumeNeeded, setResumeNeeded] = useState(false);
  const warningCountRef = useRef(0);
  const lastWarningTimeRef = useRef(0);
  const contextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    const { signal } = controller;
    let media: MediaStream | undefined;
    let context = suppliedAudioContext;
    let detectionInterval: number | undefined;
    let audioInterval: number | undefined;
    let ready = false;
    let analysing = false;
    let failures = 0;
    let loudSamples = 0;

    const fail = (message: string) => {
      if (signal.aborted) return;
      controller.abort();
      onSetupStatus?.("error", message);
    };

    const reportSignal = (
      type: "noise" | "multiple_people" | "mobile_phone",
      message: string,
    ) => {
      const now = Date.now();
      if (now - lastWarningTimeRef.current <= 5000) return;
      warningCountRef.current += 1;
      lastWarningTimeRef.current = now;
      onWarningTriggered(warningCountRef.current, message);
      onSignal?.({ type, occurredAt: new Date(now).toISOString(), message });
      if (autoSubmitOnMaxWarnings && warningCountRef.current >= maxWarnings) {
        onAutoSubmit();
      }
    };

    const setup = async () => {
      media = stream ?? await navigator.mediaDevices.getUserMedia({
        video: cameraConstraints, audio: detectNoise,
      });
      if (signal.aborted) {
        if (!stream) media.getTracks().forEach(track => track.stop());
        return;
      }
      const camera = media.getVideoTracks()[0];
      const mic = media.getAudioTracks()[0];
      if (!camera || camera.readyState === "ended" || (detectNoise && (!mic || mic.readyState === "ended"))) {
        throw new Error("Reconnect your camera and microphone and retry the test.");
      }
      for (const track of media.getTracks()) {
        track.addEventListener("ended", () => {
          fail(track.kind === "video" ? "Camera disconnected. Reconnect it and retry." : "Microphone disconnected. Reconnect it and retry.");
        }, { signal });
      }

      const hasFrame = monitorVideo(video, media, signal);
      if (detectNoise) {
        context ??= new AudioContext();
        contextRef.current = context;
        if (context.state !== "running") void context.resume().catch(() => undefined);
        const readLevel = microphoneLevel(context, media, signal);
        audioInterval = window.setInterval(() => {
          if (signal.aborted) return;
          const suspended = context?.state !== "running";
          setResumeNeeded(suspended);
          if (suspended || !isLive(mic)) {
            setMicLevel(null);
            loudSamples = 0;
            return;
          }
          const rms = readLevel();
          setMicLevel(rms);
          loudSamples = ready && rms >= 0.18 ? loudSamples + 1 : 0;
          if (loudSamples >= 3) {
            loudSamples = 0;
            reportSignal("noise", "A sustained high ambient audio level was detected.");
          }
        }, 250);
      }

      await waitForInput(hasFrame, signal, cameraFailure);
      setCameraStatus("Checking face");
      models ??= loadModels().catch(error => {
        models = undefined;
        throw error;
      });
      const [faces, objects] = await models;
      if (signal.aborted) return;
      // Both models should evaluate the same frame at its native aspect ratio.
      const frame = document.createElement("canvas");
      const drawing = frame.getContext("2d", { willReadFrequently: true });
      if (!drawing) throw new Error("Unable to read the camera preview in this browser.");

      const analyse = async () => {
        if (analysing || signal.aborted) return;
        analysing = true;
        try {
          if (!hasFrame()) {
            setCameraStatus("Camera paused");
            if (ready) return;
            await waitForInput(hasFrame, signal, cameraFailure);
          }
          const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
          frame.width = Math.round(video.videoWidth * scale);
          frame.height = Math.round(video.videoHeight * scale);
          drawing.drawImage(video, 0, 0, frame.width, frame.height);
          const predictions = await faces.estimateFaces(frame, false);
          if (signal.aborted) return;
          const items = await objects.detect(frame);
          if (signal.aborted) return;
          failures = 0;
          if (!ready && detectNoise) {
            await waitForInput(() => context?.state === "running" && isLive(mic), signal,
              "Microphone paused. Unmute it and allow browser audio, then retry.");
          }
          // CPU inference can block frame callbacks longer than the freshness
          // window. Let a new frame arrive before deciding the camera stopped.
          if (!hasFrame()) {
            if (ready) {
              await new Promise(resolve => window.setTimeout(resolve, 150));
              if (signal.aborted) return;
              if (!hasFrame()) {
                setCameraStatus("Camera paused");
                return;
              }
            } else {
              await waitForInput(hasFrame, signal, cameraFailure);
            }
          }
          setCameraStatus(predictions.length === 0 ? "No face in view" :
            predictions.length > 1 ? "Multiple faces" : "Face detected");
          if (!ready) {
            ready = true;
            onSetupStatus?.("ready");
            return;
          }
          if (items.some(item => item.class === "cell phone")) {
            reportSignal("mobile_phone", "A mobile phone was detected in the camera frame.");
          } else if (predictions.length > 1) {
            reportSignal("multiple_people", "Multiple people were detected in the camera frame.");
          }
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof InputTimeout) {
            fail(error.message);
            return;
          }
          console.error("Proctoring frame analysis failed", error);
          setCameraStatus("Retrying camera");
          if (++failures >= 3) fail("Camera analysis failed. Restart the test to retry.");
        } finally {
          analysing = false;
        }
      };
      detectionInterval = window.setInterval(analyse, 2000);
      await analyse();
    };

    void setup().catch(error => {
      if (signal.aborted) return;
      console.error("Proctoring setup failed", error);
      fail(error instanceof Error ? error.message : "Camera or microphone checks could not start.");
    });

    return () => {
      controller.abort();
      window.clearInterval(detectionInterval);
      window.clearInterval(audioInterval);
      if (!stream) media?.getTracks().forEach(track => track.stop());
      if (!suppliedAudioContext && context) void context.close();
      contextRef.current = null;
    };
  }, [
    autoSubmitOnMaxWarnings,
    detectNoise,
    maxWarnings,
    onAutoSubmit,
    onSetupStatus,
    onSignal,
    onWarningTriggered,
    stream,
    suppliedAudioContext,
  ]);

  return (
    <div className="proctoring-preview">
      <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview" />
      <div>
        <span role="status">{cameraStatus}</span>
        {detectNoise && (resumeNeeded ? (
          <button type="button" onClick={() => void contextRef.current?.resume()}>Resume mic</button>
        ) : (
          <span className="proctoring-audio">
            <span aria-hidden="true"><i style={{ width: Math.min(100, Math.sqrt(micLevel ?? 0) * 350) + "%" }} /></span>
            {micLevel === null ? "Mic paused" : micLevel >= micThreshold ? "Mic active" : "Mic quiet"}
          </span>
        ))}
      </div>
    </div>
  );
}
