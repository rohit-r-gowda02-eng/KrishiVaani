
import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { PrismaClient } from '@prisma/client';
import { getContextualPrompt } from '../../../lib/orchestrator';
import { textToSpeech } from '../../../lib/sarvam';

let prisma: PrismaClient | null = null;

function getPrisma(): PrismaClient {
  if (!prisma) prisma = new PrismaClient();
  return prisma;
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY || '';

    if (!apiKey || apiKey.includes('your_')) {
      return NextResponse.json({
        error: 'GEMINI_API_KEY is missing in frontend/.env.local',
        success: false
      }, { status: 500 });
    }

    const body = await req.json();

    const {
      transcript,
      userId = 'default_user',
      farmerId = 'farmer-001',
      language = 'en-IN',
      history = []
    } = body;

    if (!transcript) {
      return NextResponse.json({
        error: 'Transcript is required',
        success: false
      }, { status: 400 });
    }

    const systemPrompt = await getContextualPrompt(
      farmerId,
      transcript,
      language,
      history
    );

    const genAI = new GoogleGenerativeAI(apiKey);

    const model = genAI.getGenerativeModel({
      model: 'gemini-3.6-flash',
      systemInstruction: systemPrompt,
      generationConfig: {
        maxOutputTokens: 300,
        temperature: 0.65
      }
    });

    // Convert conversation history to Gemini format.
    const chatHistory: any[] = [];

    for (const msg of history) {
      const role =
        msg.role === 'assistant' || msg.role === 'ASSISTANT'
          ? 'model'
          : 'user';

      if (chatHistory.length === 0 && role !== 'user') continue;

      if (chatHistory.length > 0 &&
          chatHistory[chatHistory.length - 1].role === role) {
        chatHistory[chatHistory.length - 1].parts[0].text +=
          '\n' + String(msg.content || '');
      } else {
        chatHistory.push({
          role,
          parts: [{ text: String(msg.content || '') }]
        });
      }
    }

    const chat = model.startChat({
      history: chatHistory
    });

    const result = await chat.sendMessage(transcript);

    let rawReply = result.response.text();

    let endCall = false;

    if (rawReply.includes('[END_CALL]')) {
      endCall = true;
      rawReply = rawReply.replace(/\[END_CALL\]/g, '').trim();
    }

    const reply = rawReply.trim();

    if (!reply) {
      throw new Error('Gemini returned an empty response');
    }

    const results = await Promise.allSettled([
      textToSpeech(reply, language).catch(error => {
        console.error('[TTS]', error);
        return null;
      }),

      getPrisma().conversation.create({
        data: {
          userId,
          userMessage: transcript,
          aiMessage: reply
        }
      }).catch(error => console.error('[DB]', error))
    ]);

    const audioBase64 =
      results[0].status === 'fulfilled'
        ? results[0].value
        : null;

    console.log('[API] Gemini response generated successfully');

    return NextResponse.json({
      reply,
      language,
      audio: audioBase64,
      endCall,
      success: true
    });

  } catch (error: any) {
    console.error('[API] Gemini Error:', error);

    return NextResponse.json({
      error: error?.message || 'Internal Server Error',
      success: false
    }, { status: 500 });
  }
}
