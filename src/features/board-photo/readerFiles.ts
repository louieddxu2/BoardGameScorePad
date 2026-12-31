/**
 * The files of the photo reader in `public/photo-reader`. Each folder has its own fingerprint, sent with every address, so that
 * phones fetch a changed file again and a change to one game costs nothing for another. `readerFiles.test.ts` tells the new values.
 */
export const READERS = {
    harmonies: { version: '25f3bbd081', bytes: 3_510_000 },
    cascadia: { version: '55f3cbe09d', bytes: 131726 },
};
export type ReaderName = keyof typeof READERS;

/** What all games share, without the runtime in its versioned folder. */
export const READER_VERSION = '4bd551110d';
/** The runtime, the same for every game: most of the first download. */
export const RUNTIME_BYTES = 18_720_000;
