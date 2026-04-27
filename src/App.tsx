import React, { useState, useRef } from 'react';
import { Upload, Music, Play, Pause, BarChart2, Info, AlertCircle, Sparkles, Settings, Key } from 'lucide-react';

// La plataforma proporciona la clave de Gemini automáticamente o a través de variables de entorno
const geminiApiKey = import.meta.env.VITE_GEMINI_API_KEY || "";

const App = () => {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [results, setResults] = useState<any>(null);
  const [metadata, setMetadata] = useState({ title: '', artist: '' });
  const [error, setError] = useState<string | null>(null);

  // Configuración de IA
  const [aiProvider, setAiProvider] = useState('gemini'); // 'gemini' o 'openai'
  const [openAiKey, setOpenAiKey] = useState('');
  const [showConfig, setShowConfig] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && file.type.startsWith('audio/')) {
      setAudioFile(file);
      setAudioUrl(URL.createObjectURL(file));
      setResults(null);
      setError(null);
      const nameParts = file.name.replace(/\.[^/.]+$/, "").split(" - ");
      setMetadata({
        artist: nameParts[0] || "Desconocido",
        title: nameParts[1] || nameParts[0] || "Canción"
      });
    } else {
      setError("Por favor, sube un archivo de audio válido (MP3, WAV, etc.)");
    }
  };

  const setupAudioContext = () => {
    if (!audioContextRef.current && audioRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      analyserRef.current = audioContextRef.current.createAnalyser();
      analyserRef.current.fftSize = 256;
      sourceRef.current = audioContextRef.current.createMediaElementSource(audioRef.current);
      sourceRef.current.connect(analyserRef.current);
      analyserRef.current.connect(audioContextRef.current.destination);
    }
  };

  const togglePlayback = () => {
    if (!audioUrl || !audioRef.current) return;
    setupAudioContext();
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
      drawVisualizer();
    }
    setIsPlaying(!isPlaying);
  };

  const drawVisualizer = () => {
    if (!analyserRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyserRef.current.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const renderFrame = () => {
      animationRef.current = requestAnimationFrame(renderFrame);
      if (!analyserRef.current) return;

      analyserRef.current.getByteFrequencyData(dataArray);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const barWidth = (canvas.width / bufferLength) * 2.5;
      let barHeight;
      let x = 0;
      for (let i = 0; i < bufferLength; i++) {
        barHeight = dataArray[i] / 2;
        ctx.fillStyle = `rgb(${i * 2}, ${255 - i * 2}, 150)`;
        ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);
        x += barWidth + 1;
      }
    };
    renderFrame();
  };

  // Función genérica de llamada con Exponential Backoff
  const fetchWithRetry = async (url: string, options: RequestInit, maxRetries = 5) => {
    let retries = 0;
    while (retries < maxRetries) {
      try {
        const response = await fetch(url, options);
        if (response.ok) return await response.json();
        if (response.status === 429 || response.status >= 500) {
          throw new Error("Retryable error");
        }
        const errorData = await response.json();
        throw new Error(errorData.error?.message || "Error en la API");
      } catch (e: any) {
        retries++;
        if (retries >= maxRetries) throw e;
        await new Promise(r => setTimeout(r, Math.pow(2, retries - 1) * 1000));
      }
    }
  };

  const analyzeChords = async () => {
    if (!audioFile) return;
    if (aiProvider === 'openai' && !openAiKey) {
      setError("Por favor, introduce tu API Key de OpenAI en la configuración.");
      setShowConfig(true);
      return;
    }

    setAnalyzing(true);
    setError(null);

    const systemPrompt = `Eres un experto en teoría musical. Analiza la información y devuelve un JSON con: 'chords' (string de progresión), 'key' (tonalidad), 'tempo' (BPM), y 'explanation' (proceso técnico).`;
    const userPrompt = `Analiza los acordes para: "${metadata.title}" de "${metadata.artist}". Proporciona una progresión probable basada en el estilo.`;

    try {
      let resultData;
      if (aiProvider === 'gemini') {
        const data = await fetchWithRetry(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-preview:generateContent?key=${geminiApiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: userPrompt }] }],
              systemInstruction: { parts: [{ text: systemPrompt }] },
              generationConfig: { responseMimeType: "application/json" }
            })
          }
        );
        resultData = JSON.parse(data.candidates[0].content.parts[0].text);
      } else {
        // Lógica para OpenAI
        const data = await fetchWithRetry(
          'https://api.openai.com/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${openAiKey}`
            },
            body: JSON.stringify({
              model: "gpt-4o",
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt }
              ],
              response_format: { type: "json_object" }
            })
          }
        );
        resultData = JSON.parse(data.choices[0].message.content);
      }
      setResults(resultData);
    } catch (err: any) {
      setError(`Error: ${err.message}`);
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8 font-sans">
      <div className="max-w-4xl mx-auto">
        <header className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-600 rounded-2xl shadow-lg shadow-indigo-500/20">
              <Music className="w-8 h-8 text-white" />
            </div>
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-100 m-0">ChordVision AI</h1>
              <p className="text-slate-400 text-sm italic m-0">Multi-Model Chord Detection</p>
            </div>
          </div>
          <button
            onClick={() => setShowConfig(!showConfig)}
            className="p-2 hover:bg-slate-800 rounded-full transition-colors"
          >
            <Settings className={`w-6 h-6 ${showConfig ? 'text-indigo-400' : 'text-slate-500'}`} />
          </button>
        </header>

        {showConfig && (
          <div className="mb-6 p-6 bg-slate-900 border border-indigo-500/30 rounded-2xl animate-in fade-in zoom-in-95">
            <h3 className="text-sm font-bold uppercase tracking-wider text-indigo-400 mb-4 flex items-center gap-2">
              <Settings className="w-4 h-4" /> Configuración de Inteligencia Artificial
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-500 mb-2 font-bold uppercase">Proveedor</label>
                <div className="flex p-1 bg-slate-950 rounded-lg border border-slate-800">
                  <button
                    onClick={() => setAiProvider('gemini')}
                    className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${aiProvider === 'gemini' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-500 hover:text-slate-300'}`}
                  >
                    Gemini 2.5
                  </button>
                  <button
                    onClick={() => setAiProvider('openai')}
                    className={`flex-1 py-2 text-xs font-bold rounded-md transition-all ${aiProvider === 'openai' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-500 hover:text-slate-300'}`}
                  >
                    OpenAI GPT-4o
                  </button>
                </div>
              </div>
              {aiProvider === 'openai' && (
                <div className="animate-in slide-in-from-right-2">
                  <label className="block text-xs text-slate-500 mb-2 font-bold uppercase">OpenAI API Key</label>
                  <div className="relative">
                    <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input
                      type="password"
                      value={openAiKey}
                      onChange={(e) => setOpenAiKey(e.target.value)}
                      placeholder="sk-..."
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg py-2 pl-10 pr-4 text-sm focus:border-indigo-500 outline-none transition-all"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1 space-y-6">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-sm">
              <label className="block mb-4 text-sm font-medium text-slate-300">Cargar Audio</label>
              <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" id="audio-upload" />
              <label htmlFor="audio-upload" className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-slate-700 rounded-xl cursor-pointer hover:border-indigo-500 hover:bg-slate-800/50 transition-all group">
                <Upload className="w-8 h-8 mb-2 text-slate-500 group-hover:text-indigo-400" />
                <span className="text-xs text-slate-500 group-hover:text-slate-300">Seleccionar canción</span>
              </label>

              {audioFile && (
                <div className="mt-6 p-4 bg-slate-800/50 rounded-xl border border-slate-700">
                  <p className="text-sm font-semibold truncate">{metadata.title}</p>
                  <p className="text-xs text-slate-500 mb-4">{metadata.artist}</p>
                  <button onClick={togglePlayback} className="w-full flex items-center justify-center gap-2 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors font-medium text-sm">
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    {isPlaying ? "Pausar" : "Escuchar"}
                  </button>
                </div>
              )}
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-xs font-bold uppercase text-slate-500 mb-4 flex items-center gap-2 tracking-widest">
                <Info className="w-4 h-4" /> Motor Activo
              </h3>
              <div className="flex items-center gap-3 p-3 bg-slate-950 rounded-xl border border-slate-800">
                <div className={`w-2 h-2 rounded-full animate-pulse ${aiProvider === 'gemini' ? 'bg-blue-400' : 'bg-emerald-400'}`} />
                <span className="text-sm font-medium text-slate-300 capitalize">{aiProvider}</span>
              </div>
            </div>
          </div>

          <div className="md:col-span-2 space-y-6">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 h-64 relative overflow-hidden shadow-inner flex items-center justify-center">
              <canvas ref={canvasRef} className="w-full h-full absolute inset-0 z-0" width={800} height={200} />
              {!audioUrl && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 backdrop-blur-sm z-10">
                  <p className="text-slate-500 text-sm">Carga audio para ver el espectrograma</p>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <button
                disabled={!audioFile || analyzing}
                onClick={analyzeChords}
                className={`w-full py-4 rounded-2xl flex items-center justify-center gap-3 font-bold text-lg transition-all shadow-lg ${!audioFile || analyzing
                    ? 'bg-slate-800 text-slate-600 cursor-not-allowed'
                    : 'bg-gradient-to-r from-indigo-600 to-violet-600 hover:scale-[1.02] text-white shadow-indigo-500/20'
                  }`}
              >
                {analyzing ? (
                  <div className="flex items-center gap-3 italic"><div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Procesando armonía...</div>
                ) : (
                  <><Sparkles className="w-6 h-6" /> Analizar con {aiProvider === 'gemini' ? 'Gemini' : 'GPT-4o'}</>
                )}
              </button>

              {error && (
                <div className="p-4 bg-red-500/10 border border-red-500/50 rounded-xl flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                  <p className="text-sm text-red-200">{error}</p>
                </div>
              )}

              {results && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-6 animate-in slide-in-from-bottom-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold flex items-center gap-2 m-0 text-slate-100">
                      <BarChart2 className="w-5 h-5 text-indigo-400" /> Resultados
                    </h2>
                    <div className="flex gap-2">
                      <span className="px-3 py-1 bg-indigo-500/20 text-indigo-400 rounded-full text-xs font-bold border border-indigo-500/30">TONO: {results.key}</span>
                      <span className="px-3 py-1 bg-emerald-500/20 text-emerald-400 rounded-full text-xs font-bold border border-emerald-500/30">BPM: {results.tempo}</span>
                    </div>
                  </div>
                  <div className="p-5 bg-slate-800/50 rounded-xl border border-slate-700">
                    <p className="text-xs text-slate-500 uppercase tracking-widest mb-3 font-bold">Progresión Armónica</p>
                    <p className="text-2xl font-mono font-bold text-indigo-300 tracking-wider leading-relaxed">{results.chords}</p>
                  </div>
                  <div className="text-sm text-slate-400 border-t border-slate-800 pt-4 leading-relaxed italic">
                    {results.explanation}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <audio ref={audioRef} src={audioUrl || undefined} onEnded={() => setIsPlaying(false)} className="hidden" />
    </div>
  );
};

export default App;
