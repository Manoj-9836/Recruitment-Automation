import React, { useState, useEffect } from 'react';
import { useLocation, Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import './InterviewResults.css'; // Import the CSS file

function InterviewResults() {
  const location = useLocation();
  const { conversationHistory, sessionId } = location.state || { conversationHistory: [], sessionId: 'user1' };

  const [analysisSections, setAnalysisSections] = useState({}); // State for parsed sections
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // Function to parse the analysis markdown text
  const parseAnalysis = (text) => {
    if (!text) return {};
    // Split by the delimiter OR by Markdown H2s if delimiter fails
    const sections = text.split(/---SECTION---|\n## /).filter(s => s.trim() !== '');
    const parsed = {};

    sections.forEach(section => {
      const trimmedSection = section.trim();
      if (trimmedSection.startsWith('Overall Score') || trimmedSection.startsWith('## Overall Score')) {
        parsed.score = '## ' + trimmedSection; // Re-add heading for Markdown
      } else if (trimmedSection.startsWith('Detailed Feedback') || trimmedSection.startsWith('## Detailed Feedback')) {
        parsed.feedback = '## ' + trimmedSection;
      } else if (trimmedSection.startsWith('Modifications') || trimmedSection.startsWith('## Modifications')) {
        parsed.modifications = '## ' + trimmedSection;
      } else if (trimmedSection.startsWith('Precautions') || trimmedSection.startsWith('## Precautions')) {
        parsed.precautions = '## ' + trimmedSection;
      }
    });
     // Fallback if parsing fails
     if (Object.keys(parsed).length === 0 && text) {
         parsed.fallback = text;
     }
    return parsed;
  };

  useEffect(() => {
    const fetchAnalysis = async () => {
      try {
        setError(''); setIsLoading(true);
        const response = await fetch(`http://localhost:5000/api/get-analysis?sessionId=${sessionId}`);
        if (!response.ok) { const data = await response.json(); throw new Error(data.error || "Failed..."); }
        const data = await response.json();
        // Parse the analysis text into sections
        setAnalysisSections(parseAnalysis(data.analysis));
      } catch (err) { console.error("Error:", err); setError(err.message); }
      finally { setIsLoading(false); }
    };
    fetchAnalysis();
  }, [sessionId]);

  return (
    <div className="results-page-container">
      <h1>Interview Complete!</h1>
      <p className="results-description">
        Review your performance feedback and transcript below.
      </p>

      {/* --- ANALYSIS BLOCKS --- */}
      <div className="analysis-grid"> {/* Grid container */}
        {isLoading && (
          <div className="loading-container results-card"> {/* Full width loading */}
             <div className="loading-spinner"></div>
             <p>Analyzing performance...</p>
          </div>
        )}
        {error && <p className="error-text results-card">Error loading feedback: {error}</p>}

        {/* Render fallback if parsing failed */}
         {analysisSections.fallback && !isLoading && (
            <div className="results-card feedback-card markdown-content">
                <h2>AI Performance Feedback (Raw)</h2>
                 <ReactMarkdown>{analysisSections.fallback}</ReactMarkdown>
             </div>
         )}


        {/* Render sections if parsing succeeded */}
        {analysisSections.score && !isLoading && (
          <div className="results-card score-card markdown-content">
            <ReactMarkdown>{analysisSections.score}</ReactMarkdown>
          </div>
        )}
        {analysisSections.feedback && !isLoading && (
          <div className="results-card feedback-card markdown-content">
            <ReactMarkdown>{analysisSections.feedback}</ReactMarkdown>
          </div>
        )}
        {analysisSections.modifications && !isLoading && (
          <div className="results-card modifications-card markdown-content">
            <ReactMarkdown>{analysisSections.modifications}</ReactMarkdown>
          </div>
        )}
        {analysisSections.precautions && !isLoading && (
          <div className="results-card precautions-card markdown-content">
            <ReactMarkdown>{analysisSections.precautions}</ReactMarkdown>
          </div>
        )}
      </div>
      {/* --- END ANALYSIS BLOCKS --- */}

      {/* --- Transcript Section (Separate Card) --- */}
      <div className="results-card transcript-card results-transcript-container">
        <h2>Interview Transcript</h2>
        <div className="transcript-scroll-area">
          {conversationHistory && conversationHistory.length > 0 ? (
            conversationHistory.map((entry, index) => (
              <div key={index} className={`chat-message chat-message--${entry.role}`}>
                <div className={`chat-bubble chat-bubble--${entry.role}`}>
                  <p className="chat-bubble__role">{entry.role === 'ai' ? 'AI Question:' : 'Your Answer:'}</p>
                  <p>{entry.content}</p>
                </div>
              </div>
            ))
          ) : (
            <p style={{ color: '#6b7280', textAlign: 'center', marginTop: '2rem' }}>No history.</p>
          )}
        </div>
      </div>

      {/* --- Button --- */}
      <div className="button-container">
         <Link to="/" className="button-new-interview">
           Start New Interview
         </Link>
      </div>
    </div>
  );
}

export default InterviewResults;