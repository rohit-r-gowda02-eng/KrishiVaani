import { NextResponse } from 'next/server';
import { getContextualPrompt } from '../../../lib/orchestrator';

// Returns the system prompt — no external AI calls, just prompt building
// Has a 5s timeout so weather API slowness doesn't block the response
export async function POST(req: Request) {
  try {
    const { farmerId = 'farmer-001', transcript = '', language = 'en-IN', history = [] } = await req.json();

    const langName = language.includes('kn') ? 'Kannada' : language.includes('hi') ? 'Hindi' : 'English';

    // Fallback prompt if orchestrator times out
    const fallbackPrompt = `You are KisaanVaani — a warm, expert agricultural advisor for Indian farmers on a phone call.
SPEAK ONLY IN ${langName}. No markdown, no bullets, no emojis. Natural speech sentences only.
You help with: crops, weather, soil, market prices, government schemes, loans, diseases, pest management.
Be warm and friendly like a trusted friend. Keep responses to 3-5 natural sentences.
When farmer says goodbye → warm farewell + [END_CALL].`;

    // Race orchestrator against 5s timeout
    const systemPrompt = await Promise.race([
      getContextualPrompt(farmerId, transcript, language, history),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))
    ]).catch(() => fallbackPrompt);

    return NextResponse.json({ systemPrompt });
  } catch (error: any) {
    return NextResponse.json({ systemPrompt: 'You are KisaanVaani, an agricultural advisor. Help farmers in their language.' });
  }
}

