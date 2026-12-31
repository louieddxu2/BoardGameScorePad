import { READER_VERSION, READERS, RUNTIME_BYTES, type ReaderName } from './readerFiles';

const READER_URL = `/photo-reader/worker.js?v=${READER_VERSION}`;

type Matrix = number[][];
/** Which side of the board, and how it lies in a picture of a known size; for loose tiles also the place of each. */
export type Pose = [side: string, matrix: Matrix, tiles?: Matrix];

/** What the reader says about one preview frame. */
export interface LiveReading {
    state: 'search' | 'follow';
    count: number;
    take: boolean;
    work?: string;
    pose?: Matrix;
    side?: string;
    /** Degrees away from straight down. */
    tilt?: number;
    oblique?: boolean;
    whole?: boolean;
    /** Degrees round the board since the first picture; null when it is another side of the board. */
    turn?: number | null;
    /** Taken from above, as asked for after a slanted first picture. */
    above?: boolean;
    hexes?: [number, number][][];
    /** Loose tiles: grid place and exact middle of each. */
    tiles?: Matrix;
}

/** Where the board lies in a photo. */
export interface GridReading {
    found: boolean;
    pose: Matrix;
    side: string;
    size: [number, number];
    tilt: number;
    oblique: boolean;
    hexes: [number, number][][];
}

interface Reply {
    data: unknown;
    read?: Uint8Array;
}

/** One background program with its own copy of the reader. */
export class ReaderWorker {
    private readonly worker = new Worker(READER_URL);
    private readonly waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
    private sequence = 0;

    constructor(
        game: ReaderName,
        addOns: ReaderName[],
        files: Record<string, ArrayBuffer> | undefined,
        private readonly on: {
            ready: (files: Record<string, ArrayBuffer>) => void;
            progress?: (loaded: number) => void;
            broken: () => void;
        },
    ) {
        this.worker.onmessage = ({ data }) => this.receive(data);
        this.worker.onerror = () => this.fail();
        this.worker.postMessage({ type: 'begin', game, version: READERS[game].version, addOns: addOns.map(name => ({ name, version: READERS[name].version })), files }, files ? Object.values(files) : []);
    }

    private receive(message: any) {
        if (message.type === 'ready') this.on.ready(message.files);
        else if (message.type === 'progress') this.on.progress?.(message.loaded);
        else if (message.type === 'error' && message.fatal) this.fail();
        else if (message.id !== undefined) {
            const request = this.waiting.get(message.id);
            this.waiting.delete(message.id);
            if (message.type === 'error') request?.reject(new Error(message.text));
            else request?.resolve(message);
        }
    }

    private fail() {
        this.close();
        this.on.broken();
    }

    close() {
        this.worker.terminate();
        for (const { reject } of this.waiting.values()) reject(new Error('stopped'));
        this.waiting.clear();
    }

    /** Messages without an answer. */
    tell(type: string, more: object = {}) {
        this.worker.postMessage({ type, ...more });
    }

    ask(type: string, more: object = {}, canvas?: HTMLCanvasElement): Promise<Reply> {
        return new Promise((resolve, reject) => {
            const id = ++this.sequence;
            this.waiting.set(id, { resolve, reject });
            if (!canvas) {
                this.worker.postMessage({ type, id, ...more });
                return;
            }
            const { width: w, height: h } = canvas;
            const pixels = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data.buffer;
            this.worker.postMessage({ type, id, pixels, w, h, ...more }, [pixels]);
        });
    }
}

/**
 * Two readers side by side: `main` reads the boards, `helper` looks through the camera and reads cards.
 * The helper starts once the first is ready and takes over its files. Without it (little memory) the first
 * does everything in turn.
 */
export class PhotoReader {
    readonly main: ReaderWorker;
    readonly ready: Promise<void>;
    private readonly fail: () => void;
    private helper?: ReaderWorker;
    private helperReady = false;
    private lent = false;
    private isReady = false;
    broken = false;
    /** The camera is open and wants the helper. */
    watching = false;
    /** The first reader works on a photo; its preview reading would be in the way. */
    reading = false;
    loaded = 0;
    /** Everything there is to load. */
    readonly bytes: number;

    /** `addOns`: folders that add expansions to the game's own reader. */
    constructor(private readonly game: ReaderName, readonly addOns: ReaderName[] = []) {
        this.bytes = [game, ...addOns].reduce((sum, name) => sum + READERS[name].bytes, RUNTIME_BYTES);
        let ready!: () => void;
        let failed!: (error: Error) => void;
        this.ready = new Promise((resolve, reject) => { ready = resolve; failed = reject; });
        this.ready.catch(() => undefined);
        this.fail = () => failed(new Error('stopped'));
        this.main = new ReaderWorker(game, addOns, undefined, {
            ready: files => {
                this.isReady = true;
                ready();
                this.startHelper(files);
            },
            progress: loaded => { this.loaded = loaded; },
            broken: () => {
                this.broken = true;
                this.helper?.close();
                this.fail();
            },
        });
    }

    private startHelper(files: Record<string, ArrayBuffer>) {
        this.helper = new ReaderWorker(this.game, this.addOns, files, {
            ready: () => { this.helperReady = true; },
            broken: () => { this.helper = undefined; this.helperReady = false; },
        });
    }

    /** The reader for the camera preview; undefined while none is free. */
    get eye(): ReaderWorker | undefined {
        if (this.broken || !this.isReady) return undefined;
        if (this.helperReady) return this.lent ? undefined : this.helper;
        return this.reading ? undefined : this.main;
    }

    get starting() { return !this.isReady; }

    /** Lends the helper for a while, unless the camera needs it: then the first reader does the work. */
    async withSecond<T>(work: (reader: ReaderWorker) => Promise<T>): Promise<T> {
        if (!this.helper || !this.helperReady || this.lent || this.watching) return work(this.main);
        this.lent = true;
        try {
            return await work(this.helper);
        } finally {
            this.lent = false;
        }
    }

    close() {
        this.broken = true;
        this.main.close();
        this.helper?.close();
        this.fail();
    }
}
