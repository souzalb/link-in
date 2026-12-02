"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeScannerState, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckCircle2, XCircle, Camera, Loader2, AlertTriangle } from "lucide-react";
import { ScannerSession, type ScanResult, type ScannerSnapshot } from "./scanner-session";

interface QRScannerProps {
  onScanSuccess: (decodedText: string) => Promise<ScanResult>;
}

export function QRScanner({ onScanSuccess }: QRScannerProps) {
  const readerId = `reader-${useId().replace(/:/g, "")}`;
  const readerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<ScannerSession | null>(null);
  const validateRef = useRef(onScanSuccess);
  const [state, setState] = useState<ScannerSnapshot>({ phase: "idle", result: null });

  useEffect(() => { validateRef.current = onScanSuccess; }, [onScanSuccess]);

  useEffect(() => {
    let cameraNumber = 0;
    const session = new ScannerSession(() => {
      const host = readerRef.current;
      if (!host) throw new Error("Scanner unavailable");
      // Isolate each camera's DOM so late cleanup cannot erase a newer session.
      const element = document.createElement("div");
      element.id = `${readerId}-${++cameraNumber}`;
      element.className = "w-full";
      host.appendChild(element);
      const scanner = new Html5Qrcode(element.id, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        verbose: false,
      });
      return {
        start: async (onDecode) => { await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: (width, height) => {
            const size = Math.floor(Math.min(width, height) * 0.7);
            return { width: size, height: size };
          }, aspectRatio: 1 },
          onDecode,
          () => {}, // No QR in a frame is normal, not an operational failure.
        ); },
        dispose: async () => {
          const streams = Array.from(element.querySelectorAll("video"))
            .map((video) => video.srcObject)
            .filter((stream): stream is MediaStream => stream instanceof MediaStream);
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            if (scanner.getState() !== Html5QrcodeScannerState.NOT_STARTED) {
              await Promise.race([
                scanner.stop(),
                new Promise<never>((_, reject) => {
                  timer = setTimeout(() => reject(new Error("Camera stop timeout")), 5000);
                }),
              ]);
            }
          } finally {
            if (timer) clearTimeout(timer);
            streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
            try { scanner.clear(); } catch { /* The detached host is removed below. */ }
            element.remove();
          }
        },
      };
    }, (text) => validateRef.current(text), setState);
    sessionRef.current = session;
    const onVisibilityChange = () => {
      if (document.hidden) void session.stop();
    };
    const onPageHide = () => { void session.stop(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      sessionRef.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      void session.dispose();
    };
  }, [readerId]);

  const { phase, result } = state;
  const busy = phase === "starting" || phase === "stopping" || phase === "validating";

  return (
    <div className="relative flex w-full max-w-md flex-col items-center gap-4" aria-busy={busy}>
      {/* Keep a measurable camera host even while a result is displayed. */}
      <Card className={`w-full overflow-hidden rounded-3xl border-white/10 bg-black p-0 ${result ? "pointer-events-none invisible absolute left-0 top-0" : "relative"}`} aria-hidden={!!result}>
        <div ref={readerRef} id={readerId} className="aspect-square w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
      </Card>
      <div role="status" aria-live="polite" className="w-full">
        {busy && <p className="flex items-center justify-center gap-2 py-3 text-sm text-zinc-300"><Loader2 className="size-5 animate-spin" />{phase === "starting" ? "Iniciando câmera..." : phase === "stopping" ? "Encerrando câmera..." : "Conferindo ingresso. Aguarde a confirmação."}</p>}
        {result && (
          <Card className={`flex flex-col items-center gap-5 rounded-3xl p-8 text-center ${result.success ? "border-green-500/30 bg-green-500/10" : result.technical ? "border-amber-500/30 bg-amber-500/10" : "border-red-500/30 bg-red-500/10"}`}>
            {result.success ? <CheckCircle2 className="size-20 text-green-400" /> : result.technical ? <AlertTriangle className="size-20 text-amber-400" /> : <XCircle className="size-20 text-red-400" />}
            <h2 className="text-2xl font-bold">{result.success ? "VALIDADO!" : result.technical ? "VALIDAÇÃO NÃO CONFIRMADA" : "ENTRADA NÃO AUTORIZADA"}</h2>
            <p className="text-base leading-relaxed text-zinc-300">{result.message}</p>
            <Button onClick={() => void sessionRef.current?.start()} className="h-14 w-full rounded-2xl bg-white/10 text-white hover:bg-white/20">{result.technical ? "Tentar novamente" : "Escanear próximo"}</Button>
          </Card>
        )}
      </div>
      {phase === "idle" && <Button onClick={() => void sessionRef.current?.start()} className="h-14 w-full rounded-2xl"><Camera className="mr-2 size-5" />Iniciar scanner</Button>}
      {(phase === "scanning" || phase === "starting") && <Button onClick={() => void sessionRef.current?.stop()} variant="destructive" className="h-14 w-full rounded-2xl">Parar scanner</Button>}
    </div>
  );
}
