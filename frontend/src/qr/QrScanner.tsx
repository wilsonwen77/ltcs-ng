// T4：QR 掃描薄 React 元件——包住 qrScanner.ts 純邏輯。
// 僅提供相機預覽＋前/後鏡頭切換鈕＋fallback 提示；刻意不掛進任何既有路由。
// 所有相依性（getUserMedia、BarcodeDetector、白名單）皆可由 props 注入，便於展示與測試。

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  QrScanner as QrScannerCore,
  QR_ERROR,
  QrError,
  type FacingMode,
  type FallbackReason,
  type QrScannerDeps,
  type ScanOk,
} from './qrScanner';

/** 元件 props：皆選填，對應核心相依性＋掃描間隔＋結果回呼。 */
export interface QrScannerViewProps extends QrScannerDeps {
  /** 連續偵測間隔（毫秒）；預設 400ms。設 0 或負值則不自動輪詢。 */
  readonly intervalMs?: number;
  /** 成功解析（通過白名單）時回呼。 */
  readonly onResult?: (result: ScanOk) => void;
  /** 偵測到非白名單格式（QR_FORMAT_REJECTED）時回呼。 */
  readonly onRejected?: (format: string) => void;
}

// fallback 原因對應的繁中提示文字。
const FALLBACK_TEXT: Record<FallbackReason, string> = {
  no_barcode_detector: '此裝置不支援原生掃碼，請改用原生掃描 App 或手動輸入。',
  permission_denied: '相機權限被拒，請於系統設定開啟相機權限後重試。',
  camera_error: '無法開啟相機，請確認鏡頭未被占用後重試。',
};

/** QR 掃描預覽元件（薄殼，不含業務邏輯）。 */
export function QrScannerView(props: QrScannerViewProps): JSX.Element {
  const { intervalMs = 400, onResult, onRejected, ...deps } = props;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const coreRef = useRef<QrScannerCore | null>(null);
  const [facing, setFacing] = useState<FacingMode>(deps.facingMode ?? 'environment');
  const [fallback, setFallback] = useState<FallbackReason | null>(null);
  const [lastValue, setLastValue] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);

  // 綁定串流到 video 並啟動相機；回傳是否成功（供輪詢判斷）。
  const startCamera = useCallback(async (): Promise<boolean> => {
    const core = coreRef.current;
    if (core === null) {
      return false;
    }
    const outcome = await core.start();
    if (outcome.fallback) {
      setFallback(outcome.reason);
      return false;
    }
    setFallback(null);
    const video = videoRef.current;
    if (video !== null) {
      video.srcObject = outcome.stream;
    }
    return true;
  }, []);

  // 建立核心實例並啟動；卸載時釋放相機。
  useEffect(() => {
    const core = new QrScannerCore(deps);
    coreRef.current = core;
    core.setFacingMode(facing);

    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    void startCamera().then((ok) => {
      if (!ok || cancelled || intervalMs <= 0) {
        return;
      }
      timer = setInterval(() => {
        const video = videoRef.current;
        if (video === null) {
          return;
        }
        void core
          .detect(video)
          .then((result) => {
            if (result === null || result.fallback) {
              return;
            }
            setLastValue(result.value);
            setRejected(null);
            onResult?.(result);
          })
          .catch((err: unknown) => {
            if (err instanceof QrError && err.code === QR_ERROR.FORMAT_REJECTED) {
              setRejected('非白名單格式');
              onRejected?.(String((err as QrError).message));
              return;
            }
            // 其他非預期錯誤不中斷輪詢，僅記錄於主控台。
            console.error('[QrScannerView] detect 失敗', err);
          });
      }, intervalMs);
    });

    return () => {
      cancelled = true;
      if (timer !== null) {
        clearInterval(timer);
      }
      core.stop();
    };
    // deps 由 props 展開，僅在 facing/intervalMs/回呼變動時重建；以 facing 為主要重啟訊號。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing, intervalMs]);

  // 切換前/後鏡頭：更新 state 觸發 effect 重啟相機。
  const onToggle = useCallback(() => {
    setFacing((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }, []);

  return (
    <div className="qr-scanner" data-testid="qr-scanner">
      <video ref={videoRef} autoPlay playsInline muted aria-label="QR 相機預覽" />
      <div className="qr-scanner__controls">
        <button type="button" onClick={onToggle} data-testid="qr-toggle-facing">
          {facing === 'environment' ? '切換前鏡頭' : '切換後鏡頭'}
        </button>
        <span data-testid="qr-facing-label">{facing === 'environment' ? '後鏡頭' : '前鏡頭'}</span>
      </div>
      {fallback !== null && (
        <p className="qr-scanner__fallback" role="alert" data-testid="qr-fallback">
          {FALLBACK_TEXT[fallback]}
        </p>
      )}
      {rejected !== null && (
        <p className="qr-scanner__rejected" role="alert" data-testid="qr-rejected">
          {rejected}
        </p>
      )}
      {lastValue !== null && (
        <p className="qr-scanner__result" data-testid="qr-result">
          {lastValue}
        </p>
      )}
    </div>
  );
}

export default QrScannerView;
