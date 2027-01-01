import { firstMatchingPair, levelForId, normalizePuzzleId } from './generator.mjs';
import { hasOptimalDistance } from './distances.mjs';

// Version 1 continues to validate the previous ranked and offline attempts.
const legacyBank = {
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

// Version 2 shares the positions of challengePuzzles in NumberSteps.html.
const challengeBank = {
  4: [[11, 133], [12, 182], [17, 271], [19, 341], [29, 756], [37, 1331], [77, 5700], [77, 151], [29, 84], [37, 152], [17, 580], [19, 724]],
  5: [[11, 239], [12, 505], [17, 562], [19, 704], [29, 931], [37, 1408], [77, 6163], [77, 471], [29, 1458], [37, 1151], [17, 1159], [19, 1580]],
  6: [[11, 804], [12, 1027], [17, 1164], [19, 1384], [29, 1720], [37, 2112], [77, 2967], [77, 6199], [29, 2038], [37, 3120], [17, 1596], [19, 2378]],
  7: [[11, 1499], [12, 1877], [17, 2302], [19, 2713], [29, 3182], [37, 3928], [77, 4692], [77, 6313], [29, 4980], [37, 5208], [17, 3270], [19, 4092]],
  8: [[11, 2383], [12, 2723], [17, 3109], [19, 3735], [37, 4229], [77, 5087], [11, 5561], [12, 5923], [17, 6393], [19, 7103], [37, 7603], [77, 8017]],
  9: [[77, 4259], [37, 6190], [77, 6036], [12, 6115], [77, 7285], [37, 7193], [77, 8055], [12, 8863], [77, 8977], [19, 9551], [37, 9413], [19, 9951]],
};

// With a two-digit start, even eight successive squares fit in 512 digits.
const integer = /^[1-9][0-9]{0,511}$/;
export const levels = new Set([4, 5, 6, 7, 8, 9]);
export const metrics = new Set(['Best', 'MO3', 'AO5', 'AO12']);

function getPuzzle(level, index, version) {
  if (version === 1) return legacyBank[level]?.[index];
  if (version === 2) return challengeBank[level]?.[index];
}

export function hasPuzzle(level, index, version) {
  return Boolean(getPuzzle(level, index, version));
}

export function validRoute(level, index, moves, version = 1) {
  return checkRoute(level, getPuzzle(level, index, version), moves);
}

export function validSeedRoute(level, value, moves) {
  const seed = normalizePuzzleId(value);
  if (!seed || levelForId(seed) !== level) return false;
  const puzzle = firstMatchingPair(seed, hasOptimalDistance);
  return checkRoute(level, [puzzle.start, puzzle.target], moves);
}

function checkRoute(level, puzzle, moves) {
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
