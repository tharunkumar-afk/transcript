// Import required libraries
const { GoogleAuth } = require('google-auth-library');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Set up Google Cloud credentials
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');
const credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));

// Configuration
const AUDIO_URL = "https://aps1.media.plivo.com/v1/Account/MANJC3MZHHN2ZMZWNKM2/Recording/43eb547b-7dfe-4ac6-b66c-7d9a91d3d3ae.mp3";
const AUDIO_FILE_NAME = "plivo-audio.mp3";
const CONVERTED_FILE_NAME = "plivo-audio.wav";
const PROJECT_ID = credentials.project_id;

// GCS Configuration (optional - only if you have GCS access)
const GCS_BUCKET_NAME = "twilio_ihoa"; // Update this with your bucket name
const GCS_FOLDER = "audio-files"; // Folder in GCS bucket

// Speech-to-Text API endpoint
const SPEECH_API_BASE = `https://speech.googleapis.com/v1`;
const STORAGE_API_BASE = `https://storage.googleapis.com`;

async function getAccessToken() {
  console.log('Authenticating with service account...');
  try {
    const auth = new GoogleAuth({
      credentials: credentials,
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
      // Add timeout to prevent hanging
      timeout: 30000 // 30 seconds
    });
    
    const client = await auth.getClient();
    
    // Add timeout for token retrieval
    const tokenPromise = client.getAccessToken();
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Authentication timeout after 30 seconds')), 30000)
    );
    
    const accessToken = await Promise.race([tokenPromise, timeoutPromise]);
    
    console.log('Authentication successful!');
    return accessToken.token;
  } catch (error) {
    console.error('Authentication failed:', error.message);
    throw new Error(`Failed to authenticate: ${error.message}`);
  }
}

async function downloadAudio(url, localPath) {
  console.log(`Downloading audio from ${url}...`);
  const response = await axios({
    url: url,
    method: 'GET',
    responseType: 'stream',
    timeout: 30000 // 30 second timeout
  });
  
  const writer = fs.createWriteStream(localPath);
  response.data.pipe(writer);
  
  return new Promise((resolve, reject) => {
    writer.on('finish', () => {
      console.log('✅ Download complete');
      resolve();
    });
    writer.on('error', reject);
    
    // Overall timeout
    setTimeout(() => {
      reject(new Error('Download timeout after 30 seconds'));
    }, 30000);
  });
}

