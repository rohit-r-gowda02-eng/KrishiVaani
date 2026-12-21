import axios from 'axios';

const SARVAM_API_KEY = process.env.SARVAM_API_KEY || '';
const SARVAM_API_URL = 'https://api.sarvam.ai';

// Max chars per TTS chunk (Sarvam limit)
const CHUNK_SIZE = 500;

// Language → speaker mapping (valid bulbul:v3 speakers)
const SPEAKER_MAP: Record<string, string> = {
  'hi-IN': 'priya',
  'kn-IN': 'kavitha',
  'en-IN': 'priya',
  'ta-IN': 'priya',
  'te-IN': 'priya',
  'ml-IN': 'priya',
  'mr-IN': 'priya',
  'bn-IN': 'priya',
  'gu-IN': 'priya',
  'pa-IN': 'priya',
  'od-IN': 'priya',
};

/**
 * Split text into chunks at sentence boundaries to stay within API limits.
 */
function splitIntoChunks(text: string, maxLen = CHUNK_SIZE): string[] {
  if (text.length <= maxLen) return [text];

  const chunks: string[] = [];
  // Split on sentence-ending punctuation
  const sentences = text.split(/(?<=[.!?।\u0964])\s+/);
  let current = '';

  for (const sentence of sentences) {
    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      // If a single sentence is still too long, hard-split it
      if (sentence.length > maxLen) {
        for (let i = 0; i < sentence.length; i += maxLen) {
          chunks.push(sentence.slice(i, i + maxLen));
        }
        current = '';
      } else {
        current = sentence;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Decode a base64 WAV string to a raw PCM Int16Array (strips the 44-byte header).
 */
function wavBase64ToPCM(b64: string): Int16Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // Skip 44-byte WAV header
  const pcm = new Int16Array(bytes.buffer, 44);
  return pcm;
}

/**
 * Encode raw PCM Int16Array samples into a WAV base64 string.
 */
function pcmToWavBase64(pcm: Int16Array, sampleRate = 16000, channels = 1): string {
  const numSamples = pcm.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);           // PCM
  view.setUint16(20, 1, true);            // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true); // byte rate
  view.setUint16(32, channels * 2, true); // block align
  view.setUint16(34, 16, true);           // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const pcmBytes = new Uint8Array(buffer, 44);
  pcmBytes.set(new Uint8Array(pcm.buffer));

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * Call Sarvam TTS API for a single text chunk.
 * Returns base64 WAV audio or null on failure.
 */
async function ttsChunk(
  text: string,
  language: string,
  speaker: string
): Promise<string | null> {
  try {
    const response = await axios.post(
      `${SARVAM_API_URL}/text-to-speech`,
      {
        text,
        language_code: language,
        speaker,
        pace: 1.0,
        speech_sample_rate: 16000,
        model: 'bulbul:v3',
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

    const data = response.data;

    if (data?.audios?.[0]) {
      return data.audios[0] as string;
    }

    console.error('[Sarvam] No audio returned:', data);
    return null;

  } catch (error: any) {
    console.error('[Sarvam] TTS error:', {
      status: error.response?.status,
      response: error.response?.data,
      message: error.message,
    });

    return null;
  }
}

/**
 * Convert text to speech using Sarvam AI TTS.
 * Splits long texts into chunks, converts each, then concatenates PCM data
 * into a single WAV base64 string ready for the browser's Audio API.
 *
 * @param text     The text to synthesize
 * @param language BCP-47 language code (e.g. 'hi-IN', 'kn-IN', 'en-IN')
 * @returns        Base64-encoded WAV audio string, or null on failure
 */
export async function textToSpeech(text: string, language: string): Promise<string | null> {
  if (!SARVAM_API_KEY) {
    console.error('[Sarvam] SARVAM_API_KEY is not set');
    return null;
  }

  if (!text || !text.trim()) {
    console.error('[Sarvam] Empty text provided');
    return null;
  }

  const speaker = SPEAKER_MAP[language] || 'priya';
  const chunks = splitIntoChunks(text.trim());

  console.log(`[Sarvam] TTS → ${chunks.length} chunk(s), lang=${language}, speaker=${speaker}`);

  // For a single chunk, return directly (avoid unnecessary PCM decode/encode)
  if (chunks.length === 1) {
    const result = await ttsChunk(chunks[0], language, speaker);
    if (result) console.log('[Sarvam] ✅ Single-chunk TTS success');
    return result;
  }

  // For multiple chunks: fetch in parallel, then concatenate PCM
  const results = await Promise.all(
    chunks.map((chunk, i) =>
      ttsChunk(chunk, language, speaker).then(r => {
        if (r) console.log(`[Sarvam] ✅ Chunk ${i + 1}/${chunks.length} OK`);
        else console.warn(`[Sarvam] ⚠️ Chunk ${i + 1}/${chunks.length} returned null`);
        return r;
      })
    )
  );

  // Filter out failed chunks
  const validResults = results.filter((r): r is string => r !== null);
  if (validResults.length === 0) {
    console.error('[Sarvam] All TTS chunks failed');
    return null;
  }

  // Decode each WAV → PCM and concatenate
  const pcmChunks = validResults.map(wavBase64ToPCM);
  const totalSamples = pcmChunks.reduce((acc, c) => acc + c.length, 0);
  const combined = new Int16Array(totalSamples);
  let offset = 0;
  for (const chunk of pcmChunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  const finalWav = pcmToWavBase64(combined, 16000, 1);
  console.log(`[Sarvam] ✅ Multi-chunk TTS stitched: ${validResults.length}/${chunks.length} chunks`);
  return finalWav;
}
