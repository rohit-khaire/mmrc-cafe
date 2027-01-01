import { useId, useRef, type CSSProperties } from 'react';
import { Train } from './Train.tsx';
import { useTrainRun, type Route } from './trainRun.ts';

/** The café's day drawn as a metro line, in the colours of MMRC's logo. `y` is used down the side panel, `x` across phones. */
const STOPS = [
  { name: 'Breakfast', y: 90, x: 48, colour: '#7ac043', bright: '#a8ec70' },
  { name: 'Lunch', y: 200, x: 128, colour: '#f58220', bright: '#ffab55' },
  { name: 'Evening Snacks', y: 310, x: 226, colour: '#7b52a0', bright: '#bd93e4' },
  { name: 'Tea', y: 420, x: 310, colour: '#1c9ad6', bright: '#5ccaf8' },
] as const;

/** The side panel draws the train larger than the phone strip does. It is 114 long before scaling. */
const SIZE = 1.36;
const DOWN: Route = { stops: STOPS.map((stop) => stop.y), overshoot: 57 * SIZE, from: -42, to: 660 };
const ACROSS: Route = { stops: STOPS.map((stop) => stop.x), overshoot: 28.5, from: -2, to: 450 };

const useUid = () => useId().replace(/[^a-zA-Z0-9]/g, '');
const stopColour = (colour: string) => ({ '--stop': colour }) as CSSProperties;
const fadeOut = (nose: number, end: number) => String(Math.min(1, Math.max(0, (end - nose) / 80)));
const flag = (on: boolean) => (on ? '' : undefined);

export function DayLine() {
  const uid = useUid();
  const train = useRef<SVGGElement>(null);
  const trail = useRef<SVGGElement>(null);
  const travelled = useRef<SVGRectElement>(null);
  const ambient = useRef<SVGCircleElement>(null);
  const { host, stage } = useTrainRun<HTMLElement>(DOWN, ({ nose, speed, resting }) => {
    train.current?.setAttribute('transform', `translate(60 ${nose}) scale(${SIZE})`);
    train.current?.setAttribute('opacity', fadeOut(nose, 610));
    trail.current?.setAttribute('transform', `scale(1 ${speed})`);
    if (resting) return; // the lit line fades away as it is, instead of snapping back
    travelled.current?.setAttribute('height', String(Math.max(nose + 40, 0)));
    ambient.current?.setAttribute('cy', String(nose - 57 * SIZE));
  });

  // The stop the train is standing at, or else the one it is heading for.
  const focus = stage.waiting ? stage.reached - 1 : stage.reached % STOPS.length;
  const at = STOPS[focus]!;
  const note = !stage.waiting ? 'Next stop' : stage.reached === STOPS.length ? 'Last stop' : 'Arrived';

  return (
    <aside ref={host} className="metro-panel relative hidden w-[44%] max-w-2xl flex-col items-center gap-4 overflow-hidden px-10 py-7 text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:self-start">
      <svg viewBox="-8 -80 340 590" preserveAspectRatio="xMidYMid meet" className="relative max-h-208 min-h-0 w-full flex-1 overflow-visible" role="img" aria-label="MMRC Café">
        <defs>
          <clipPath id={`${uid}-run`}><rect x="-200" y="-40" width="800" height="556" /></clipPath>
          <clipPath id={`${uid}-travelled`}><rect ref={travelled} x="0" y="-40" width="120" height="0" /></clipPath>
          <radialGradient id={`${uid}-ambient`}>
            <stop offset="0" className="metro-tint" style={{ stopColor: at.colour }} stopOpacity="0.34" />
            <stop offset="1" className="metro-tint" style={{ stopColor: at.colour }} stopOpacity="0" />
          </radialGradient>
          {STOPS.map((stop, i) => (
            <radialGradient key={stop.name} id={`${uid}-halo${i}`}>
              <stop offset="0.25" stopColor={stop.bright} stopOpacity="0.75" />
              <stop offset="1" stopColor={stop.bright} stopOpacity="0" />
            </radialGradient>
          ))}
        </defs>

        <circle ref={ambient} cx="60" cy="-99" r="260" fill={`url(#${uid}-ambient)`} />

        {/* Track bed, sleepers and rails. */}
        <g fill="none" stroke="#fff">
          <path d="M60 0V500" strokeWidth="36" strokeDasharray="2 9" strokeOpacity="0.1" />
          <path d="M60 0V500" strokeWidth="26" strokeOpacity="0.08" />
          <path d="M47 0V500M73 0V500" strokeWidth="1.4" strokeOpacity="0.22" />
        </g>
        {STOPS.map((stop, i) => (
          <path key={stop.name} d={`M60 ${i === 0 ? 0 : STOPS[i - 1]!.y}V${stop.y}`} stroke={stop.colour} strokeOpacity="0.42" strokeWidth="12" strokeLinecap="round" />
        ))}
        {/* The part of the line the train has already covered lights up. */}
        <g className="metro-travelled" data-off={flag(stage.resting)} clipPath={`url(#${uid}-travelled)`}>
          {STOPS.map((stop, i) => {
            const d = `M60 ${i === 0 ? 0 : STOPS[i - 1]!.y}V${stop.y}`;
            return (
              <g key={stop.name} strokeLinecap="round">
                <path d={d} stroke={stop.bright} strokeOpacity="0.22" strokeWidth="26" />
                <path d={d} stroke={stop.colour} strokeWidth="12" />
              </g>
            );
          })}
        </g>

        {STOPS.map((stop, i) => (
          <g key={stop.name} className="metro-stop" style={stopColour(stop.colour)} data-lit={flag(stage.reached > i)} data-here={flag(stage.waiting && stage.reached === i + 1)}>
            <circle className="metro-halo" cx="60" cy={stop.y} r="54" fill={`url(#${uid}-halo${i})`} />
            <circle className="metro-ripple" cx="60" cy={stop.y} r="22" fill="none" stroke={stop.bright} strokeWidth="3" />
            <circle className="metro-ring" cx="60" cy={stop.y} r="17" strokeWidth="7" />
            <g className="metro-name" data-noted={flag(focus === i && !stage.resting)}>
              <text x="104" y={stop.y + 10} fill="#fff" fontSize="30" fontWeight="700">{stop.name}</text>
            </g>
            {focus === i && !stage.resting && (
              <text className="metro-note" x="105" y={stop.y + 27} fill={at.bright} fontSize="17" fontWeight="600">{note}</text>
            )}
          </g>
        ))}

        {/* A glass of chai is waiting at the last stop. */}
        <g transform="translate(174 405)">
          <g className="metro-chai" data-lit={flag(stage.reached === STOPS.length)}>
            <g fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
              <path className="metro-steam" d="M7-4C3-9 11-12 7-18" />
              <path className="metro-steam" d="M15-4C11-9 19-12 15-18" />
            </g>
            <path d="M1.4 8H20.6L18.4 27Q18.2 28.6 16.6 28.6H5.4Q3.8 28.6 3.6 27Z" fill="#c9782f" />
            <path d="M1.4 8H20.6L20.3 11H1.7Z" fill="#eebd7f" />
            <path d="M0 0H22L19 27Q18.6 30 16 30H6Q3.4 30 3 27Z M7.5 14 8 26M14.5 14 14 26" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        </g>

        <g clipPath={`url(#${uid}-run)`}>
          <g ref={train} transform={`translate(60 ${DOWN.from}) scale(${SIZE})`}>
            <g className="metro-train" data-waiting={flag(stage.waiting)}>
              <Train uid={uid} trail={trail} />
            </g>
          </g>
        </g>

        {/* The badge and the route share x=60. Paint the badge over the line and the departing train. */}
        <rect x="20" y="-80" width="80" height="80" rx="16" fill="white" />
        <image href="/logo.png" x="28" y="-72" width="64" height="64" />
        <text x="116" y="-40" dominantBaseline="central" fill="white" fontSize="30" fontWeight="800" className="tracking-tight">MMRC Café</text>
      </svg>

      <p className="relative max-w-sm text-center text-lg text-balance text-white/80">Order from your cabin or scan at the counter. Pay with your MMRC coupons.</p>
    </aside>
  );
}

