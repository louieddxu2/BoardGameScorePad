import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useConfirm } from '../../hooks/useConfirm';
import { useToast } from '../../hooks/useToast';
import { useBoardPhotoTranslation, type BoardPhotoMessage } from '../../i18n/boardPhoto';
import { imageService } from '../../services/imageService';
import type { GameSession, GameTemplate } from '../../types';
import { compressAndResizeImage } from '../../utils/imageProcessing';
import { seatDisplayName } from '../../utils/playerSeats';
import type { SessionCapabilities } from '../multiplayer/sessionCapabilities';
import { fillScores, gameOf, hasScores } from './boards';
import type { GridReading, PhotoReader } from './photoReader';
import type { Shot } from './shots';

// Loaded with the first photo: nobody else downloads any of it.
const BoardCamera = React.lazy(() => import('./BoardCamera'));
const PhotoScoreSheet = React.lazy(() => import('./PhotoScoreSheet'));
/** The readers take much memory; they stop when no photo was taken for this long. */
const REST = 3 * 60_000;

interface Options {
    session: GameSession;
    template: GameTemplate;
    capabilities: SessionCapabilities;
    onUpdate: (next: GameSession, mediaOnly?: boolean) => Promise<void> | void;
    /** The photos of this player are taken; the scores follow later. */
    onTaken: (playerId: string) => void;
    /** Shows a stored photo large. */
    onView: (photoId: string) => void;
}

/** While a player's photo is being read, nobody may type into that player's column. */
const lock = (capabilities: SessionCapabilities, reading: ReadonlySet<string>): SessionCapabilities => reading.size ? {
    ...capabilities,
    canEditScore: (playerId, column) => !reading.has(playerId) && !column?.isShared && capabilities.canEditScore(playerId, column),
    canEditTotal: playerId => !reading.has(playerId) && capabilities.canEditTotal(playerId),
} : capabilities;

