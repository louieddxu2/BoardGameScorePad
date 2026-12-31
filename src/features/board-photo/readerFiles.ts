/**
 * The files of the photo reader in `public/photo-reader`. Each folder has its own fingerprint, sent with every address, so that
 * phones fetch a changed file again and a change to one game costs nothing for another. `crescendo` is an expansion of `harmonies`. `readerFiles.test.ts` tells the new values.
 */
export const READERS = {
    harmonies: { version: '1e9b24f8cb', bytes: 3_508_247 },
    crescendo: { version: '55d3392137', bytes: 1_640_000 },
    cascadia: { version: '3d44f1489c', bytes: 132_728 },
};
export type ReaderName = keyof typeof READERS;

/** What all games share, without the runtime in its versioned folder. */
export const READER_VERSION = '58bdc988a1';
/** The runtime, the same for every game: most of the first download. */
export const RUNTIME_BYTES = 18_720_000;
