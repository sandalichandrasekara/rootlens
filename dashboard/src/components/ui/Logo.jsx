import React, { useId } from 'react';

// RootLens mark: the original 19-dot hexagonal lens, redrawn in the brand blues.
const DOTS = [
  [78, 160], [78, 258], [78, 355],
  [160, 110], [160, 208], [160, 305], [160, 403],
  [242, 63], [242, 160], [242, 258], [242, 355], [242, 452],
  [324, 110], [324, 208], [324, 305], [324, 403],
  [406, 160], [406, 258], [406, 355],
];

const Logo = ({ size = 28, light = false, className = '' }) => {
  const id = useId().replace(/:/g, '');
  const from = light ? '#a9c8ff' : '#5b9bff';
  const to = light ? '#ffffff' : '#0f3a82';
  return (
    <svg className={className} width={size} height={size} viewBox="30 15 424 486" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="44" y1="30" x2="440" y2="486" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={light ? to : from} />
          <stop offset="1" stopColor={light ? from : to} />
        </linearGradient>
      </defs>
      <path d="M242 258 324 208M242 258 324 305" stroke={`url(#${id})`} strokeWidth="18" strokeLinecap="round" opacity="0.55" />
      <g fill={`url(#${id})`}>
        {DOTS.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="34" />)}
      </g>
    </svg>
  );
};

export default Logo;
