import { randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { config } from '../config/index.js';

function toGeminiContents(messages) {
  const contents = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];

    if (msg.role === 'user') {
      contents.push({
        role: 'user',
        parts: [{ text: msg.content }],
      });
      continue;
    }

    if (msg.role === 'assistant') {
      const parts = [];
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      for (const call of msg.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: call.name,
            args: call.arguments ?? {},
          },
        });
      }
      contents.push({ role: 'model', parts });
      continue;
    }

    if (msg.role === 'tool') {
      const parts = [];
      while (i < messages.length && messages[i].role === 'tool') {
        const toolMsg = messages[i];
        parts.push({
          functionResponse: {
            name: toolMsg.name,
            response: { result: toolMsg.content },
          },
        });
        i += 1;
      }
      i -= 1;
      contents.push({ role: 'user', parts });
    }
  }

  return contents;
}

export async function chat({ system, messages, tools = [] }) {
  if (!config.llmApiKey) {
    throw new Error('LLM_API_KEY is not configured');
  }

  const ai = new GoogleGenAI({ apiKey: config.llmApiKey });
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    config.llmTimeoutSeconds * 1000,
  );

  try {
    const functionDeclarations = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));

    const response = await ai.models.generateContent({
      model: config.llmModel || 'gemini-2.5-flash',
      contents: toGeminiContents(messages),
      config: {
        systemInstruction: system,
        temperature: 0,
        abortSignal: controller.signal,
        tools:
          functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
      },
    });

    const toolCalls = (response.functionCalls ?? []).map((call) => ({
      id: call.id || randomUUID(),
      name: call.name,
      arguments: call.args ?? {},
    }));

    return {
      text: response.text ?? '',
      toolCalls,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export const defaultLlmClient = { chat };
