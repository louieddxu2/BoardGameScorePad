import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import BottomPanel from '../../components/ui/BottomPanel';
import { usePhotoImages } from '../../hooks/usePhotoImages';
import { useBoardPhotoTranslation, type BoardPhotoMessage } from '../../i18n/boardPhoto';
import { imageService } from '../../services/imageService';
import type { GameSession, GameTemplate, PhotoScores, Player } from '../../types';
import { seatDisplayName } from '../../utils/playerSeats';
import { gameOf } from './boards';
import { missesCards, scoreTiles } from './cascadia/fillTiles';
import { KINDS } from './kinds';

interface Props {
    session: GameSession;
    template: GameTemplate;
    player: Player;
    onTake: () => void;
    /** Shows a picture large. */
    onView: (photoId: string) => void;
    onClose: () => void;
}

const NONE: string[] = [];

/** Photo scoring for one player: takes the photo, and shows what the last one gave. */
export default function PhotoScoreSheet({ session, template, player, onTake, onView, onClose }: Props) {
    const t = useBoardPhotoTranslation();
    const [scores, setScores] = useState<PhotoScores | null>();
    const { images } = usePhotoImages(scores?.pictures ?? NONE, session.photoContentIds);
    const { photos } = session;
    useEffect(() => {
        let alive = true;
        imageService.getPhotoScores(session.id, player.id).catch(() => undefined).then(found => {
            if (alive) setScores(found && photos?.includes(found.pictures[0]) ? found : null);
        });
        return () => { alive = false; };
    }, [session.id, player.id, photos]);

    const game = gameOf(template);
    const points = scores?.points ?? [];
    const uncounted = scores ? points.some(([, value]) => value === null) : game === 'cascadia' && missesCards(scoreTiles(session, template, []));

    return (
        <BottomPanel id="photo-score" title={t('sheet_title', { name: seatDisplayName(player) })} closeLabel={t('close')} onClose={onClose}
            footer={<button type="button" onClick={onTake}
                className="w-full min-h-11 flex items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold bg-brand-primary text-txt-on-color">
                <Camera size={18} />{t(scores ? 'retake' : 'take')}
            </button>}>
            {scores === null && <p className="text-sm text-txt-secondary">{t(game === 'cascadia' ? 'introTiles' : 'intro')}</p>}
            {scores && <>
                {[...images].reverse().map(({ id, url }) => (
                    <button key={id} type="button" onClick={() => onView(id)} aria-label={t('enlarge')} className="block w-full mb-2">
                        <img src={url} alt="" className="w-full rounded-lg" />
                    </button>
                ))}
                <div className="flex items-center gap-3">
                    <div className="shrink-0 min-w-16 flex flex-col items-center">
                        <strong className="text-4xl font-bold text-txt-title tabular-nums">{points.reduce((sum, [, value]) => sum + (value ?? 0), 0)}</strong>
                        <span className="text-xs text-txt-secondary">{t('sum')}</span>
                    </div>
                    <ul className={`flex-1 min-w-0 grid gap-y-2 ${points.length > 8 ? 'grid-cols-5' : 'grid-cols-4'}`}>
                        {points.map(([kind, value]) => {
                            const { fill, ink, square } = KINDS[kind];
                            return (
                                <li key={kind} className="flex flex-col items-center gap-0.5">
                                    <span className={`w-9 h-9 flex items-center justify-center text-base font-bold text-txt-on-color ${square ? 'rounded-lg' : 'rounded-full'}`}
                                        style={{ backgroundColor: fill, color: ink }}>{value ?? '–'}</span>
                                    <span className="text-xs text-txt-secondary whitespace-nowrap">{t(`label_${kind}` as BoardPhotoMessage)}</span>
                                </li>
                            );
                        })}
                    </ul>
                </div>
                {!!scores.doubts && <p className="mt-3 text-sm text-status-warning">{t('doubts', { n: scores.doubts })}</p>}
            </>}
            {uncounted && <p className="mt-3 text-sm text-txt-secondary">{t(scores ? 'uncounted' : 'chooseCards')}</p>}
        </BottomPanel>
    );
}
