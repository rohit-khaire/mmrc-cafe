/** The café's day drawn as a metro line, in the colours of MMRC's logo. */
const STOPS = [
  { name: 'Breakfast', y: 90, colour: '#7ac043' },
  { name: 'Lunch', y: 200, colour: '#f58220' },
  { name: 'Evening Snacks', y: 310, colour: '#7b52a0' },
  { name: 'Tea, all day', y: 420, colour: '#1c9ad6' },
];

export function DayLine() {
  return (
    <aside className="relative hidden w-[44%] max-w-2xl flex-col justify-between overflow-hidden bg-ink p-12 text-white lg:flex">
      <div className="flex items-center gap-4">
        <span className="rounded-2xl bg-white p-2"><img src="/logo.png" alt="MMRC" className="size-16" /></span>
        <p className="text-3xl font-extrabold tracking-tight">MMRC Café</p>
      </div>
      <svg viewBox="0 0 440 500" className="my-8 w-full max-w-md" aria-hidden>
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
      </svg>
      <p className="max-w-sm text-lg text-white/80">Order from your cabin or scan at the counter. Your MMRC wallets pay.</p>
    </aside>
  );
}
