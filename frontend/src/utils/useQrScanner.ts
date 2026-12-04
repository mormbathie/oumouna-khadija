import { useEffect, useRef, useState, type RefObject } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';

type Zoom = { min: number; max: number; step: number; value: number };

/**
 * Fast QR scanning for the attendance pages:
 * - the phone's own barcode detector when available (much faster on Android), else ZXing limited
 *   to QR codes and trying ten times a second instead of twice;
 * - a sharp rear camera with continuous focus, a torch and a zoom when the phone offers them;
 * - the same code read twice in a row within 2.5 s is ignored.
 */
export function useQrScanner(video: RefObject<HTMLVideoElement | null>, active: boolean, onText: (text: string) => void, onError: (error: any) => void) {
  const [torch, setTorch] = useState<boolean | null>(null);
  const [zoom, setZoomState] = useState<Zoom | null>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const handlers = useRef({ onText, onError });
  handlers.current = { onText, onError };

  useEffect(() => {
    if (!active || !video.current) return;
    const element = video.current;
    let disposed = false, timer = 0, stream: MediaStream | null = null, zxing: { stop: () => void } | null = null;
    let last = '', lastAt = 0;
    const emit = (text: string) => {
      const now = Date.now();
      if (!text || (text === last && now - lastAt < 2500)) return;
      last = text; lastAt = now;
      if (navigator.vibrate) navigator.vibrate(60);
      handlers.current.onText(text);
    };
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 },
        advanced: [{ focusMode: 'continuous' } as any],
      } });
      if (disposed) { stream.getTracks().forEach(item => item.stop()); return; }
      const [videoTrack] = stream.getVideoTracks();
      track.current = videoTrack;
      const capabilities: any = videoTrack.getCapabilities?.() || {};
      setTorch(capabilities.torch ? false : null);
      setZoomState(capabilities.zoom ? { min: capabilities.zoom.min, max: Math.min(capabilities.zoom.max, 5), step: capabilities.zoom.step || 0.1, value: (videoTrack.getSettings() as any).zoom || capabilities.zoom.min } : null);
      const Detector = (window as any).BarcodeDetector;
      const native = Detector && (await Detector.getSupportedFormats?.().catch(() => []))?.includes('qr_code');
      if (native) {
        element.srcObject = stream;
        await element.play().catch(() => undefined);
        const detector = new Detector({ formats: ['qr_code'] });
        const tick = async () => {
          if (disposed) return;
          try {
            if (element.readyState >= 2) {
              const codes = await detector.detect(element);
              if (codes?.[0]?.rawValue) emit(codes[0].rawValue);
            }
          } catch { /* a frame that cannot be read is skipped */ }
          if (!disposed) timer = window.setTimeout(tick, 90);
        };
        void tick();
      } else {
        const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 100, delayBetweenScanSuccess: 500 });
        zxing = await reader.decodeFromStream(stream, element, result => { if (result && !disposed) emit(result.getText()); });
        if (disposed) zxing.stop();
      }
    })().catch(error => { if (!disposed) handlers.current.onError(error); });
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      zxing?.stop();
      stream?.getTracks().forEach(item => item.stop());
      track.current = null;
      element.srcObject = null;
      setTorch(null); setZoomState(null);
    };
  }, [active, video]);

  const toggleTorch = async () => {
    if (!track.current || torch === null) return;
    try { await track.current.applyConstraints({ advanced: [{ torch: !torch } as any] }); setTorch(!torch); } catch { setTorch(null); }
  };
  const setZoom = async (value: number) => {
    if (!track.current || !zoom) return;
    try { await track.current.applyConstraints({ advanced: [{ zoom: value } as any] }); setZoomState({ ...zoom, value }); } catch { /* zoom refused by the camera */ }
  };
  return { torch, toggleTorch, zoom, setZoom };
}
