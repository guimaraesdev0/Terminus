import React from 'react';

type Star = readonly [char: string, left: string, top: string, colorIndex: number, delay: string, duration: string];

export const AsciiLogo: React.FC = () => {
  const ascii = [
    '████████╗███████╗██████╗ ███╗   ███╗██╗███╗   ██╗██╗   ██╗███████╗',
    '╚══██╔══╝██╔════╝██╔══██╗████╗ ████║██║████╗  ██║██║   ██║██╔════╝',
    '   ██║   █████╗  ██████╔╝██╔████╔██║██║██╔██╗ ██║██║   ██║███████╗',
    '   ██║   ██╔══╝  ██╔══██╗██║╚██╔╝██║██║██║╚██╗██║██║   ██║╚════██║',
    '   ██║   ███████╗██║  ██║██║ ╚═╝ ██║██║██║ ╚═╝██║╚██████╔╝███████║',
    '   ╚═╝   ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝╚═╝╚═╝    ╚═╝ ╚═════╝ ╚══════╝',
  ].join('\n');

  const clouds = [
    {
      className: 'ascii-cloud ascii-cloud-a',
      art: [
        '           .--.        .--.',
        '        .-(    ).   .-(    ).',
        '       (___.__)__) (___.__)__)',
      ].join('\n'),
    },
    {
      className: 'ascii-cloud ascii-cloud-b',
      art: [
        '    _ .--.      .--. _',
        "  .' (    ).  .(    ) '.",
        ' (_.__)__)  (__(___.__)',
      ].join('\n'),
    },
    {
      className: 'ascii-cloud ascii-cloud-c',
      art: [
        '              .--.',
        '       .--.  (    ).--.',
        '      (    )(___(___.__)',
      ].join('\n'),
    },
  ];

  const starColors = [
    'var(--theme-accent)',
    'color-mix(in srgb, var(--theme-accent) 52%, white 48%)',
    'rgba(255,255,255,0.76)',
    'rgba(190,190,198,0.64)',
  ];

  const stars: Star[] = [
    ['*', '4%', '18%', 0, '-0.8s', '3.2s'],
    ['.', '8%', '61%', 2, '-3.6s', '4.8s'],
    ['+', '11%', '35%', 1, '-1.5s', '3.9s'],
    ["'", '14%', '10%', 3, '-2.8s', '5.2s'],
    ['.', '17%', '76%', 2, '-4.3s', '4.4s'],
    ['*', '20%', '24%', 0, '-2.2s', '3.6s'],
    [':', '23%', '51%', 3, '-1.1s', '5.8s'],
    ['+', '26%', '7%', 1, '-5.4s', '4.2s'],
    ['.', '29%', '68%', 2, '-0.4s', '4.9s'],
    ['*', '32%', '31%', 1, '-3.1s', '3.4s'],
    ["'", '35%', '82%', 3, '-2.6s', '5.5s'],
    ['.', '38%', '15%', 2, '-4.9s', '4.1s'],
    ['+', '41%', '58%', 0, '-1.7s', '3.7s'],
    ['.', '44%', '5%', 3, '-3.9s', '5.9s'],
    ['*', '47%', '73%', 1, '-0.9s', '3.3s'],
    [':', '50%', '39%', 2, '-4.1s', '4.7s'],
    ['.', '53%', '20%', 3, '-2.4s', '5.3s'],
    ['+', '56%', '80%', 0, '-5.2s', '3.8s'],
    ['*', '59%', '11%', 1, '-1.2s', '3.1s'],
    ['.', '62%', '65%', 2, '-3.4s', '4.6s'],
    ["'", '65%', '45%', 3, '-0.6s', '5.6s'],
    ['+', '68%', '25%', 0, '-2.9s', '3.5s'],
    ['.', '71%', '84%', 2, '-4.7s', '4.5s'],
    ['*', '74%', '53%', 1, '-1.9s', '3.9s'],
    [':', '77%', '13%', 3, '-3.7s', '5.1s'],
    ['.', '80%', '71%', 2, '-0.2s', '4.3s'],
    ['+', '83%', '34%', 0, '-4.4s', '3.6s'],
    ["'", '86%', '8%', 3, '-2.1s', '5.7s'],
    ['*', '89%', '57%', 1, '-5.6s', '3.2s'],
    ['.', '92%', '27%', 2, '-1.4s', '4.9s'],
    ['+', '95%', '74%', 0, '-3.3s', '3.8s'],
    ['.', '97%', '43%', 3, '-0.7s', '5.4s'],
  ];

  return (
    <div className="ascii-logo-scene mx-auto" aria-label="TERMINUS">
      <div className="ascii-sky" aria-hidden="true">
        <pre className="ascii-galaxy">
          {'.       *        .          +        .       *      .'}
        </pre>
        {clouds.map((cloud) => (
          <pre key={cloud.className} className={cloud.className}>
            {cloud.art}
          </pre>
        ))}
        {stars.map(([char, left, top, colorIndex, delay, duration], index) => (
          <span
            key={`${char}-${index}`}
            className="ascii-star"
            style={{
              left,
              top,
              color: starColors[Number(colorIndex)],
              animationDelay: delay,
              animationDuration: duration,
            }}
          >
            {char}
          </span>
        ))}
      </div>
      <pre className="ascii-logo-mark text-fg font-mono text-[14px] leading-none tracking-normal whitespace-pre">
        {ascii}
      </pre>
    </div>
  );
};
