import cv2
import mediapipe as mp
import numpy as np
import os

# Initialize MediaPipe Pose
mp_pose = mp.solutions.pose
pose = mp_pose.Pose()

def analyze_posture_in_video(video_path):
    """
    Analyzes a video file for posture.
    Returns a simple text summary.
    """
    if not os.path.exists(video_path):
        print(f"Video file not found: {video_path}")
        return "Video file not found."

    cap = cv2.VideoCapture(video_path)
    
    frame_count = 0
    slouch_frame_count = 0
    total_samples = 0
    
    while cap.isOpened():
        ret, frame = cap.read()
        if not ret:
            break # End of video
            
        frame_count += 1
        
        # Check 1 frame every second (assuming 30fps)
        if frame_count % 30 != 0:
            continue

        total_samples += 1
        image_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        results = pose.process(image_rgb)
        
        if results.pose_landmarks:
            landmarks = results.pose_landmarks.landmark
            
            left_shoulder = landmarks[mp_pose.PoseLandmark.LEFT_SHOULDER]
            right_shoulder = landmarks[mp_pose.PoseLandmark.RIGHT_SHOULDER]
            left_hip = landmarks[mp_pose.PoseLandmark.LEFT_HIP]
            right_hip = landmarks[mp_pose.PoseLandmark.RIGHT_HIP]
            
            if left_shoulder.visibility > 0.5 and left_hip.visibility > 0.5:
                shoulder_y_avg = (left_shoulder.y + right_shoulder.y) / 2
                hip_y_avg = (left_hip.y + right_hip.y) / 2
                
                # Simple slouch check (shoulder_y should be less than hip_y)
                slouch_threshold = 0.1 
                
                if (hip_y_avg - shoulder_y_avg) < slouch_threshold:
                    slouch_frame_count += 1

    cap.release()
    
    if total_samples == 0:
        return "No posture data could be gathered from the video."
        
    slouch_percentage = (slouch_frame_count / total_samples) * 100
    
    posture_summary = ""
    if slouch_percentage > 40:
        posture_summary = f"Poor posture detected. The candidate was slouching in approximately {slouch_percentage:.0f}% of the interview."
    elif slouch_percentage > 15:
        posture_summary = f"Average posture. The candidate was slouching occasionally, about {slouch_percentage:.0f}% of the time."
    else:
        posture_summary = "Good posture detected. The candidate maintained an upright position for most of the interview."

    print(f"Posture Analysis Complete: {posture_summary}")
    return posture_summary