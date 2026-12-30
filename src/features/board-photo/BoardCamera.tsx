import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, Images, X } from 'lucide-react';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';
import { useBoardPhotoTranslation, type BoardPhotoMessage } from '../../i18n/boardPhoto';
import { ABOVE, goodEnough, hintFor, tileHint, type CameraHint, type FirstPhoto } from './angles';
import type { GridReading, LiveReading, PhotoReader, Pose, ReaderWorker } from './photoReader';
import { READER_BYTES } from './readerFiles';
import { grab, openPhoto, poseOf, preview, toShot, type Shot } from './shots';

interface Props {
    reader: PhotoReader;
    playerName: string;
    /** Loose tiles on the table: one photo is all it takes. */
    single: boolean;
    /** The first photo can be read at once; `second` settles when the player is done (null: only one), and fails when they leave. */
    onFirst: (first: Shot, second: Promise<Shot | null>, onGrid: (grid: GridReading) => void) => void;
    onDone: (shots: Shot[]) => void;
    onClose: () => void;
}

const MB = 1e6;
const round = 'flex items-center justify-center rounded-full active:scale-95 transition-transform';
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function drawGrid(canvas: HTMLCanvasElement | null, width: number, height: number, live?: LiveReading, good = false) {
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (!live?.hexes) return;
    context.lineWidth = Math.max(3, width / 320);
    context.strokeStyle = good ? '#4be08a' : '#ffd24a';
    for (const hex of live.hexes) {
        context.beginPath();
        hex.forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo'](x * width, y * height));
        context.closePath();
        context.stroke();
    }
}