/** Scores from a photo of a player's board, worked out on this device while the game goes on. */
export function usePhotoScoring({ session, template, capabilities, onUpdate, onTaken, onView }: Options) {
    const t = useBoardPhotoTranslation();
    const game = gameOf(template);
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const [reading, setReading] = useState<ReadonlySet<string>>(() => new Set());
    /** Whose photo scoring is open; the camera opens on top of it. */
    const [sheet, setSheet] = useState<string>();
    const [camera, setCamera] = useState<{ playerId: string; reader: PhotoReader }>();
    const reader = useRef<PhotoReader>();
    const queue = useRef<Promise<void>>(Promise.resolve());
    const waiting = useRef(0);
    const isOpen = useRef(false);
    const rest = useRef<ReturnType<typeof setTimeout>>();
    const latest = useRef({ session, template, onUpdate, onTaken, capabilities, t });
    useLayoutEffect(() => { latest.current = { session, template, onUpdate, onTaken, capabilities, t }; });
    useLayoutEffect(() => { isOpen.current = !!camera; }, [camera]);
    const live = useRef<string>();

    const stop = useCallback(() => {
        clearTimeout(rest.current);
        reader.current?.close();
        reader.current = undefined;
    }, []);
    useEffect(() => {
        live.current = session.id;
        return () => {
            live.current = undefined;
            stop();
            setReading(new Set());
            setSheet(undefined);
            setCamera(undefined);
        };
    }, [session.id, stop]);

    const relax = useCallback(() => {
        clearTimeout(rest.current);
        rest.current = setTimeout(() => { if (!waiting.current && !isOpen.current) stop(); }, REST);
    }, [stop]);

    const mark = (playerId: string, on: boolean) => setReading(old => {
        const next = new Set(old);
        if (on) next.add(playerId); else next.delete(playerId);
        return next;
    });

    const nameOf = (playerId: string) => {
        const player = latest.current.session.players.find(candidate => candidate.id === playerId);
        return player ? seatDisplayName(player) : '';
    };

    /** Stored like any other photo of this game: smaller than what the scores were read from. */
    const store = async (canvases: HTMLCanvasElement[], sessionId: string) => {
        const { toPhoto } = await import('./shots');
        const ids: string[] = [];
        for (const canvas of canvases) {
            const smaller = await compressAndResizeImage(await toPhoto(canvas), 1, 1920);
            ids.push((await imageService.saveImage(smaller, sessionId, 'session')).id);
        }
        return ids;
    };

    const take = async (playerId: string) => {
        const player = session.players.find(candidate => candidate.id === playerId);
        if (!player || camera || !game) return;
        if (hasScores(player) && !await confirm({
            title: t('overwrite_title'),
            message: t('overwrite_message', { name: seatDisplayName(player) }),
            confirmText: t('overwrite_confirm'),
        })) return;
        try {
            const { PhotoReader: Reader } = await import('./photoReader');
            if (live.current !== session.id) return;
            clearTimeout(rest.current);
            if (!reader.current || reader.current.broken) {
                const fresh = reader.current = new Reader(game);
                fresh.ready.catch(() => {
                    if (reader.current !== fresh) return;
                    reader.current = undefined;
                    setCamera(undefined);
                    showToast({ type: 'error', message: latest.current.t('loadFailed') });
                });
            }
            setCamera({ playerId, reader: reader.current });
        } catch {
            showToast({ type: 'error', message: t('loadFailed') });
        }
    };

    const read = (first: Shot, second: Promise<Shot | null>, onGrid: (grid: GridReading) => void) => {
        if (!camera) return;
        const { playerId, reader: by } = camera;
        const sessionId = session.id;
        // Leaving the camera without finishing means: forget these photos.
        const decided = second.then(() => true, () => false);
        const readTileBoard = async (reader: PhotoReader, shot: Shot) => {
            const [{ readTiles }, { fillTiles, missesCards, scoreTiles }] = await Promise.all([import('./cascadia/readTiles'), import('./cascadia/fillTiles')]);
            let missing = false;
            const result = await readTiles(reader, shot, tiles => {
                const scores = scoreTiles(latest.current.session, latest.current.template, tiles);
                missing = missesCards(scores);
                return scores;
            });
            return { ...result, missing, fill: (now: GameSession, on: GameTemplate) => fillTiles(now, on, playerId, result.tiles) };
        };
        const job = async () => {
            waiting.current++;
            try {
                await by.ready;
                by.reading = true;
                const result = game === 'cascadia' ? await readTileBoard(by, first)
                    : await import('./readBoard').then(async ({ readBoard }) => {
                        const board = await readBoard(by, first, second, onGrid);
                        return { ...board, missing: false, fill: (now: GameSession, on: GameTemplate) => fillScores(now, on, playerId, board.reading) };
                    });
                if (!await decided || live.current !== sessionId) return;
                const photos = await store(result.pictures, sessionId).catch(() => []);
                if (photos.length) {
                    await imageService.setPhotoScores({ playerId, pictures: photos, points: result.points, doubts: result.doubts })
                        .catch(error => console.error('Photo scores not kept', error));
                }
                if (live.current !== sessionId) return;
                const now = latest.current;
                const filled = result.fill(now.session, now.template);
                const next = { ...filled, photos: [...now.session.photos ?? [], ...photos] };
                // A guest's scores and photos travel separately: the photos stay on this device.
                if (now.capabilities.role === 'player') await now.onUpdate({ ...now.session, photos: next.photos }, true);
                await now.onUpdate(next);
                const total = filled.players.find(player => player.id === playerId)?.totalScore ?? 0;
                showToast({
                    type: result.doubts ? 'warning' : 'success',
                    message: now.t(result.missing ? 'cardsMissing' : result.doubts ? 'filledCheck' : 'filled', { name: nameOf(playerId), total, n: result.doubts }),
                    duration: result.doubts || result.missing ? 8000 : 4000,
                });
            } catch (error) {
                if (await decided && live.current === sessionId) {
                    const code = (error as { code?: string }).code ?? 'other';
                    showToast({ type: 'error', duration: 8000, message: latest.current.t(`failed_${code}` as BoardPhotoMessage, { name: nameOf(playerId) }) });
                }
            } finally {
                by.reading = false;
                waiting.current--;
                if (live.current === sessionId) {
                    if (await decided) mark(playerId, false);
                    relax();
                }
            }
        };
        queue.current = queue.current.then(job, job);
    };

    const done = (shots: Shot[]) => {
        if (!camera) return;
        const { playerId } = camera;
        const sessionId = session.id;
        mark(playerId, true);
        setCamera(undefined);
        setSheet(undefined);
        onTaken(playerId);
        void store(shots.map(shot => shot.full), sessionId).then(async ids => {
            const now = latest.current;
            if (live.current === sessionId) await now.onUpdate({ ...now.session, photos: [...now.session.photos ?? [], ...ids] }, true);
        }).catch(error => console.error('Photo save failed', error));
    };

    const close = useCallback(() => {
        setCamera(undefined);
        relax();
    }, [relax]);

    const player = session.players.find(candidate => candidate.id === (camera?.playerId ?? sheet));
    return {
        /** Players whose photo is being read. */
        reading,
        capabilities: useMemo(() => lock(capabilities, reading), [capabilities, reading]),
        isOpen: !!camera || !!sheet,
        /** Opens photo scoring for one player; undefined where photos cannot be read. */
        open: game && capabilities.canUseMediaTools && session.status === 'active' && typeof Worker !== 'undefined' ? setSheet : undefined,
        view: player && <>
            {sheet && <Suspense fallback={null}>
                <PhotoScoreSheet session={session} template={template} player={player} onTake={() => void take(player.id)} onView={onView} onClose={() => setSheet(undefined)} />
            </Suspense>}
            {camera && <Suspense fallback={null}>
                <BoardCamera reader={camera.reader} single={game === 'cascadia'} playerName={seatDisplayName(player)} onFirst={read} onDone={done} onClose={close} />
            </Suspense>}
        </>,
    };
}
