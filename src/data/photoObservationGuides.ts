/** Visual vocabulary for existing board labels. A guide supplies no scores or photo coordinates. */
export const returnedAnimals: [RegExp, string][] = [
    [/^(回園|回到動物園的)?獵豹(數)?$|^returnedcheetahs?$/i, 'orange cheetahs'],
    [/^(回園|回到動物園的)?狼(群|數)?$|^returnedwolves$/i, 'blue-purple wolves'],
    [/^(回園|回到動物園的)?蝴蝶(數)?$|^returnedbutterflies$/i, 'pink butterflies (both wings form one piece)'],
];
export const pointUnit = /^(分|points?|vp)$/i;
export const zooName = /^nightatthezoo$/i;
export const llamaName = /^(llamaland|羊駝山谷)$/i;
export const llamaCards = /羊駝牌|llamacards/i;

type Vocabulary = [RegExp, string][];
export const zoo: Vocabulary = [
    [/局中得分|計分軌|scoretrack/i, "The player's colored disc on the central score track."],
    [/未回園|未回到動物園|discovered/i, 'Discovered figures still on the path. Exclude those on outer starting stones.'],
    [/食物|food/i, 'Distinct food icons in small notches of path tiles on the personal board.'],
    [/花粉|pollen/i, 'One stack of pollen tokens per butterfly on the small return board. Read each stack separately.'],
];
export const llama: Vocabulary = [
    [llamaCards, 'Yellow value at lower left of each collected white llama card, including partly covered cards.'],
    [/作物|資源|crops/i, 'Loose corn, cocoa and potato tokens beside the farm. Include individual cut-outs such as green pods and tan potatoes. Exclude icons printed on tiles, wooden llamas and player discs.'],
    [/硬幣|coins/i, 'Loose gray round money beside the farm. Exclude tan potato tokens and colored player markers.'],
    [/目標|objectives/i, 'Shared objective cards marked by this player. A marker needs visible proof that the pictured condition was met.'],
];
export const birds: Vocabulary = [
    [/鳥類卡|birdcards/i, 'One printed feather point value per face-up bird card.'],
    [/鳥蛋|eggs/i, 'Count the physical eggs on each card separately.'],
    [/儲存的食物|cachedfood/i, 'Food tokens on each bird card, excluding the supply and printed icons.'],
    [/塞入的卡片|tuckedcards/i, 'Count visible card backs tucked under each face-up bird separately.'],
];

export const kingdomTerrains = new Map([
    ['麥田', 'W'], ['草地', 'G'], ['森林', 'F'], ['沼澤', 'B'], ['海洋', 'L'], ['礦坑', 'M'],
]);
export const kingdomBonuses = new Map([
    ['中央城堡', { role: 'center', points: 10 }],
    ['完全拼滿', { role: 'filled', points: 5 }],
]);
