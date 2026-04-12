import { useEffect, useRef, useState } from "react";
import * as tf from "@tensorflow/tfjs";
import * as blazeface from "@tensorflow-models/blazeface";
import * as cocoSsd from "@tensorflow-models/coco-ssd";

type ProctoringOverlayProps = {
  onWarningTriggered: (warningCount: number, reason: string) => void;
  onAutoSubmit: () => void;
  maxWarnings?: number;
};

// Global singletons to avoid re-loading models across remounts
let globalFaceModel: blazeface.BlazeFaceModel | null = null;
let globalObjModel: cocoSsd.ObjectDetection | null = null;
let modelLoadingPromise: Promise<void> | null = null;

export default function ProctoringOverlay({
  onWarningTriggered,
  onAutoSubmit,
  maxWarnings = 3,
}: ProctoringOverlayProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isModelLoaded, setIsModelLoaded] = useState(false);
  const warningCountRef = useRef(0);
  // keep only ref for count; UI warning removed (toasts used instead)
  const streamRef = useRef<MediaStream | null>(null);
  // To prevent firing huge number of warnings instantly, we debounce triggers
  const lastWarningTimeRef = useRef<number>(0);

  useEffect(() => {
    let detectionInterval: number | null = null;
    const reinitAttemptedRef = { current: false } as { current: boolean };

    const setupProctoring = async () => {
      try {
        await tf.ready();
        
        if (!globalFaceModel || !globalObjModel) {
          if (!modelLoadingPromise) {
            modelLoadingPromise = (async () => {
              const [m1, m2] = await Promise.all([
                blazeface.load(),
                cocoSsd.load()
              ]);
              globalFaceModel = m1;
              globalObjModel = m2;
            })();
          }
          await modelLoadingPromise;
        }

        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        streamRef.current = stream;
        setIsModelLoaded(true);
        
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          // try to start playback; may be rejected if not user gesture
          try {
            await videoRef.current.play();
          } catch {
            // ignore — we'll attempt to resume during detection loop
          }
        }

        detectionInterval = window.setInterval(async () => {
          if (!globalFaceModel || !globalObjModel || !videoRef.current) return;

          // If the video element is paused or not ready, attempt to resume playback
          if (videoRef.current.paused || videoRef.current.readyState < 2) {
            if (streamRef.current) {
              // reattach stream if needed
              if (videoRef.current.srcObject !== streamRef.current) {
                videoRef.current.srcObject = streamRef.current;
              }
              videoRef.current.play().catch(() => {});
            }

            // If tracks have ended, try to re-acquire the camera once
            const tracksEnded = !streamRef.current || streamRef.current.getTracks().every(t => t.readyState !== 'live');
            if (tracksEnded && !reinitAttemptedRef.current) {
              reinitAttemptedRef.current = true;
              try {
                const newStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                streamRef.current = newStream;
                if (videoRef.current) {
                  videoRef.current.srcObject = newStream;
                  videoRef.current.play().catch(() => {});
                }
              } catch (e) {
                // can't recover; keep trying silently on subsequent intervals
              }
            }
          }

          if (videoRef.current.readyState < 2) return;

          const returnTensors = false;
          // pass the video element to estimate faces
          const predictions = await globalFaceModel.estimateFaces(videoRef.current, returnTensors);
          const objPredictions = await globalObjModel.detect(videoRef.current);
          
          const hasMobilePhone = objPredictions.some((p: cocoSsd.DetectedObject) => p.class === "cell phone");

          if (hasMobilePhone) {
            const now = Date.now();
            if (now - lastWarningTimeRef.current > 5000) { // minimum 5s between warnings
              warningCountRef.current += 1;
              lastWarningTimeRef.current = now;
              onWarningTriggered(warningCountRef.current, "Mobile phone detected in camera frame!");
              if (warningCountRef.current >= maxWarnings) {
                onAutoSubmit();
              }
            }
          } else if (predictions.length > 1) {
            const now = Date.now();
            if (now - lastWarningTimeRef.current > 5000) { // minimum 5s between warnings
              warningCountRef.current += 1;
              lastWarningTimeRef.current = now;
              onWarningTriggered(warningCountRef.current, "Multiple people detected in camera frame!");
              if (warningCountRef.current >= maxWarnings) {
                onAutoSubmit();
              }
            }
          }
        }, 2000);

      } catch (err) {
        console.error("Proctoring setup failed", err);
      }
    };

    setupProctoring();

    return () => {
      if (detectionInterval) clearInterval(detectionInterval);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
    };
  }, [maxWarnings, onWarningTriggered, onAutoSubmit]);

  return (
    <div className="fixed bottom-6 right-6 z-50 overflow-hidden rounded-2xl border-4 border-slate-800 shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
      <video
        ref={videoRef}
        className="h-32 w-48 object-cover bg-black"
        muted
        playsInline
      />
      {!isModelLoaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900/90 backdrop-blur-sm">
          <span className="text-xs font-medium text-emerald-400 animate-pulse">Initializing Security...</span>
        </div>
      )}
      <div className="absolute top-2 left-2 rounded bg-red-600/90 px-2 py-0.5 text-[10px] font-bold text-white tracking-wider flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span> REC
      </div>
      {/* Inline video preview warning removed — caller shows toast via onWarningTriggered */}
    </div>
  );
}