/** The same line laid flat, for screens too narrow for the side panel. */
export function DayStrip() {
  const uid = useUid();
  const train = useRef<SVGGElement>(null);
  const trail = useRef<SVGGElement>(null);
  const travelled = useRef<SVGRectElement>(null);
  const place = (nose: number) => `translate(${nose} 16) rotate(-90) scale(0.5)`;
  const { host, stage } = useTrainRun<HTMLDivElement>(ACROSS, ({ nose, speed, resting }) => {
    train.current?.setAttribute('transform', place(nose));
    train.current?.setAttribute('opacity', fadeOut(nose, 430));
    trail.current?.setAttribute('transform', `scale(1 ${speed})`);
    if (!resting) travelled.current?.setAttribute('width', String(Math.max(nose - 8, 0)));
  });
  const segment = (i: number) => `M${i === 0 ? 8 : STOPS[i - 1]!.x} 16H${STOPS[i]!.x}`;

  return (
    <div ref={host}>
      <svg viewBox="0 0 340 50" className="block w-full" aria-hidden="true">
        <defs>
          <clipPath id={`${uid}-run`}><rect x="8" y="-20" width="500" height="90" /></clipPath>
          <clipPath id={`${uid}-travelled`}><rect ref={travelled} x="8" y="0" width="0" height="32" /></clipPath>
        </defs>
        <path d="M8 16H332" stroke="#fff" strokeOpacity="0.14" strokeWidth="11" strokeLinecap="round" />
        {STOPS.map((stop, i) => <path key={stop.name} d={segment(i)} stroke={stop.colour} strokeOpacity="0.42" strokeWidth="5" />)}
        <g className="metro-travelled" data-off={flag(stage.resting)} clipPath={`url(#${uid}-travelled)`}>
          {STOPS.map((stop, i) => <path key={stop.name} d={segment(i)} stroke={stop.colour} strokeWidth="5" />)}
        </g>
        {STOPS.map((stop, i) => (
          <g key={stop.name} className="metro-stop" style={stopColour(stop.colour)} data-lit={flag(stage.reached > i)}>
            <circle className="metro-ring" cx={stop.x} cy="16" r="7" strokeWidth="3" />
            <text x={stop.x} y="43" textAnchor="middle" fill="#fff" fontSize="11.5" fontWeight="700">{stop.name}</text>
          </g>
        ))}
        <g clipPath={`url(#${uid}-run)`}>
          <g ref={train} transform={place(ACROSS.from)}>
            <g className="metro-train" data-waiting={flag(stage.waiting)}>
              <Train uid={uid} trail={trail} />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
