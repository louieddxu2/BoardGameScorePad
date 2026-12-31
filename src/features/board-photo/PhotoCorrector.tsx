import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { usePhotoViewerGestures } from '../../components/session/hooks/usePhotoViewerGestures';
import { useConfirm } from '../../hooks/useConfirm';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';
import { useBoardPhotoTranslation } from '../../i18n/boardPhoto';
import type { Option, PhotoGame, Question, Scoreboard } from './photoGame';
import { DARK, WARN, WHITE, WIDTH, type Spot } from './pictureParts';

interface Props {
    game: PhotoGame;
    board: Scoreboard;
    reading: unknown;
    photo: HTMLImageElement;
    /** Which of the photos this is. */
    view: number;
    onSave: (reading: unknown) => void;
    onClose: () => void;
}

const ignore = () => undefined;
const listOf = (points: [number, number][]) => points.map(p => p.map(v => v.toFixed(1)).join()).join(' ');

/** The place a tap was meant for; a leaning stack can reach out of its cell. */
function nearest(spots: Spot[], x: number, y: number) {
    const near = spots.map(({ key, outline }) => {
        const middle = [0, 1].map(n => outline.reduce((a, p) => a + p[n], 0) / outline.length);
        const reach = Math.max(...outline.map(p => Math.hypot(p[0] - middle[0], p[1] - middle[1])));
        return { key, away: Math.hypot(x - middle[0], y - middle[1]) / reach };
    }).filter(({ away }) => away < 1.5);
    return near.sort((a, b) => a.away - b.away)[0]?.key;
}

function Choice({ option, isNow, startsRow, onPick }: { option: Option<unknown>; isNow: boolean; startsRow?: boolean; onPick: () => void }) {
    return (
        <button type="button" onClick={onPick} aria-pressed={isNow}
            className={`min-w-0 min-h-14 flex flex-col items-center justify-center gap-0.5 rounded-lg border-2 px-1 py-1 text-xs text-txt-primary ${startsRow ? 'col-start-1' : ''} ${isNow ? 'border-brand-primary bg-brand-primary/10 font-bold' : 'border-surface-border bg-surface-alt'}`}>
            {option.icon}
            <span className={option.icon ? '' : 'text-sm'}>{option.label}</span>
        </button>
    );
}

