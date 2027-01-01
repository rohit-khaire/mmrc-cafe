import { describe, expect, it } from 'vitest';
import { detectIosSafari } from '../src/pwa.ts';

describe('detectIosSafari', () => {
  it('detects iPhone Safari when not installed', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    expect(detectIosSafari(ua, 5, false)).toBe(true);
  });

  it('detects iPadOS desktop-mode Safari when not installed', () => {
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
    expect(detectIosSafari(ua, 5, false)).toBe(true);
  });

  it('returns false when already running standalone', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    expect(detectIosSafari(ua, 5, true)).toBe(false);
  });

  it('returns false for Chrome on iOS and Android/desktop browsers', () => {
    const iosChrome = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1';
    const androidChrome = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15';
    expect(detectIosSafari(iosChrome, 5, false)).toBe(false);
    expect(detectIosSafari(androidChrome, 5, false)).toBe(false);
    expect(detectIosSafari(macSafari, 0, false)).toBe(false);
  });
});
