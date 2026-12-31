/** The café's day drawn as a metro line, in the colours of MMRC's logo. */
const STOPS = [
  { name: 'Breakfast', y: 90, colour: '#7ac043' },
  { name: 'Lunch', y: 200, colour: '#f58220' },
  { name: 'Evening Snacks', y: 310, colour: '#7b52a0' },
  { name: 'Tea', y: 420, colour: '#1c9ad6' },
];

export function DayLine() {
  return (
    <aside className="relative hidden w-[44%] max-w-2xl flex-col justify-between overflow-hidden bg-ink p-12 text-white lg:flex">
      <svg viewBox="0 -80 440 580" className="mb-8 block w-full max-w-md" role="img" aria-label="MMRC Café">
        <path d="M60 0 V90 L60 200 V310 V420 V500" stroke="#fff" strokeOpacity="0.14" strokeWidth="26" fill="none" />
        {STOPS.map((stop, i) => (
          <path key={stop.name} d={`M60 ${i === 0 ? 0 : STOPS[i - 1]!.y} V${stop.y}`} stroke={stop.colour} strokeWidth="12" strokeLinecap="round" />
        ))}
        {STOPS.map((stop) => (
          <g key={stop.name}>
            <circle cx="60" cy={stop.y} r="17" fill="#1a1f36" stroke="#fff" strokeWidth="7" />
            <text x="104" y={stop.y + 10} fill="#fff" fontSize="30" fontWeight="700">{stop.name}</text>
          </g>
        ))}
        {/* The badge and the route share x=60. Paint the badge over the round line cap. */}
        <rect x="20" y="-80" width="80" height="80" rx="16" fill="white" />
        <image href="/logo.png" x="28" y="-72" width="64" height="64" />
        <text x="116" y="-40" dominantBaseline="central" fill="white" fontSize="30" fontWeight="800" className="tracking-tight">MMRC Café</text>
      </svg>
      <p className="max-w-sm text-lg text-white/80">Order from your cabin or scan at the counter. Pay with your MMRC coupons.</p>
    </aside>
  );
}
