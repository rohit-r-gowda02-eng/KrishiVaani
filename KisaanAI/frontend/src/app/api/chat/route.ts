import { NextResponse } from 'next/server';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { getContextualPrompt } from '../../../lib/orchestrator';
import { textToSpeech } from '../../../lib/sarvam';

// Lazy init to avoid crashing at module load if DB not ready
let prisma: PrismaClient | null = null;
function getPrisma(): PrismaClient | null {
  try {
    if (!prisma) prisma = new PrismaClient();
    return prisma;
  } catch (e) {
    console.warn('[DB] PrismaClient unavailable:', e);
    return null;
  }
}

async function saveConversation(userId: string, userMessage: string, aiMessage: string) {
  try {
    const client = getPrisma();
    if (!client) return;
    await client.conversation.create({
      data: { userId, userMessage, aiMessage },
    });
  } catch (e) {
    console.error('[DB]', e);
  }
}

// Groq API — Free, ultra-fast, OpenAI-compatible, server-side only
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';
const FALLBACK_GROQ_MODEL = 'qwen/qwen3.8-27b';

let cachedGroqModel: string | null = null;

async function getGroqModel(groqApiKey: string): Promise<string> {
  if (cachedGroqModel) return cachedGroqModel;
  try {
    const res = await axios.get(GROQ_MODELS_URL, {
      headers: { Authorization: `Bearer ${groqApiKey}` },
      timeout: 5000,
    });
    const ids: string[] = (res.data?.data || []).map((m: any) => m.id as string);
    const bad = ['whisper', 'guard', 'vision', 'tts', 'canopylabs', 'distil', 'playai', 'preview', 'orpheus', 'safeguard'];
    const chatIds = ids.filter((id) => !bad.some((b) => id.toLowerCase().includes(b)));
    const preferred = ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'llama-3.3-70b', 'allam-2-7b'];
    const selected =
      preferred.find((p) => chatIds.includes(p)) ||
      chatIds.find((id) => preferred.some((p) => id.toLowerCase().includes(p))) ||
      chatIds[0] ||
      FALLBACK_GROQ_MODEL;
    cachedGroqModel = selected;
    return selected;
  } catch {
    return FALLBACK_GROQ_MODEL;
  }
}

export async function POST(req: Request) {
  try {
    const groqApiKey = process.env.GROQ_API_KEY || '';
    if (!groqApiKey || groqApiKey.includes('your_')) {
      return NextResponse.json(
        {
          error: 'GROQ_API_KEY is missing. Get a FREE key at https://console.groq.com → API Keys → Create API Key',
          success: false,
        },
        { status: 500 }
      );
    }

    const body = await req.json();
    const { transcript, userId = 'default_user', farmerId = 'farmer-001', language = 'en-IN', history = [] } = body;

    if (!transcript) {
      return NextResponse.json({ error: 'Transcript is required' }, { status: 400 });
    }

    const langName = language.includes('kn') ? 'Kannada' : language.includes('hi') ? 'Hindi' : 'English';
    const fallbackPrompt = `You are KisaanVaani — a warm, expert agricultural advisor for Indian farmers on a phone call.
SPEAK ONLY IN ${langName}. No markdown, no bullets, no emojis. Natural speech sentences only.
You help with: crops, weather, soil, market prices, government schemes, loans, diseases, pest management.
Be warm and friendly like a trusted friend. Keep responses to 3-5 natural sentences.
When farmer says goodbye → warm farewell + [END_CALL].`;

    // Get contextual system prompt from orchestrator with a 5s timeout guard
    const systemPrompt = await Promise.race([
      getContextualPrompt(farmerId, transcript, language, history),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]).catch(() => fallbackPrompt);

    // Build messages array — OpenAI format (Groq is 100% compatible)
    const formattedHistory = history.map((msg: any) => ({
      role: msg.role === 'assistant' || msg.role === 'ASSISTANT' ? 'assistant' : 'user',
      content: msg.content,
    }));

    const messages = [
      { role: 'system', content: systemPrompt },
      ...formattedHistory,
      { role: 'user', content: transcript },
    ];

    const model = await getGroqModel(groqApiKey);

    // Call Groq API via axios on the server
    const groqRes = await axios.post(
      GROQ_API_URL,
      {
        model,
        messages,
        max_tokens: 300,
        temperature: 0.65,
      },
      {
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000,
      }
    );

    let rawReply: string = groqRes.data?.choices?.[0]?.message?.content || '';

    if (!rawReply) {
      throw new Error('Empty response from Groq API');
    }

    let endCall = false;
    if (rawReply.includes('[END_CALL]')) {
      endCall = true;
      rawReply = rawReply.replace(/\[END_CALL\]/g, '').trim();
    }

    const reply = rawReply.trim();

    // Run TTS and DB save in parallel to save time
    const [audioBase64] = await Promise.allSettled([
      textToSpeech(reply, language).catch((e) => {
        console.error('[TTS]', e);
        return null;
      }),
      saveConversation(userId, transcript, reply),
    ]).then((results) => [results[0].status === 'fulfilled' ? results[0].value : null]);

    console.log(`[API] ✅ Reply: "${reply.substring(0, 60)}..." | Audio: ${audioBase64 ? 'YES' : 'NO'} | EndCall: ${endCall}`);

    return NextResponse.json({ reply, language, audio: audioBase64, endCall, success: true });
  } catch (error: any) {
    const status = error?.response?.status;
    const message = error?.response?.data?.error?.message || error?.message || 'Internal Server Error';

    console.error('[API] ❌ Error:', message);

    if (status === 401 || status === 403) {
      return NextResponse.json(
        { error: 'Invalid GROQ_API_KEY. Get a free key at https://console.groq.com', success: false },
        { status: 401 }
      );
    }

    return NextResponse.json({ error: message, success: false }, { status: 500 });
  }
}
