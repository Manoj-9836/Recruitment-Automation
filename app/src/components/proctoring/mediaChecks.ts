export const cameraConstraints: MediaTrackConstraints = {
  facingMode: { ideal: "user" },
  width: { ideal: 640 },
  height: { ideal: 480 },
};

export function isLive(track?: MediaStreamTrack) {
  return track?.readyState === "live" && track.enabled && !track.muted;
}

// Track decoded frames, since a live track can still be muted or frozen.
export function monitorVideo(video: HTMLVideoElement, stream: MediaStream, signal: AbortSignal) {
  const track = stream.getVideoTracks()[0];
  let lastFrame = -Infinity;
  let previousTime = -1;
  let callback: number | undefined;
  const onFrame = () => {
    if (signal.aborted) return;
    lastFrame = performance.now();
    callback = video.requestVideoFrameCallback(onFrame);
  };
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  if (typeof video.requestVideoFrameCallback === "function") {
    callback = video.requestVideoFrameCallback(onFrame);
  }
  const play = () => void video.play().catch(() => {
    // Retry while starting up or recovering from a paused stream.
  });
  play();
  signal.addEventListener("abort", () => {
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
    video.srcObject = null;
  }, { once: true });

  return () => {
    if (signal.aborted) return false;
    if (video.paused) play();
    if (!isLive(track) || video.paused || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      lastFrame = -Infinity;
      return false;
    }
    if (callback === undefined && video.currentTime !== previousTime) {
      previousTime = video.currentTime;
      lastFrame = performance.now();
    }
    return performance.now() - lastFrame < 2000;
  };
}

export function microphoneLevel(context: AudioContext, stream: MediaStream, signal: AbortSignal) {
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const samples = new Float32Array(analyser.fftSize);
  source.connect(analyser);
  signal.addEventListener("abort", () => {
    source.disconnect();
    analyser.disconnect();
  }, { once: true });
  return () => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    return Math.sqrt(sum / samples.length);
  };
}

export class InputTimeout extends Error {}

export async function waitForInput(check: () => boolean, signal: AbortSignal, failure: string) {
  const deadline = performance.now() + 10000;
  while (!signal.aborted && !check()) {
    if (performance.now() >= deadline) throw new InputTimeout(failure);
    await new Promise(resolve => window.setTimeout(resolve, 50));
  }
  signal.throwIfAborted();
}

export const cameraFailure = "No video frames received. Check your camera shutter and browser settings, then retry.";
export const micThreshold = 0.001;

export async function checkDevice(kind: "camera" | "microphone", signal: AbortSignal) {
  const camera = kind === "camera";
  let context: AudioContext | undefined;
  let stream: MediaStream | undefined;
  try {
    if (!camera) {
      context = new AudioContext();
      const audio = context;
      signal.addEventListener("abort", () => {
        if (audio.state !== "closed") void audio.close();
      }, { once: true });
      void context.resume().catch(() => undefined);
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video: camera ? cameraConstraints : false, audio: !camera,
    });
    signal.throwIfAborted();
    if (context) {
      const track = stream.getAudioTracks()[0];
      const level = microphoneLevel(context, stream, signal);
      await waitForInput(
        () => context?.state === "running" && isLive(track) && level() >= micThreshold,
        signal, "No sound detected. Unmute your microphone and speak while retrying.",
      );
    } else {
      const hasFrame = monitorVideo(document.createElement("video"), stream, signal);
      await waitForInput(hasFrame, signal, cameraFailure);
    }
  } finally {
    stream?.getTracks().forEach(track => track.stop());
    if (context && context.state !== "closed") void context.close();
  }
}


// Call from the Start button. Unlock audio before fullscreen consumes the gesture.
export async function openTestDevices() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera and microphone access requires HTTPS or localhost.");
  }
  if (!window.AudioContext) throw new Error("This browser does not support microphone audio checks.");
  if (!document.fullscreenElement && !document.documentElement.requestFullscreen) {
    throw new Error("Fullscreen mode is not supported by this browser.");
  }

  const audioContext = new AudioContext();
  let stream: MediaStream | undefined;
  try {
    void audioContext.resume().catch(() => undefined);
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (!document.fullscreenElement) throw new Error("Allow fullscreen to start the test.");
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints, audio: true });
    } catch (error) {
      if (error instanceof DOMException) {
        if (error.name === "NotAllowedError") throw new Error("Allow camera and microphone access in browser settings and retry.");
        if (error.name === "NotReadableError") throw new Error("Close other apps using your camera or microphone and retry.");
        if (error.name === "NotFoundError") throw new Error("Connect a camera and microphone and retry.");
      }
      throw error;
    }
    if (!document.fullscreenElement) throw new Error("Stay in fullscreen while connecting your devices.");
    return { stream, audioContext };
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    void audioContext.close();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    throw error;
  }
}
