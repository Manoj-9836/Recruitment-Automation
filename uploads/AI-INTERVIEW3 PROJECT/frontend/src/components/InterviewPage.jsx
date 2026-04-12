import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTextToSpeech } from '../hooks/useTextToSpeech';
import { useInterviewCamera } from '../hooks/useInterviewCamera';
import { useSpeechToText } from '../hooks/useSpeechToText';
import { useMediaRecorder } from '../hooks/useMediaRecorder';
import './InterviewPage.css'; // <-- Import the CSS file

function InterviewPage({ data }) {
  const navigate = useNavigate();
  const [sessionId] = useState(data.sessionId);
  const [currentQuestion, setCurrentQuestion] = useState(data.question);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [conversation, setConversation] = useState([
    { role: 'ai', content: data.question }
  ]);

  const { speak, isSpeaking, stop: stopSpeech } = useTextToSpeech();
  const { videoRef, stream } = useInterviewCamera();
  const {
    isListening,
    transcript,
    startListening,
    stopListening,
    error: speechError,
    hasSupport: hasSpeechSupport
  } = useSpeechToText();

  const {
    setupRecorder,
    startRecording,
    stopRecording: stopMediaRecording,
    isRecording
  } = useMediaRecorder();

  useEffect(() => {
    if (stream) {
      setupRecorder(stream);
    }
  }, [stream]);

  const chatEndRef = useRef(null);

  useEffect(() => {
    if (currentQuestion) {
      speak(currentQuestion);
    }
  }, [currentQuestion]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation, isListening]);

  const handleStartRecording = () => {
    setError('');
    startListening();
    startRecording();
  };

  const handleStopAndSubmit = async () => {
    stopListening();
    const recordedBlob = await stopMediaRecording();
    if (!transcript && !recordedBlob) { setError("Recording failed..."); setIsLoading(false); return; }
    if (!transcript) { setError("No answer transcript recorded..."); setIsLoading(false); return; }
    if (!recordedBlob) { setError("Video recording failed..."); setIsLoading(false); return; }
    setError('');
    setIsLoading(true);
    const newConversation = [...conversation, { role: 'user', content: transcript }];
    setConversation(newConversation);
    try {
        const formData = new FormData();
        formData.append('video', recordedBlob, 'interview_answer.webm');
        formData.append('sessionId', sessionId);
        const uploadResponse = await fetch('http://localhost:5000/api/upload-analysis', { method: 'POST', body: formData });
        if (!uploadResponse.ok) { const errData = await uploadResponse.json(); throw new Error(errData.error || 'Failed to upload video.'); }
        const nextQuestionResponse = await fetch('http://localhost:5000/api/next-question', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sessionId, answer: transcript }) });
        if (!nextQuestionResponse.ok) { const errorData = await nextQuestionResponse.json(); throw new Error(errorData.error || 'Failed to get next question.'); }
        const nextQuestionData = await nextQuestionResponse.json();
        const aiResponse = nextQuestionData.question;
        if (aiResponse.includes("__INTERVIEW_END__")) {
            const finalMessage = aiResponse.replace("__INTERVIEW_END__", "").trim();
            speak(finalMessage);
            const finalConversation = [...newConversation, { role: 'ai', content: finalMessage }];
            navigate('/results', { state: { conversationHistory: finalConversation, sessionId: sessionId } });
        } else {
            setCurrentQuestion(aiResponse);
            setConversation(prev => [...prev, { role: 'ai', content: aiResponse }]);
        }
    } catch (err) { console.error("Error:", err); setError(err.message || "An error occurred."); }
    finally { setIsLoading(false); }
  };

  const handleStopInterview = async () => {
    stopListening();
    stopSpeech();
    if (isRecording) { await stopMediaRecording(); }
    navigate('/results', { state: { conversationHistory: conversation, sessionId: sessionId } });
  };

  // --- Start of return statement ---
  return (
    // Use class names defined in InterviewPage.css
    <div className="interview-page-container">

      {/* --- Left Column (Video Feeds) --- */}
      <div className="interview-page__left-col">
        {/* --- AI Avatar --- */}
        <div className="video-feed video-feed__ai">
          <img
            // Use verified URLs
            src={isSpeaking
              ? "https://i.ibb.co/mCbDbw1/ai-talking-face.gif" // Talking GIF
              : "https://i.ibb.co/L8Gj18j/ai-static-face-clean.png" // Static Image
             }
            alt="AI Avatar"
          />
        </div>
        {/* --- User Camera --- */}
        <div className="video-feed video-feed__user">
          <video ref={videoRef} autoPlay muted />
          {isRecording && (
            <div className="recording-indicator"><span />REC</div>
          )}
        </div>
      </div>

      {/* --- Right Column (Chat & Controls) --- */}
      <div className="interview-page__right-col">
        {/* --- Chat History --- */}
        <div className="chat-history">
          <h3>Interview Transcript</h3>
          {conversation.map((entry, index) => (
            <div key={index} className={`chat-message chat-message--${entry.role}`}>
              <div className={`chat-bubble chat-bubble--${entry.role}`}>
                <p>{entry.content}</p>
              </div>
            </div>
          ))}
          {isListening && (
            <div className="chat-message chat-message--user">
              <div className="chat-bubble chat-bubble--listening">
                 <p>Listening... {transcript}</p>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>
        {/* --- Controls Area --- */}
        <div className="controls-area">
          <div className="controls-area__buttons">
             {!hasSpeechSupport && <p className="controls-area__error">Speech recognition not supported.</p>}
              {!isListening && !isRecording ? (
                <button onClick={handleStartRecording} disabled={isLoading || isSpeaking || !stream} className="button--start" title={!stream ? "Waiting..." : "Start Recording"}>
                  {stream ? 'Start Recording Answer' : 'Initializing...'}
                </button>
              ) : (
                <button onClick={handleStopAndSubmit} disabled={isLoading} className="button--stop-submit">
                  Stop & Submit Answer
                </button>
              )}
          </div>
          <button onClick={handleStopInterview} disabled={isLoading} title="End interview" className="button--stop-end">
            Stop & End
          </button>
          {(error || speechError) && ( <p className="controls-area__error">{error || speechError}</p> )}
        </div>
      </div>

        {/* --- ADDED: Posture Guidance Section --- */}
        <div className="posture-guidance">
            <p>💡 **Tip:** Maintain good posture. Sit upright and ensure your face is clearly visible and centered in the camera frame.</p>
        </div>
        {/* --- END ADDED Section --- */}

    </div> // End interview-page-container
  );
  // --- End of return statement ---
}

export default InterviewPage;