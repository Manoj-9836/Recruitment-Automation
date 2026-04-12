import { useState, useEffect, useRef } from 'react';

// Check for browser support
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SpeechRecognition) {
  console.error("Browser does not support SpeechRecognition.");
}

export function useSpeechToText() {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState(null);

  // Use useRef to hold the recognition object
  // This prevents re-creation on every render
  const recognitionRef = useRef(null);
  
  // Initialize the recognition object
  useEffect(() => {
    if (!SpeechRecognition) {
      setError("Speech recognition is not supported in this browser.");
      return;
    }
    
    const recognition = new SpeechRecognition();
    recognition.continuous = true; // Keep listening even after a pause
    recognition.interimResults = true; // Get results as they come in
    recognition.lang = 'en-US'; // Set language

    // Event handler for when speech is recognized
    recognition.onresult = (event) => {
      let interim = "";
      let final = "";

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript;
        } else {
          interim += event.results[i][0].transcript;
        }
      }
      // We'll just update with the final transcript for simplicity
      setTranscript(final);
    };

    recognition.onerror = (event) => {
      console.error("Speech recognition error:", event.error);
      setError(event.error);
      setIsListening(false);
    };

    recognition.onend = () => {
      // It might stop on its own; only set to false if we didn't manually stop
      // For simplicity, we'll let the start/stop functions control this
    };

    recognitionRef.current = recognition;

  }, []); // Runs once on mount

  const startListening = () => {
    if (recognitionRef.current && !isListening) {
      try {
        setTranscript(""); // Clear previous transcript
        setError(null);
        recognitionRef.current.start();
        setIsListening(true);
      } catch (e) {
        // This can happen if it's already started
        console.error("Error starting recognition:", e);
        setError("Failed to start recognition.");
      }
    }
  };

  const stopListening = () => {
    if (recognitionRef.current && isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    }
  };

  return {
    isListening,
    transcript,
    error,
    startListening,
    stopListening,
    hasSupport: !!SpeechRecognition
  };
}