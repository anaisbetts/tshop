import { byId, type Category, type Entry } from './catalog.ts'

export const SUPPRESS_BELOW = 5
export const SUPPRESSED_LABEL = '<5' as const

export const INSTALL_FAILURE_REASONS = [
  'other_source',
  'conflict',
  'version_downgrade',
  'user_cancelled',
  'permission_required',
  'incompatible',
  'storage',
  'invalid_apk',
  'blocked',
  'timeout',
  'verification_failed',
  'download_failed',
  'installer_error',
  'unknown',
] as const

/** 12 complete UTC weeks (Monday-anchored) ending Sunday 4 Oct 2026, plus the latest week starting 28 Sep 2026. */
const WEEKS: readonly string[] = [
  '2026-07-13',
  '2026-07-20',
  '2026-07-27',
  '2026-08-03',
  '2026-08-10',
  '2026-08-17',
  '2026-08-24',
  '2026-08-31',
  '2026-09-07',
  '2026-09-14',
  '2026-09-21',
  '2026-09-28',
]

const SAMPLE_APP_SEEDS: readonly RawAppSeed[] = [
  {
    id: 'retroarch',
    packageName: 'com.retroarch.aarch64',
    isWarm: true,
    installs7d: 3020,
    updates7d: 1100,
    unknown7d: 28,
    priorAllTime: 18420,
    variants: [
      {
        versionCode: 12100,
        versionName: '1.21.0',
        releasedAt: '2026-09-21',
        sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '118 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [2880, 2940, 26], [3020, 1100, 28],
        ],
      },
      {
        versionCode: 12002,
        versionName: '1.20.2',
        releasedAt: '2026-07-04',
        sha256: '9c18a41f2d7e603b1a5c9e3d7f2a4b8c6e0d1f3a5b7c9e2d4f6a8b0c1e3d5f72',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '116 MB',
        current: false,
        weekly: [
          [2140, 760, 21], [2290, 610, 19], [2410, 540, 24], [2380, 510, 18],
          [2510, 490, 22], [2620, 520, 20], [2740, 480, 25], [2690, 460, 19],
          [2810, 450, 23], [2920, 470, 27], [120, 18, 2], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'dolphin',
    packageName: 'org.dolphinemu.dolphinemu',
    isWarm: true,
    installs7d: 2410,
    updates7d: 900,
    unknown7d: 19,
    priorAllTime: 16210,
    variants: [
      {
        versionCode: 25090,
        versionName: '2509',
        releasedAt: '2026-09-28',
        sha256: '7e21d9f04b8a63c5e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e703',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '19 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [2410, 900, 19],
        ],
      },
      {
        versionCode: 25060,
        versionName: '2506',
        releasedAt: '2026-06-24',
        sha256: '2a74c8e15f9b30d6c4e2a1b8f7d903e5c1a2b4d6e8f0123456789abcdef01204',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '18.6 MB',
        current: false,
        weekly: [
          [1840, 1410, 14], [1920, 890, 15], [1980, 620, 12], [2050, 510, 16],
          [2110, 440, 15], [2190, 410, 14], [2260, 390, 17], [2210, 360, 15],
          [2310, 350, 18], [2390, 340, 17], [2440, 370, 21], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'ppsspp',
    packageName: 'org.ppsspp.ppsspp',
    isWarm: true,
    installs7d: 1650,
    updates7d: 1225,
    unknown7d: 14,
    priorAllTime: 18430,
    variants: [
      {
        versionCode: 11801,
        versionName: '1.18.1',
        releasedAt: '2026-10-02',
        sha256: '3f88b12c9e04d7a65c2b1e9f4a8d3c7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a05',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '41 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [980, 1085, 9],
        ],
      },
      {
        versionCode: 11701,
        versionName: '1.17.1',
        releasedAt: '2026-07-29',
        sha256: 'c412e7a89b3f50d1e2c3b4a5968778695a4b3c2d1e0f9a8b7c6d5e4f3a2b1c06',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '40 MB',
        current: false,
        weekly: [
          [1410, 390, 11], [1460, 360, 10], [1520, 1890, 14], [1590, 1120, 13],
          [1610, 680, 12], [1580, 540, 11], [1640, 490, 12], [1690, 450, 13],
          [1670, 420, 11], [1710, 410, 14], [1680, 380, 12], [670, 140, 5],
        ],
      },
    ],
  },
  {
    id: 'lemuroid',
    packageName: 'com.swordfish.lemuroid',
    isWarm: true,
    installs7d: 980,
    updates7d: 480,
    unknown7d: 7,
    priorAllTime: 3260,
    variants: [
      {
        versionCode: 11600,
        versionName: '1.16.0',
        releasedAt: '2026-09-11',
        sha256: '5d04a91e8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a07',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '64 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [410, 820, 6], [960, 740, 8], [990, 560, 7], [980, 480, 7],
        ],
      },
      {
        versionCode: 11502,
        versionName: '1.15.2',
        releasedAt: '2026-06-18',
        sha256: '6e15b02f9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b08',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '62 MB',
        current: false,
        weekly: [
          [820, 290, 5], [840, 260, 6], [860, 240, 5], [890, 230, 7],
          [910, 210, 6], [930, 220, 5], [950, 210, 6], [940, 190, 5],
          [510, 110, 3], [0, 0, 0], [0, 0, 0], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'melonds',
    packageName: 'me.magnum.melonds',
    isWarm: true,
    installs7d: 1010,
    updates7d: 292,
    unknown7d: 8,
    priorAllTime: 2510,
    variants: [
      {
        versionCode: 10000,
        versionName: '1.0',
        releasedAt: '2026-08-19',
        sha256: '1a92c4d6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6f8a009',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '12 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [640, 910, 6],
          [990, 540, 8], [970, 380, 7], [980, 330, 6], [1020, 310, 9], [1005, 300, 7], [1010, 292, 8],
        ],
      },
      {
        versionCode: 9902,
        versionName: '0.9.9',
        releasedAt: '2026-05-12',
        sha256: '2b03d5e7f9a1b3c5d7e9f1a3b5c7d9e1f3a5b7c9d1e3f5a7b9c1d3e5f7a9b110',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '11.4 MB',
        current: false,
        weekly: [
          [780, 190, 5], [810, 175, 6], [830, 165, 5], [850, 160, 5],
          [870, 150, 6], [290, 60, 2], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'pixel-dungeon',
    packageName: 'com.shatteredpixel.shatteredpixeldungeon',
    isWarm: true,
    installs7d: 720,
    updates7d: 268,
    unknown7d: 6,
    priorAllTime: 1840,
    variants: [
      {
        versionCode: 3200,
        versionName: '3.2.0',
        releasedAt: '2026-09-24',
        sha256: '8c14e6f8a0b2c4d6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c211',
        abis: ['arm64-v8a', 'armeabi-v7a'],
        label: null,
        sizeLabel: '24 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [420, 610, 5], [720, 268, 6],
        ],
      },
      {
        versionCode: 3104,
        versionName: '3.1.4',
        releasedAt: '2026-06-30',
        sha256: '9d25f7a9b1c3d5e7f9a1b3c5d7e9f1a3b5c7d9e1f3a5b7c9d1e3f5a7b9c1d312',
        abis: ['arm64-v8a', 'armeabi-v7a'],
        label: null,
        sizeLabel: '23.4 MB',
        current: false,
        weekly: [
          [610, 210, 4], [640, 190, 5], [660, 170, 3], [650, 165, 5],
          [680, 160, 4], [690, 155, 5], [705, 150, 6], [695, 145, 5],
          [710, 140, 4], [730, 145, 5], [290, 65, 2], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'flycast',
    packageName: 'com.flycast.emulator',
    isWarm: true,
    installs7d: 640,
    updates7d: 230,
    unknown7d: 7,
    priorAllTime: 2210,
    variants: [
      {
        versionCode: 20500,
        versionName: '2.5',
        releasedAt: '2026-09-05',
        sha256: '8f4c1a2e7b90d3f5a6c8e1b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b890b4',
        abis: ['arm64-v8a'],
        label: 'Vulkan renderer',
        sizeLabel: '16 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [180, 310, 2], [520, 410, 5], [535, 280, 6], [525, 210, 5], [532, 194, 5],
        ],
      },
      {
        versionCode: 20500,
        versionName: '2.5',
        releasedAt: '2026-09-05',
        sha256: 'a17d9c3f4e2b8051c6a9e3d7f2b4081c5e7a9d3f6b20481e7c9a3d5f8b014215',
        abis: ['arm64-v8a'],
        label: 'OpenGL ES renderer',
        sizeLabel: '15 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [38, 62, 1], [108, 84, 2], [112, 54, 1], [104, 42, 2], [108, 36, 2],
        ],
      },
      {
        versionCode: 20402,
        versionName: '2.4.2',
        releasedAt: '2026-06-14',
        sha256: 'b28e0d4a5f3c9162d7b0f4e8a3c5192d6f8b0e4a7c31592f8d0b4e6a9c125316',
        abis: ['arm64-v8a'],
        label: 'Vulkan renderer',
        sizeLabel: '15.8 MB',
        current: false,
        weekly: [
          [460, 140, 4], [480, 130, 5], [495, 125, 3], [505, 120, 4],
          [515, 115, 5], [520, 110, 4], [530, 112, 5], [340, 65, 2],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'mindustry',
    packageName: 'io.anuken.mindustry',
    isWarm: true,
    installs7d: 410,
    updates7d: 334,
    unknown7d: 5,
    priorAllTime: 1410,
    variants: [
      {
        versionCode: 14600,
        versionName: '146',
        releasedAt: '2026-10-01',
        sha256: 'c39f1e5b6a4d0273e8c1a5f9b4d62a3e7a9c1f5b8d426a3a9e1c5f7b0d236417',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '78 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [260, 294, 4],
        ],
      },
      {
        versionCode: 14501,
        versionName: '145.1',
        releasedAt: '2026-07-10',
        sha256: 'd4a02f6c7b5e1384f9d2b6a0c5e73b4f8b0d2a6c9e537b4b0f2d6a8c1e347518',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '76 MB',
        current: false,
        weekly: [
          [380, 240, 3], [395, 220, 4], [405, 215, 3], [410, 205, 5],
          [420, 260, 4], [415, 290, 5], [400, 250, 3], [412, 230, 4],
          [418, 245, 5], [425, 260, 4], [430, 275, 5], [150, 40, 1],
        ],
      },
    ],
  },
  {
    id: 'syncthing',
    packageName: 'com.github.catfriend1.syncthingandroid',
    isWarm: true,
    installs7d: 450,
    updates7d: 160,
    unknown7d: 4,
    priorAllTime: 1320,
    variants: [
      {
        versionCode: 12905,
        versionName: '1.29.5',
        releasedAt: '2026-09-22',
        sha256: 'e5b13a7d8c6f2495a0e3c7b1d6f84c5a9c1e3b7d0f648c5c1a3e7b9d2f458619',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '28 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [360, 340, 3], [450, 160, 4],
        ],
      },
      {
        versionCode: 12902,
        versionName: '1.29.2',
        releasedAt: '2026-07-02',
        sha256: 'f6c24b8e9d7a35a6b1f4d8c2e7a95d6b0d2f4c8e1a759d6d2b4f8c0e3a569720',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '27.6 MB',
        current: false,
        weekly: [
          [390, 120, 3], [405, 115, 2], [415, 110, 4], [420, 108, 3],
          [430, 105, 2], [435, 102, 3], [440, 100, 4], [445, 98, 3],
          [442, 95, 2], [455, 94, 4], [95, 25, 1], [0, 0, 0],
        ],
      },
    ],
  },
  {
    id: 'scummvm',
    packageName: 'org.scummvm.scummvm',
    isWarm: true,
    installs7d: 380,
    updates7d: 122,
    unknown7d: 3,
    priorAllTime: 1620,
    variants: [
      {
        versionCode: 20901,
        versionName: '2.9.1',
        releasedAt: '2026-07-30',
        sha256: '07d35c9f0e8b46b7c2a5e9d3f8b06e7c1e3a5d9f2b86ae7e3c5a9d1f4b67a821',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '96 MB',
        current: true,
        weekly: [
          [320, 110, 2], [330, 105, 3], [345, 290, 4], [355, 195, 3],
          [360, 140, 2], [365, 130, 3], [370, 128, 3], [372, 125, 2],
          [375, 124, 3], [378, 122, 2], [382, 120, 3], [380, 122, 3],
        ],
      },
    ],
  },
  {
    id: 'vita3k',
    packageName: 'org.vita3k.emulator',
    isWarm: false,
    installs7d: 2,
    updates7d: 0,
    unknown7d: 1,
    priorAllTime: 0,
    variants: [
      {
        versionCode: 200,
        versionName: '0.2.0',
        releasedAt: '2026-09-14',
        sha256: '18e46da01f9c57c8d3b6fae409c17f8d2f4b6ea03c97bf8f4d6bae205c78b922',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '33 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [2, 0, 1],
        ],
      },
    ],
  },
  {
    id: 'supertuxkart',
    packageName: 'org.supertuxkart.stk',
    isWarm: true,
    installs7d: 320,
    updates7d: 111,
    unknown7d: 2,
    priorAllTime: 1680,
    variants: [
      {
        versionCode: 10400,
        versionName: '1.4',
        releasedAt: '2026-06-09',
        sha256: '29f57eb120ad68d9e4c70bf51ad2809e305c7fb14da8c0905e7cbf316d89ca23',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '612 MB',
        current: true,
        weekly: [
          [290, 95, 2], [295, 98, 2], [305, 102, 3], [310, 100, 1],
          [308, 105, 2], [312, 104, 2], [315, 108, 2], [318, 106, 3],
          [314, 109, 2], [322, 110, 2], [318, 112, 2], [320, 111, 2],
        ],
      },
    ],
  },
  {
    id: 'unciv',
    packageName: 'com.unciv.app',
    isWarm: true,
    installs7d: 300,
    updates7d: 98,
    unknown7d: 2,
    priorAllTime: 510,
    variants: [
      {
        versionCode: 41704,
        versionName: '4.17.4',
        releasedAt: '2026-10-03',
        sha256: '3a068fc231be79eaf5d81c062be391af416d80c25eb9d1a16f8dc0427e9adb24',
        abis: ['arm64-v8a', 'armeabi-v7a'],
        label: null,
        sizeLabel: '31 MB',
        current: true,
        weekly: [
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0],
          [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [185, 76, 2],
        ],
      },
      {
        versionCode: 41701,
        versionName: '4.17.1',
        releasedAt: '2026-07-12',
        sha256: '4b1790d342cf8af0a6e92d173cf4a2b0527e91d36fcae2b2709ed1538fabec25',
        abis: ['arm64-v8a', 'armeabi-v7a'],
        label: null,
        sizeLabel: '30.5 MB',
        current: false,
        weekly: [
          [245, 90, 2], [255, 88, 1], [260, 92, 2], [270, 86, 2],
          [268, 84, 1], [275, 82, 2], [280, 85, 2], [286, 80, 1],
          [290, 82, 2], [295, 86, 2], [298, 92, 2], [115, 22, 0],
        ],
      },
    ],
  },
  {
    id: 'amaze',
    packageName: 'com.amaze.filemanager',
    isWarm: true,
    installs7d: 160,
    updates7d: 54,
    unknown7d: 1,
    priorAllTime: 560,
    variants: [
      {
        versionCode: 31000,
        versionName: '3.10',
        releasedAt: '2026-07-12',
        sha256: '5c28a1e453da9b01b7fa3e284da5b3c1638fa2e470dbf3c381afe26490bcfd26',
        abis: ['arm64-v8a', 'armeabi-v7a'],
        label: null,
        sizeLabel: '9 MB',
        current: true,
        weekly: [
          [145, 48, 1], [150, 50, 1], [152, 52, 2], [156, 49, 1],
          [158, 51, 1], [160, 50, 2], [155, 53, 1], [162, 52, 1],
          [158, 55, 1], [164, 51, 2], [159, 53, 1], [160, 54, 1],
        ],
      },
    ],
  },
  {
    id: 'moonlight',
    packageName: 'com.limelight',
    isWarm: true,
    installs7d: 150,
    updates7d: 40,
    unknown7d: 0,
    priorAllTime: 490,
    variants: [
      {
        versionCode: 1210,
        versionName: '12.1',
        releasedAt: '2026-08-17',
        sha256: '6d39b2f564ebac12c80b4f395eb6c4d27490b3f581ec04d492b0f375a1cdae27',
        abis: ['arm64-v8a'],
        label: null,
        sizeLabel: '14 MB',
        current: true,
        weekly: [
          [135, 36, 1], [138, 35, 0], [140, 38, 1], [142, 37, 0],
          [145, 54, 1], [148, 62, 2], [146, 48, 1], [149, 44, 0],
          [147, 42, 1], [152, 41, 0], [148, 39, 1], [150, 40, 0],
        ],
      },
    ],
  },
]

/**
 * Deterministic install failure streams across 12 UTC weeks.
 * Matches `install_failures` D1 schema: package, optional sha256, intent, canonical reason,
 * Android OS release, API level (`sdk_int`), and coarse build info (`build_info`).
 */
const SAMPLE_FAILURE_SEEDS: readonly RawFailureStreamSeed[] = [
  // RetroArch: Play Store signature mismatch ("other_source") is the #1 real-world failure on handhelds.
  {
    packageName: 'com.retroarch.aarch64',
    sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
    intent: 'install',
    reason: 'other_source',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [18, 21, 19, 22, 24, 23, 25, 24, 26, 28, 34, 31],
  },
  {
    packageName: 'com.retroarch.aarch64',
    sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
    intent: 'update',
    reason: 'other_source',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Odin 2 (Odin2_V1.0.2)',
    weekly: [11, 12, 10, 13, 14, 13, 15, 14, 16, 15, 22, 16],
  },
  {
    packageName: 'com.retroarch.aarch64',
    sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
    intent: 'install',
    reason: 'user_cancelled',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
    weekly: [7, 8, 9, 8, 10, 9, 11, 10, 12, 11, 13, 12],
  },
  {
    packageName: 'com.retroarch.aarch64',
    sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
    intent: 'install',
    reason: 'permission_required',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [6, 7, 6, 8, 7, 8, 9, 8, 9, 10, 11, 9],
  },

  // Dolphin: Play Store signature mismatch + newer nightly already installed ("version_downgrade").
  {
    packageName: 'org.dolphinemu.dolphinemu',
    sha256: '7e21d9f04b8a63c5e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e703',
    intent: 'install',
    reason: 'other_source',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [14, 15, 16, 15, 17, 16, 18, 17, 19, 18, 20, 22],
  },
  {
    packageName: 'org.dolphinemu.dolphinemu',
    sha256: '7e21d9f04b8a63c5e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e703',
    intent: 'update',
    reason: 'version_downgrade',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
    weekly: [5, 6, 5, 7, 6, 7, 6, 8, 7, 8, 7, 9],
  },
  {
    packageName: 'org.dolphinemu.dolphinemu',
    sha256: '7e21d9f04b8a63c5e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e703',
    intent: 'install',
    reason: 'user_cancelled',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Odin 2 (Odin2_V1.0.2)',
    weekly: [6, 5, 7, 6, 6, 7, 8, 7, 8, 7, 9, 8],
  },

  // PPSSPP: Play Store conflict + update wave cancellation + rare verification failure (<5).
  {
    packageName: 'org.ppsspp.ppsspp',
    sha256: '3f88b12c9e04d7a65c2b1e9f4a8d3c7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a05',
    intent: 'update',
    reason: 'other_source',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
    weekly: [9, 10, 14, 11, 10, 9, 11, 10, 11, 12, 11, 17],
  },
  {
    packageName: 'org.ppsspp.ppsspp',
    sha256: '3f88b12c9e04d7a65c2b1e9f4a8d3c7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a05',
    intent: 'install',
    reason: 'permission_required',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Odin 2 (Odin2_V1.0.2)',
    weekly: [5, 5, 6, 6, 5, 6, 7, 6, 7, 6, 8, 7],
  },
  {
    packageName: 'org.ppsspp.ppsspp',
    sha256: '3f88b12c9e04d7a65c2b1e9f4a8d3c7b6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a05',
    intent: 'update',
    reason: 'download_failed',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [2, 3, 5, 4, 3, 2, 4, 3, 4, 5, 4, 6],
  },

  // Lemuroid: Play Store mismatch & cancelled installs.
  {
    packageName: 'com.swordfish.lemuroid',
    sha256: '5d04a91e8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a07',
    intent: 'install',
    reason: 'other_source',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [5, 6, 5, 6, 7, 6, 7, 7, 9, 8, 8, 9],
  },
  {
    packageName: 'com.swordfish.lemuroid',
    sha256: '5d04a91e8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a07',
    intent: 'install',
    reason: 'user_cancelled',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'Anbernic RG556 (RG556_1.08)',
    weekly: [3, 4, 3, 4, 5, 4, 5, 5, 6, 5, 6, 5],
  },

  // melonDS: user cancellations + pre-variant download failure (empty sha256).
  {
    packageName: 'me.magnum.melonds',
    sha256: '1a92c4d6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6f8a009',
    intent: 'install',
    reason: 'user_cancelled',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [4, 5, 4, 5, 5, 6, 6, 5, 6, 7, 6, 7],
  },
  {
    packageName: 'me.magnum.melonds',
    sha256: '',
    intent: 'install',
    reason: 'download_failed',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
    weekly: [2, 2, 3, 2, 3, 4, 3, 2, 3, 4, 3, 5],
  },

  // Flycast: Vulkan vs OpenGL ES build conflict + older Android incompatibility.
  {
    packageName: 'com.flycast.emulator',
    sha256: '8f4c1a2e7b90d3f5a6c8e1b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b890b4',
    intent: 'update',
    reason: 'conflict',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [4, 4, 5, 5, 6, 5, 6, 8, 11, 10, 9, 10],
  },
  {
    packageName: 'com.flycast.emulator',
    sha256: '',
    intent: 'install',
    reason: 'incompatible',
    androidRelease: '12',
    sdkInt: 31,
    buildInfo: 'Anbernic RG556 (RG556_1.08)',
    weekly: [3, 4, 3, 4, 4, 5, 5, 6, 7, 6, 6, 7],
  },

  // SuperTuxKart (612 MB APK): insufficient storage + installer timeout on slower flash.
  {
    packageName: 'org.supertuxkart.stk',
    sha256: '29f57eb120ad68d9e4c70bf51ad2809e305c7fb14da8c0905e7cbf316d89ca23',
    intent: 'install',
    reason: 'storage',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'Anbernic RG556 (RG556_1.08)',
    weekly: [9, 10, 11, 10, 12, 11, 13, 12, 13, 14, 15, 14],
  },
  {
    packageName: 'org.supertuxkart.stk',
    sha256: '29f57eb120ad68d9e4c70bf51ad2809e305c7fb14da8c0905e7cbf316d89ca23',
    intent: 'install',
    reason: 'timeout',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Odin 2 Mini (Odin2Mini_V1.0.1)',
    weekly: [3, 3, 4, 4, 5, 4, 5, 5, 6, 5, 6, 6],
  },

  // Mindustry: Play Protect / blocked + user cancelled.
  {
    packageName: 'io.anuken.mindustry',
    sha256: 'c39f1e5b6a4d0273e8c1a5f9b4d62a3e7a9c1f5b8d426a3a9e1c5f7b0d236417',
    intent: 'install',
    reason: 'blocked',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
    weekly: [2, 3, 3, 4, 3, 4, 4, 5, 5, 4, 5, 6],
  },

  // Syncthing: app conflict with upstream Syncthing-Fork Play Store build.
  {
    packageName: 'com.github.catfriend1.syncthingandroid',
    sha256: 'e5b13a7d8c6f2495a0e3c7b1d6f84c5a9c1e3b7d0f648c5c1a3e7b9d2f458619',
    intent: 'install',
    reason: 'conflict',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Odin 2 (Odin2_V1.0.2)',
    weekly: [3, 4, 4, 5, 5, 4, 5, 6, 5, 6, 8, 7],
  },

  // Vita3K (seeded, low volume): 2 incompatible failures -> suppressed as "<5"!
  {
    packageName: 'org.vita3k.emulator',
    sha256: '18e46da01f9c57c8d3b6fae409c17f8d2f4b6ea03c97bf8f4d6bae205c78b922',
    intent: 'install',
    reason: 'incompatible',
    androidRelease: '12',
    sdkInt: 31,
    buildInfo: 'Anbernic RG556 (RG556_1.08)',
    weekly: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
  },

  // Rare verification_failed (<5 in 7d, 5+ all-time) so visitors see <5 suppression inside reasons table too.
  {
    packageName: 'com.unciv.app',
    sha256: '3a068fc231be79eaf5d81c062be391af416d80c25eb9d1a16f8dc0427e9adb24',
    intent: 'update',
    reason: 'verification_failed',
    androidRelease: '13',
    sdkInt: 33,
    buildInfo: 'AYN Thor (Thor_V1.0.3)',
    weekly: [0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1, 2],
  },

  // Rare installer_error (<5 both 7d and all-time).
  {
    packageName: 'com.amaze.filemanager',
    sha256: '5c28a1e453da9b01b7fa3e284da5b3c1638fa2e470dbf3c381afe26490bcfd26',
    intent: 'install',
    reason: 'installer_error',
    androidRelease: '14',
    sdkInt: 34,
    buildInfo: 'AYN Odin 2 Mini (Odin2Mini_V1.0.1)',
    weekly: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1],
  },
]

const SAMPLE_NOT_COUNTED: readonly StatsNotCountedItem[] = [
  {
    id: 'duckstation',
    packageName: 'com.github.stenzek.duckstation',
    slug: 'duckstation',
    name: 'DuckStation',
    reason: 'This emulator’s license does not allow tShop to redistribute it.',
  },
]

export type StatCount = number | typeof SUPPRESSED_LABEL
export type DownloadIntent = 'install' | 'update' | 'unknown'
export type InstallFailureReason = (typeof INSTALL_FAILURE_REASONS)[number]
export type FailureReasonFamily = 'source' | 'user' | 'compat' | 'installer'

export interface StatsWindow {
  startUtcDay: string
  endUtcDay: string
}

export interface StatsTotals {
  last7Days: number
  last7DaysInstalls: number
  last7DaysUpdates: number
  allTime: number
  failuresLast7Days: number
  failuresAllTime: number
  apps: number
  suppressedAppCells: number
  suppressedFailureCells: number
}

export interface StatsVariantBreakdown {
  versionCode: number | null
  versionName: string
  releasedAt: string
  sha256: string
  abis: readonly string[]
  label: string | null
  sizeLabel: string
  current: boolean
  installs: StatCount
  updates: StatCount
  unknown: StatCount
  total: StatCount
}

export interface StatsAppRow {
  id: string
  entry: Entry
  packageName: string
  slug: string
  name: string
  category: Category
  rank: number
  isWarm: boolean
  installs7d: StatCount
  updates7d: StatCount
  unknown7d: StatCount
  allTime: StatCount
  failures7d: StatCount
  failuresAllTime: StatCount
  weightedDemand7d: number | null
  variants: readonly StatsVariantBreakdown[]
}

export interface StatsNotCountedItem {
  id: string
  packageName: string
  slug: string
  name: string
  reason: string
}

export interface StatsWeeklySeriesRow {
  weekStartUtcDay: string
  packageName: string
  versionCode: number | null
  versionName: string
  variantSha256: string
  install: StatCount
  update: StatCount
  unknown: StatCount
}

export interface StatsFailureReasonRow {
  reason: InstallFailureReason
  last7Days: StatCount
  allTime: StatCount
}

export interface StatsFailureWeeklySeriesRow {
  weekStartUtcDay: string
  packageName: string
  versionCode: number | null
  versionName: string
  variantSha256: string
  intent: DownloadIntent
  reason: InstallFailureReason
  androidRelease: string
  sdkInt: number
  buildInfo: string
  count: StatCount
}

export interface StatsDeviceBuildFailureRow {
  androidRelease: string
  sdkInt: number
  buildInfo: string
  topReason: InstallFailureReason
  last7Days: StatCount
  allTime: StatCount
}

export interface AppFailureBreakdownRow {
  reason: InstallFailureReason
  androidRelease: string
  sdkInt: number
  buildInfo: string
  intent: DownloadIntent
  last7Days: StatCount
  allTime: StatCount
}

/** Exact JSON contract emitted by shared/src/stats.ts (`StatsDocument`). */
export interface PublishedStatsJson {
  generatedAt: string
  window7d: StatsWindow
  suppressionThreshold: typeof SUPPRESS_BELOW
  totals: {
    last7Days: number
    allTime: number
    failuresLast7Days: number
    failuresAllTime: number
    apps: number
  }
  rows: Array<{
    packageName: string
    slug: string
    name: string
    category: string
    rank: number
    installs7d: StatCount
    updates7d: StatCount
    allTime: StatCount
    failures7d: StatCount
    failuresAllTime: StatCount
  }>
  notCounted: Array<{
    packageName: string
    slug: string
    name: string
    reason: string
  }>
  weeklySeries: StatsWeeklySeriesRow[]
  failuresByReason: StatsFailureReasonRow[]
  failureWeeklySeries: StatsFailureWeeklySeriesRow[]
}

export interface WeeklyAggregatePoint {
  weekStartUtcDay: string
  install: number
  update: number
  unknown: number
  total: number
  suppressedBuckets: number
}

export interface WeeklyFailureAggregatePoint {
  weekStartUtcDay: string
  source: number
  user: number
  compat: number
  installer: number
  total: number
  suppressedBuckets: number
  topReason: InstallFailureReason | null
}

export interface StatsDataset {
  label: string
  generatedAt: string
  sinceDate: string
  window7d: StatsWindow
  suppressionThreshold: typeof SUPPRESS_BELOW
  totals: StatsTotals
  rows: readonly StatsAppRow[]
  notCounted: readonly StatsNotCountedItem[]
  weeklySeries: readonly StatsWeeklySeriesRow[]
  failuresByReason: readonly StatsFailureReasonRow[]
  failureWeeklySeries: readonly StatsFailureWeeklySeriesRow[]
  weeks: readonly string[]
  publishedJson: PublishedStatsJson
}

interface RawVariantSeed {
  versionCode: number | null
  versionName: string
  releasedAt: string
  sha256: string
  abis: readonly string[]
  label: string | null
  sizeLabel: string
  current: boolean
  /** 12 tuples of [install, update, unknown] matching WEEKS order. */
  weekly: readonly (readonly [number, number, number])[]
}

interface RawAppSeed {
  id: string
  packageName: string
  isWarm: boolean
  installs7d: number
  updates7d: number
  unknown7d: number
  priorAllTime: number
  variants: readonly RawVariantSeed[]
}

interface RawFailureStreamSeed {
  packageName: string
  sha256: string
  intent: DownloadIntent
  reason: InstallFailureReason
  androidRelease: string
  sdkInt: number
  buildInfo: string
  /** 12 weekly counts matching WEEKS order (index 11 = latest 7d window). */
  weekly: readonly number[]
}

export const STATS_SAMPLE: StatsDataset = buildDataset({
  label: 'Mature storefront (12 weeks)',
  generatedAt: '2026-10-06T00:05:00Z',
  sinceDate: '13 Jul 2026',
  window7d: { startUtcDay: '2026-09-29', endUtcDay: '2026-10-05' },
  seeds: SAMPLE_APP_SEEDS,
  failureSeeds: SAMPLE_FAILURE_SEEDS,
  notCounted: SAMPLE_NOT_COUNTED,
})

export const STATS_LOW_VOLUME: StatsDataset = buildDataset({
  label: 'Early beta (low-volume suppression)',
  generatedAt: '2026-10-06T00:05:00Z',
  sinceDate: '21 Sep 2026',
  window7d: { startUtcDay: '2026-09-29', endUtcDay: '2026-10-05' },
  seeds: SAMPLE_APP_SEEDS.slice(0, 7).map((seed, index) => {
    const scale = index < 2 ? 0.012 : index < 4 ? 0.008 : 0.0025
    const variants = seed.variants.slice(0, 1).map((variant) => ({
      ...variant,
      current: true,
      weekly: variant.weekly.map(([ins, upd], weekIdx): readonly [number, number, number] => {
        if (weekIdx < 9) return [0, 0, 0]
        return [
          Math.max(0, Math.round(ins * scale)),
          Math.max(0, Math.round(upd * scale)),
          weekIdx === 11 && index === 0 ? 2 : 0,
        ]
      }),
    }))
    const lastWeek = variants[0].weekly[11]
    return {
      ...seed,
      isWarm: index < 2,
      installs7d: index === 4 ? 3 : index === 5 ? 2 : index === 6 ? 1 : lastWeek[0],
      updates7d: index === 3 ? 4 : index === 4 ? 1 : index >= 5 ? 0 : lastWeek[1],
      unknown7d: index === 0 ? 2 : 0,
      priorAllTime: 0,
      variants,
    }
  }),
  failureSeeds: [
    {
      packageName: 'com.retroarch.aarch64',
      sha256: '4b91e20a7c3d518f0e2a4b6c8d1f3a5b7c9e0d2f4a6b8c1d3e5f7a9b0c2d4e61',
      intent: 'install',
      reason: 'other_source',
      androidRelease: '13',
      sdkInt: 33,
      buildInfo: 'AYN Thor (Thor_V1.0.3)',
      weekly: [0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 5, 6],
    },
    {
      packageName: 'org.dolphinemu.dolphinemu',
      sha256: '7e21d9f04b8a63c5e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e703',
      intent: 'install',
      reason: 'other_source',
      androidRelease: '14',
      sdkInt: 34,
      buildInfo: 'Retroid Pocket 5 (RP5_1.0)',
      weekly: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3],
    },
    {
      packageName: 'me.magnum.melonds',
      sha256: '1a92c4d6e8f0a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6a8b0c2d4e6f8a009',
      intent: 'install',
      reason: 'permission_required',
      androidRelease: '13',
      sdkInt: 33,
      buildInfo: 'AYN Thor (Thor_V1.0.3)',
      weekly: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2],
    },
  ],
  notCounted: SAMPLE_NOT_COUNTED,
})

export const STATS_EMPTY: StatsDataset = buildDataset({
  label: 'Day-one launch (no downloads yet)',
  generatedAt: '2026-10-06T00:05:00Z',
  sinceDate: '6 Oct 2026',
  window7d: { startUtcDay: '2026-09-29', endUtcDay: '2026-10-05' },
  seeds: SAMPLE_APP_SEEDS.slice(0, 6).map((seed) => ({
    ...seed,
    isWarm: false,
    installs7d: 0,
    updates7d: 0,
    unknown7d: 0,
    priorAllTime: 0,
    variants: seed.variants.slice(0, 1).map((variant) => ({
      ...variant,
      current: true,
      weekly: WEEKS.map((): readonly [number, number, number] => [0, 0, 0]),
    })),
  })),
  failureSeeds: [],
  notCounted: SAMPLE_NOT_COUNTED,
})

/** Aggregates published weekly series into weekly bars, optionally filtered by category or packageName. */
export function aggregateWeeklySeries(
  dataset: StatsDataset,
  filter?: { category?: Category | 'All'; packageName?: string },
): WeeklyAggregatePoint[] {
  const allowedPackages = buildAllowedPackageSet(dataset, filter)

  const byWeek = new Map<string, WeeklyAggregatePoint>()
  for (const week of dataset.weeks) {
    byWeek.set(week, {
      weekStartUtcDay: week,
      install: 0,
      update: 0,
      unknown: 0,
      total: 0,
      suppressedBuckets: 0,
    })
  }

  for (const item of dataset.weeklySeries) {
    if (!allowedPackages.has(item.packageName)) continue
    const point = byWeek.get(item.weekStartUtcDay)
    if (!point) continue

    const ins = numericOrZero(item.install)
    const upd = numericOrZero(item.update)
    const unk = numericOrZero(item.unknown)

    if (item.install === SUPPRESSED_LABEL) point.suppressedBuckets += 1
    if (item.update === SUPPRESSED_LABEL) point.suppressedBuckets += 1
    if (item.unknown === SUPPRESSED_LABEL) point.suppressedBuckets += 1

    point.install += ins
    point.update += upd
    point.unknown += unk
    point.total += ins + upd + unk
  }

  return dataset.weeks.map((week) => byWeek.get(week)!)
}

/** Aggregates published `failureWeeklySeries` into 12-week stacked bars grouped by failure reason family. */
export function aggregateWeeklyFailures(
  dataset: StatsDataset,
  filter?: { category?: Category | 'All'; packageName?: string },
): WeeklyFailureAggregatePoint[] {
  const allowedPackages = buildAllowedPackageSet(dataset, filter)
  const reasonTotalsByWeek = new Map<string, Map<InstallFailureReason, number>>()
  const byWeek = new Map<string, WeeklyFailureAggregatePoint>()

  for (const week of dataset.weeks) {
    byWeek.set(week, {
      weekStartUtcDay: week,
      source: 0,
      user: 0,
      compat: 0,
      installer: 0,
      total: 0,
      suppressedBuckets: 0,
      topReason: null,
    })
    reasonTotalsByWeek.set(week, new Map())
  }

  for (const item of dataset.failureWeeklySeries) {
    if (!allowedPackages.has(item.packageName)) continue
    const point = byWeek.get(item.weekStartUtcDay)
    const reasonMap = reasonTotalsByWeek.get(item.weekStartUtcDay)
    if (!point || !reasonMap) continue

    if (item.count === SUPPRESSED_LABEL) {
      point.suppressedBuckets += 1
      continue
    }

    const family = classifyFailureReasonFamily(item.reason)
    switch (family) {
      case 'source':
        point.source += item.count
        break
      case 'user':
        point.user += item.count
        break
      case 'compat':
        point.compat += item.count
        break
      case 'installer':
        point.installer += item.count
        break
      default:
        assertNever(family)
    }
    point.total += item.count
    reasonMap.set(item.reason, (reasonMap.get(item.reason) ?? 0) + item.count)
  }

  for (const week of dataset.weeks) {
    const point = byWeek.get(week)!
    const reasonMap = reasonTotalsByWeek.get(week)!
    let bestReason: InstallFailureReason | null = null
    let bestCount = 0
    for (const [reason, count] of reasonMap.entries()) {
      if (count > bestCount) {
        bestCount = count
        bestReason = reason
      }
    }
    point.topReason = bestReason
  }

  return dataset.weeks.map((week) => byWeek.get(week)!)
}

/** Summarizes coarse Android OS + build info buckets strictly from published `failureWeeklySeries`. */
export function aggregateFailuresByDeviceBuild(
  dataset: StatsDataset,
  filter?: { category?: Category | 'All' },
): StatsDeviceBuildFailureRow[] {
  const allowedPackages = buildAllowedPackageSet(dataset, filter)
  const latestWeek = dataset.weeks[dataset.weeks.length - 1]
  const buckets = new Map<
    string,
    {
      androidRelease: string
      sdkInt: number
      buildInfo: string
      shown7d: number
      shownAllTime: number
      hasSuppressed7d: boolean
      hasSuppressedAllTime: boolean
      reasonCounts: Map<InstallFailureReason, number>
    }
  >()

  for (const item of dataset.failureWeeklySeries) {
    if (!allowedPackages.has(item.packageName)) continue
    const key = `${item.androidRelease}|${item.sdkInt}|${item.buildInfo}`
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = {
        androidRelease: item.androidRelease,
        sdkInt: item.sdkInt,
        buildInfo: item.buildInfo,
        shown7d: 0,
        shownAllTime: 0,
        hasSuppressed7d: false,
        hasSuppressedAllTime: false,
        reasonCounts: new Map(),
      }
      buckets.set(key, bucket)
    }

    const isLatest = item.weekStartUtcDay === latestWeek
    if (item.count === SUPPRESSED_LABEL) {
      bucket.hasSuppressedAllTime = true
      if (isLatest) bucket.hasSuppressed7d = true
      bucket.reasonCounts.set(item.reason, (bucket.reasonCounts.get(item.reason) ?? 0) + 1)
    } else {
      bucket.shownAllTime += item.count
      if (isLatest) bucket.shown7d += item.count
      bucket.reasonCounts.set(item.reason, (bucket.reasonCounts.get(item.reason) ?? 0) + item.count)
    }
  }

  const rows: StatsDeviceBuildFailureRow[] = []
  for (const bucket of buckets.values()) {
    let topReason: InstallFailureReason = 'unknown'
    let topWeight = -1
    for (const [reason, weight] of bucket.reasonCounts.entries()) {
      if (weight > topWeight) {
        topWeight = weight
        topReason = reason
      }
    }

    const last7Days: StatCount =
      bucket.shown7d > 0 ? bucket.shown7d : bucket.hasSuppressed7d ? SUPPRESSED_LABEL : 0
    const allTime: StatCount =
      bucket.shownAllTime > 0 ? bucket.shownAllTime : bucket.hasSuppressedAllTime ? SUPPRESSED_LABEL : 0

    rows.push({
      androidRelease: bucket.androidRelease,
      sdkInt: bucket.sdkInt,
      buildInfo: bucket.buildInfo,
      topReason,
      last7Days,
      allTime,
    })
  }

  return rows.sort((a, b) => {
    const diff7d = numericOrZero(b.last7Days) - numericOrZero(a.last7Days)
    if (diff7d !== 0) return diff7d
    const diffAll = numericOrZero(b.allTime) - numericOrZero(a.allTime)
    if (diffAll !== 0) return diffAll
    return a.buildInfo.localeCompare(b.buildInfo)
  })
}

/** Summarizes published `failureWeeklySeries` rows for a single app (shown inside the expanded app drawer). */
export function getAppFailures(dataset: StatsDataset, packageName: string): AppFailureBreakdownRow[] {
  const latestWeek = dataset.weeks[dataset.weeks.length - 1]
  const buckets = new Map<
    string,
    {
      reason: InstallFailureReason
      androidRelease: string
      sdkInt: number
      buildInfo: string
      intent: DownloadIntent
      shown7d: number
      shownAllTime: number
      hasSuppressed7d: boolean
      hasSuppressedAllTime: boolean
    }
  >()

  for (const item of dataset.failureWeeklySeries) {
    if (item.packageName !== packageName) continue
    const key = `${item.reason}|${item.intent}|${item.androidRelease}|${item.sdkInt}|${item.buildInfo}`
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = {
        reason: item.reason,
        androidRelease: item.androidRelease,
        sdkInt: item.sdkInt,
        buildInfo: item.buildInfo,
        intent: item.intent,
        shown7d: 0,
        shownAllTime: 0,
        hasSuppressed7d: false,
        hasSuppressedAllTime: false,
      }
      buckets.set(key, bucket)
    }

    const isLatest = item.weekStartUtcDay === latestWeek
    if (item.count === SUPPRESSED_LABEL) {
      bucket.hasSuppressedAllTime = true
      if (isLatest) bucket.hasSuppressed7d = true
    } else {
      bucket.shownAllTime += item.count
      if (isLatest) bucket.shown7d += item.count
    }
  }

  return [...buckets.values()]
    .map((bucket) => ({
      reason: bucket.reason,
      androidRelease: bucket.androidRelease,
      sdkInt: bucket.sdkInt,
      buildInfo: bucket.buildInfo,
      intent: bucket.intent,
      last7Days: bucket.shown7d > 0 ? bucket.shown7d : bucket.hasSuppressed7d ? SUPPRESSED_LABEL : 0,
      allTime: bucket.shownAllTime > 0 ? bucket.shownAllTime : bucket.hasSuppressedAllTime ? SUPPRESSED_LABEL : 0,
    }))
    .sort((a, b) => {
      const diff7d = numericOrZero(b.last7Days) - numericOrZero(a.last7Days)
      if (diff7d !== 0) return diff7d
      const diffAll = numericOrZero(b.allTime) - numericOrZero(a.allTime)
      if (diffAll !== 0) return diffAll
      return a.reason.localeCompare(b.reason)
    })
}

export function formatFailureReasonLabel(reason: InstallFailureReason): string {
  switch (reason) {
    case 'other_source':
      return 'Installed from another source'
    case 'conflict':
      return 'App conflict'
    case 'version_downgrade':
      return 'Newer version installed'
    case 'user_cancelled':
      return 'Cancelled by user'
    case 'permission_required':
      return 'Install permission needed'
    case 'incompatible':
      return 'Incompatible device/OS'
    case 'storage':
      return 'Insufficient storage'
    case 'invalid_apk':
      return 'Invalid APK'
    case 'blocked':
      return 'Blocked by Android'
    case 'timeout':
      return 'Installer timed out'
    case 'verification_failed':
      return 'APK verification failed'
    case 'download_failed':
      return 'Download failed'
    case 'installer_error':
      return 'Installer error'
    case 'unknown':
      return 'Unknown'
    default:
      return assertNever(reason)
  }
}

export function formatFailureReasonDescription(reason: InstallFailureReason): string {
  switch (reason) {
    case 'other_source':
      return 'Already installed with a different signing cert (e.g. Play Store); uninstall existing copy first.'
    case 'conflict':
      return 'Conflicts with another installed package’s provider or permission.'
    case 'version_downgrade':
      return 'A newer versionCode (such as a nightly build) is already installed on the device.'
    case 'user_cancelled':
      return 'User dismissed or declined Android’s system install confirmation.'
    case 'permission_required':
      return 'Android’s “Install unknown apps” toggle is not yet granted to tShop.'
    case 'incompatible':
      return 'No matching ABI or device Android API level is below the APK’s minSdk.'
    case 'storage':
      return 'Not enough free internal storage to unpack and install the APK.'
    case 'invalid_apk':
      return 'Android PackageInstaller rejected the APK as malformed or truncated.'
    case 'blocked':
      return 'Blocked by Android system policy or Google Play Protect.'
    case 'timeout':
      return 'Android’s package installer session timed out before finishing.'
    case 'verification_failed':
      return 'Downloaded file failed on-device SHA-256 or byte-length verification.'
    case 'download_failed':
      return 'Network or HTTP error while fetching the APK before install began.'
    case 'installer_error':
      return 'Generic Android PackageInstaller platform failure.'
    case 'unknown':
      return 'Unclassified failure code returned by Android.'
    default:
      return assertNever(reason)
  }
}

export function classifyFailureReasonFamily(reason: InstallFailureReason): FailureReasonFamily {
  switch (reason) {
    case 'other_source':
    case 'conflict':
    case 'version_downgrade':
      return 'source'
    case 'user_cancelled':
    case 'permission_required':
    case 'storage':
      return 'user'
    case 'incompatible':
    case 'invalid_apk':
    case 'verification_failed':
    case 'download_failed':
      return 'compat'
    case 'blocked':
    case 'timeout':
    case 'installer_error':
    case 'unknown':
      return 'installer'
    default:
      return assertNever(reason)
  }
}

export function suppressCount(value: number): StatCount {
  if (value >= 1 && value < SUPPRESS_BELOW) {
    return SUPPRESSED_LABEL
  }
  return value
}

export function numericOrZero(value: StatCount): number {
  return typeof value === 'number' ? value : 0
}

export function isSuppressed(value: StatCount): value is typeof SUPPRESSED_LABEL {
  return value === SUPPRESSED_LABEL
}

export function formatStatCount(value: StatCount): string {
  if (value === SUPPRESSED_LABEL) {
    return SUPPRESSED_LABEL
  }
  return value.toLocaleString('en-US')
}

export function formatShortWeek(isoDay: string): string {
  const [, month, day] = isoDay.split('-')
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const monthName = months[Number(month) - 1] ?? month
  return `${Number(day)} ${monthName}`
}

function buildDataset(config: {
  label: string
  generatedAt: string
  sinceDate: string
  window7d: StatsWindow
  seeds: readonly RawAppSeed[]
  failureSeeds: readonly RawFailureStreamSeed[]
  notCounted: readonly StatsNotCountedItem[]
}): StatsDataset {
  const rows: StatsAppRow[] = []
  const weeklySeries: StatsWeeklySeriesRow[] = []
  const variantMetaBySha = new Map<string, { versionCode: number | null; versionName: string }>()

  for (const seed of config.seeds) {
    for (const variant of seed.variants) {
      variantMetaBySha.set(variant.sha256, {
        versionCode: variant.versionCode,
        versionName: variant.versionName,
      })
    }
  }

  const failuresByPackage = new Map<string, { last7Days: number; allTime: number }>()
  const failureCountsByReason = new Map<InstallFailureReason, { last7Days: number; allTime: number }>()
  const failureWeeklySeries: StatsFailureWeeklySeriesRow[] = []

  for (const stream of config.failureSeeds) {
    const meta = stream.sha256 ? variantMetaBySha.get(stream.sha256) : undefined
    let pkgCounts = failuresByPackage.get(stream.packageName)
    if (!pkgCounts) {
      pkgCounts = { last7Days: 0, allTime: 0 }
      failuresByPackage.set(stream.packageName, pkgCounts)
    }
    let reasonCounts = failureCountsByReason.get(stream.reason)
    if (!reasonCounts) {
      reasonCounts = { last7Days: 0, allTime: 0 }
      failureCountsByReason.set(stream.reason, reasonCounts)
    }

    for (let w = 0; w < WEEKS.length; w++) {
      const n = stream.weekly[w] ?? 0
      if (n <= 0) continue

      const isLatestWeek = w === WEEKS.length - 1
      pkgCounts.allTime += n
      reasonCounts.allTime += n
      if (isLatestWeek) {
        pkgCounts.last7Days += n
        reasonCounts.last7Days += n
      }

      failureWeeklySeries.push({
        weekStartUtcDay: WEEKS[w],
        packageName: stream.packageName,
        versionCode: meta?.versionCode ?? null,
        versionName: meta?.versionName ?? '',
        variantSha256: stream.sha256,
        intent: stream.intent,
        reason: stream.reason,
        androidRelease: stream.androidRelease,
        sdkInt: stream.sdkInt,
        buildInfo: stream.buildInfo,
        count: suppressCount(n),
      })
    }
  }

  let last7DaysInstalls = 0
  let last7DaysUpdates = 0
  let totalAllTime = 0
  let totalFailuresLast7Days = 0
  let totalFailuresAllTime = 0
  let suppressedAppCells = 0
  let suppressedFailureCells = 0

  for (let i = 0; i < config.seeds.length; i++) {
    const seed = config.seeds[i]
    const entry = byId(seed.id)
    let rawAllTime = seed.priorAllTime

    const variants: StatsVariantBreakdown[] = seed.variants.map((variant) => {
      let variantInstalls = 0
      let variantUpdates = 0
      let variantUnknown = 0

      for (let w = 0; w < WEEKS.length; w++) {
        const [ins, upd, unk] = variant.weekly[w] ?? [0, 0, 0]
        variantInstalls += ins
        variantUpdates += upd
        variantUnknown += unk
        if (ins + upd + unk > 0) {
          weeklySeries.push({
            weekStartUtcDay: WEEKS[w],
            packageName: seed.packageName,
            versionCode: variant.versionCode,
            versionName: variant.versionName,
            variantSha256: variant.sha256,
            install: suppressCount(ins),
            update: suppressCount(upd),
            unknown: suppressCount(unk),
          })
        }
      }

      const variantTotal = variantInstalls + variantUpdates + variantUnknown
      rawAllTime += variantTotal

      return {
        versionCode: variant.versionCode,
        versionName: variant.versionName,
        releasedAt: variant.releasedAt,
        sha256: variant.sha256,
        abis: variant.abis,
        label: variant.label,
        sizeLabel: variant.sizeLabel,
        current: variant.current,
        installs: suppressCount(variantInstalls),
        updates: suppressCount(variantUpdates),
        unknown: suppressCount(variantUnknown),
        total: suppressCount(variantTotal),
      }
    })

    const rawFailures = failuresByPackage.get(seed.packageName) ?? { last7Days: 0, allTime: 0 }

    const installs7d = suppressCount(seed.installs7d)
    const updates7d = suppressCount(seed.updates7d)
    const unknown7d = suppressCount(seed.unknown7d)
    const allTime = suppressCount(rawAllTime)
    const failures7d = suppressCount(rawFailures.last7Days)
    const failuresAllTime = suppressCount(rawFailures.allTime)

    if (isSuppressed(installs7d)) suppressedAppCells += 1
    if (isSuppressed(updates7d)) suppressedAppCells += 1
    if (isSuppressed(allTime)) suppressedAppCells += 1
    if (isSuppressed(failures7d)) suppressedFailureCells += 1
    if (isSuppressed(failuresAllTime)) suppressedFailureCells += 1

    last7DaysInstalls += numericOrZero(installs7d)
    last7DaysUpdates += numericOrZero(updates7d)
    totalAllTime += numericOrZero(allTime)
    totalFailuresLast7Days += numericOrZero(failures7d)
    totalFailuresAllTime += numericOrZero(failuresAllTime)

    const weightedDemand7d =
      isSuppressed(installs7d) || isSuppressed(updates7d)
        ? null
        : Math.round(numericOrZero(installs7d) + 0.25 * numericOrZero(updates7d))

    rows.push({
      id: seed.id,
      entry,
      packageName: seed.packageName,
      slug: seed.id,
      name: entry.name,
      category: entry.category,
      rank: i + 1,
      isWarm: seed.isWarm,
      installs7d,
      updates7d,
      unknown7d,
      allTime,
      failures7d,
      failuresAllTime,
      weightedDemand7d,
      variants,
    })
  }

  // Match shared/src/stats.ts sort order: newest week first, then packageName ASC, versionCode DESC.
  weeklySeries.sort((a, b) => {
    if (a.weekStartUtcDay !== b.weekStartUtcDay) {
      return b.weekStartUtcDay.localeCompare(a.weekStartUtcDay)
    }
    if (a.packageName !== b.packageName) {
      return a.packageName < b.packageName ? -1 : 1
    }
    const vcA = a.versionCode ?? -1
    const vcB = b.versionCode ?? -1
    if (vcA !== vcB) {
      return vcB - vcA
    }
    return a.variantSha256 < b.variantSha256 ? -1 : a.variantSha256 > b.variantSha256 ? 1 : 0
  })

  // Match shared/src/stats.ts compareFailureReasonRows.
  const failuresByReason: StatsFailureReasonRow[] = [...failureCountsByReason.entries()]
    .map(([reason, counts]) => ({
      reason,
      last7Days: suppressCount(counts.last7Days),
      allTime: suppressCount(counts.allTime),
    }))
    .sort((a, b) => {
      const diff7d = numericOrZero(b.last7Days) - numericOrZero(a.last7Days)
      if (diff7d !== 0) return diff7d
      const diffAll = numericOrZero(b.allTime) - numericOrZero(a.allTime)
      if (diffAll !== 0) return diffAll
      return a.reason.localeCompare(b.reason)
    })

  // Match shared/src/stats.ts compareFailureWeeklyBuckets.
  failureWeeklySeries.sort((a, b) => {
    if (a.weekStartUtcDay !== b.weekStartUtcDay) {
      return b.weekStartUtcDay.localeCompare(a.weekStartUtcDay)
    }
    if (a.packageName !== b.packageName) {
      return a.packageName < b.packageName ? -1 : 1
    }
    if (a.reason !== b.reason) {
      return a.reason < b.reason ? -1 : 1
    }
    if (a.sdkInt !== b.sdkInt) {
      return b.sdkInt - a.sdkInt
    }
    if (a.buildInfo !== b.buildInfo) {
      return a.buildInfo < b.buildInfo ? -1 : 1
    }
    if (a.variantSha256 !== b.variantSha256) {
      return a.variantSha256 < b.variantSha256 ? -1 : 1
    }
    return a.intent.localeCompare(b.intent)
  })

  const totalLast7Days = last7DaysInstalls + last7DaysUpdates

  const publishedJson: PublishedStatsJson = {
    generatedAt: config.generatedAt,
    window7d: config.window7d,
    suppressionThreshold: SUPPRESS_BELOW,
    totals: {
      last7Days: totalLast7Days,
      allTime: totalAllTime,
      failuresLast7Days: totalFailuresLast7Days,
      failuresAllTime: totalFailuresAllTime,
      apps: rows.length,
    },
    rows: rows.map((row) => ({
      packageName: row.packageName,
      slug: row.slug,
      name: row.name,
      category: row.category.toLowerCase(),
      rank: row.rank,
      installs7d: row.installs7d,
      updates7d: row.updates7d,
      allTime: row.allTime,
      failures7d: row.failures7d,
      failuresAllTime: row.failuresAllTime,
    })),
    notCounted: config.notCounted.map((item) => ({
      packageName: item.packageName,
      slug: item.slug,
      name: item.name,
      reason: item.reason,
    })),
    weeklySeries,
    failuresByReason,
    failureWeeklySeries,
  }

  return {
    label: config.label,
    generatedAt: config.generatedAt,
    sinceDate: config.sinceDate,
    window7d: config.window7d,
    suppressionThreshold: SUPPRESS_BELOW,
    totals: {
      last7Days: totalLast7Days,
      last7DaysInstalls,
      last7DaysUpdates,
      allTime: totalAllTime,
      failuresLast7Days: totalFailuresLast7Days,
      failuresAllTime: totalFailuresAllTime,
      apps: rows.length,
      suppressedAppCells,
      suppressedFailureCells,
    },
    rows,
    notCounted: config.notCounted,
    weeklySeries,
    failuresByReason,
    failureWeeklySeries,
    weeks: WEEKS,
    publishedJson,
  }
}

function buildAllowedPackageSet(
  dataset: StatsDataset,
  filter?: { category?: Category | 'All'; packageName?: string },
): Set<string> {
  return new Set(
    dataset.rows
      .filter((row) => {
        if (filter?.packageName && row.packageName !== filter.packageName) return false
        if (filter?.category && filter.category !== 'All' && row.category !== filter.category) return false
        return true
      })
      .map((row) => row.packageName),
  )
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`)
}
