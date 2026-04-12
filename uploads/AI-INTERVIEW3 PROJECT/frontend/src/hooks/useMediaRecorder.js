import { useState, useRef } from 'react';

export function useMediaRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  
  // This ref will hold the 'resolve' function for our promise
  const stopPromiseResolveRef = useRef(null);

  // ... (setupRecorder function is the same) ...
  const setupRecorder = (stream) => {
    if (!stream) {
      console.error("No stream provided to MediaRecorder.");
      return;
    }
    if (!MediaRecorder.isTypeSupported('video/webm')) {
      console.warn("video/webm is not supported, trying default.");
    }
    
    try {
      mediaRecorderRef.current = new MediaRecorder(stream, {
        mimeType: 'video/webm',
      });

      mediaRecorderRef.current.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      // --- MODIFIED ONSTOP ---
      mediaRecorderRef.current.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: 'video/webm',
        });
        setRecordedBlob(blob);
        recordedChunksRef.current = [];
        
        // If we are waiting on the promise, resolve it with the blob
        if (stopPromiseResolveRef.current) {
          stopPromiseResolveRef.current(blob);
          stopPromiseResolveRef.current = null;
        }
      };

    } catch (e) {
      console.error("Error creating MediaRecorder:", e);
    }
  };

  // ... (startRecording function is the same) ...
  const startRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'inactive') {
      recordedChunksRef.current = [];
      mediaRecorderRef.current.start();
      setIsRecording(true);
      setRecordedBlob(null);
      console.log("Recording started");
    }
  };

  // --- REPLACED STOPRECORDING FUNCTION ---
  const stopRecording = () => {
    return new Promise((resolve) => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        // Store the resolve function so 'onstop' can call it
        stopPromiseResolveRef.current = resolve;
        mediaRecorderRef.current.stop();
        setIsRecording(false);
        console.log("Recording stopping...");
      } else {
        // If not recording, resolve immediately with null
        resolve(null);
      }
    });
  };
  // --- END OF REPLACED FUNCTION ---

  return {
    setupRecorder,
    startRecording,
    stopRecording,
    isRecording,
    recordedBlob,
  };
}