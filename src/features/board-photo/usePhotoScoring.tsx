import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useConfirm } from '../../hooks/useConfirm';
import { useToast } from '../../hooks/useToast';
import { useBoardPhotoTranslation, type BoardPhotoMessage } from '../../i18n/boardPhoto';
import { imageService } from '../../services/imageService';
import type { GameSession, GameTemplate, PhotoScores } from '../../types';
import { compressAndResizeImage } from '../../utils/imageProcessing';
import { seatDisplayName } from '../../utils/playerSeats';
import type { SessionCapabilities } from '../multiplayer/sessionCapabilities';
import { correctScores } from './correctScores';
import { addOnsOf, hasScores, isExpansionOff, photoGameOf } from './games';
import type { PhotoGame } from './photoGame';
import type { GridReading, PhotoReader } from './photoReader';
import { layOver } from './pictureParts';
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
    const game = photoGameOf(template);
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const [reading, setReading] = useState<ReadonlySet<string>>(() => new Set());
    /** Whose photo scoring is open; the camera opens on top of it. */
    const [sheet, setSheet] = useState<string>();
    const [camera, setCamera] = useState<{ playerId: string; reader: PhotoReader; parts: PhotoGame }>();
    const reader = useRef<PhotoReader>();
    const queue = useRef<Promise<void>>(Promise.resolve());
    const waiting = useRef(0);
    const isOpen = useRef(false);
    const rest = useRef<ReturnType<typeof setTimeout>>();
    const latest = useRef({ session, template, onUpdate, onTaken, capabilities, t });
    useLayoutEffect(() => { latest.current = { session, template, onUpdate, onTaken, capabilities, t }; });
    useLayoutEffect(() => { isOpen.current = !!camera; }, [camera]);
    const live = useRef<string>();
    /** Where the photo of a shot was stored. */
    const kept = useRef(new WeakMap<Shot, Promise<string>>());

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
            const [{ PhotoReader: Reader }, parts] = await Promise.all([import('./photoReader'), game.load()]);
            if (live.current !== session.id) return;
            clearTimeout(rest.current);
            const addOns = addOnsOf(game, template, session.enabledModeIds);
            const old = reader.current;
            const isFitting = !!old && !old.broken && old.addOns.join() === addOns.join();
            if (old && !isFitting) void queue.current.then(() => old.close()); // it may still read an earlier photo
            if (!isFitting) {
                const fresh = reader.current = new Reader(game.reader, addOns);
                fresh.ready.catch(() => {
                    if (reader.current !== fresh) return;
                    reader.current = undefined;
                    setCamera(undefined);
                    showToast({ type: 'error', message: latest.current.t('loadFailed') });
                });
            }
            setCamera({ playerId, reader: reader.current!, parts });
        } catch {
            showToast({ type: 'error', message: t('loadFailed') });
        }
    };

    /** A guest cannot change which modules are in play. */
    const boardNow = () => {
        const { session, template, capabilities } = latest.current;
        return { session, template, isFixed: !capabilities.canManageSession };
    };

    const read = (first: Shot, second: Promise<Shot | null>, onGrid: (grid: GridReading) => void) => {
        if (!camera) return;
        const { playerId, reader: by, parts } = camera;
        const sessionId = session.id;
        // Leaving the camera without finishing means: forget these photos.
        const decided = second.then(() => true, () => false);
        const job = async () => {
            waiting.current++;
            try {
                await by.ready;
                by.reading = true;
                const { reading, shots } = await parts.read({ reader: by, first, second, onGrid, board: boardNow() });
                if (!await decided || live.current !== sessionId) return;
                const drawings = shots.map(({ full }, view) => parts.draw(reading, view, full, latest.current));
                const points = parts.points(reading, latest.current);
                const { doubts } = drawings[0];
                const photos = await Promise.all(shots.map(({ full }, view) => layOver(full, drawings[view])))
                    .then(pictures => store(pictures, sessionId))
                    .catch((error): string[] => { console.error('Photo result not kept', error); return []; });
                // The photos themselves are added to the game first: they may still be on their way when reading was quick.
                const originals = await Promise.all(shots.map(shot => kept.current.get(shot))).catch(() => []);
                if (photos.length) {
                    await imageService.setPhotoScores({
                        playerId, pictures: photos, points, doubts, modes: latest.current.session.enabledModeIds,
                        ...(originals.length && originals.every(Boolean) ? { reading, originals: originals as string[] } : {}),
                    }).catch(error => console.error('Photo scores not kept', error));
                }
                if (live.current !== sessionId) return;
                const now = latest.current;
                const filled = parts.fill(reading, boardNow(), playerId);
                const next = { ...filled, photos: [...now.session.photos ?? [], ...photos] };
                // A guest's scores and photos travel separately: the photos stay on this device.
                if (now.capabilities.role === 'player') await now.onUpdate({ ...now.session, photos: next.photos }, true);
                await now.onUpdate(next);
                const total = filled.players.find(player => player.id === playerId)?.totalScore ?? 0;
                const incomplete = points.some(([, value]) => value === null);
                showToast({
                    type: doubts ? 'warning' : 'success',
                    message: now.t(incomplete ? 'cardsMissing' : doubts ? 'filledCheck' : 'filled', { name: nameOf(playerId), total, n: doubts }),
                    duration: doubts || incomplete ? 8000 : 4000,
                });
            } catch (error) {
                if (await decided && live.current === sessionId) {
                    const known = (error as { code?: string }).code ?? 'other';
                    const code = known === 'board' && isExpansionOff(game!, latest.current.template, latest.current.session.enabledModeIds) ? 'expansion' : known;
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
        const stored = store(shots.map(shot => shot.full), sessionId).then(async ids => {
            const now = latest.current;
            if (live.current === sessionId) await now.onUpdate({ ...now.session, photos: [...now.session.photos ?? [], ...ids] }, true);
            return ids;
        });
        stored.catch(error => console.error('Photo save failed', error));
        shots.forEach((shot, n) => {
            const id = stored.then(ids => ids[n]);
            id.catch(() => undefined);
            kept.current.set(shot, id);
        });
    };

    /** Replaces the last result of a player's photo by a corrected one. `photos`: what the marks are drawn on. */
    const correct = async (parts: PhotoGame, scores: PhotoScores, reading: unknown, photos: HTMLImageElement[]) => {
        const { playerId } = scores;
        const sessionId = session.id;
        try {
            const board = latest.current;
            const drawings = photos.map(({ naturalWidth: width, naturalHeight: height }, view) => parts.draw(reading, view, { width, height }, board));
            const pictures = await store(await Promise.all(photos.map((photo, view) => layOver(photo, drawings[view]))), sessionId);
            await imageService.setPhotoScores({
                ...scores, pictures, reading, points: parts.points(reading, board), doubts: drawings[0].doubts, modes: board.session.enabledModeIds,
            });
            if (live.current !== sessionId) return;
            const now = latest.current;
            const next = correctScores(parts, boardNow(), scores, reading);
            const old = new Set(scores.pictures);
            next.photos = [...(now.session.photos ?? []).filter(id => !old.has(id)), ...pictures];
            if (now.capabilities.role === 'player') await now.onUpdate({ ...now.session, photos: next.photos }, true);
            await now.onUpdate(next);
            await Promise.all(scores.pictures.map(id => imageService.deleteImage(id)));
            const total = next.players.find(player => player.id === playerId)?.totalScore ?? 0;
            showToast({ type: 'success', message: now.t('filled', { name: nameOf(playerId), total }) });
        } catch (error) {
            console.error('Photo scores not corrected', error);
            showToast({ type: 'error', message: latest.current.t('updateFailed') });
        }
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
                <PhotoScoreSheet game={game!} session={session} template={template} player={player} onTake={() => void take(player.id)} onView={onView} onCorrect={correct} onClose={() => setSheet(undefined)} />
            </Suspense>}
            {camera && <Suspense fallback={null}>
                <BoardCamera reader={camera.reader} plan={camera.parts.camera} playerName={seatDisplayName(player)} onFirst={read} onDone={done} onClose={close} />
            </Suspense>}
        </>,
    };
}
