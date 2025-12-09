# Audio Transcription

Transcribe audio files using Google Cloud Speech-to-Text API with speaker diarization.

## Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Add credentials:**
   - Place your Google Cloud service account credentials in `credentials.json`

3. **Install ffmpeg (for MP3 conversion):**
   ```bash
   sudo apt-get install ffmpeg
   ```

## Usage

1. **Update audio URL in `transcribe-final.js`:**
   ```javascript
   const AUDIO_URL = "your-audio-url-here";
   ```

2. **Run transcription:**
   ```bash
   npm run transcribe
   ```

## Features

- ✅ Downloads audio from URL
- ✅ Converts MP3 to WAV automatically
- ✅ Speaker diarization
- ✅ Handles gaps in phone call audio
- ✅ No GCS required (uses base64 encoding)

## Note

For complete transcription of phone calls with long gaps, GCS access is recommended. See `HOW_TO_GRANT_GCS_ACCESS.md` for instructions.

## Files

- `transcribe-final.js` - Main transcription script
- `credentials.json` - Google Cloud service account credentials (not in repo)
- `HOW_TO_GRANT_GCS_ACCESS.md` - Instructions for granting GCS access
- `EMAIL_TO_ADMIN.md` - Email template for requesting GCS access

