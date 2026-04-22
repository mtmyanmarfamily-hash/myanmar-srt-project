import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import axios from "axios";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Increase payload limits for video/audio signal transmission
  app.use(express.json({ limit: '500mb' }));
  app.use(express.urlencoded({ limit: '500mb', extended: true }));

  // --- API ROUTES FIRST ---

  // Health check for diagnostic verification
  app.get("/api/health", (req, res) => {
    res.json({ status: "alive", timestamp: new Date().toISOString(), environment: process.env.NODE_ENV });
  });

  // --- NEURAL PROXY ENDPOINTS ---

  // Remote Signal extraction (e.g. Facebook movie links)
  app.post("/api/extract-video", async (req, res) => {
    let { url } = req.body;
    if (!url || typeof url !== 'string' || !url.startsWith('http')) {
      return res.status(400).json({ error: "Invalid signal: Must be a full URL (http/https)" });
    }

    try {
      url = encodeURI(url.trim());
      console.log(`[Neural Link] Initiating extraction: ${url}`);
      
      const commonHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        'Upgrade-Insecure-Requests': '1',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1'
      };

      // Specialized extraction for Facebook links
      if (url.includes('facebook.com') || url.includes('fb.watch')) {
        const fbResponse = await axios.get(url, {
          timeout: 15000,
          headers: commonHeaders
        });
        
        const html = fbResponse.data;
        // Search for HD or SD source links in multiple possible metadata formats
        // Expanded patterns for modern FB SSR (Server Side Rendering)
        const hdMatch = html.match(/"browser_native_hd_url":"([^"]+)"/) || 
                        html.match(/hd_src_no_ratelimit:"([^"]+)"/) ||
                        html.match(/video_hd_url":"([^"]+)"/);
        const sdMatch = html.match(/"browser_native_sd_url":"([^"]+)"/) || 
                        html.match(/sd_src_no_ratelimit:"([^"]+)"/) ||
                        html.match(/video_sd_url":"([^"]+)"/);
        const directMatch = html.match(/video_url":"([^"]+)"/) || 
                            html.match(/"contentUrl":"([^"]+)"/) ||
                            html.match(/source_url":"([^"]+)"/);
        
        let videoUrl = hdMatch?.[1] || sdMatch?.[1] || directMatch?.[1];
        
        if (videoUrl) {
          // Unescape unicode sequences common in FB data
          try {
            videoUrl = JSON.parse(`"${videoUrl}"`);
          } catch (e) {
            videoUrl = videoUrl.replace(/\\/g, '');
          }
          console.log(`[Neural Link] Bridge Success: ${videoUrl.substring(0, 50)}...`);
          return res.json({ videoUrl: videoUrl });
        }
      }

      res.json({ videoUrl: url });
    } catch (err: any) {
      const statusCode = err.response?.status || 500;
      const statusText = err.response?.statusText || "Unknown Error";
      console.error(`[Neural Link] Extraction Error (${statusCode}):`, err.message);
      
      res.status(statusCode).json({ 
        error: `Neural Link Fragmented: ${statusText} (${statusCode})` 
      });
    }
  });

  // Signal Relay (Proxy) to bypass CORS for audio extraction
  app.get("/api/proxy", async (req, res) => {
    const { url } = req.query;
    if (!url || typeof url !== 'string' || !url.startsWith('http')) {
      return res.status(400).send("Neural Rejection: Invalid signal URL");
    }

    try {
      const targetUrl = url as string;
      const targetOrigin = new URL(targetUrl).origin;
      console.log(`[Neural Proxy] Stabilizing stream: ${targetUrl.substring(0, 40)}...`);

      const response = await axios.get(targetUrl, {
        responseType: 'stream',
        maxRedirects: 10,
        timeout: 600000, 
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
          'Referer': targetOrigin,
          'Accept': '*/*',
          'Range': req.headers.range,
          'Connection': 'keep-alive'
        }
      });
      
      const contentType = response.headers['content-type'] || 'video/mp4';
      const contentLength = response.headers['content-length'];
      
      res.setHeader('Content-Type', contentType);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'max-age=3600');
      
      response.data.pipe(res);

      response.data.on('error', (err: any) => {
        console.error("[Neural Proxy] Stream Drifted:", err.message);
        if (!res.headersSent) res.status(502).send(`Signal Interrupted: ${err.message}`);
      });

    } catch (err: any) {
      const errorMsg = err.response?.data?.toString() || err.message;
      console.error("[Neural Proxy] Global Signal Error:", errorMsg);
      if (!res.headersSent) {
        res.status(err.response?.status || 500).send(`Neural Signal Drift: ${errorMsg}`);
      }
    }
  });



  // --- STATIC FILES AND SPA FALLBACK ---

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Final catch-all for undefined routes
  app.use((req, res) => {
    if (req.path.startsWith('/api')) {
      res.status(404).json({ error: `Neural Endpoint Not Found: ${req.method} ${req.path}` });
    } else {
      // In production, fallback to index.html for SPA routing
      if (process.env.NODE_ENV === "production") {
        res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
      } else {
        res.status(404).send("Not Found");
      }
    }
  });

  // Global Error Handler
  app.use((err: any, req: any, res: any, next: any) => {
    console.error("[Neural Core Critical Error]", err);
    if (!res.headersSent) {
      res.status(500).json({ 
        error: "Neural Core Fault: A critical system error occurred.",
        details: process.env.NODE_ENV !== 'production' ? err.message : undefined
      });
    }
  });

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Neural Bridge] Server operational on port ${PORT}`);
  });
}

startServer();
