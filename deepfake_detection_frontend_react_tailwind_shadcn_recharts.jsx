import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Upload,
  Video as VideoIcon,
  Image as ImageIcon,
  ShieldAlert,
  CheckCircle2,
  Loader2,
  Trash2,
  Play,
  Pause,
  Gauge
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
  Area,
} from "recharts";

// === Utility helpers ===
const bytesToSize = (bytes) => {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
};

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// === Types (JSDoc style for clarity) ===
/** @typedef {{ ts: number, dataUrl: string }} Frame */
/** @typedef {{ ts: number, score: number, explanation?: string }} FrameScore */

// === Main Component ===
export default function DeepfakeDetectorApp() {
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [isImage, setIsImage] = useState(false);
  const [frames, setFrames] = useState(/** @type {Frame[]} */([]));
  const [scores, setScores] = useState(/** @type {FrameScore[]} */([]));
  const [status, setStatus] = useState("idle"); // idle | extracting | analyzing | done | error
  const [progress, setProgress] = useState(0);
  const [mockMode, setMockMode] = useState(true); // toggle to simulate backend
  const [threshold, setThreshold] = useState(0.5);
  const [error, setError] = useState("");
  const [autoplay, setAutoplay] = useState(false);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const isVideo = useMemo(() => !!file && file.type.startsWith("video"), [file]);

  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    setIsImage(file.type.startsWith("image"));
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const onSelectFile = (e) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setFrames([]);
      setScores([]);
      setStatus("idle");
      setError("");
    }
  };

  const clearAll = () => {
    setFile(null);
    setUrl("");
    setFrames([]);
    setScores([]);
    setProgress(0);
    setStatus("idle");
    setError("");
  };

  // Extract frames from <video> at a fixed interval
  const extractFrames = async ({ fps = 2, maxFrames = 64 } = {}) => {
    if (!videoRef.current) return [];
    setStatus("extracting");
    setProgress(0);
    /** @type {HTMLVideoElement} */
    const video = videoRef.current;
    /** @type {HTMLCanvasElement} */
    const canvas = canvasRef.current;

    // Ensure metadata is loaded
    if (video.readyState < 1) {
      await new Promise((res) => video.addEventListener("loadedmetadata", res, { once: true }));
    }

    const duration = video.duration; // in seconds
    const total = Math.min(Math.floor(duration * fps), maxFrames);

    if (total <= 0) {
      setError("Could not extract frames from this video.");
      setStatus("error");
      return [];
    }

    // Size canvas to video
    const width = video.videoWidth;
    const height = video.videoHeight;
    canvas.width = width;
    canvas.height = height;

    /** @type {Frame[]} */
    const extracted = [];

    for (let i = 0; i < total; i++) {
      const ts = (i / total) * duration; // seconds
      video.currentTime = ts;
      // Wait for seek
      await new Promise((res) => video.addEventListener("seeked", res, { once: true }));
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      extracted.push({ ts, dataUrl });
      setProgress(Math.round(((i + 1) / total) * 100));
      // Slight pause to keep UI responsive
      await sleep(10);
    }

    setFrames(extracted);
    setStatus("idle");
    return extracted;
  };

  // Analyze frames: call backend API or mock
  const analyzeFrames = async (inFrames) => {
    try {
      setStatus("analyzing");
      setProgress(0);

      /** @type {FrameScore[]} */
      let out = [];

      if (mockMode) {
        // Simulate meaningful scores: add a fake spike in the middle
        const n = inFrames.length || (isImage ? 1 : 16);
        out = new Array(n).fill(0).map((_, i) => {
          const x = i / Math.max(1, n - 1);
          // Signal with slight bump around 0.45-0.6
          const spike = Math.exp(-((x - 0.52) ** 2) / 0.001) * 0.6;
          const noise = 0.15 * (Math.sin(i * 1.7) + Math.random() * 0.5);
          const base = 0.25 + noise;
          return { ts: inFrames[i]?.ts ?? i, score: Math.max(0, Math.min(1, base + spike)) };
        });
        for (let i = 0; i < out.length; i++) {
          setProgress(Math.round(((i + 1) / out.length) * 100));
          await sleep(8);
        }
      } else {
        // Real backend call: chunk frames to avoid huge payloads
        const endpoint = "/api/analyze"; // <- replace with your server URL
        const chunkSize = 12;
        for (let i = 0; i < inFrames.length; i += chunkSize) {
          const chunk = inFrames.slice(i, i + chunkSize);
          const payload = {
            frames: chunk.map((f) => ({ ts: f.ts, image: f.dataUrl })),
            // Optional model settings:
            options: { detector: "xception+freq", return_explanations: true },
          };
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error(`Backend error ${res.status}`);
          const data = await res.json();
          // Expect: { results: [{ ts, score, explanation? }, ...] }
          out = out.concat(data.results || []);
          setProgress(Math.round(((i + chunkSize) / inFrames.length) * 100));
        }
      }

      setScores(out);
      setStatus("done");
    } catch (e) {
      console.error(e);
      setError(e.message || "Analysis failed");
      setStatus("error");
    }
  };

  const runPipeline = async () => {
    setError("");
    if (!file) {
      setError("Please upload an image or video first.");
      return;
    }

    if (isImage) {
      // Single-frame path
      const img = new Image();
      img.src = url;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });
      // Draw to canvas to create a JPEG dataUrl
      const canvas = canvasRef.current;
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
      const f = [{ ts: 0, dataUrl }];
      setFrames(f);
      await analyzeFrames(f);
    } else {
      const f = await extractFrames({ fps: 2, maxFrames: 64 });
      if (f.length) await analyzeFrames(f);
    }
  };

  const chartData = useMemo(() => {
    if (!scores.length) return [];
    return scores.map((s, i) => ({
      index: i,
      ts: s.ts,
      score: Number(s.score?.toFixed?.(3) ?? s.score),
    }));
  }, [scores]);

  const verdict = useMemo(() => {
    if (!scores.length) return null;
    const mean = scores.reduce((a, b) => a + b.score, 0) / scores.length;
    const max = Math.max(...scores.map((s) => s.score));
    const isSus = max >= threshold || mean >= threshold + 0.15;
    return { mean, max, isSus };
  }, [scores, threshold]);

  const handlePlayPause = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
    } else {
      videoRef.current.pause();
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-slate-100 p-6">
      <div className="mx-auto max-w-6xl">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="mb-6">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight flex items-center gap-3">
            <Gauge className="h-8 w-8" /> Deepfake Detection Demo
          </h1>
          <p className="text-slate-400 mt-1">Upload an image or video. We’ll extract frames in-browser and send them to your deepfake detector API. Toggle mock mode to demo without a backend.</p>
        </motion.div>

        {/* Controls Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader>
              <CardTitle className="text-lg">1) Upload Media</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-3">
                <Input type="file" accept="video/*,image/*" onChange={onSelectFile} className="cursor-pointer" />
                <Button variant="secondary" onClick={clearAll} disabled={!file} className="gap-2">
                  <Trash2 className="h-4 w-4" /> Clear
                </Button>
              </div>
              {file && (
                <div className="mt-3 text-sm text-slate-400">
                  <div className="flex items-center gap-2">
                    {isVideo ? <VideoIcon className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
                    <span className="font-medium text-slate-200 truncate">{file.name}</span>
                  </div>
                  <div className="mt-1">{bytesToSize(file.size)} • {file.type}</div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader>
              <CardTitle className="text-lg">2) Settings</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <Label htmlFor="mock">Mock mode</Label>
                <div className="flex items-center gap-2">
                  <Badge variant={mockMode ? "default" : "secondary"}>{mockMode ? "On" : "Off"}</Badge>
                  <Switch id="mock" checked={mockMode} onCheckedChange={setMockMode} />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="thres">Alert threshold</Label>
                <input
                  id="thres"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="w-40"
                />
                <Badge variant="outline">{(threshold * 100).toFixed(0)}%</Badge>
              </div>
              <Button onClick={runPipeline} disabled={!file || status === "extracting" || status === "analyzing"} className="w-full gap-2">
                {status === "extracting" || status === "analyzing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {status === "extracting" ? "Extracting frames…" : status === "analyzing" ? "Analyzing…" : "Run Analysis"}
              </Button>
              {(status === "extracting" || status === "analyzing") && (
                <Progress value={progress} className="h-2" />
              )}
            </CardContent>
          </Card>

          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader>
              <CardTitle className="text-lg">3) Verdict</CardTitle>
            </CardHeader>
            <CardContent>
              {!verdict && <p className="text-slate-400">No results yet.</p>}
              {verdict && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    {verdict.isSus ? (
                      <ShieldAlert className="h-5 w-5 text-red-400" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    )}
                    <span className={`font-semibold ${verdict.isSus ? "text-red-300" : "text-emerald-300"}`}>
                      {verdict.isSus ? "Potentially manipulated" : "Likely authentic"}
                    </span>
                  </div>
                  <div className="text-sm text-slate-400">
                    <div>Max score: <span className="text-slate-200 font-medium">{(verdict.max * 100).toFixed(1)}%</span></div>
                    <div>Mean score: <span className="text-slate-200 font-medium">{(verdict.mean * 100).toFixed(1)}%</span></div>
                    <div>Threshold: <span className="text-slate-200 font-medium">{(threshold * 100).toFixed(0)}%</span></div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Preview + Frames */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
          <Card className="bg-slate-900/60 border-slate-800 overflow-hidden">
            <CardHeader>
              <CardTitle className="text-lg">Media Preview</CardTitle>
            </CardHeader>
            <CardContent>
              {!file && <p className="text-slate-400">Select an image or video to begin.</p>}
              {file && isImage && (
                <img src={url} alt="uploaded" className="w-full rounded-xl border border-slate-800" />
              )}
              {file && isVideo && (
                <div>
                  <video ref={videoRef} src={url} controls={true} className="w-full rounded-xl border border-slate-800" onPlay={() => setAutoplay(true)} />
                  <div className="flex items-center gap-2 mt-2">
                    <Button variant="secondary" size="sm" onClick={handlePlayPause} className="gap-2"><Play className="h-4 w-4" /> Play/Pause</Button>
                    <div className="text-xs text-slate-400">Tip: We capture frames at ~2 fps up to 64 frames for speed.</div>
                  </div>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </CardContent>
          </Card>

          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader>
              <CardTitle className="text-lg">Detection Timeline</CardTitle>
            </CardHeader>
            <CardContent className="h-72">
              {!chartData.length ? (
                <div className="text-slate-400">Run analysis to see frame-by-frame scores.</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                    <XAxis dataKey="index" tick={{ fill: "currentColor" }} stroke="currentColor" />
                    <YAxis domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} tick={{ fill: "currentColor" }} stroke="currentColor" />
                    <Tooltip formatter={(v) => `${Math.round(v * 100)}%`} labelFormatter={(i) => `Frame ${i}`} contentStyle={{ background: "#0f172a", border: "1px solid #1f2937", borderRadius: 12 }} />
                    <ReferenceLine y={threshold} strokeWidth={1.5} strokeDasharray="4 4" />
                    <Area type="monotone" dataKey="score" fillOpacity={0.15} />
                    <Line type="monotone" dataKey="score" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Frames Gallery */}
        <Card className="bg-slate-900/60 border-slate-800 mb-6">
          <CardHeader>
            <CardTitle className="text-lg">Frames ({frames.length || 0})</CardTitle>
          </CardHeader>
          <CardContent>
            {!frames.length ? (
              <p className="text-slate-400">No frames extracted yet. Upload a video and run analysis.</p>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {frames.map((f, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.01 }} className="relative group">
                    <img src={f.dataUrl} alt={`frame-${i}`} className="w-full h-28 object-cover rounded-xl border border-slate-800" />
                    {scores[i] && (
                      <Badge className={`absolute top-2 right-2 ${scores[i].score >= threshold ? "bg-red-600" : "bg-emerald-600"}`}>
                        {(scores[i].score * 100).toFixed(0)}%
                      </Badge>
                    )}
                    <div className="absolute bottom-1 left-2 text-[10px] text-slate-300 bg-slate-900/70 rounded px-1 py-0.5">{f.ts.toFixed(2)}s</div>
                  </motion.div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Alert className="bg-slate-900/60 border-slate-800">
          <AlertTitle className="flex items-center gap-2"><ShieldAlert className="h-4 w-4" /> Important</AlertTitle>
          <AlertDescription className="text-slate-300">
            This UI is for research/demo. Deepfake scores are probabilistic and can be wrong. Use multiple signals (source, metadata, behavior) before drawing conclusions.
          </AlertDescription>
        </Alert>

        {/* Footer */}
        <div className="text-xs text-slate-500 mt-6 text-center">
          Frontend: React + Tailwind + shadcn/ui + Recharts. Backend endpoint expected at <code>/api/analyze</code>.
        </div>
      </div>
    </div>
  );
}
