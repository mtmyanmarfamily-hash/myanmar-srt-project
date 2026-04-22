/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Download, 
  RefreshCw, 
  AlertCircle,
  FileCode,
  CheckCircle2,
  X,
  Globe,
  Zap
} from 'lucide-react';
import { cn } from './lib/utils';
import { extractAudioTrack } from './lib/audio';
import { generateAndTranslateSubtitles, type SubtitleResult } from './services/gemini';

type Status = 'idle' | 'processing' | 'success' | 'error';

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubtitleResult | null>(null);
  const [processingStep, setProcessingStep] = useState<'uploading' | 'extracting' | 'transcribing' | 'translating' | null>(null);
  const [timeOffset, setTimeOffset] = useState(0); // Time offset in milliseconds
  const [remoteUrl, setRemoteUrl] = useState('');
  const [vttUrl, setVttUrl] = useState<string | null>(null);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [progress, setProgress] = useState(0);

  const onDrop = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length > 0) {
      const selectedFile = acceptedFiles[0];
      
      // Clean up previous URLs
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      if (vttUrl) URL.revokeObjectURL(vttUrl);
      
      setVideoUrl(URL.createObjectURL(selectedFile));
      setFile(selectedFile);
      setError(null);
      setResult(null);
      setStatus('idle');
      setProgress(0);
      setVttUrl(null);
    }
  }, [videoUrl, vttUrl]);

  // @ts-ignore - Type mismatch between react-dropzone and React 19 types
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'video/*': ['.mp4', '.mov', '.avi', '.mkv', '.webm']
    },
    maxFiles: 1,
    multiple: false
  });

  const fileToBase64 = (file: File | Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = (error) => reject(error);
    });
  };

  const getVideoDuration = (file: File): Promise<number> => {
    return new Promise((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      const timeout = setTimeout(() => {
        console.warn("[Neural Loader] Duration probe timed out. Using fallback.");
        resolve(300); // 5 min fallback
      }, 10000);

      video.onloadedmetadata = function() {
        clearTimeout(timeout);
        window.URL.revokeObjectURL(video.src);
        resolve(video.duration || 300);
      };
      video.onerror = () => {
        clearTimeout(timeout);
        resolve(300); // Fallback
      };
      video.src = URL.createObjectURL(file);
    });
  };

  const handleProcess = async () => {
    if (!file) return;

    try {
      console.log("Command received: Initializing process chain for", file.name);
      setStatus('processing');
      setError(null);
      setProcessingStep('uploading');
      setProgress(5);
      
      // Ensure React commits the initial state
      await new Promise(resolve => setTimeout(resolve, 50));

      const duration = await getVideoDuration(file);
      console.log("Telemetry: Video duration:", duration, "s");

      // STEP 1: AUDIO EXTRACTION
      setProcessingStep('extracting');
      setProgress(15);
      
      const audioBlob = await extractAudioTrack(file, (percent) => {
        // Map 0-100% of extraction to 15-35% of overall progress
        setProgress(15 + Math.round(percent * 0.2));
      });
      setProgress(35);

      const audioBase64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.readAsDataURL(audioBlob);
      });
      
      // Safety payload check: Gemini has limits for inline media
      if (audioBase64.length > 25000000) { // ~25MB limit for safety
        throw new Error("Signal Overflow: The audio data is too large for the neural engine. Please use a shorter clip (under 8 minutes).");
      }
      setProgress(40);

      // STEP 2: RAPID TRANSCRIPTION (English Only)
      setProcessingStep('transcribing');
      setProgress(50);
      const transcriptionRes = await generateAndTranslateSubtitles(audioBase64, audioBlob.type, duration, 'transcribe');
      setProgress(70);
      
      // STEP 3: NEURAL SYNTHESIS (English to Burmese)
      setProcessingStep('translating');
      setProgress(80);
      const translationRes = await generateAndTranslateSubtitles(transcriptionRes.originalSrt, 'text/plain', duration, 'translate');
      setProgress(100);

      console.log("[Pipeline] Success: Dual-phase synthesis complete.");
      setResult({
        originalSrt: transcriptionRes.originalSrt,
        burmeseSrt: translationRes.burmeseSrt
      });
      setStatus('success');
      setProcessingStep(null);
    } catch (err: any) {
      console.error("[Neural Bridge Failure]", err);
      let message = "Neural link severed: An unexpected system failure.";
      
      if (err.message) {
        message = err.message;
        if (message.includes("429")) message = "Network Saturated: Rate limit exceeded. Please wait 60 seconds.";
        if (message.includes("400")) message = "Signal Rejection: Data too complex or too large for immediate processing.";
        if (message.includes("403")) message = "Neural Access Denied: The system's translation engine permissions are restricted. Ensure you are using the app within the allowed environment.";
        if (message.includes("timeout")) message = "Signal Loss: The connection timed out. Please keep the app active and try again.";
        if (message.includes("fetch") || message.includes("NetworkError")) message = "Connection Error: Failed to reach the neural bridge. Ensure your mobile data or Wi-Fi is active.";
        if (message.includes("Unexpected token") || message.includes("JSON")) message = "Neural Distortion: The engine returned an unreadable response. This can happen on weak connections.";
      }
      
      setError(message);
      setStatus('error');
      setProcessingStep(null);
    }
  };

  const handleRemoteProcess = async () => {
    const trimmedUrl = remoteUrl.trim();
    if (!trimmedUrl) return;
    
    // Basic URL format validation to prevent processing error strings
    if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
      setError("Neural Link Rejection: Detected an invalid signal format. Please paste a full web URL starting with https://");
      setStatus('error');
      return;
    }
    
    try {
      setStatus('processing');
      setError(null);
      setProcessingStep('uploading');
      setProgress(5);
      
      // Extraction Phase via Neural Proxy
      const extractRes = await fetch('/api/extract-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmedUrl })
      });
      
      const extractData = await extractRes.json();
      if (!extractRes.ok || !extractData.videoUrl) {
        throw new Error(extractData.error || "Neural Link Failure: Could not locate high-fidelity video signal.");
      }
      setProgress(10);

      // Fetch the actual video stream via proxy to avoid CORS
      const videoRes = await fetch(`/api/proxy?url=${encodeURIComponent(extractData.videoUrl)}`);
      if (!videoRes.ok) {
        const errorText = await videoRes.text();
        throw new Error(errorText || "Neural Drift: Failed to stabilize video stream.");
      }
      
      const blob = await videoRes.blob();
      const remoteFile = new File([blob], "remote_signal.mp4", { type: blob.type });
      
      // Clean up previous URLs
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      if (vttUrl) URL.revokeObjectURL(vttUrl);
      
      setVideoUrl(URL.createObjectURL(remoteFile));
      setFile(remoteFile);
      setRemoteUrl('');
      setShowUrlInput(false);
      setProgress(15);
      setVttUrl(null);
      
      // Auto-trigger the process chain
      const duration = await getVideoDuration(remoteFile);
      
      // STEP 1: AUDIO EXTRACTION
      setProcessingStep('extracting');
      setProgress(20);
      const audioBlob = await extractAudioTrack(remoteFile, (percent) => {
        // Map 0-100% of extraction to 20-35% of overall progress
        setProgress(20 + Math.round(percent * 0.15));
      });
      setProgress(35);

      const audioBase64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
        reader.readAsDataURL(audioBlob);
      });
      
      // Safety payload check: Gemini has limits for inline media
      if (audioBase64.length > 25000000) { // ~25MB limit for safety
        throw new Error("Signal Overflow: The audio data is too large for the neural engine. Please use a shorter clip (under 8 minutes).");
      }
      setProgress(40);

      // STEP 2: RAPID TRANSCRIPTION
      setProcessingStep('transcribing');
      setProgress(50);
      const transcriptionRes = await generateAndTranslateSubtitles(audioBase64, audioBlob.type, duration, 'transcribe');
      setProgress(70);
      
      // STEP 3: NEURAL SYNTHESIS
      setProcessingStep('translating');
      setProgress(85);
      const translationRes = await generateAndTranslateSubtitles(transcriptionRes.originalSrt, 'text/plain', duration, 'translate');
      setProgress(100);

      setResult({
        originalSrt: transcriptionRes.originalSrt,
        burmeseSrt: translationRes.burmeseSrt
      });
      setStatus('success');
      setProcessingStep(null);
    } catch (err: any) {
      setError(err.message || "Remote synthesis failed.");
      setStatus('error');
      setProcessingStep(null);
    }
  };

  const sanitizeSrt = (raw: string, offsetMs: number = 0): string => {
    // 1. Pre-normalization
    let content = raw.replace(/\\n/g, '\n').trim();
    
    // 2. Ultra-Flexible Parsing Logic
    // We catch: HH:MM:SS,mmm | HH:MM:SS.mmm | HH:MM:SS:mmm | MM:SS:mmm | MM:SS,mmm
    // Pattern matches the timestamp range and allows us to normalize it.
    const timeRefRegex = /(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,:](\d{2,3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[.,:](\d{2,3})/g;
    const blocks: { startMs: number, endMs: number, text: string }[] = [];
    
    let match;
    const matches = [];
    while ((match = timeRefRegex.exec(content)) !== null) {
      matches.push({
        index: match.index,
        fullMatch: match[0],
        start: { h: match[1], m: match[2], s: match[3], ms: match[4] },
        end: { h: match[5], m: match[6], s: match[7], ms: match[8] }
      });
    }

    const mapToMs = (p: { h: string, m: string, s: string, ms: string }) => {
      const h = parseInt(p.h || "0");
      const m = parseInt(p.m || "0");
      const s = parseInt(p.s || "0");
      let msStr = p.ms;
      // Handle 2-digit ms (centiseconds) vs 3-digit ms
      if (msStr.length === 2) msStr += "0";
      const ms = parseInt(msStr);
      return (h * 3600 + m * 60 + s) * 1000 + ms;
    };

    const msToStandardSrt = (totalMs: number) => {
      const positiveMs = Math.max(0, totalMs);
      const h = Math.floor(positiveMs / 3600000);
      const m = Math.floor((positiveMs % 3600000) / 60000);
      const s = Math.floor((positiveMs % 60000) / 1000);
      const ms = positiveMs % 1000;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    };

    for (let i = 0; i < matches.length; i++) {
      const current = matches[i];
      const next = matches[i + 1];
      
      const startOfText = current.index + current.fullMatch.length;
      const endOfText = next ? next.index : content.length;
      
      let text = content.substring(startOfText, endOfText).trim();
      
      // Cleanup: Remove indices the AI might have tried to include
      text = text.replace(/[\r\n]+\d+$/g, '').trim(); 
      text = text.replace(/^\d+[\r\n]+/g, '').trim();

      if (!text) continue;

      blocks.push({
        startMs: mapToMs(current.start) + offsetMs,
        endMs: mapToMs(current.end) + offsetMs,
        text: text
      });
    }

    if (blocks.length === 0) return content;

    // 3. Re-assemble with strict Sequential Indices and CRLF
    const finalBlocks = [];
    let lastEndMs = -1;

    for (let i = 0; i < blocks.length; i++) {
      let { startMs, endMs, text } = blocks[i];
      const index = i + 1;

      // Force logical order and safety gaps
      if (endMs <= startMs) endMs = startMs + 1000;
      if (startMs < lastEndMs) {
        startMs = lastEndMs + 10;
        if (endMs <= startMs) endMs = startMs + 100;
      }

      finalBlocks.push(`${index}\r\n${msToStandardSrt(startMs)} --> ${msToStandardSrt(endMs)}\r\n${text}`);
      lastEndMs = endMs;
    }

    return finalBlocks.join('\r\n\r\n');
  };

  const srtToVtt = (srt: string): string => {
    let vtt = "WEBVTT\n\n";
    const sanitized = sanitizeSrt(srt, timeOffset);
    // Convert SRT timestamp format (00:00:00,000) to VTT (00:00:00.000)
    vtt += sanitized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    return vtt;
  };

  const downloadSrt = (content: string, filename: string) => {
    // 1. Strict sanitization for CapCut compatibility
    const sanitizedContent = sanitizeSrt(content, timeOffset);
    
    // 2. Encode to UTF-8 with BOM (Byte Order Mark) for Burmese support
    const BOM = new Uint8Array([0xEF, 0xBB, 0xBF]);
    
    // 3. Ensure CRLF (\r\n) line endings - standard for SRT files in video editors
    const finalContent = sanitizedContent.replace(/\r?\n/g, '\r\n');
    
    const blob = new Blob([BOM, finalContent], { type: 'application/x-subrip;charset=utf-8' });
    
    const element = document.createElement("a");
    element.href = URL.createObjectURL(blob);
    element.download = filename;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
    URL.revokeObjectURL(element.href);
  };

  const handleVttPreview = () => {
    if (!result?.burmeseSrt) return;
    const vtt = srtToVtt(result.burmeseSrt);
    const blob = new Blob([vtt], { type: 'text/vtt' });
    if (vttUrl) URL.revokeObjectURL(vttUrl);
    setVttUrl(URL.createObjectURL(blob));
  };

  const reset = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    if (vttUrl) URL.revokeObjectURL(vttUrl);
    setFile(null);
    setVideoUrl(null);
    setVttUrl(null);
    setStatus('idle');
    setResult(null);
    setError(null);
    setProcessingStep(null);
    setTimeOffset(0);
  };

  return (
    <div className="min-h-screen flex flex-col bg-brand-bg text-brand-text font-sans selection:bg-brand-accent selection:text-brand-bg">
      {/* Header */}
      <header className="h-[100px] flex items-end px-10 pb-5 border-b border-brand-border shrink-0">
        <div className="logo serif-italic text-3xl tracking-tighter flex-1">GLOSS—V</div>
        <div className="status-pill text-[10px] uppercase tracking-[2px] px-3.5 py-1.5 border border-brand-accent rounded-full text-brand-accent font-medium">
          Translator Engine v4.4
        </div>
      </header>

      <main className="flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
        {/* Sidebar / Upload Section */}
        <section className="w-full md:w-[340px] border-b md:border-b-0 md:border-r border-brand-border p-6 md:p-10 flex flex-col shrink-0 bg-brand-bg md:justify-between overflow-y-auto">
          <div className="space-y-6 md:space-y-10">
            <div 
              {...getRootProps()} 
              className={cn(
                "upload-zone border border-dashed p-5 h-40 md:h-60 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-300 relative overflow-hidden",
                isDragActive ? "border-brand-accent bg-brand-accent/10" : "border-[#444] bg-[#1a1a1a] hover:border-brand-accent/50",
                file && "border-brand-accent/30"
              )}
            >
              <input {...getInputProps()} />
              {videoUrl && status === 'idle' ? (
                <video 
                  src={videoUrl} 
                  className="absolute inset-0 w-full h-full object-cover opacity-30 grayscale"
                  muted
                  playsInline
                />
              ) : null}
              <div className="relative z-10">
                <h2 className="text-xs uppercase tracking-[2px] mb-2.5 font-bold">Drop Source</h2>
                <p className="text-brand-muted text-[11px] leading-relaxed max-w-[150px]">
                  Video / Audio (Max 500MB)<br />Stabilized for extended signal
                </p>
                {file && (
                  <div className="mt-4 px-2 py-1 bg-brand-accent text-brand-bg text-[9px] font-bold uppercase tracking-tighter animate-pulse mx-auto w-fit">
                    Source Ready
                  </div>
                )}
              </div>
            </div>

            <div className="file-list">
              <AnimatePresence>
                {file && (
                  <motion.div 
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    className="file-item border-y border-brand-border/50 py-5 space-y-4"
                  >
                    <div>
                      <div className="file-name text-[12px] mb-1 truncate font-medium">{file.name}</div>
                      <div className="file-meta text-[10px] text-brand-muted serif-italic">
                        {(file.size / (1024 * 1024)).toFixed(2)} MB • Signal detected
                      </div>
                    </div>
                    
                    {status === 'idle' && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); handleProcess(); }}
                        disabled={status === 'processing'}
                        className="w-full bg-brand-accent text-brand-bg py-3 font-black uppercase text-[10px] tracking-[2px] cursor-pointer hover:bg-white transition-all shadow-xl shadow-brand-accent/5 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Run Extraction
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className="text-[9px] text-brand-muted uppercase tracking-[3px] font-bold">
            {status === 'processing' ? `Sync: ${processingStep}` : 'Standby / Layer 10'}
          </div>
        </section>

        {/* Content Area */}
        <section className="flex-1 p-6 md:p-12 relative bg-[#121212] flex flex-col min-h-0 overflow-y-auto">
          <div className="flex-1 relative min-h-0">
            {status === 'idle' && (
              <motion.div
                key="idle"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col justify-start w-full"
              >
                <div className="art-block text-3xl md:text-5xl font-light leading-none mb-8 md:mb-12 font-serif text-brand-text/90">
                  Voice to <span className="text-brand-accent italic">Natural</span> Burmese
                </div>
                {!file ? (
                  <div className="max-w-md space-y-8">
                    <p className="text-brand-muted leading-relaxed text-sm">
                      Initialize the neural translation engine by providing a source signal. 
                      Our model decomposes audio into time-accurate transcriptions, 
                      reconstructing meaning in high-fidelity Burmese.
                    </p>
                    
                    <div className="space-y-4">
                      {!showUrlInput ? (
                        <button 
                          onClick={() => setShowUrlInput(true)}
                          className="flex items-center space-x-3 text-brand-text/50 hover:text-brand-accent transition-all group"
                        >
                          <Globe className="w-5 h-5 group-hover:rotate-12 transition-transform" />
                          <span className="text-[10px] uppercase tracking-[3px] font-bold">Neural Link: Provide Remote URL</span>
                        </button>
                      ) : (
                        <motion.div 
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          className="flex flex-col space-y-4"
                        >
                          <div className="flex items-center space-x-2 w-full max-w-sm">
                            <input 
                              type="text" 
                              placeholder="Paste Facebook / Movie Link..."
                              value={remoteUrl}
                              onChange={(e) => setRemoteUrl(e.target.value)}
                              className="flex-1 bg-brand-border/10 border border-brand-border/30 rounded-none px-4 py-3 text-brand-text text-xs focus:border-brand-accent focus:outline-none transition-all font-mono"
                            />
                            <button 
                              onClick={handleRemoteProcess}
                              className="bg-brand-accent text-brand-bg px-4 py-3 hover:bg-white transition-all"
                            >
                              <Zap className="w-4 h-4 fill-current" />
                            </button>
                            <button 
                              onClick={() => setShowUrlInput(false)}
                              className="text-brand-text/30 hover:text-brand-text p-2"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-start space-y-6">
                    <div className="flex items-center space-x-3 text-brand-accent">
                      <CheckCircle2 className="w-5 h-5" />
                      <span className="uppercase tracking-[4px] text-[10px] font-black">System Ready for Processing</span>
                    </div>
                    <button 
                      onClick={handleProcess}
                      disabled={status === 'processing'}
                      className="btn bg-brand-accent text-brand-bg px-10 py-5 font-black uppercase text-[12px] tracking-[3px] cursor-pointer hover:bg-white transition-all shadow-2xl shadow-brand-accent/20 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Execute Neural Extraction
                    </button>
                  </div>
                )}
              </motion.div>
            )}

            {status === 'processing' && (
              <motion.div
                key="processing"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-12 max-w-lg mx-auto py-12"
              >
                <div className="space-y-6">
                  <div className="flex justify-between items-end mb-1">
                    <div className="flex items-center space-x-4">
                      <div className="w-2 h-2 rounded-full bg-brand-accent animate-pulse" />
                      <span className="text-brand-accent uppercase tracking-[6px] text-[11px] font-black underline underline-offset-8 decoration-brand-accent/20">
                      {processingStep === 'extracting' && "Phase 1: Audio Extraction..."}
                      {processingStep === 'transcribing' && "Phase 2: Neural Transcription..."}
                      {processingStep === 'translating' && "Phase 3: Linguistic Synthesis..."}
                    </span>
                  </div>
                  <div className="font-mono text-brand-accent text-[14px] font-bold tabular-nums">
                    {progress}%
                  </div>
                </div>

                <div className="h-[2px] w-full bg-brand-border/20 overflow-hidden relative">
                  <motion.div 
                    className="absolute top-0 left-0 h-full bg-brand-accent shadow-[0_0_20px_rgba(224,255,79,1)]"
                    initial={{ width: "2%" }}
                    animate={{ width: `${progress}%` }}
                    transition={{ duration: 0.8, ease: "easeInOut" }}
                  />
                </div>
                <p className="text-brand-text text-[13px] leading-relaxed serif-italic opacity-90">
                  {processingStep === 'uploading' && "Calibrating source signal."}
                  {processingStep === 'extracting' && "Isolating audio. Encoding at real-time speed for perfect sync."}
                  {processingStep === 'transcribing' && "Gemini is analyzing speech patterns for precise timing."}
                  {processingStep === 'translating' && "Synthesizing Burmese semantics. Optimized re-mapping is underway."}
                </p>
                </div>
              </motion.div>
            )}

            {status === 'success' && result && (
              <motion.div
                key="success"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="h-full flex flex-col space-y-6"
              >
                <div className="preview-grid grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 flex-1 min-h-0 overflow-y-auto pb-32 lg:pb-0 pt-4">
                  <div className="flex flex-col min-h-0 overflow-hidden">
                    <div className="flex justify-between items-center mb-4 md:mb-6 pr-2">
                      <div className="flex flex-col">
                        <span className="col-label text-brand-accent serif-italic text-sm">Source English</span>
                        <span className="text-[9px] text-brand-muted opacity-60 uppercase tracking-widest mt-1">Calibration: {timeOffset}ms</span>
                      </div>
                      <button 
                        onClick={() => downloadSrt(result.originalSrt, 'subtitle_en.srt')}
                        className="text-[10px] uppercase tracking-[2px] font-bold text-brand-text/40 hover:text-brand-accent transition-colors flex items-center gap-2"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    </div>
                    <div className="flex-1 overflow-auto pr-6 scrollbar-thin scrollbar-thumb-brand-muted/10">
                      <pre className="text-[12px] leading-[1.8] whitespace-pre-wrap font-sans text-brand-text/70">
                        {sanitizeSrt(result.originalSrt, timeOffset)}
                      </pre>
                    </div>
                  </div>
                  
                  <div className="flex flex-col min-h-0 overflow-hidden border-t lg:border-t-0 lg:border-l border-brand-border/30 pt-8 lg:pt-0 lg:pl-12">
                    <div className="flex justify-between items-center mb-4 md:mb-6 pr-2">
                      <div className="flex flex-col">
                        <span className="col-label text-brand-accent serif-italic text-sm">Target Burmese</span>
                        <div className="flex items-center gap-3 mt-1.5 bg-white/5 border border-brand-border/20 px-3 py-1.5 rounded-sm">
                           <span className="text-[9px] uppercase tracking-tighter text-brand-muted shrink-0">Sync Offset</span>
                           <input 
                            type="range" 
                            min="-5000" 
                            max="5000" 
                            step="100" 
                            value={timeOffset}
                            onChange={(e) => setTimeOffset(parseInt(e.target.value))}
                            className="accent-brand-accent w-24 h-1 opacity-60 hover:opacity-100 transition-opacity"
                           />
                           <span className="text-[10px] font-bold text-brand-accent w-10 tabular-nums">{timeOffset > 0 ? `+${timeOffset/1000}s` : `${timeOffset/1000}s`}</span>
                        </div>
                      </div>
                      <button 
                        onClick={() => downloadSrt(result.burmeseSrt, 'subtitle_my.srt')}
                        className="text-[10px] uppercase tracking-[2px] font-bold text-brand-text/40 hover:text-brand-accent transition-colors flex items-center gap-2"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    </div>
                    <div className="flex-1 overflow-auto pr-6 scrollbar-thin scrollbar-thumb-brand-muted/10">
                      <pre className="text-[13px] leading-[2] whitespace-pre-wrap font-sans text-brand-text">
                        {sanitizeSrt(result.burmeseSrt, timeOffset)}
                      </pre>
                    </div>
                  </div>
                </div>

                <div className="actions fixed bottom-0 left-0 right-0 p-6 bg-brand-bg/95 backdrop-blur-md border-t border-brand-border md:absolute md:bottom-12 md:right-12 md:p-0 md:bg-transparent md:border-0 flex flex-col md:flex-row gap-4 z-50">
                  <button 
                    onClick={reset}
                    className="btn btn-outline border border-brand-text/30 text-brand-text/60 bg-transparent px-8 py-3 md:py-4 font-bold uppercase text-[10px] tracking-[2px] cursor-pointer hover:bg-white/5 hover:text-brand-text transition-all order-2 md:order-1"
                  >
                    Restart
                  </button>

                  <button 
                    onClick={() => downloadSrt(result.burmeseSrt, 'subtitle_my.srt')}
                    className="btn bg-brand-accent text-brand-bg px-12 py-3 md:py-4 font-black uppercase text-[10px] tracking-[2px] cursor-pointer hover:bg-white transition-all shadow-xl shadow-brand-accent/20 flex items-center justify-center gap-3 order-1 md:order-2"
                  >
                    <Download className="w-4 h-4" />
                    Export CapCut Ready SRT
                  </button>
                </div>
              </motion.div>
            )}

            {status === 'error' && (
              <motion.div
                key="error"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                className="max-w-md mx-auto space-y-12 py-16"
              >
                <div className="flex flex-col items-center text-center space-y-6">
                  <div className="relative">
                    <div className="absolute inset-0 bg-red-500/20 blur-xl rounded-full" />
                    <AlertCircle className="w-12 h-12 text-red-500 relative" />
                  </div>
                  <div className="space-y-2">
                    <span className="uppercase tracking-[6px] text-[10px] font-black text-red-500/80">Neural Drift Detected</span>
                    <h2 className="text-2xl font-medium tracking-tight text-brand-text">Signal Instability</h2>
                  </div>
                </div>
                
                <div className="space-y-6 bg-brand-border/10 border border-brand-border/30 p-8 rounded-2xl backdrop-blur-sm">
                  <div className="space-y-3">
                    <span className="col-label text-brand-accent serif-italic text-[11px] block">Error Signature</span>
                    <p className="text-brand-text text-[15px] leading-relaxed font-sans font-medium">
                      {error}
                    </p>
                  </div>
                  
                  <div className="pt-6 border-t border-brand-border/20 space-y-3">
                    <span className="col-label text-brand-muted uppercase text-[9px] tracking-widest block opacity-60">System Diagnostic</span>
                    <div className="font-mono text-[10px] text-brand-muted/70 bg-black/40 p-4 rounded border border-white/5 space-y-1 leading-relaxed">
                      <p>CODE: {Math.floor(Math.random() * 9000) + 1000}-RELAY-ERR</p>
                      <p>STATUS: UNSTABLE</p>
                      <p>REASON: {error?.includes('Code') ? 'REMOTE_REJECTION' : 'TIMEOUT_DRIFT'}</p>
                      <p>STABILIZATION: PENDING RE-SYNCHRONIZATION</p>
                    </div>
                  </div>

                  <p className="text-[11px] text-brand-muted serif-italic leading-relaxed opacity-80 pt-2">
                    Tip: If you are linking to a private video or one with strict geographic locks, the neural bridge will fail to stabilize. Ensure the source signal is set to 'Public'.
                  </p>
                </div>

                <div className="flex flex-col gap-4">
                  <button 
                    onClick={reset} 
                    className="btn bg-brand-accent text-brand-bg py-5 font-black uppercase text-[10px] tracking-widest hover:bg-white transition-all shadow-xl shadow-brand-accent/20 active:scale-[0.98]"
                  >
                    Initiate Re-Sync
                  </button>
                  <button 
                    onClick={() => window.location.reload()} 
                    className="btn border border-brand-border/30 text-brand-muted py-5 font-black uppercase text-[10px] tracking-widest hover:bg-white/5 transition-all active:scale-[0.98]"
                  >
                    Hard Reset Neural Core
                  </button>
                </div>
              </motion.div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function StepItem({ icon: Icon, label, active }: { icon: any, label: string, active: boolean }) {
  return (
    <div className={cn(
      "flex flex-col items-center space-y-2 transition-all duration-300",
      active ? "opacity-100 scale-110" : "opacity-40"
    )}>
      <div className={cn(
        "p-2 rounded-lg",
        active ? "bg-brand-accent/20 text-brand-accent" : "text-brand-text"
      )}>
        <Icon className="w-5 h-5" />
      </div>
      <span className="text-[10px] uppercase tracking-widest font-mono text-brand-text">{label}</span>
    </div>
  );
}

function ResultCard({ title, content, icon: Icon, onDownload, variant = 'default' }: { 
  title: string, 
  content: string, 
  icon: any, 
  onDownload: () => void,
  variant?: 'default' | 'accent'
}) {
  return (
    <div className={cn(
      "flex flex-col h-96 rounded-3xl border transition-shadow hover:shadow-xl group",
      variant === 'accent' ? "bg-brand-card text-brand-text border-white/10" : "bg-white text-brand-card border-brand-card/10"
    )}>
      <div className="p-6 flex items-center justify-between border-b border-inherit opacity-80 decoration-inherit">
        <div className="flex items-center space-x-3">
          <Icon className={cn("w-5 h-5", variant === 'accent' ? "text-brand-accent" : "text-brand-muted")} />
          <h3 className="font-medium tracking-tight uppercase text-xs tracking-widest font-mono">{title}</h3>
        </div>
        <button 
          onClick={onDownload}
          className={cn(
            "p-2 rounded-lg transition-colors",
            variant === 'accent' ? "bg-white/10 hover:bg-white/20 text-white" : "bg-brand-card/5 hover:bg-brand-card/10 text-brand-card"
          )}
        >
          <Download className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-6 scrollbar-thin scrollbar-thumb-brand-muted/20">
        <pre className={cn(
          "text-xs font-mono leading-relaxed whitespace-pre-wrap",
          variant === 'accent' ? "text-brand-muted" : "text-brand-muted"
        )}>
          {content}
        </pre>
      </div>
      <div className="px-6 py-4 border-t border-inherit/20 text-[10px] font-mono uppercase tracking-widest opacity-40">
        {content.split('\n\n').length - 1} Nodes Generated
      </div>
    </div>
  );
}

function FooterFeature({ icon: Icon, title, desc }: { icon: any, title: string, desc: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center space-x-2 text-brand-card">
        <Icon className="w-4 h-4" />
        <h4 className="font-medium text-sm">{title}</h4>
      </div>
      <p className="text-xs text-brand-muted leading-relaxed">
        {desc}
      </p>
    </div>
  );
}
