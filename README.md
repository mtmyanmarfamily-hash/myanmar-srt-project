# Gloss-V: Neural Subtitle Translator

Gloss-V is a high-fidelity video subtitle generation and translation tool that uses Google's Gemini models to transcribe and translate video content into perfect Burmese SRT subtitles.

## Local Setup Instructions

Follow these steps to run the application on your local machine:

### 1. Prerequisites
- **Node.js**: Ensure you have Node.js (v18 or later) installed. [Download Node.js](https://nodejs.org/)
- **Gemini API Key**: You will need a Google Gemini API Key. You can get one for free at the [Google AI Studio](https://aistudio.google.com/).

### 2. Export and Extract
- In Google AI Studio, go to the **Settings** menu and select **Export to ZIP** or **Export to GitHub**.
- Extract the ZIP file to a folder on your computer.

### 3. Install Dependencies
Open your terminal/command prompt in the project folder and run:
```bash
npm install
```

### 4. Configure Environment Variables
- Create a new file named `.env` in the root directory (you can copy `.env.example`).
- Add your Gemini API key:
```env
GEMINI_API_KEY=your_actual_api_key_here
```

### 5. Start the Development Server
Run the following command to start the application:
```bash
npm run dev
```

The application will be available at `http://localhost:3000`.

## Key Features
- **Neural Transcription**: High-accuracy English transcription from video/audio signals.
- **Linguistic Synthesis**: Professional Burmese translation optimized for news and cinematic content.
- **CapCut Compatibility**: Generates SRT files with strict formatting, index numbers, and UTF-8 BOM for perfect import into CapCut.
- **Segmented Processing**: Handles long-form video content by splitting and retrying requests to ensure 100% coverage.

## Troubleshooting
- **Permissions Error (403)**: Ensure your API key is correct and assigned to a project that has the Gemini API enabled.
- **Black Video in Editors**: Ensure you are using the "CapCut Ready SRT" export which handles the specific formatting needed for mobile and desktop video editors.
