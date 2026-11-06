// T4 可重播驗收：QR 掃描純邏輯單元測試（依附錄 C-low T4）。
// 以 mock 注入 getUserMedia 與 BarcodeDetector，不依賴真實相機或瀏覽器 API。
// 覆蓋：(a) facingMode 預設 environment、可切 user；(b) valid QR 解析成功；
//       (c) 非白名單格式 → QR_FORMAT_REJECTED；(d) 權限被拒/無 BarcodeDetector → fallback。

import { describe, expect, it, vi } from 'vitest';
import {
  QrScanner,
  QrError,
  QR_ERROR,
  DEFAULT_FACING_MODE,
  DEFAULT_ALLOWED_FORMATS,
  toggleFacingMode,
  assertAllowedFormat,
  type BarcodeDetectorConstructor,
  type DetectedBarcodeLike,
  type GetUserMediaFn,
} from '../qr/qrScanner';

// 建立回傳指定條碼結果的 BarcodeDetector mock 建構子。
function makeDetector(results: readonly DetectedBarcodeLike[]): {
  ctor: BarcodeDetectorConstructor;
  detect: ReturnType<typeof vi.fn>;
} {
  const detect = vi.fn(async (_source: ImageBitmapSource) => results);
  class MockBarcodeDetector {
    public constructor(_options?: { formats?: string[] }) {
      void _options;
    }
    public detect(source: ImageBitmapSource): Promise<readonly DetectedBarcodeLike[]> {
      return detect(source) as Promise<readonly DetectedBarcodeLike[]>;
    }
  }
  return { ctor: MockBarcodeDetector as unknown as BarcodeDetectorConstructor, detect };
}

// 假的相機串流（僅需 getTracks 可被 stop 呼叫）。
function fakeStream(): MediaStream {
  const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
  return { getTracks: () => [track] } as unknown as MediaStream;
}

// 一個不帶 video 來源即可呼叫 detect 的佔位來源（mock detect 不看 source）。
const dummySource = {} as unknown as ImageBitmapSource;

describe('qrScanner — facingMode 前/後鏡頭', () => {
  it('(a) 預設 environment（後鏡頭），可切換成 user（前鏡頭）', () => {
    const { ctor } = makeDetector([]);
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia: vi.fn() });

    expect(DEFAULT_FACING_MODE).toBe('environment');
    expect(scanner.facingMode).toBe('environment');

    expect(scanner.toggleFacing()).toBe('user');
    expect(scanner.facingMode).toBe('user');

    expect(scanner.toggleFacing()).toBe('environment');
    expect(scanner.facingMode).toBe('environment');

    scanner.setFacingMode('user');
    expect(scanner.facingMode).toBe('user');

    // 純函式切換
    expect(toggleFacingMode('environment')).toBe('user');
    expect(toggleFacingMode('user')).toBe('environment');
  });

  it('start：以目前 facingMode 向 getUserMedia 要求對應鏡頭', async () => {
    const { ctor } = makeDetector([]);
    const getUserMedia = vi.fn(async (_c: MediaStreamConstraints) => fakeStream());
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia });

    const r1 = await scanner.start();
    expect(r1.fallback).toBe(false);
    expect(getUserMedia.mock.calls[0]?.[0]).toMatchObject({ video: { facingMode: 'environment' } });

    scanner.toggleFacing();
    await scanner.start();
    expect(getUserMedia.mock.calls[1]?.[0]).toMatchObject({ video: { facingMode: 'user' } });
  });
});

