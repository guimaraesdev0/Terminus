import React from 'react';

interface FlagProps {
  className?: string;
  size?: number;
  width?: number | string;
  height?: number | string;
}

/**
 * United States Flag SVG (English US)
 */
export const USFlag: React.FC<FlagProps> = ({ className = 'w-5 h-3.5', size, width, height }) => {
  const style = width || height || size
    ? {
        width: width ?? size,
        height: height ?? (size ? Math.round((size * 10) / 19) : undefined)
      }
    : undefined;

  return (
    <svg
      viewBox="0 0 640 480"
      className={`inline-block rounded-xs shadow-xs shrink-0 ${className}`}
      style={style}
      aria-label="United States Flag"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fillRule="evenodd">
        {/* Red background */}
        <path fill="#bd3d44" d="M0 0h640v480H0z" />
        {/* White stripes */}
        <path
          stroke="#fff"
          strokeWidth="37"
          d="M0 55.5h640M0 129.5h640M0 203.5h640M0 277.5h640M0 351.5h640M0 425.5h640"
        />
        {/* Blue canton */}
        <path fill="#192f5d" d="M0 0h280v259H0z" />
        {/* Stars representation */}
        <g fill="#fff">
          <g id="star-row">
            <circle cx="28" cy="24" r="7.5" />
            <circle cx="74" cy="24" r="7.5" />
            <circle cx="120" cy="24" r="7.5" />
            <circle cx="166" cy="24" r="7.5" />
            <circle cx="212" cy="24" r="7.5" />
            <circle cx="258" cy="24" r="7.5" />
          </g>
          <g transform="translate(23, 26)">
            <circle cx="28" cy="24" r="7.5" />
            <circle cx="74" cy="24" r="7.5" />
            <circle cx="120" cy="24" r="7.5" />
            <circle cx="166" cy="24" r="7.5" />
            <circle cx="212" cy="24" r="7.5" />
          </g>
          <use href="#star-row" y="52" />
          <g transform="translate(23, 78)">
            <circle cx="28" cy="24" r="7.5" />
            <circle cx="74" cy="24" r="7.5" />
            <circle cx="120" cy="24" r="7.5" />
            <circle cx="166" cy="24" r="7.5" />
            <circle cx="212" cy="24" r="7.5" />
          </g>
          <use href="#star-row" y="104" />
          <g transform="translate(23, 130)">
            <circle cx="28" cy="24" r="7.5" />
            <circle cx="74" cy="24" r="7.5" />
            <circle cx="120" cy="24" r="7.5" />
            <circle cx="166" cy="24" r="7.5" />
            <circle cx="212" cy="24" r="7.5" />
          </g>
          <use href="#star-row" y="156" />
          <g transform="translate(23, 182)">
            <circle cx="28" cy="24" r="7.5" />
            <circle cx="74" cy="24" r="7.5" />
            <circle cx="120" cy="24" r="7.5" />
            <circle cx="166" cy="24" r="7.5" />
            <circle cx="212" cy="24" r="7.5" />
          </g>
          <use href="#star-row" y="208" />
        </g>
      </g>
    </svg>
  );
};

/**
 * Brazil Flag SVG (Portuguese BR)
 */
export const BrazilFlag: React.FC<FlagProps> = ({ className = 'w-5 h-3.5', size, width, height }) => {
  const style = width || height || size
    ? {
        width: width ?? size,
        height: height ?? (size ? Math.round((size * 7) / 10) : undefined)
      }
    : undefined;

  return (
    <svg
      viewBox="0 0 640 480"
      className={`inline-block rounded-xs shadow-xs shrink-0 ${className}`}
      style={style}
      aria-label="Bandeira do Brasil"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fillRule="evenodd">
        {/* Green field */}
        <path fill="#009c3b" d="M0 0h640v480H0z" />
        {/* Yellow rhombus */}
        <path fill="#ffdf00" d="m320 40 280 200-280 200L40 240z" />
        {/* Blue celestial circle */}
        <circle cx="320" cy="240" r="120" fill="#002776" />
        {/* White curved band */}
        <path
          fill="#fff"
          d="M200 240c50-30 180-25 240 20-55-40-190-35-240-20z"
        />
        {/* Stars representation */}
        <g fill="#fff">
          <circle cx="320" cy="180" r="4" />
          <circle cx="270" cy="270" r="3.5" />
          <circle cx="290" cy="285" r="3" />
          <circle cx="340" cy="275" r="3.5" />
          <circle cx="360" cy="290" r="4" />
          <circle cx="380" cy="270" r="3" />
          <circle cx="320" cy="320" r="3.5" />
          <circle cx="250" cy="255" r="2.5" />
          <circle cx="390" cy="250" r="3" />
        </g>
      </g>
    </svg>
  );
};