/** Camera for one player's board: follows the grid and says how to hold the phone. The second photo is taken by itself when it is good. */
export default function BoardCamera({ reader, playerName, single, onFirst, onDone, onClose }: Props) {
    const t = useBoardPhotoTranslation();
    const video = useRef<HTMLVideoElement>(null);
    const grid = useRef<HTMLCanvasElement>(null);
    const files = useRef<HTMLInputElement>(null);
    const [hint, setHint] = useState<CameraHint>(single ? 'frameTiles' : 'frame');
    const [loaded, setLoaded] = useState<number>();
    const [problem, setProblem] = useState<BoardPhotoMessage>();
    const [hasFirst, setHasFirst] = useState(false);
    const [flash, setFlash] = useState(false);

    const shots = useRef<Shot[]>([]);
    const first = useRef<FirstPhoto>();
    /** The first photo's pose, once known: the preview then waits for another angle. Counted, so that the reader is told once. */
    const aim = useRef<{ pose?: Pose; round: number }>({ round: 0 });
    const seen = useRef<{ pose: Pose; tilt?: number }>();
    const second = useRef<{ resolve: (shot: Shot | null) => void; reject: (reason: Error) => void }>();
    const over = useRef(false);

    const leave = useCallback(() => {
        if (!over.current) second.current?.reject(new Error('left'));
        over.current = true;
        reader.watching = false;
        onClose();
    }, [reader, onClose]);
    const { zIndex } = useModalBackHandler(true, leave, 'board-camera');

    const finish = useCallback(() => {
        if (over.current || !shots.current.length) return;
        over.current = true;
        reader.watching = false; // before the promise settles, so that the second reader is free for the photos
        second.current?.resolve(shots.current[1] ?? null);
        onDone(shots.current);
    }, [reader, onDone]);

    const learn = useCallback((known: FirstPhoto, pose?: Pose) => {
        first.current = known;
        // A slanted first photo asks for one from above or from another side; after any other, a slanted one is needed.
        aim.current = { pose: known.found && known.tilt !== undefined && known.tilt >= ABOVE ? pose : undefined, round: aim.current.round + 1 };
        setHint(hintFor(undefined, known));
    }, []);

    const add = useCallback((shot: Shot, from?: { pose: Pose; tilt?: number }) => {
        if (over.current) return;
        shots.current = [...shots.current, shot];
        setFlash(true);
        setTimeout(() => setFlash(false), 150);
        navigator.vibrate?.(30);
        if (shots.current.length > 1) {
            finish();
            return;
        }
        setHasFirst(true);
        seen.current = undefined;
        drawGrid(grid.current, 1, 1);
        learn(from ? { found: true, tilt: from.tilt } : {}, from?.pose);
        onFirst(shot, new Promise((resolve, reject) => { second.current = { resolve, reject }; }), reading => {
            if (over.current || first.current?.tilt !== undefined) return;
            learn({ found: reading.found, tilt: reading.found ? reading.tilt : undefined }, [reading.side, reading.pose]);
        });
        if (single) finish();
    }, [finish, learn, onFirst, single]);

    const press = () => {
        if (video.current?.videoWidth) add(toShot(grab(video.current)), seen.current);
    };

    const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const chosen = [...event.target.files ?? []].slice(0, (single ? 1 : 2) - shots.current.length);
        event.target.value = '';
        if (!chosen.length) return;
        try {
            const opened = await Promise.all(chosen.map(openPhoto));
            opened.forEach(shot => add(shot));
            finish();
        } catch {
            setProblem('openFailed');
        }
    };

    const latest = useRef({ add, onClose });
    useLayoutEffect(() => { latest.current = { add, onClose }; });

    useEffect(() => {
        let alive = true;
        let stream: MediaStream | undefined;
        reader.watching = true;

        const watch = async () => {
            const began = performance.now();
            let changed = 0;
            /** Each message stays long enough to be read, however the readings jump. */
            const say = (next: CameraHint) => {
                if (performance.now() - changed < 800) return;
                changed = performance.now();
                setHint(next);
            };
            const advise = (live?: LiveReading, waiting?: 'loading' | 'busy') =>
                say(single ? tileHint(live, waiting) : hintFor(live, first.current, waiting));
            let told: { eye?: ReaderWorker; round: number } = { round: -1 };
            while (alive && !over.current) {
                const eye = reader.eye;
                if (!eye || !video.current?.videoWidth) {
                    seen.current = undefined;
                    drawGrid(grid.current, 1, 1);
                    advise(undefined, eye ? undefined : reader.starting ? 'loading' : 'busy');
                    // Stored files arrive at once; only a real download is worth numbers.
                    if (reader.starting && performance.now() - began > 1500 && reader.loaded < READER_BYTES * 0.94) setLoaded(reader.loaded);
                    else setLoaded(undefined);
                    await pause(200);
                    continue;
                }
                const { pose, round: now } = aim.current;
                if (told.eye !== eye || told.round !== now) {
                    eye.tell('reset', { pose, above: !!pose });
                    told = { eye, round: now };
                }
                const full = grab(video.current);
                const frame = preview(full);
                try {
                    const live = (await eye.ask('frame', {}, frame)).data as LiveReading;
                    if (!alive || over.current) return;
                    if (aim.current.round !== now) continue;
                    const pose = poseOf(live);
                    const place = pose && { pose, tilt: live.tilt };
                    seen.current = place;
                    const known = !first.current || first.current.found !== undefined;
                    const good = known && !!place && (single ? live.take : goodEnough(live, first.current));
                    drawGrid(grid.current, frame.width, frame.height, live, good);
                    advise(live);
                    if (good && place && first.current) latest.current.add(toShot(full, { ...place, width: frame.width }), place);
                } catch {
                    await pause(300);
                }
            }
        };

        const start = async () => {
            try {
                if (!navigator.mediaDevices?.getUserMedia) throw new Error('missing');
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
                });
                if (!alive || !video.current) {
                    stream.getTracks().forEach(track => track.stop());
                    return;
                }
                video.current.srcObject = stream;
                await video.current.play();
            } catch (error) {
                if (alive) setProblem((error as Error).name === 'NotAllowedError' ? 'cameraDenied' : 'cameraMissing');
                return;
            }
            await watch();
        };
        void start();
        return () => {
            alive = false;
            reader.watching = false;
            stream?.getTracks().forEach(track => track.stop());
        };
    }, [reader, single]);

    const text = problem ? t(problem)
        : hint !== 'loading' ? t(hint)
            : loaded === undefined ? t('starting')
                : t('loading', { total: Math.round(READER_BYTES / MB), loaded: Math.round(loaded / MB) });

    return createPortal(
        <div className="fixed inset-0 bg-black flex flex-col landscape:flex-row" style={{ zIndex }} role="dialog" aria-modal="true" aria-label={t('entry')}>
            <div className={`absolute inset-0 bg-white pointer-events-none transition-opacity duration-150 z-20 ${flash ? 'opacity-80' : 'opacity-0'}`} />

            <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
                <video ref={video} className="absolute inset-0 w-full h-full object-contain" playsInline autoPlay muted />
                <canvas ref={grid} className="absolute inset-0 w-full h-full object-contain pointer-events-none" />
                <div className="safe-area-top-padding absolute top-0 inset-x-0 p-4 flex items-start gap-3 z-10">
                    <button onClick={leave} aria-label={t('close')} className={`${round} w-12 h-12 shrink-0 bg-black/40 text-txt-on-color backdrop-blur-md`}>
                        <X size={24} />
                    </button>
                    <div className="min-w-0 flex-1 rounded-xl bg-black/60 px-4 py-2 text-txt-on-color">
                        <p className="truncate text-xs opacity-80">{playerName}</p>
                        <p role="status" className="text-base font-bold leading-snug">{text}</p>
                    </div>
                </div>
            </div>

            <div className="safe-area-screen-padding flex-none bg-black flex items-center justify-between p-4 h-32 px-8 landscape:h-full landscape:w-32 landscape:flex-col landscape:px-4 landscape:py-8">
                <button onClick={() => files.current?.click()} aria-label={t(single ? 'importOne' : 'import')} title={t(single ? 'importOne' : 'import')} className={`${round} w-14 h-14 border-2 border-white/50 text-txt-on-color`}>
                    <Images size={26} />
                </button>
                <button onClick={press} disabled={!!problem} aria-label={t('shutter')} className={`${round} w-20 h-20 border-4 border-white disabled:opacity-40`}>
                    <span className="w-16 h-16 bg-white rounded-full flex items-center justify-center">
                        <Camera size={28} className="text-txt-secondary" />
                    </span>
                </button>
                {hasFirst
                    ? <button onClick={finish} aria-label={t('done')} title={t('done')} className={`${round} w-14 h-14 bg-brand-primary-deep text-txt-on-color shadow-lg`}>
                        <Check size={28} strokeWidth={3} />
                    </button>
                    : <span className="w-14 h-14" />}
            </div>
            <input ref={files} type="file" accept="image/*" multiple={!single} hidden onChange={pick} />
        </div>,
        document.body,
    );
}
