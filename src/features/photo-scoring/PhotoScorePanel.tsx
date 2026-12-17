import { seatDisplayName } from '../../utils/playerSeats';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Camera, Images, LoaderCircle, ScanLine } from 'lucide-react';
import BottomPanel from '../../components/ui/BottomPanel';
import { usePhotoImages } from '../../hooks/usePhotoImages';
import { useToast } from '../../hooks/useToast';
import { useCommonTranslation } from '../../i18n/common';
import { usePhotoTranslation, type PhotoMessage } from '../../i18n/photoScoring';
import { useTranslation } from '../../i18n';
import type { GameSession, GameTemplate } from '../../types';
import type { SessionCapabilities } from '../multiplayer/sessionCapabilities';
import { existingInput, planPhoto, previewPhoto, type PhotoPlan, type Reading } from './scoreInputs';
import { readPhoto } from './readPhoto';
import { usesSquareKingdom } from './territories';
import type { PhotoResult } from './photoReadings';
import ScoreReview from './ScoreReview';

interface Props {
    session: GameSession;
    template: GameTemplate;
    capabilities: SessionCapabilities;
    onApply: (next: GameSession) => Promise<void>;
    onClose: () => void;
}
export interface Draft extends PhotoResult {
    before: GameSession;
    plan: PhotoPlan;
    source: string;
}

const emptyPhotos: string[] = [];
const action = 'flex items-center justify-center gap-2 rounded-lg px-3 min-h-11 text-sm font-semibold disabled:opacity-50';
const primary = action + ' flex-1 bg-brand-primary text-txt-on-color';
const secondary = action + ' border border-surface-border text-txt-secondary hover:bg-surface-hover';