describe('qrScanner — 解析白名單', () => {
  it('(b) mock BarcodeDetector 解析 valid QR → 成功回傳 value/format', async () => {
    const { ctor, detect } = makeDetector([{ rawValue: 'LTCS:patient:pat-1', format: 'qr_code' }]);
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia: vi.fn(async () => fakeStream()) });

    const outcome = await scanner.detect(dummySource);
    expect(outcome).not.toBeNull();
    expect(outcome).toMatchObject({ fallback: false, value: 'LTCS:patient:pat-1', format: 'qr_code' });
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('白名單內的 code_128 / ean_13 亦可通過', async () => {
    for (const format of ['code_128', 'ean_13']) {
      const { ctor } = makeDetector([{ rawValue: '4710000000001', format }]);
      const scanner = new QrScanner({ barcodeDetector: ctor });
      const outcome = await scanner.detect(dummySource);
      expect(outcome).toMatchObject({ fallback: false, format });
    }
  });

  it('無結果 → 回傳 null（非 fallback、非丟例外）', async () => {
    const { ctor } = makeDetector([]);
    const scanner = new QrScanner({ barcodeDetector: ctor });
    await expect(scanner.detect(dummySource)).resolves.toBeNull();
  });

  it('(c) 非白名單格式 → 丟 QR_FORMAT_REJECTED', async () => {
    const { ctor } = makeDetector([{ rawValue: 'x', format: 'pdf417' }]);
    const scanner = new QrScanner({ barcodeDetector: ctor });

    await expect(scanner.detect(dummySource)).rejects.toBeInstanceOf(QrError);
    await expect(scanner.detect(dummySource)).rejects.toMatchObject({ code: QR_ERROR.FORMAT_REJECTED });
  });

  it('可配置白名單：縮小為僅 qr_code 時，code_128 被拒', async () => {
    const { ctor } = makeDetector([{ rawValue: 'x', format: 'code_128' }]);
    const scanner = new QrScanner({ barcodeDetector: ctor, allowedFormats: ['qr_code'] });
    await expect(scanner.detect(dummySource)).rejects.toMatchObject({ code: QR_ERROR.FORMAT_REJECTED });
  });

  it('assertAllowedFormat：純函式層級的白名單把關', () => {
    expect(() => assertAllowedFormat('qr_code', DEFAULT_ALLOWED_FORMATS)).not.toThrow();
    expect(() => assertAllowedFormat('pdf417', DEFAULT_ALLOWED_FORMATS)).toThrowError(QrError);
  });
});

describe('qrScanner — fallback 降級', () => {
  it('(d) 無 BarcodeDetector → start/detect 皆回 fallback(no_barcode_detector)，不丟例外', async () => {
    const scanner = new QrScanner({ barcodeDetector: undefined, getUserMedia: vi.fn() });
    expect(scanner.hasBarcodeDetector).toBe(false);

    const started = await scanner.start();
    expect(started).toEqual({ fallback: true, reason: 'no_barcode_detector' });

    const detected = await scanner.detect(dummySource);
    expect(detected).toEqual({ fallback: true, reason: 'no_barcode_detector' });
  });

  it('(d) 相機權限被拒（NotAllowedError）→ start 回 fallback(permission_denied)', async () => {
    const { ctor } = makeDetector([]);
    const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    const getUserMedia: GetUserMediaFn = vi.fn(async (_c: MediaStreamConstraints) => {
      throw denied;
    });
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia });

    const started = await scanner.start();
    expect(started).toEqual({ fallback: true, reason: 'permission_denied' });
    expect(scanner.stream).toBeNull();
  });

  it('其他相機錯誤 → fallback(camera_error)', async () => {
    const { ctor } = makeDetector([]);
    const getUserMedia: GetUserMediaFn = vi.fn(async (_c: MediaStreamConstraints) => {
      throw Object.assign(new Error('busy'), { name: 'NotReadableError' });
    });
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia });
    await expect(scanner.start()).resolves.toEqual({ fallback: true, reason: 'camera_error' });
  });

  it('stop：釋放串流的所有 track', async () => {
    const { ctor } = makeDetector([]);
    const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
    const stream = { getTracks: () => [track] } as unknown as MediaStream;
    const scanner = new QrScanner({ barcodeDetector: ctor, getUserMedia: vi.fn(async () => stream) });

    await scanner.start();
    expect(scanner.stream).not.toBeNull();
    scanner.stop();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(scanner.stream).toBeNull();
  });
});
