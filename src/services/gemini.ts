import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";

export interface SubtitleResult {
  originalSrt: string;
  burmeseSrt: string;
}

/**
 * Handles the extraction and translation using the modern @google/genai SDK.
 */
// --- HELPERS ---

function srtTimeToMs(t: string): number {
  try {
    const parts = t.replace('.', ',').split(':');
    const h = parseInt(parts[0]);
    const m = parseInt(parts[1]);
    const [s, ms] = parts[2].split(',');
    return (h * 3600 + m * 60 + parseInt(s)) * 1000 + parseInt(ms);
  } catch (e) { return 0; }
}

function msToSrtTime(totalMs: number): string {
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = Math.floor(totalMs % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export async function generateAndTranslateSubtitles(
  input: string,
  mimeType: string,
  duration: number,
  mode: 'transcribe' | 'translate'
): Promise<SubtitleResult> {
  const currentKey = process.env.GEMINI_API_KEY;
  
  if (!currentKey) {
    throw new Error("Neural Sync Failure: GEMINI_API_KEY is not defined. Please ensure your environment signal is active via the Settings menu.");
  }

  // Use the modern SDK instance
  const genAI = new GoogleGenAI({ apiKey: currentKey });
  
  console.log(`[GeminiService] Initializing Neural ${mode.toUpperCase()} Phase...`);
  if (mode === 'transcribe') {
    console.log(`[GeminiService] Signal Payload Size: ${Math.round(input.length / 1024)} KB`);
  }

  try {
    let systemInstruction = "";
    let normalizedMimeType = mimeType;
    let contents: any[] = [];

    if (mode === 'transcribe') {
      systemInstruction = `Act as an expert cinematic transcriptionist. 
Produce a perfect SRT file covering the entire provided signal.

CRITICAL DIRECTIVES:
1. EXHAUSTIVE COVERAGE: Transcribe every spoken word from 00:00:00,000 to the very end of the file. No gaps.
2. TIMING PRECISION: Timestamps must perfectly align with speech start and stop times.
3. NO SUMMARIZATION: Do not skip filler words or repetitions.
4. READABILITY: Up to 4 lines per block is allowed to maintain perfect sync with talking speed.
5. PURE OUTPUT: Return ONLY the raw SRT text. No explanation, no JSON, no markdown.`;

      if (normalizedMimeType.includes('quicktime') || normalizedMimeType.includes('octet-stream')) {
        normalizedMimeType = 'audio/wav'; 
      }
      
      contents = [{ inlineData: { data: input, mimeType: normalizedMimeType } }];
    } else {
      systemInstruction = `Act as a professional Burmese cinematic translator. 
Translate the provided English SRT into natural, news-quality Burmese.

CRITICAL DIRECTIVES:
1. 1:1 SYNCHRONIZATION: Maintain original timestamps and indexing EXACTLY.
2. WHOLE-SCRIPT COVERAGE: Translate EVERY block provided. Never truncate.
3. NO INSTRUCTION LEAKAGE: Do not translate the instructional text provided in the prompt. Only translate the SRT content.
4. READABILITY: Up to 4 lines per block is acceptable.
5. PURE OUTPUT: Return ONLY the raw translated SRT text.`;
      
      contents = [{ text: input }];
    }

    // Updated: Using 'gemini-3.1-flash-lite-preview' + In-Block instructions.
    // This model and strategy are more resilient to regional 403 Permission Denied blocks.
    const modelName = "gemini-3.1-flash-lite-preview";

    // --- TRANSCRIPTION PHASE (with Rescue Loop) ---
    if (mode === 'transcribe') {
      let fullSrt = "";
      let lastTimestampMs = 0;
      let attempts = 0;
      const MAX_ATTEMPTS = 10;

      while (lastTimestampMs < (duration * 1000) - 500 && attempts < MAX_ATTEMPTS) {
        attempts++;
        const startTimeStr = msToSrtTime(lastTimestampMs);
        const prompt = `Act as an expert cinematic transcriptionist. 
Produce a professional SRT file focusing on spoken words only.

DIRECTIVES:
1. SPEECH-DRIVEN TIMING: Subtitles must follow the audio signal. If there is silence, there should be NO subtitle blocks.
2. EXHAUSTIVE SPEECH COVERAGE: Transcribe every spoken word from ${startTimeStr} until the absolute end (${duration.toFixed(3)}s). 
3. NO SUMMARIES: Do not append a full-text combined summary, concluding remarks, or metadata at the end.
4. TIMING PRECISION: Perfect sync with speech. Use HH:MM:SS,mmm format.
5. PURE SRT ONLY: Return ONLY the raw SRT text.

${attempts === 1 
  ? `Generate the RAW SRT now for this signal (Duration: ${duration.toFixed(3)}s).`
  : `The previous part ended at ${startTimeStr}. RESUME transcribing from ${startTimeStr}. 
Only provide subtitles for ACTUAL speech found after this point.`}`;

        console.log(`[GeminiService] Transcription Attempt ${attempts}... [Resume from: ${startTimeStr}] [Model: ${modelName}]`);
        
        const response = await genAI.models.generateContent({
          model: modelName,
          contents: { parts: [...contents, { text: prompt }] }
        });

        const responseText = response.text || "";
        const cleanChunk = responseText.replace(/```srt/g, '').replace(/```/g, '').trim();
        
        if (!cleanChunk) break;
        
        fullSrt = fullSrt ? fullSrt + "\n\n" + cleanChunk : cleanChunk;
        
        const timeMatches = [...cleanChunk.matchAll(/(\d{2}:\d{2}:\d{2},\d{3})/g)];
        if (timeMatches.length > 0) {
          const lastTimeStr = timeMatches[timeMatches.length - 1][0];
          lastTimestampMs = srtTimeToMs(lastTimeStr);
        } else {
          break;
        }
        
        console.log(`[GeminiService] reached ${msToSrtTime(lastTimestampMs)}`);
      }

      if (!fullSrt) throw new Error("Neural Silence: Transcription failed.");

      return { originalSrt: fullSrt, burmeseSrt: "" };
    }

    // --- TRANSLATION PHASE (Segmented) ---
    if (mode === 'translate') {
      const normalizedInput = input.replace(/\r\n/g, '\n').trim();
      const blocks = normalizedInput.split(/\n\n+/).filter(b => b.trim());
      const CHUNK_SIZE = 40; 
      const chunks = [];
      
      for (let i = 0; i < blocks.length; i += CHUNK_SIZE) {
        chunks.push(blocks.slice(i, i + CHUNK_SIZE).join('\n\n'));
      }

      let synthesizedSrt = "";

      for (let i = 0; i < chunks.length; i++) {
        console.log(`[GeminiService] Synthesizing Translation Segment ${i + 1}/${chunks.length}...`);
        const chunkPrompt = `Act as a professional Burmese cinematic translator. 
Translate this SRT segment into Burmese. Maintain 1:1 mapping and formatting.
DO NOT translate these instructions. Output ONLY the raw SRT.

<source_srt_segment>
${chunks[i]}
</source_srt_segment>`;

        const chunkResponse = await genAI.models.generateContent({
          model: modelName,
          contents: { parts: [{ text: chunkPrompt }] }
        });

        const chunkText = chunkResponse.text || "";
        let cleanChunk = chunkText;
        if (chunkText.includes('```')) {
          const match = chunkText.match(/```(?:srt)?([\s\S]*?)```/);
          if (match) cleanChunk = match[1];
        }
        
        synthesizedSrt += cleanChunk.trim() + "\n\n";
      }

      return { originalSrt: "", burmeseSrt: synthesizedSrt.trim() };
    }

    throw new Error("Invalid neural mode.");
  } catch (err: any) {
    console.error(`[GeminiService] Neural Failure [${mode}]:`, err);
    
    // Deeper diagnostic mapping for the 403 error
    if (err.message?.includes("403")) {
      throw new Error("Neural Access Denied (403): The engine signal is blocked. This usually happens if the API key is restricted or the selected model is not available in your region.");
    }
    
    throw new Error(`Neural Engine Rejected [${mode}]: ${err.message || 'Unknown Reason'}`);
  }
}
