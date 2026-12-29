/**
 * The reader's own files in `public/photo-reader` (without the runtime in its versioned folder): their fingerprint,
 * sent with every address so that phones fetch a changed file again. `readerFiles.test.ts` tells the new value.
 */
export const READER_VERSION = 'f124e1cf3f';

/** Everything the reader downloads before it is ready, in bytes, for the progress on the camera screen. */
export const READER_BYTES = 22_240_000;
