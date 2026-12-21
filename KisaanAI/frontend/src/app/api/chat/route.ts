import { NextResponse } from 'next/server';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { getContextualPrompt } from '../../../lib/orchestrator';
import { textToSpeech } from '../../../lib/sarvam';

// Lazy init to avoid crashing at module load if DB not ready
let prisma: PrismaClient | null = null;
function getPrisma(): PrismaClient {
  if (!prisma) prisma = new PrismaClient();
  return prisma;
}

// Groq API — Free, ultra-fast, OpenAI-compatible, NOT Google infrastructure
// Free tier: 14,400 requests/day
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'qwen/qwen3.8-27b'; // Active, ultra-fast Groq model with excellent multilingual support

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

    // Get contextual system prompt from orchestrator
    const systemPrompt = await getContextualPrompt(farmerId, transcript, language, history);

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

    // Call Groq API via axios
    const groqRes = await axios.post(
      GROQ_API_URL,
      {
        model: GROQ_MODEL,
        messages,
        max_tokens: 300,
        temperature: 0.65,
      },
      {
        headers: {
          'Authorization': `Bearer ${groqApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: 15000, // Groq is very fast — 15s is generous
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
      textToSpeech(reply, language).catch(e => { console.error('[TTS]', e); return null; }),
      getPrisma().conversation.create({
        data: { userId, userMessage: transcript, aiMessage: reply }
      }).catch(e => console.error('[DB]', e))
    ]).then(results => [
      results[0].status === 'fulfilled' ? results[0].value : null
    ]);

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
