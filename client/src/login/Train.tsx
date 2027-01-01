import type { Ref } from 'react';

// Three coaches seen from above. The nose is at (0, 0), the train heads down and is 114 long.
const FRONT = 'M-17-29Q-17-36-10-36H10Q17-36 17-29V-13C17-4 10 0 0 0S-17-4-17-13Z';
const MIDDLE = 'M-17-68Q-17-75-10-75H10Q17-75 17-68V-46Q17-39 10-39H-10Q-17-39-17-46Z';
const REAR = 'M-17-101C-17-110-10-114 0-114S17-110 17-101V-85Q17-78 10-78H-10Q-17-78-17-85Z';
const COACHES = [
  { shape: REAR, top: -114 },
  { shape: MIDDLE, top: -75 },
  { shape: FRONT, top: -36 },
];

/** `uid` keeps gradient names apart when more than one train is on the page. `trail` is stretched with speed. */
export function Train({ uid, trail }: { uid: string; trail: Ref<SVGGElement> }) {
  const paint = (name: string) => `url(#${uid}-${name})`;
  return (
    <g>
      <defs>
        <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#b4c1d9" />
          <stop offset="0.34" stopColor="#ffffff" />
          <stop offset="0.68" stopColor="#e9eff8" />
          <stop offset="1" stopColor="#93a1c0" />
        </linearGradient>
        <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4a6aa8" />
          <stop offset="0.5" stopColor="#17224a" />
          <stop offset="1" stopColor="#0a1029" />
        </linearGradient>
        <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3cf" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff3cf" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-trail`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7ee7f5" stopOpacity="0" />
          <stop offset="1" stopColor="#7ee7f5" stopOpacity="0.6" />
        </linearGradient>
        <radialGradient id={`${uid}-lamp`}>
          <stop offset="0" stopColor="#fff3cf" stopOpacity="0.9" />
          <stop offset="1" stopColor="#fff3cf" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-door`}>
          <stop offset="0" stopColor="#ffdf9a" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffdf9a" stopOpacity="0" />
        </radialGradient>
      </defs>

      <g transform="translate(0 -108)">
        <g ref={trail} transform="scale(1 0)">
          <rect x="-13" y="-96" width="26" height="96" fill={paint('trail')} />
          <rect x="-3" y="-96" width="6" height="96" fill={paint('trail')} />
        </g>
      </g>
      <path className="metro-beam" d="M-12-4-28 66Q0 82 28 66L12-4Z" fill={paint('beam')} />

      {/* Light from the open doors while the train waits. */}
      <g className="metro-doors">
        <ellipse cx="-19" cy="-57" rx="14" ry="34" fill={paint('door')} />
        <ellipse cx="19" cy="-57" rx="14" ry="34" fill={paint('door')} />
      </g>

      <g transform="translate(5 7)" fill="#05081a" opacity="0.34">
        {COACHES.map((coach) => <path key={coach.top} d={coach.shape} />)}
      </g>
      <rect x="-9" y="-80" width="18" height="6" fill="#39436a" />
      <rect x="-9" y="-41" width="18" height="6" fill="#39436a" />

      {COACHES.map((coach) => (
        <g key={coach.top}>
          <path d={coach.shape} fill={paint('body')} />
          {/* The aqua stripes. */}
          <rect x="-13.5" y={coach.top + 7} width="2.8" height="22" rx="1.4" fill="#059db2" />
          <rect x="10.7" y={coach.top + 7} width="2.8" height="22" rx="1.4" fill="#059db2" />
          {[9, 17, 25].map((dy) => (
            <g key={dy} fill="#1b2752">
              <rect x="-16.4" y={coach.top + dy} width="1.9" height="5.5" rx="0.9" />
              <rect x="14.5" y={coach.top + dy} width="1.9" height="5.5" rx="0.9" />
            </g>
          ))}
        </g>
      ))}

      {/* Roof: cooling units on the end coaches, and a roof fan on the middle one. */}
      {[-100, -31].map((y) => (
        <g key={y}>
          <rect x="-7" y={y} width="14" height="15" rx="3.5" fill="#cfd9ea" stroke="#a9b6d1" strokeWidth="0.8" />
          <path d={`M-4 ${y + 4}H4M-4 ${y + 7.5}H4M-4 ${y + 11}H4`} stroke="#7f8db0" strokeWidth="1" strokeLinecap="round" />
        </g>
      ))}
      <g transform="translate(0 -57)">
        <rect x="-7.5" y="-7.5" width="15" height="15" rx="3.5" fill="#cfd9ea" stroke="#a9b6d1" strokeWidth="0.8" />
        <circle r="5.6" fill="#2c3556" stroke="#7f8db0" strokeWidth="0.9" />
        <g className="metro-fan">
          {[0, 90, 180, 270].map((angle) => (
            <path key={angle} transform={`rotate(${angle})`} d="M0 0C-1.6-1.4-2.2-3.4-0.8-4.7C0.8-5.1 2-3.6 1.2-1.4Z" fill="#dce5f5" />
          ))}
        </g>
        <circle r="1.4" fill="#93a1c0" stroke="#47527a" strokeWidth="0.5" />
      </g>

      {/* Windscreens, headlights in front and tail lights behind. */}
      <path d="M-11.5-13C-11-6-6-3.5 0-3.5S11-6 11.5-13Q0-17.5-11.5-13Z" fill={paint('glass')} />
      <path d="M-11.5-101C-11-108-6-110.5 0-110.5S11-108 11.5-101Q0-97-11.5-101Z" fill={paint('glass')} />
      {[-12.6, 12.6].map((x) => (
        <g key={x}>
          <circle cx={x} cy="-6.5" r="8" fill={paint('lamp')} />
          <circle cx={x} cy="-6.5" r="2.1" fill="#fffbe8" />
          <circle cx={x} cy="-107.5" r="1.9" fill="#ff5a66" />
        </g>
      ))}
    </g>
  );
}
