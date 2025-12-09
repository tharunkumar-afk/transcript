# Email Template to Send to Admin

---

**Subject:** Request: GCS Storage Access for Speech-to-Text Service Account

Hi [Admin Name],

I need GCS (Google Cloud Storage) access for a service account to enable audio transcription using Google Cloud Speech-to-Text API.

**Service Account Email:**
```
id-cx-stt-storage@play-hoa.iam.gserviceaccount.com
```

**Bucket:**
```
twilio_ihoa
```

**Required Permission:**
- Role: `Storage Object Creator` (or `Storage Object Admin`)

**How to Grant (Choose One):**

### Option 1: Via Google Cloud Console (Easiest)
1. Go to: https://console.cloud.google.com/storage/browser/twilio_ihoa
2. Click "Permissions" tab
3. Click "Grant Access" or "Add Principal"
4. Enter service account email: `id-cx-stt-storage@play-hoa.iam.gserviceaccount.com`
5. Select role: `Storage Object Creator`
6. Click "Save"

### Option 2: Via IAM Page
1. Go to: https://console.cloud.google.com/iam-admin/iam?project=play-hoa
2. Find service account: `id-cx-stt-storage@play-hoa.iam.gserviceaccount.com`
3. Click "Edit" (pencil icon)
4. Click "Add Another Role"
5. Select: `Storage Object Creator`
6. Click "Save"

**Why I Need This:**
- To upload audio files to GCS for transcription
- Enables complete transcription of phone calls (including speech after gaps)
- Required for long-running recognition API

**Project:** play-hoa

Thanks!

---

