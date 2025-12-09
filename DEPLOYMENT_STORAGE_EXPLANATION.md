# How It Works: URL → GCS → Transcription

## The Flow

### Step 1: Download from URL
```
Audio URL → Download to temporary location
```

### Step 2: Upload to GCS
```
Temporary file → Upload to Google Cloud Storage → Get GCS URI (gs://...)
```

### Step 3: Transcribe using GCS URI
```
GCS URI (gs://bucket/file) → Long-running recognition → Complete transcription
```

## Storage in Different Environments

### Local Development
- **Storage**: Current directory (`/home/tharun/test/`)
- **Cleanup**: Files deleted after transcription
- **No problem**: Full file system access

### Vercel/Serverless Deployment
- **Storage**: `/tmp` directory (temporary, 512MB limit)
- **Lifetime**: Only during function execution
- **Cleanup**: Automatically deleted after function ends
- **Best Practice**: Upload to GCS immediately, don't keep files

## The Process

```
1. Audio URL (from Plivo)
   ↓
2. Download to /tmp/audio.mp3 (temporary)
   ↓
3. Upload to GCS: gs://twilio_ihoa/audio-files/audio.mp3
   ↓
4. Delete /tmp/audio.mp3 (cleanup)
   ↓
5. Use GCS URI for transcription
   ↓
6. Get complete transcription (including speech after gaps)
```

## Why This Works

✅ **No permanent storage needed** - Files are temporary
✅ **GCS is the permanent storage** - Audio stored in GCS
✅ **Works in serverless** - /tmp is available in Vercel
✅ **Automatic cleanup** - /tmp cleared after function ends

## Implementation

The code will:
1. Download from URL to `/tmp` (or current dir in local)
2. Upload to GCS immediately
3. Delete local file
4. Use GCS URI for transcription
5. Return results

No permanent storage needed! 🎉

