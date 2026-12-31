import type { GameTemplate } from '../../../types';

/** The official scoreboard with the expansion's modules, as it was in the cloud on 2027-01-01 (quick actions left out). */
export const CRESCENDO_BOARD = {
 "id": "Built-in-Harmonies",
 "createdAt": 0,
 "bggId": "414317",
 "name": "和諧之森",
 "description": "板塊放置與動物棲息地。",
 "columns": [
  {
   "id": "landscape",
   "name": "樹木",
   "color": "#10b981",
   "isScoring": true,
   "formula": "a1+next",
   "inputType": "clicker",
   "unit": "分",
   "rounding": "none",
   "showPartsInGrid": false,
   "displayMode": "row"
  },
  {
   "id": "animals",
   "name": "山脈",
   "color": "#6b7280",
   "isScoring": true,
   "formula": "a1+next",
   "inputType": "clicker",
   "unit": "分",
   "rounding": "none",
   "showPartsInGrid": false,
   "displayMode": "row"
  },
  {
   "id": "c323392c-896a-4112-9186-1fcb8ac83cf9",
   "name": "原野",
   "color": "#f59e0b",
   "isScoring": true,
   "formula": "a1×c1",
   "constants": {
    "c1": 5
   },
   "inputType": "keypad",
   "unit": "群落",
   "rounding": "none",
   "displayMode": "row"
  },
  {
   "id": "7f170c04-1b93-4cd4-8a40-a6f109c5a2aa",
   "name": "建築",
   "color": "#ef4444",
   "isScoring": true,
   "formula": "a1×c1",
   "constants": {
    "c1": 5
   },
   "inputType": "keypad",
   "unit": "個",
   "rounding": "none",
   "displayMode": "row"
  },
  {
   "id": "426c647a-0521-4bd0-9744-7c6cb6c84f87",
   "name": "水",
   "color": "#3b82f6",
   "isScoring": true,
   "formula": "f1(a1)",
   "f1": [
    {
     "min": 0,
     "max": "next",
     "score": 0,
     "isLinear": false
    },
    {
     "min": 2,
     "max": "next",
     "score": 2,
     "isLinear": false
    },
    {
     "min": 3,
     "max": "next",
     "score": 5,
     "isLinear": false
    },
    {
     "min": 4,
     "max": "next",
     "score": 8,
     "isLinear": false
    },
    {
     "min": 5,
     "max": "next",
     "score": 11,
     "isLinear": false
    },
    {
     "min": 6,
     "score": 4,
     "isLinear": true,
     "unit": 1,
     "unitScore": 4
    }
   ],
   "functions": {
    "f1": [
     {
      "min": 0,
      "max": "next",
      "score": 0,
      "isLinear": false
     },
     {
      "min": 2,
      "max": "next",
      "score": 2,
      "isLinear": false
     },
     {
      "min": 3,
      "max": "next",
      "score": 5,
      "isLinear": false
     },
     {
      "min": 4,
      "max": "next",
      "score": 8,
      "isLinear": false
     },
     {
      "min": 5,
      "max": "next",
      "score": 11,
      "isLinear": false
     },
     {
      "min": 6,
      "score": 4,
      "isLinear": true,
      "unit": 1,
      "unitScore": 4
     }
    ]
   },
   "inputType": "keypad",
   "unit": "個",
   "rounding": "none",
   "displayMode": "row",
   "isAuto": false
  },
  {
   "id": "693fa3df-cbef-4645-a3d2-bc260e97dabf",
   "name": "動物卡",
   "isScoring": true,
   "formula": "a1+next",
   "inputType": "keypad",
   "unit": "分",
   "rounding": "none",
   "displayMode": "row",
   "isAuto": false
  }
 ],
 "supportedColors": [],
 "defaultScoringRule": "HIGHEST_WINS",
 "scoreboardModes": {
  "options": [
   {
    "id": "cb3c5f28-f83a-49e3-ab40-b06f73e0b8c1",
    "name": "A面",
    "group": "圖板",
    "inBase": true
   },
   {
    "id": "0667a2a7-840e-4555-bdcc-2e3df0af914d",
    "name": "B面",
    "group": "圖板"
   },
   {
    "id": "483729e8-bdd4-4040-b437-89c4754b8385",
    "name": "C面",
    "group": "圖板"
   },
   {
    "id": "b52a3cb2-058e-43fd-9a7b-d497c67aeea0",
    "name": "D面",
    "group": "圖板"
   },
   {
    "id": "6ddc36e4-319c-4165-bfb3-c84ef458ede8",
    "name": "精靈"
   },
   {
    "id": "f1c3f360-15da-485b-a7e4-b6129cf12b4b",
    "name": "保護區"
   }
  ],
  "columns": [
   {
    "requiredModeIds": [
     "0667a2a7-840e-4555-bdcc-2e3df0af914d"
    ],
    "column": {
     "id": "8bdc9128-38dc-4dc5-b46f-4678e9b107e0",
     "name": "水",
     "color": "#3b82f6",
     "isScoring": true,
     "formula": "a1×c1",
     "constants": {
      "c1": 5
     },
     "inputType": "keypad",
     "unit": "塊",
     "rounding": "none",
     "displayMode": "row",
     "isAuto": false
    }
   },
   {
    "requiredModeIds": [
     "483729e8-bdd4-4040-b437-89c4754b8385"
    ],
    "column": {
     "id": "DTvOnBFJ",
     "name": "建築",
     "color": "#ef4444",
     "isScoring": true,
     "formula": "a1×c1",
     "constants": {
      "c1": 8
     },
     "inputType": "keypad",
     "unit": "個",
     "rounding": "none",
     "displayMode": "row",
     "isAuto": false
    }
   },
   {
    "requiredModeIds": [
     "b52a3cb2-058e-43fd-9a7b-d497c67aeea0"
    ],
    "column": {
     "id": "BgsNkcOe",
     "name": "樹木",
     "color": "#10b981",
     "isScoring": true,
     "formula": "a1+next",
     "inputType": "clicker",
     "unit": "分",
     "rounding": "none",
     "showPartsInGrid": false,
     "displayMode": "row",
     "isAuto": false
    }
   },
   {
    "requiredModeIds": [
     "b52a3cb2-058e-43fd-9a7b-d497c67aeea0"
    ],
    "column": {
     "id": "ZHrny2cL",
     "name": "原野",
     "color": "#f59e0b",
     "isScoring": true,
     "formula": "a1×c1",
     "constants": {
      "c1": 6
     },
     "inputType": "keypad",
     "unit": "群落",
     "rounding": "none",
     "displayMode": "row",
     "isAuto": false
    }
   },
   {
    "requiredModeIds": [
     "6ddc36e4-319c-4165-bfb3-c84ef458ede8"
    ],
    "column": {
     "id": "mZG1p7Ot",
     "name": "精靈",
     "color": "rgb(var(--c-p-violet))",
     "isScoring": true,
     "formula": "a1+next",
     "inputType": "clicker",
     "unit": "分",
     "rounding": "none",
     "displayMode": "row",
     "isAuto": false
    }
   },
   {
    "requiredModeIds": [
     "f1c3f360-15da-485b-a7e4-b6129cf12b4b"
    ],
    "column": {
     "id": "VdRnuiSX",
     "name": "保護區",
     "isScoring": true,
     "formula": "a1×c1",
     "constants": {
      "c1": 3
     },
     "inputType": "keypad",
     "unit": "個",
     "rounding": "none",
     "displayMode": "row",
     "isAuto": false
    }
   }
  ],
  "order": [
   "landscape",
   "animals",
   "c323392c-896a-4112-9186-1fcb8ac83cf9",
   "7f170c04-1b93-4cd4-8a40-a6f109c5a2aa",
   "426c647a-0521-4bd0-9744-7c6cb6c84f87",
   "8bdc9128-38dc-4dc5-b46f-4678e9b107e0",
   "693fa3df-cbef-4645-a3d2-bc260e97dabf",
   "DTvOnBFJ",
   "BgsNkcOe",
   "ZHrny2cL",
   "mZG1p7Ot",
   "VdRnuiSX"
  ]
 }
} as unknown as GameTemplate;