export default function PhotoScorePanel({ session, template, capabilities, onApply, onClose }: Props) {
    const t = usePhotoTranslation();
    const { language } = useTranslation();
    const { t: common } = useCommonTranslation();
    const { showToast } = useToast();
    const { images } = usePhotoImages(session.photos ?? emptyPhotos, session.photoContentIds);
    const players = session.players.filter(player => capabilities.canManageSession ||
        (capabilities.playerIds ?? [capabilities.playerId]).includes(player.id));
    const [choice, setTarget] = useState<string | null>(null);
    // A removed player's selection must not silently expand to everyone.
    const target = capabilities.canManageSession || players.some(player => choice === player.id)
        ? choice : players[0]?.id ?? '';
    const [file, setFile] = useState<string>();
    const [photoId, setPhotoId] = useState<string>();
    const url = file ?? images.find(image => image.id === photoId)?.url;
    const [busy, setBusy] = useState<PhotoMessage>();
    const [error, setError] = useState<PhotoMessage>();
    const [draft, setDraft] = useState<Draft>();
    const [selected, setSelected] = useState<Reading[]>([]);
    const request = useRef<AbortController>();
    const camera = useRef<HTMLInputElement>(null);
    const library = useRef<HTMLInputElement>(null);
    const scroll = useRef<HTMLDivElement>(null);
    const plan = useMemo(() => planPhoto(session, template, target, capabilities.canEditScore),
        [session, template, target, capabilities]);
    const latest = useRef({ session, template, plan, url, onApply });
    useLayoutEffect(() => { latest.current = { session, template, plan, url, onApply }; });
    useLayoutEffect(() => () => request.current?.abort(), []);
    useLayoutEffect(() => () => { if (file) URL.revokeObjectURL(file); }, [file]);

    const close = () => {
        request.current?.abort();
        onClose();
    };
    const reset = () => {
        setDraft(undefined);
        setSelected([]);
        setError(undefined);
    };
    const chooseFile = (event: React.ChangeEvent<HTMLInputElement>) => {
        const photo = event.target.files?.[0];
        event.target.value = '';
        if (!photo) return;
        reset();
        setPhotoId(undefined);
        setFile(URL.createObjectURL(photo));
    };

    const apply = async (result: Draft, rows: Reading[], signal: AbortSignal) => {
        const current = latest.current;
        const next = previewPhoto(result.plan, current.plan, result.before, current.session, current.template, rows);
        if (!next || !rows.length || current.url !== result.source) throw new Error('stale');
        setBusy('saving');
        await current.onApply(next).catch(() => { throw new Error('failed'); });
        if (!signal.aborted) {
            showToast({ type: 'success', message: t('filled', { n: rows.length }) });
            onClose();
        }
    };

    const run = async () => {
        if (request.current || !url || !plan.cells.length) return;
        const controller = new AbortController();
        request.current = controller;
        const { signal } = controller;
        setError(undefined);
        try {
            if (draft) return await apply(draft, selected, signal);
            setBusy('locate');
            const readings = await readPhoto(url, plan, template, language, signal, setBusy);
            if (signal.aborted) return;
            if (latest.current.plan.fingerprint !== plan.fingerprint || latest.current.url !== url) throw new Error('stale');
            const result = { ...readings, before: session, plan, source: url };
            const safe = readings.agreed.filter(row => !existingInput(row.cell, session));
            if (safe.length === plan.cells.length) return await apply(result, safe, signal);
            if (!readings.agreed.length && !readings.unconfirmed.length) throw new Error('empty');
            setSelected(safe);
            setDraft(result);
            if (scroll.current) scroll.current.scrollTop = 0;
        } catch (reason) {
            if (!signal.aborted) {
                const code = reason instanceof Error ? reason.message : '';
                setError(['empty', 'photo', 'verification', 'limit', 'stale', 'failed'].includes(code)
                    ? code as PhotoMessage : 'service');
            }
        } finally {
            request.current = undefined;
            if (!signal.aborted) setBusy(undefined);
        }
    };

    const isTarget = (id: string | null) => target === id || (target === null && players.length === 1);
    const playerButton = (id: string | null) => action + ' shrink-0 ' + (isTarget(id)
        ? 'bg-brand-primary/10 border border-brand-primary text-txt-primary'
        : 'border border-surface-border text-txt-secondary');
    const stale = draft && (draft.source !== url || draft.plan.fingerprint !== plan.fingerprint || error === 'stale');
    const issue = stale ? 'stale' : !plan.cells.length ? 'none' : error;

    return <BottomPanel id="score-from-photo" title={t(draft ? 'review' : 'title')} onClose={close}
        closeLabel={common('close')} scrollRef={scroll} footer={<>
            {issue && <div role="alert" className="mb-2 text-sm text-status-danger">{t(issue)}</div>}
            <div className="flex gap-2">
                {draft && !busy && <button className={secondary} onClick={reset}>{t('retry')}</button>}
                <button className={primary} disabled={!!busy || !url || !plan.cells.length || !!stale || (!!draft && !selected.length)}
                    onClick={run}>
                    {busy ? <LoaderCircle size={18} className="motion-safe:animate-spin" /> : <ScanLine size={18} />}
                    <span role="status">{busy ? t(busy) : draft ? t('apply', { n: selected.length }) : t('start')}</span>
                </button>
            </div>
        </>}>
        <div className="flex items-center justify-between gap-2 mb-2">
            <strong className="text-sm text-txt-title truncate">{plan.game}</strong>
            {url && !draft && !busy && <button className={secondary} onClick={() => {
                reset();
                setFile(undefined);
                setPhotoId(undefined);
            }}>{t('change')}</button>}
        </div>
        {url && <img src={url} alt={t('preview')} className="w-full max-h-[25vh] object-contain rounded-lg bg-surface-alt" />}
        {draft ? <ScoreReview draft={draft} selected={selected} template={template} disabled={!!busy || !!stale}
            onToggle={row => setSelected(old => old.includes(row) ? old.filter(r => r !== row) : [...old, row])} />
        : <fieldset disabled={!!busy} className="space-y-3">
            {!url && <>
                <p className="text-sm text-txt-secondary">{t(usesSquareKingdom(template, plan) ? 'squareTip' : 'tip')}</p>
                <div className="grid grid-cols-2 gap-2">
                    <button className={secondary} onClick={() => camera.current?.click()}><Camera size={18} />{t('camera')}</button>
                    <button className={secondary} onClick={() => library.current?.click()}><Images size={18} />{t('library')}</button>
                </div>
                <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={chooseFile} />
                <input ref={library} hidden type="file" accept="image/*" onChange={chooseFile} />
                {!!images.length && <div>
                    <span className="text-sm font-semibold">{t('album')}</span>
                    <div className="flex gap-2 overflow-x-auto mt-1">
                        {images.map((image, i) => <button key={image.id} onClick={() => { reset(); setPhotoId(image.id); }}
                            aria-label={`${t('album')} ${i + 1}`} className="w-20 h-16 shrink-0 rounded-lg overflow-hidden">
                            <img src={image.url} alt="" className="w-full h-full object-cover" />
                        </button>)}
                    </div>
                </div>}
            </>}
            <div className="pt-2">
                <h3 className="text-sm font-semibold mb-2">{t('target')}</h3>
                <div className="flex flex-wrap gap-2">
                    {capabilities.canManageSession && players.length > 1 &&
                        <button aria-pressed={target === null} className={playerButton(null)} onClick={() => setTarget(null)}>{t('all')}</button>}
                    {players.map(player => <button key={player.id} className={playerButton(player.id) + ' max-w-full'}
                        aria-pressed={isTarget(player.id)}
                        onClick={() => setTarget(player.id)}>
                        <span className="w-3 h-3 shrink-0 rounded-full border border-surface-border" style={{ backgroundColor: player.color }} />
                        <span className="truncate">{seatDisplayName(player)}</span>
                    </button>)}
                </div>
            </div>
            <p className="text-sm text-txt-secondary">{t('policy')}</p>
            <p className="text-xs text-txt-muted leading-relaxed">{t('privacy')}</p>
        </fieldset>}
    </BottomPanel>;
}
