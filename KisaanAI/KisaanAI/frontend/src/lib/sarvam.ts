
import axios from 'axios';

const SARVAM_API_URL = 'https://api.sarvam.ai';
const SARVAM_API_KEY = process.env.SARVAM_API_KEY || '';

const MAX_CHARS = 2400;

const LANGUAGE_SPEAKER_MAP: Record<string, string> = {
  'en-IN': 'aditya',
  'hi-IN': 'shreya',
  'kn-IN': 'shruti',
  'ta-IN': 'shruti',
  'te-IN': 'shreya',
  'ml-IN': 'shreya',
  'bn-IN': 'shreya',
  'mr-IN': 'shreya',
  'gu-IN': 'shreya',
  'pa-IN': 'shreya',
  'od-IN': 'shreya',
};

// Speech-to-text is not implemented yet.
export async function speechToText(
  audioData: Blob | string
): Promise<string> {
  console.warn('[Sarvam] Speech-to-text is not implemented yet.');
  return 'Dummy transcribed text';
}

// Split long text into chunks under the API limit.
function splitIntoChunks(text: string): string[] {
  const cleaned = text.trim();

  if (!cleaned) return [];

  const sentences = cleaned.match(/[^.!?।\n]+[.!?।\n]*/g) || [cleaned];

  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    const trimmed = sentence.trim();

    if (!trimmed) continue;

    if (trimmed.length > MAX_CHARS) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }

      let remaining = trimmed;

      while (remaining.length > MAX_CHARS) {
        let splitAt = remaining.lastIndexOf(' ', MAX_CHARS);

        if (splitAt <= 0) {
          splitAt = MAX_CHARS;
        }

        chunks.push(remaining.substring(0, splitAt).trim());
        remaining = remaining.substring(splitAt).trim();
      }

      current = remaining;
      continue;
    }

    if ((current + ' ' + trimmed).trim().length > MAX_CHARS) {
      if (current) chunks.push(current.trim());
      current = trimmed;
    } else {
      current = (current + ' ' + trimmed).trim();
    }
  }

  if (current) chunks.push(current.trim());

  return chunks.filter(Boolean);
}

// Convert one text chunk into base64 WAV audio.
async function ttsChunk(
  text: string,
  language: string,
  speaker: string
): Promise<string | null> {
  try {
    if (!SARVAM_API_KEY) {
      throw new Error('SARVAM_API_KEY is missing from frontend/.env.local');
    }

    const response = await axios.post(
      `${SARVAM_API_URL}/text-to-speech`,
      {
        text,
        language_code: language,
        speaker,
        model: 'bulbul:v3',
        pace: 1.0,
        speech_sample_rate: 22050,
        output_audio_codec: 'wav',
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'api-subscription-key': SARVAM_API_KEY,
        },
        timeout: 30000,
        responseType: 'json',
      }
    );

    const audio = response.data?.audios?.[0];

    if (typeof audio === 'string' && audio.length > 0) {
      console.log('[Sarvam] Audio generated successfully.');
      return audio;
    }

    console.error('[Sarvam] No audio found in successful response:', response.data);
    return null;

  } catch (error: any) {
    console.error('[Sarvam] TTS request failed:', {
      status: error.response?.status,
      response: error.response?.data,
      message: error.message,
      language,
      speaker,
    });

    return null;
  }
}

// Combine multiple base64 WAV audio files.
function concatenateWav(base64Chunks: string[]): string {
  if (base64Chunks.length === 1) {
    return base64Chunks[0];
  }

  const WAV_HEADER_SIZE = 44;

  const buffers = base64Chunks.map((chunk) =>
    Buffer.from(chunk, 'base64')
  );

  for (const buffer of buffers) {
    if (
      buffer.length < WAV_HEADER_SIZE ||
      buffer.toString('ascii', 0, 4) !== 'RIFF' ||
      buffer.toString('ascii', 8, 12) !== 'WAVE'
    ) {
      throw new Error('Invalid WAV audio received from Sarvam.');
    }
  }

  const pcmParts = buffers.map((buffer) =>
    buffer.subarray(WAV_HEADER_SIZE)
  );

  const totalPcmLength = pcmParts.reduce(
    (total, part) => total + part.length,
    0
  );

  const header = Buffer.from(
    buffers[0].subarray(0, WAV_HEADER_SIZE)
  );

  const totalFileSize = WAV_HEADER_SIZE + totalPcmLength;

  header.writeUInt32LE(totalFileSize - 8, 4);
  header.writeUInt32LE(totalPcmLength, 40);

  return Buffer.concat([header, ...pcmParts]).toString('base64');
}

// Public TTS function used by KisaanAI.
export async function textToSpeech(
  text: string,
  language: string = 'en-IN'
): Promise<string | null> {

  if (!SARVAM_API_KEY) {
    console.error('[Sarvam] API key missing. Check frontend/.env.local');
    return null;
  }

  if (!text || !text.trim()) {
    console.warn('[Sarvam] Empty text received.');
    return null;
  }

  const speaker = LANGUAGE_SPEAKER_MAP[language] || 'aditya';
  const chunks = splitIntoChunks(text);

  if (chunks.length === 0) {
    return null;
  }

  console.log(
    `[Sarvam] TTS Request: ${chunks.length} chunk(s), Language: ${language}, Speaker: ${speaker}`
  );

  const audioChunks: string[] = [];

  for (let i = 0; i < chunks.length; i++) {
    console.log(
      `[Sarvam] Processing chunk ${i + 1}/${chunks.length}`
    );

    const audio = await ttsChunk(
      chunks[i],
      language,
      speaker
    );

    if (audio) {
      audioChunks.push(audio);
    } else {
      console.error(`[Sarvam] Chunk ${i + 1} failed.`);
    }
  }

  if (audioChunks.length === 0) {
    console.error('[Sarvam] No audio generated.');
    return null;
  }

  try {
    const finalAudio = concatenateWav(audioChunks);

    console.log(
      `[Sarvam] TTS completed: ${audioChunks.length}/${chunks.length} chunks`
    );

    return finalAudio;

  } catch (error: any) {
    console.error('[Sarvam] Audio combination failed:', error.message);
    return null;
  }
}
