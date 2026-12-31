import QrScanner from 'qr-scanner';
import { CameraOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Loading, Notice, PageTitle } from '../ui/display.tsx';
import { readPayToken } from './payToken.ts';

export function Scan() {
  const video = useRef<HTMLVideoElement>(null);
  const navigate = useNavigate();
  const [state, setState] = useState<'starting' | 'scanning' | 'no-camera'>('starting');
  const [wrongCode, setWrongCode] = useState(false);

  useEffect(() => {
    const scanner = new QrScanner(video.current!, ({ data }) => {
      const token = readPayToken(data);
      if (!token) return setWrongCode(true);
      scanner.stop();
      navigate(`/pay/${token}`);
    }, {
      returnDetailedScanResult: true, highlightScanRegion: true, highlightCodeOutline: true, preferredCamera: 'environment',
      // Reads everything that is visible. By default it ignores the edges, so a code held close is never read.
      calculateScanRegion: ({ videoWidth, videoHeight }) => {
        const side = Math.min(videoWidth, videoHeight);
        return { x: (videoWidth - side) / 2, y: (videoHeight - side) / 2, width: side, height: side, downScaledWidth: 800, downScaledHeight: 800 };
      },
    });
    let left = false;
    scanner.start().then(() => !left && setState('scanning'), () => !left && setState('no-camera'));
    return () => {
      left = true;
      scanner.destroy();
    };
  }, [navigate]);

  return (
    <div className="mx-auto max-w-md">
      <PageTitle title="Scan & Order" note="Point your camera at the QR code on the counter" />
      <div className={`relative aspect-square overflow-hidden rounded-3xl bg-ink ${state === 'no-camera' ? 'hidden' : ''}`}>
        <video ref={video} muted playsInline className="size-full object-cover" />
        {state === 'starting' && <div className="absolute inset-0 flex items-center justify-center [&_*]:text-white"><Loading label="Starting the camera" /></div>}
      </div>
      {wrongCode && state === 'scanning' && <Notice tone="wait" className="mt-4">That isn't an MMRC Café code. Scan the QR code on the café counter.</Notice>}
      {state === 'no-camera' && (
        <div className="rounded-2xl border border-line bg-white p-6 text-center">
          <CameraOff className="mx-auto mb-3 size-10 text-muted" aria-hidden />
          <p className="text-lg font-bold">The camera can't be used here</p>
          <p className="mt-1 text-muted">Allow the camera for this site in your browser settings and open this page again. Or scan the QR code with your phone's own camera app: it opens the payment page directly.</p>
        </div>
      )}
    </div>
  );
}
