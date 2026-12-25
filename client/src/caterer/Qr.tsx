import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { toString as toSvg } from 'qrcode';
import type { QrInfo } from '@mmrc/shared';
import { api } from '../api.ts';
import { Button } from '../ui/controls.tsx';
import { Loaded, Notice, PageTitle } from '../ui/display.tsx';

export function Qr() {
  const qr = useQuery({
    queryKey: ['qr'], staleTime: Infinity, refetchInterval: false,
    queryFn: async () => {
      const info = await api<QrInfo>('/caterer/qr');
      return { ...info, svg: await toSvg(info.payUrl, { type: 'svg', errorCorrectionLevel: 'Q', margin: 0, color: { dark: '#1a1f36' } }) };
    },
  });
  return (
    <div className="mx-auto max-w-lg">
      <div className="no-print">
        <PageTitle title="My QR" note="Print this and put it on the counter"><Button onClick={() => print()}><Printer className="size-5" aria-hidden /> Print</Button></PageTitle>
      </div>
      <Loaded query={qr}>
        {({ catererName, payUrl, svg }) => (
          <>
            <div className="overflow-hidden rounded-3xl border border-line bg-white text-center shadow-card print:border-0 print:shadow-none">
              <div aria-hidden className="flex h-3 [print-color-adjust:exact] *:flex-1">
                <span className="bg-[#7ac043]" /><span className="bg-[#7b52a0]" /><span className="bg-[#f58220]" /><span className="bg-[#d9252a]" /><span className="bg-[#1c9ad6]" />
              </div>
              <div className="px-6 py-8">
                <img src="/logo.png" alt="MMRC" className="mx-auto size-24" />
                <p className="mt-3 text-4xl font-extrabold tracking-tight">Scan & Pay</p>
                <p className="mt-1 text-lg text-muted">{catererName}</p>
                <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt={`QR code for paying ${catererName}`} className="mx-auto my-7 w-full max-w-72 print:max-w-96" />
                <p className="text-lg font-semibold">Scan with your phone's camera, choose Food or Tea, enter the amount and pay.</p>
              </div>
            </div>
            <p className="no-print mt-4 text-center text-sm break-all text-muted">Opens {payUrl}</p>
            {new URL(payUrl).protocol !== 'https:' && (
              <Notice tone="wait" className="no-print mt-4">This is a test address. Don't print this code for real use until the site has its final HTTPS address.</Notice>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}
