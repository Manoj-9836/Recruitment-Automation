import { useState, useEffect, useRef } from 'react';

export function useInterviewCamera() {
  const [stream, setStream] = useState(null);
  const [error, setError] = useState(null);
  const videoRef = useRef(null); // This will hold the <video> element

  const startCamera = async () => {
    try {
      // Request access to both video and audio
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true, // We need audio for recording the user's answers
      });
      setStream(stream);

      // Attach the stream to the video element
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      console.error("Error accessing media devices.", err);
      setError(err);
    }
  };

  const stopCamera = () => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop()); // Stop all tracks (video and audio)
      setStream(null);
    }
  };

  // Automatically start the camera when the hook is first used
  useEffect(() => {
    startCamera();

    // Clean up function: stop the camera when the component unmounts
    return () => {
      stopCamera();
    };
  }, []); // Empty array means this runs only once on mount

  return { videoRef, stream, error };
}