/** One marked photo, large: a tap on a place shows what it might be. Nothing outside changes until the scores are updated. */
export default function PhotoCorrector({ game, board, reading: start, photo, view, onSave, onClose }: Props) {
    const t = useBoardPhotoTranslation();
    const { confirm } = useConfirm();
    const [reading, setReading] = useState(start);
    const [spot, setSpot] = useState<string>();
    /** The question whose every answer is listed, and the answer that leads to more. */
    const [listed, setListed] = useState<{ question: string; option?: string }>();
    const isChanged = reading !== start;

    const leave = async () => {
        if (!isChanged || await confirm({ title: t('leave_title'), message: t('leave_message'), confirmText: t('leave_confirm') })) onClose();
    };
    const { zIndex } = useModalBackHandler(true, onClose, 'photo-correct', {
        interceptBack: () => { if (isChanged) void leave(); return isChanged; },
    });

    const drawing = useMemo(() => game.draw(reading, view, { width: photo.naturalWidth, height: photo.naturalHeight }, board, true), [game, reading, view, photo, board]);
    const marks = useMemo(() => `data:image/svg+xml,${encodeURIComponent(drawing.svg)}`, [drawing.svg]);
    const sum = game.points(reading, board).reduce((total, [, value]) => total + (value ?? 0), 0);
    const { height, panels, spots } = drawing;
    const chosen = spots.find(({ key }) => key === spot);
    const questions = chosen ? game.ask(reading, chosen, t) : [];
    // A place without likely answers starts with all of them.
    const open = questions.find(({ key }) => key === listed?.question) ?? questions.find(({ likely }) => !likely.length);
    const inside = open?.all.find(({ key }) => key === listed?.option);

    const gestures = usePhotoViewerGestures({ currentId: 'photo', imageKey: photo.src, busy: false, onNavigate: ignore, onInteract: ignore });
    const { transform } = gestures;
    const layerRef = useRef<SVGSVGElement>(null);
    const press = useRef<{ x: number; y: number; place?: string }>();

    const pick = (question: Question<unknown>, option: Option<unknown>) => {
        if (option.then) setListed({ question: question.key, option: option.key });
        else {
            setReading(option.change!);
            setListed(undefined);
        }
    };
    const choices = (question: Question<unknown>, options: Option<unknown>[], inRows = false) => options.map(option => (
        <Choice key={option.key} option={option} startsRow={inRows && option.row} isNow={[option, ...option.then ?? []].some(({ key }) => key === question.now)} onPick={() => pick(question, option)} />
    ));
    const gridOf = (options: Option<unknown>[]) =>
        `grid gap-2 ${options.some(({ icon, label }) => !icon && label.length > 8) ? 'grid-cols-2' : 'grid-cols-4'}`;
    const layer = { transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})` };

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label={t('correct_title')} className="fixed inset-0 flex flex-col bg-app-bg" style={{ zIndex }}>
            <div className="safe-area-top-padding flex-none flex items-center justify-between gap-3 px-4 py-3 bg-surface-alt border-b border-surface-border">
                <button type="button" onClick={() => void leave()} aria-label={t('close')}
                    className="p-2 bg-surface-alt rounded-full text-txt-muted hover:text-txt-title border border-surface-border transition-colors">
                    <X size={24} />
                </button>
                <span className="text-sm text-txt-secondary">{t('sum')} <strong className="text-xl text-txt-title tabular-nums">{sum}</strong></span>
                <button type="button" onClick={() => onSave(reading)} disabled={!isChanged}
                    className="min-h-11 rounded-lg px-4 text-sm font-semibold bg-brand-primary text-txt-on-color disabled:opacity-40">
                    {t('update')}
                </button>
            </div>

            <div ref={gestures.containerRef} data-mobile-zoom-ignore="true"
                className="relative flex-1 min-h-0 overflow-hidden touch-none bg-app-bg-deep"
                onMouseDown={gestures.handlePointerDown} onTouchStart={gestures.handlePointerDown}
                onMouseMove={gestures.handlePointerMove} onTouchMove={gestures.handlePointerMove}
                onMouseUp={gestures.handlePointerUp} onTouchEnd={gestures.handlePointerUp}
                onTouchCancel={gestures.handlePointerCancel} onMouseLeave={gestures.handlePointerUp} onWheel={gestures.handleWheel}
                onPointerDown={event => {
                    press.current = event.isPrimary
                        ? { x: event.clientX, y: event.clientY, place: (event.target as Element).closest('[data-place]')?.getAttribute('data-place') ?? undefined } : undefined;
                }}
                onPointerUp={event => {
                    const from = press.current;
                    press.current = undefined;
                    // Moving the photo is not a tap.
                    if (!from || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) return;
                    const matrix = layerRef.current?.getScreenCTM?.();
                    const at = matrix && new DOMPoint(from.x, from.y).matrixTransform(matrix.inverse());
                    setSpot(from.place ?? (at ? nearest(spots, at.x, at.y) : undefined));
                    setListed(undefined);
                }}>
                <div className="absolute inset-0" style={layer}>
                    <svg viewBox={`0 0 ${WIDTH} ${height}`} className="absolute inset-0 w-full h-full" aria-hidden="true">
                        {panels.map(({ y, height, place }) => (
                            <svg key={y} y={y} width={WIDTH} height={height}>
                                <image href={photo.src} x={place[0]} y={place[1] - y} width={place[2]} height={place[3]} preserveAspectRatio="none" />
                            </svg>
                        ))}
                    </svg>
                    <img src={marks} alt="Full view" draggable={false} className="absolute inset-0 w-full h-full object-contain select-none pointer-events-none" />
                    <svg ref={layerRef} viewBox={`0 0 ${WIDTH} ${height}`} className="absolute inset-0 w-full h-full">
                        {spots.map(({ key, outline, doubt, empty }) => (
                            <polygon key={key} data-place={key} points={listOf(outline)} fill="transparent" className="cursor-pointer"
                                stroke={doubt ? WARN : WHITE} strokeWidth={doubt ? 9 : 4} strokeOpacity={doubt ? 1 : empty ? 0.6 : 0}
                                strokeDasharray={empty && !doubt ? '18 14' : undefined} />
                        ))}
                        {chosen && <g fill="none" pointerEvents="none" strokeLinejoin="round">
                            <polygon points={listOf(chosen.outline)} stroke={DARK} strokeOpacity="0.6" strokeWidth="20" />
                            <polygon points={listOf(chosen.outline)} stroke={WHITE} strokeWidth="10" />
                        </g>}
                    </svg>
                </div>
            </div>

            <div className="safe-area-bottom-medium flex-none h-64 overflow-auto px-3 pt-2 bg-modal-bg-elevated border-t border-surface-border">
                {!chosen && <div className="pt-2 space-y-2 text-sm text-txt-secondary">
                    <p>{t('tapPlace')}</p>
                    {spots.some(({ key, empty }) => empty && !key.startsWith('cell')) && <p>{t('tapFree')}</p>}
                </div>}
                {open && <>
                    <div className="flex items-center gap-1 pb-1">
                        {(inside || !!open.likely.length) && <button type="button" onClick={() => setListed(inside && { question: open.key })} aria-label={t('backToLikely')}
                            className="-ml-2 w-10 h-10 flex items-center justify-center text-txt-muted hover:text-txt-primary">
                            <ChevronLeft size={22} />
                        </button>}
                        <h3 className="text-sm font-semibold text-txt-secondary">{inside ? `${open.title}${t('colon')}${inside.label}` : open.title}</h3>
                    </div>
                    <div className={gridOf(inside?.then ?? open.all)}>{choices(open, inside?.then ?? open.all, true)}</div>
                </>}
                {!open && questions.map(question => (
                    <section key={question.key} className="pb-2">
                        <h3 className="pb-1 text-sm font-semibold text-txt-secondary">{question.title}</h3>
                        <div className="grid grid-cols-4 gap-2">
                            {choices(question, question.likely)}
                            <Choice option={{ key: '', label: t('noneOfThese') }} isNow={false} onPick={() => setListed({ question: question.key })} />
                        </div>
                    </section>
                ))}
            </div>
        </div>,
        document.body,
    );
}