function checkFFmpeg() {
  try {
    execSync('which ffmpeg', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function convertToWAV(inputPath, outputPath) {
  console.log('Converting MP3 to WAV format (required for base64)...');
  try {
    // Remove existing WAV file if it exists
    if (fs.existsSync(outputPath)) {
      fs.unlinkSync(outputPath);
    }
    
    // Convert MP3 to WAV with 16kHz sample rate, mono channel
    // Important: Use -af "highpass=f=200,lowpass=f=3000" to filter phone call frequencies
    // This helps preserve speech quality and ensures gaps don't affect transcription
    // -y flag overwrites existing file
    // -ac 1 = mono, -ar 16000 = 16kHz sample rate (optimal for phone calls)
    execSync(`ffmpeg -i "${inputPath}" -ar 16000 -ac 1 -af "highpass=f=200,lowpass=f=3000" -f wav "${outputPath}" -y`, {
      stdio: 'inherit'
    });
    
    // Verify the output file was created and has content
    if (fs.existsSync(outputPath)) {
      const stats = fs.statSync(outputPath);
      console.log(`✅ Conversion successful! Output file size: ${(stats.size / 1024).toFixed(2)} KB`);
    } else {
      throw new Error('Output file was not created');
    }
    
    return true;
  } catch (error) {
    console.error('❌ Conversion failed:', error.message);
    return false;
  }
}

async function transcribeWithBase64(accessToken, audioFilePath) {
  console.log('Reading audio file and encoding to base64...');
  
  const audioBytes = fs.readFileSync(audioFilePath);
  const audioBase64 = audioBytes.toString('base64');
  
  const fileSizeInMB = audioBytes.length / (1024 * 1024);
  console.log(`Audio file size: ${fileSizeInMB.toFixed(2)} MB`);
  
  if (fileSizeInMB > 10) {
    throw new Error(`File too large (${fileSizeInMB.toFixed(2)} MB). Maximum is 10 MB for base64 encoding.`);
  }
  
  // Determine file format from extension
  const ext = path.extname(audioFilePath).toLowerCase();
  let encoding, sampleRate;
  
  if (ext === '.wav') {
    encoding = 'LINEAR16';
    sampleRate = 16000;
  } else if (ext === '.flac') {
    encoding = 'FLAC';
    sampleRate = 16000;
  } else {
    throw new Error(`Unsupported format: ${ext}. Please convert to WAV or FLAC first.`);
  }
  
  // For v1 API:
  // - Synchronous recognition (base64) doesn't support "long" model
  // - Long-running recognition (GCS) supports "long" model
  // Since we're using base64, we'll use synchronous recognition without "long" model
  // IMPORTANT: Synchronous recognition may not process the entire audio file if there are long gaps
  // For phone call audio with gaps, long-running recognition with GCS is recommended
  const useLongRunning = fileSizeInMB > 1;
  
  // Configuration optimized for phone call audio with gaps
  // Note: 'phone_call' model is not supported for en-IN, so we use default model
  // For phone calls with gaps, we need to ensure all segments are captured
  const requestBody = {
    config: {
      encoding: encoding,
      sampleRateHertz: sampleRate,
      languageCode: 'en-IN',
      // Removed model: 'phone_call' - not supported for en-IN
      // Default model will be used which works well for general speech
      enableWordTimeOffsets: true,
      enableWordConfidence: true,
      // Enable automatic punctuation for better segmentation
      enableAutomaticPunctuation: true,
      // Use alternative results to capture more speech segments
      maxAlternatives: 1, // Keep at 1, but ensure we process all result segments
      // Speech adaptation hints for better phone call recognition
      // These settings help the API better handle phone call audio characteristics
      speechContexts: [{
        phrases: ['hello', 'hi', 'thank you', 'please', 'yes', 'no', 'okay', 'ok'],
        boost: 10.0 // Boost common phone call phrases
      }],
      // Try speaker diarization - it may help segment speech after gaps
      diarizationConfig: {
        enableSpeakerDiarization: true,
        minSpeakerCount: 1,
        maxSpeakerCount: 2, // Adjust based on expected number of speakers
      },
      // useEnhanced: true, // Removed - en-IN doesn't support enhanced model
    },
    audio: {
      content: audioBase64
    }
  };
  
  // Use v1 API endpoints (not v2 with recognizers)
  // v1 uses: /v1/speech:recognize or /v1/speech:longRunningRecognize
  // Note: Speaker diarization may require long-running recognition
  // We'll try synchronous first, and if it fails, we'll note that GCS is needed
  const apiUrl = `${SPEECH_API_BASE}/speech:recognize`; // Always use synchronous for base64
  
  console.log(`Using synchronous recognition with base64 encoding...`);
  
  try {
    const response = await axios({
      method: 'POST',
      url: apiUrl,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      data: requestBody,
      timeout: 60000
    });
    
    // For base64, we always use synchronous recognition
    console.log('✅ Synchronous recognition completed!');
    return response.data;
  } catch (error) {
    // If speaker diarization fails with synchronous, try without it
    if (error.response?.data?.error?.message?.includes('diarization') || 
        error.response?.data?.error?.message?.includes('speaker')) {
      console.log('⚠️  Speaker diarization not supported with synchronous recognition.');
      console.log('   Trying without speaker diarization...');
      
      // Retry without speaker diarization
      const requestBodyNoDiarization = {
        ...requestBody,
        config: {
          ...requestBody.config,
          diarizationConfig: undefined
        }
      };
      
      const response = await axios({
        method: 'POST',
        url: apiUrl,
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        data: requestBodyNoDiarization,
        timeout: 60000
      });
      
      console.log('✅ Synchronous recognition completed (without speaker diarization)!');
      console.log('   Note: Speaker diarization requires long-running recognition with GCS.');
      return response.data;
    }
    
    // If it's a different error, handle it
    if (error.response) {
      console.error('API Error:', error.response.data);
      throw new Error(`Transcription failed: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

// Upload file to Google Cloud Storage
async function uploadToGCS(accessToken, localFilePath, gcsFileName) {
  console.log(`Uploading ${localFilePath} to GCS...`);
  
  const fileContent = fs.readFileSync(localFilePath);
  const fileName = path.basename(gcsFileName);
  const gcsPath = `${GCS_FOLDER}/${fileName}`;
  const uploadUrl = `${STORAGE_API_BASE}/upload/storage/v1/b/${GCS_BUCKET_NAME}/o?uploadType=media&name=${encodeURIComponent(gcsPath)}`;
  
  try {
    const response = await axios({
      method: 'POST',
      url: uploadUrl,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream'
      },
      data: fileContent,
      timeout: 60000
    });
    
    const gcsUri = `gs://${GCS_BUCKET_NAME}/${gcsPath}`;
    console.log(`✅ Upload successful! GCS URI: ${gcsUri}`);
    return gcsUri;
  } catch (error) {
    if (error.response?.status === 403) {
      throw new Error('GCS upload failed: Permission denied. Please grant Storage Object Creator role to the service account.');
    }
    throw new Error(`GCS upload failed: ${error.message}`);
  }
}

// Transcribe using GCS URI with v2 API batchRecognize (better for phone calls with gaps)
async function transcribeWithGCS(accessToken, gcsUri) {
  console.log('Starting v2 batchRecognize with GCS URI...');
  console.log(`Using GCS URI: ${gcsUri}`);
  
  const requestBody = {
    config: {
      autoDecodingConfig: {},
      model: "long",
      languageCodes: ["en-IN"],
      features: {
        enableWordTimeOffsets: true,
        enableWordConfidence: true,
        multiChannelMode: "SEPARATE_RECOGNITION_PER_CHANNEL"
      }
    },
    files: [
      { uri: gcsUri }
    ],
    recognitionOutputConfig: {
      gcsOutputConfig: {
        uri: `gs://${GCS_BUCKET_NAME}/transcripts`
      }
    }
  };
  
  // v2 API endpoint
  const apiUrl = `https://speech.googleapis.com/v2/projects/${PROJECT_ID}/locations/global/recognizers/_:batchRecognize`;
  
  try {
    const response = await axios({
      method: 'POST',
      url: apiUrl,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      data: requestBody,
      timeout: 30000
    });
    
    console.log('✅ Batch recognition operation started!');
    console.log('Response:', JSON.stringify(response.data, null, 2));
    
    // v2 API returns operation, need to poll for results
    if (response.data.name) {
      return await pollOperation(accessToken, response.data.name);
    }
    
    return response.data;
  } catch (error) {
    if (error.response) {
      console.error('API Error:', error.response.data);
      throw new Error(`Transcription failed: ${JSON.stringify(error.response.data)}`);
    }
    throw error;
  }
}

async function pollOperation(accessToken, operationName) {
  console.log('Operation started:', operationName);
  console.log('Waiting for transcription to complete (this may take a while)...');
  
  const operationUrl = `https://speech.googleapis.com/v1/${operationName}`;
  let operation = { done: false };
  
  while (!operation.done) {
    await new Promise(resolve => setTimeout(resolve, 5000)); // Wait 5 seconds
    
    try {
      const pollResponse = await axios({
        method: 'GET',
        url: operationUrl,
        headers: {
          'Authorization': `Bearer ${accessToken}`
        },
        timeout: 30000
      });
      
      operation = pollResponse.data;
      
      if (operation.progress) {
        console.log(`Progress: ${JSON.stringify(operation.progress)}`);
      }
    } catch (pollError) {
      console.error('Error polling operation:', pollError.message);
      throw pollError;
    }
  }
  
  console.log('\n=== Transcription completed! ===');
  return operation.response;
}

function displayResults(response) {
  if (response.results && response.results.length > 0) {
    console.log('\n--- Transcription Results with Speaker Diarization ---');
    console.log(`Total segments found: ${response.results.length}`);
    
    // Helper function to parse time strings like "5.380s"
    function parseTime(timeStr) {
      if (!timeStr) return null;
      const seconds = parseFloat(timeStr.replace('s', ''));
      return seconds;
    }
    
    // Collect ALL transcripts from ALL segments (to capture speech after gaps)
    // IMPORTANT: Process ALL segments to ensure speech after gaps is captured
    let allTranscripts = [];
    let allWords = []; // Collect all words from all segments
    
    response.results.forEach((result, segmentIndex) => {
      if (result.alternatives && result.alternatives.length > 0) {
        const alternative = result.alternatives[0];
        if (alternative.transcript) {
          const transcript = alternative.transcript.trim();
          const endTime = result.resultEndTime ? parseTime(result.resultEndTime) : null;
          
          allTranscripts.push({
            segment: segmentIndex + 1,
            transcript: transcript,
            confidence: alternative.confidence,
            endTime: endTime,
            words: alternative.words || []
          });
          
          // Collect all words from this segment
          if (alternative.words && alternative.words.length > 0) {
            alternative.words.forEach(word => {
              allWords.push({
                ...word,
                segmentIndex: segmentIndex + 1
              });
            });
          }
        }
      }
    });
    
    // Log all segments found (for debugging gaps)
    console.log('\n=== ALL SEGMENTS FOUND (including after gaps) ===\n');
    allTranscripts.forEach((seg, idx) => {
      const prevEnd = idx > 0 ? allTranscripts[idx - 1].endTime : 0;
      const gap = seg.endTime && prevEnd ? (seg.endTime - prevEnd).toFixed(2) : 'N/A';
      console.log(`Segment ${seg.segment} [End: ${seg.endTime !== null ? seg.endTime.toFixed(2) + 's' : 'N/A'}] ${idx > 0 && gap !== 'N/A' && parseFloat(gap) > 0.5 ? `[Gap: ${gap}s]` : ''}`);
      console.log(`  "${seg.transcript}" (Confidence: ${(seg.confidence * 100).toFixed(2)}%)`);
      console.log('');
    });
    
    // Find ALL words with speaker tags from ALL segments
    // This ensures we capture speech after gaps
    let wordsWithSpeakers = [];
    response.results.forEach((result, segmentIndex) => {
      if (result.alternatives && result.alternatives.length > 0) {
        const alternative = result.alternatives[0];
        if (alternative.words && alternative.words.length > 0) {
          // Check if any word has speakerTag
          const hasSpeakerTags = alternative.words.some(w => w.speakerTag !== undefined);
          if (hasSpeakerTags) {
            // Add words from this segment
            alternative.words.forEach(word => {
              wordsWithSpeakers.push({
                ...word,
                segmentIndex: segmentIndex + 1
              });
            });
          } else if (wordsWithSpeakers.length === 0) {
            // If no speaker tags found yet, collect words anyway (they'll be processed later)
            alternative.words.forEach(word => {
              wordsWithSpeakers.push({
                ...word,
                segmentIndex: segmentIndex + 1
              });
            });
          }
        }
      }
    });
    
    // If we didn't find speaker tags, use all words from all segments
    if (wordsWithSpeakers.length === 0) {
      wordsWithSpeakers = allWords;
    }
    
    // If we found words with speaker tags, group by speaker
    // IMPORTANT: Group words by speaker AND by time gaps to capture speech after gaps
    if (wordsWithSpeakers.length > 0 && wordsWithSpeakers.some(w => w.speakerTag !== undefined)) {
      // Group words by speaker and time gaps
      const speakerSegments = [];
      let currentSpeaker = null;
      let currentSegment = { speaker: null, words: [], startTime: null, endTime: null };
      const GAP_THRESHOLD = 1.0; // 1 second gap = new segment
      
      wordsWithSpeakers.forEach((word, wordIndex) => {
        const speakerTag = word.speakerTag !== undefined ? word.speakerTag : 0;
        const wordStartTime = word.startTime ? parseTime(word.startTime) : null;
        const prevWordEndTime = wordIndex > 0 && wordsWithSpeakers[wordIndex - 1].endTime 
          ? parseTime(wordsWithSpeakers[wordIndex - 1].endTime) : null;
        
        // Check for time gap (speech after silence)
        const hasGap = prevWordEndTime !== null && wordStartTime !== null && 
                      (wordStartTime - prevWordEndTime) > GAP_THRESHOLD;
        
        // If speaker changes OR there's a significant gap, save current segment and start new one
        if (currentSpeaker !== null && (currentSpeaker !== speakerTag || hasGap)) {
          if (currentSegment.words.length > 0) {
            speakerSegments.push({
              ...currentSegment,
              speaker: currentSpeaker,
              transcript: currentSegment.words.map(w => w.word).join(' ')
            });
          }
          currentSegment = { speaker: speakerTag, words: [], startTime: null, endTime: null };
        }
        
        // Initialize speaker if first word
        if (currentSpeaker === null) {
          currentSpeaker = speakerTag;
          currentSegment.speaker = speakerTag;
        }
        
        currentSegment.words.push(word);
        
        // Set start/end times
        if (!currentSegment.startTime && word.startTime) {
          currentSegment.startTime = word.startTime;
        }
        if (word.endTime) {
          currentSegment.endTime = word.endTime;
        }
      });
      
      // Add the last segment
      if (currentSegment.words.length > 0 && currentSpeaker !== null) {
        speakerSegments.push({
          ...currentSegment,
          speaker: currentSpeaker,
          transcript: currentSegment.words.map(w => w.word).join(' ')
        });
      }
      
      // Display by speaker
      if (speakerSegments.length > 0) {
        console.log('\n=== SPEAKER-WISE TRANSCRIPT ===\n');
        speakerSegments.forEach((segment) => {
          const startTime = segment.startTime 
            ? (typeof segment.startTime === 'string' 
                ? segment.startTime.replace('s', '')
                : `${segment.startTime.seconds || 0}.${String(segment.startTime.nanos || 0).padStart(9, '0')}`)
            : '0.0';
          const endTime = segment.endTime
            ? (typeof segment.endTime === 'string'
                ? segment.endTime.replace('s', '')
                : `${segment.endTime.seconds || 0}.${String(segment.endTime.nanos || 0).padStart(9, '0')}`)
            : '0.0';
          
          console.log(`Speaker ${segment.speaker} [${startTime}s - ${endTime}s]:`);
          console.log(`  ${segment.transcript}\n`);
        });
        
        // Also show simple format
        console.log('=== SIMPLE FORMAT ===\n');
        speakerSegments.forEach((segment) => {
          console.log(`Speaker ${segment.speaker}: ${segment.transcript}`);
        });
      } else {
        console.log('\n(All words belong to the same speaker)\n');
        const allText = wordsWithSpeakers.map(w => w.word).join(' ');
        console.log(`Speaker ${wordsWithSpeakers[0]?.speakerTag || 0}: ${allText}`);
      }
    } else {
      // Fallback to original display if no speaker tags
      // Show ALL segments to capture speech after gaps
      console.log('\n=== ALL SEGMENTS (including speech after gaps) ===\n');
      let fullTranscript = '';
      
      // Helper function to parse time
      function parseTime(timeStr) {
        if (!timeStr) return null;
        return parseFloat(timeStr.replace('s', ''));
      }
      
      response.results.forEach((result, index) => {
        if (result.alternatives && result.alternatives.length > 0) {
          const alternative = result.alternatives[0];
          if (alternative.transcript) {
            const segmentText = alternative.transcript.trim();
            fullTranscript += segmentText + ' ';
            
            const endTime = result.resultEndTime ? parseTime(result.resultEndTime) : null;
            const confidence = alternative.confidence ? (alternative.confidence * 100).toFixed(2) : 'N/A';
            
            console.log(`Segment ${index + 1} [End: ${endTime !== null ? endTime.toFixed(2) + 's' : 'N/A'}] (Confidence: ${confidence}%):`);
            console.log(`  "${segmentText}"`);
            
            // Show time gap if there's a significant gap before this segment
            if (index > 0 && endTime !== null) {
              const prevResult = response.results[index - 1];
              if (prevResult && prevResult.resultEndTime) {
                const prevEnd = parseTime(prevResult.resultEndTime);
                if (prevEnd !== null) {
                  const gap = endTime - prevEnd;
                  if (gap > 0.5) {
                    console.log(`  [Gap: ~${gap.toFixed(1)}s of silence before this segment]`);
                  }
                }
              }
            }
            console.log('');
          }
        }
      });
      
      console.log('\n=== FULL TRANSCRIPT (All Segments Combined) ===');
      console.log(fullTranscript.trim());
      
      // Check if we might be missing audio
      const lastEndTime = allTranscripts.length > 0 && allTranscripts[allTranscripts.length - 1].endTime 
        ? allTranscripts[allTranscripts.length - 1].endTime : null;
      
      console.log('\n=== IMPORTANT NOTE ===');
      if (lastEndTime && lastEndTime < 10) {
        console.log(`⚠️  WARNING: Last segment ends at ${lastEndTime.toFixed(2)}s.`);
        console.log('   If your audio is longer, speech after gaps might not be captured.');
        console.log('   Synchronous recognition with base64 has limitations for phone call audio with gaps.');
        console.log('   For complete transcription of phone calls with gaps, use long-running recognition with GCS.');
      }
      console.log('Silence/gaps are not transcribed (this is normal - there is no speech to transcribe).');
      console.log('All speech segments returned by the API have been captured above.');
    }
    
    console.log('\n======================\n');
  } else {
    console.log('No transcription results found.');
  }
  
  console.log('\nFull response:', JSON.stringify(response, null, 2));
}

async function transcribeSpeech() {
  let localAudioPath, convertedAudioPath;
  try {
    // Step 1: Get access token
    const accessToken = await getAccessToken();
    
    // Step 2: Download audio file
    localAudioPath = path.join(__dirname, AUDIO_FILE_NAME);
    await downloadAudio(AUDIO_URL, localAudioPath);
    console.log('Audio downloaded successfully\n');
    
    // Step 3: Check if we need to convert MP3 to WAV
    convertedAudioPath = localAudioPath;
    const ext = path.extname(localAudioPath).toLowerCase();
    
    if (ext === '.mp3') {
      console.log('⚠️  MP3 format detected. Need to convert to WAV for base64 encoding.\n');
      
      if (!checkFFmpeg()) {
        console.log('❌ ffmpeg is not installed.');
        console.log('\n📋 To install ffmpeg, run:');
        console.log('   sudo apt-get install ffmpeg');
        console.log('\n📋 Or ask someone to convert the file for you:');
        console.log(`   ffmpeg -i ${localAudioPath} -ar 16000 -ac 1 -f wav ${CONVERTED_FILE_NAME}`);
        throw new Error('ffmpeg is required to convert MP3 to WAV. Please install it or convert the file manually.');
      }
      
      convertedAudioPath = path.join(__dirname, CONVERTED_FILE_NAME);
      if (!convertToWAV(localAudioPath, convertedAudioPath)) {
        throw new Error('Failed to convert MP3 to WAV');
      }
    }
    
    // Step 4: Try GCS upload and v2 API first (if GCS access available), otherwise use base64
    let response;
    let useGCS = false;
    
    try {
      // Try to upload to GCS and use v2 API
      console.log('Attempting to upload to GCS and use v2 batchRecognize API...\n');
      const gcsUri = await uploadToGCS(accessToken, localAudioPath, AUDIO_FILE_NAME);
      response = await transcribeWithGCS(accessToken, gcsUri);
      useGCS = true;
      console.log('✅ Using v2 API with GCS (complete transcription including gaps)\n');
    } catch (gcsError) {
      // If GCS fails, fallback to base64
      console.log('⚠️  GCS upload failed, falling back to base64 encoding...');
      console.log(`   Error: ${gcsError.message}\n`);
      console.log('   Using synchronous recognition with base64 (may miss speech after gaps)\n');
      response = await transcribeWithBase64(accessToken, convertedAudioPath);
    }
    
    // Step 5: Display results
    displayResults(response);
    
    // Clean up local files
    if (fs.existsSync(localAudioPath)) {
      fs.unlinkSync(localAudioPath);
      console.log('Original MP3 file cleaned up');
    }
    if (convertedAudioPath !== localAudioPath && fs.existsSync(convertedAudioPath)) {
      fs.unlinkSync(convertedAudioPath);
      console.log('Converted WAV file cleaned up');
    }
    
    return response;
  } catch (error) {
    console.error('\n❌ Error during transcription:', error.message);
    if (error.response?.data) {
      console.error('API Error Details:', JSON.stringify(error.response.data, null, 2));
    }
    if (localAudioPath && fs.existsSync(localAudioPath)) {
      console.log(`\nLocal audio file preserved at: ${localAudioPath}`);
    }
    if (convertedAudioPath && convertedAudioPath !== localAudioPath && fs.existsSync(convertedAudioPath)) {
      console.log(`Converted audio file preserved at: ${convertedAudioPath}`);
    }
    throw error;
  }
}

// Run the transcription
transcribeSpeech()
  .then(() => {
    console.log('\n✅ Transcription process completed successfully');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Transcription failed:', error.message);
    process.exit(1);
  });

