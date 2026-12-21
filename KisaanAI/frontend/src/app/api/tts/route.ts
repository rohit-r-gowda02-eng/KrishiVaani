import { NextResponse } from 'next/server';
import { textToSpeech } from '../../../lib/sarvam';
import { PrismaClient } from '@prisma/client';

let prisma: PrismaClient | null = null;
function getPrisma(): PrismaClient {
  if (!prisma) prisma = new PrismaClient();
  return prisma;
}

// TTS-only endpoint — browser sends AI reply text, server converts to audio via Sarvam
export async function POST(req: Request) {
  try {
    const { reply, language = 'en-IN', userId = 'default_user', transcript = '' } = await req.json();
    if (!reply) return NextResponse.json({ audio: null, success: false });

    const [audioBase64] = await Promise.allSettled([
      textToSpeech(reply, language).catch(e => { console.error('[TTS]', e); return null; }),
      getPrisma().conversation.create({
        data: { userId, userMessage: transcript, aiMessage: reply }
      }).catch(e => console.error('[DB]', e))
    ]).then(results => [
      results[0].status === 'fulfilled' ? results[0].value : null
    ]);

    console.log(`[TTS] Audio: ${audioBase64 ? 'YES' : 'NO'}`);
    return NextResponse.json({ audio: audioBase64, success: true });

  } catch (error: any) {
    console.error('[TTS] Error:', error.message);
    return NextResponse.json({ audio: null, success: false }, { status: 500 });
  }
}

