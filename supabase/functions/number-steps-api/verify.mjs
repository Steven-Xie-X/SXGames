// Index order matches the four published practice banks in NumberSteps.html.
const bank = {
  "4": [
    [
      3,
      19
    ],
    [
      4,
      21
    ],
    [
      5,
      31
    ],
    [
      6,
      43
    ],
    [
      7,
      37
    ],
    [
      8,
      50
    ],
    [
      9,
      55
    ],
    [
      10,
      39
    ],
    [
      11,
      77
    ],
    [
      12,
      54
    ],
    [
      5,
      72
    ],
    [
      4,
      62
    ]
  ],
  "5": [
    [
      3,
      41
    ],
    [
      4,
      53
    ],
    [
      5,
      73
    ],
    [
      6,
      92
    ],
    [
      7,
      83
    ],
    [
      8,
      99
    ],
    [
      9,
      131
    ],
    [
      10,
      88
    ],
    [
      11,
      142
    ],
    [
      12,
      112
    ],
    [
      5,
      119
    ],
    [
      4,
      97
    ]
  ],
  "6": [
    [
      3,
      113
    ],
    [
      4,
      154
    ],
    [
      5,
      159
    ],
    [
      6,
      183
    ],
    [
      7,
      165
    ],
    [
      8,
      77
    ],
    [
      9,
      193
    ],
    [
      10,
      246
    ],
    [
      11,
      212
    ],
    [
      12,
      229
    ],
    [
      5,
      281
    ],
    [
      4,
      262
    ]
  ],
  "7": [
    [
      3,
      277
    ],
    [
      4,
      278
    ],
    [
      5,
      307
    ],
    [
      6,
      346
    ],
    [
      7,
      415
    ],
    [
      8,
      347
    ],
    [
      9,
      412
    ],
    [
      10,
      426
    ],
    [
      11,
      425
    ],
    [
      12,
      439
    ],
    [
      5,
      533
    ],
    [
      4,
      523
    ]
  ]
};

const integer = /^[1-9][0-9]{0,159}$/;
export const levels = new Set([4, 5, 6, 7]);
export const metrics = new Set(['Best', 'MO3', 'AO5', 'AO12']);

export function validRoute(level, index, moves) {
  const puzzle = bank[level]?.[index];
  if (!puzzle || !Array.isArray(moves) || moves.length !== level) return false;
  const [start, finish] = puzzle.map(BigInt);
  const numbers = new Map([[String(start), start]]);
  for (let step = 0; step < moves.length; step++) {
    const move = moves[step];
    if (!Array.isArray(move) || move.length !== 3) return false;
    const [left, op, right] = move;
    if (typeof left !== 'string' || typeof right !== 'string' || !integer.test(left) || !integer.test(right)) return false;
    const a = numbers.get(left), b = numbers.get(right);
    if (a === undefined || b === undefined) return false;
    let value;
    switch (op) {
      case '+': value = a + b; break;
      case '−': value = a - b; break;
      case '×': value = a * b; break;
      case '÷':
        if (a % b !== 0n) return false;
        value = a / b;
        break;
      default: return false;
    }
    if (value <= 0n || numbers.has(String(value))) return false;
    if (step === moves.length - 1) return value === finish;
    if (value === finish) return false;
    numbers.set(String(value), value);
  }
  return false;
}
