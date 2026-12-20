
import React, { useMemo } from 'react';
import { GameSession, GameTemplate } from '../../../types';
import ScreenshotTitle from './ScreenshotTitle';
import ScoreCell from './ScoreCell';
import { getContrastTextStyles } from '../../../utils/ui';
import { ContrastText } from '../../shared/ContrastText';
import TexturedPlayerHeader from './TexturedPlayerHeader';
import TexturedTotalCell from './TexturedTotalCell';
import { cropImageToDataUrl } from '../../../utils/imageProcessing';
import TexturedScreenshotView from './TexturedScreenshotView';
import { calculateWinners } from '../../../utils/templateUtils'; // [Refactor]
import { useSessionTranslation } from '../../../i18n/session';
import { injectSoftHyphens } from '../../../utils/text';
import { groupScoreColumns, isCompactAutoRow } from './groupScoreColumns';
import ScoreColumnDetails from './ScoreColumnDetails';
import ScoreColumnModeLabel from './ScoreColumnModeLabel';
import type { ModeColumnLabel } from '../../../i18n/scoreboard_modes';

interface ScreenshotLayout {
    itemWidth: number;
    playerWidths: Record<string, number>;
    playerHeaderHeight: number;
    rowHeights: Record<string, number>;
    totalRowHeight?: number;
}

interface ScreenshotViewProps {
    id?: string;
    className?: string;
    style?: React.CSSProperties;
    session: GameSession;
    template: GameTemplate;
    zoomLevel: number;
    mode: 'full' | 'simple';
    layout: ScreenshotLayout | null;
    baseImage?: string;
    customWinners?: string[]; // New Prop
    columnModeLabels?: ReadonlyMap<string, ModeColumnLabel>;
}

const ScreenshotHeaderCell: React.FC<{ col: any; modeLabel?: ModeColumnLabel; baseImage?: string; children?: React.ReactNode; className?: string; style?: React.CSSProperties }> = (props) => {
    const style = { ...props.style };

    return (
        <div className={props.className} style={style}>
            <div className="flex flex-col items-center justify-center w-full h-full">
                {props.modeLabel && <ScoreColumnModeLabel label={props.modeLabel} active={false} />}
                <ContrastText
                    className="text-sm font-bold text-txt-secondary w-full leading-tight hyphenate"
                    color={props.col.color || 'inherit'}
                    style={{
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        display: 'block',
                    }}
                >
                    {injectSoftHyphens(props.col.name)}
                </ContrastText>
                <ScoreColumnDetails col={props.col} notScored={props.modeLabel?.notScored} />
            </div>
        </div>
    );
};

const ScreenshotTotalLabel: React.FC<{ template: GameTemplate, baseImage?: string, className: string, style: React.CSSProperties }> = ({ template, baseImage, className, style }) => {
    const { t } = useSessionTranslation();
    const [bgUrl, setBgUrl] = React.useState<string | null>(null);
    React.useEffect(() => {
        if (baseImage && template.globalVisuals?.totalLabelRect) {
            cropImageToDataUrl(baseImage, template.globalVisuals.totalLabelRect).then(setBgUrl);
        } else {
            setBgUrl(null);
        }
    }, [baseImage, template.globalVisuals?.totalLabelRect]);

    const finalStyle = { ...style };
    const hasTexture = !!(baseImage && template.globalVisuals?.totalLabelRect);

    if (hasTexture) {
        if (bgUrl) {
            finalStyle.backgroundImage = `url(${bgUrl})`;
            finalStyle.backgroundSize = '100% 100%';
        }
        finalStyle.border = 'none';

        const rect = template.globalVisuals?.totalLabelRect;
        if (rect && rect.width > 0 && rect.height > 0) {
            (finalStyle as any).aspectRatio = `${rect.width} / ${rect.height}`;
        }
    }

    return (
        <div className={className + " hyphenate"} style={finalStyle}>
            {!hasTexture && <span className="font-black text-brand-primary text-sm">{injectSoftHyphens(t('ss_total_label'))}</span>}
        </div>
    );
}

const ScreenshotPlayerLabelCorner: React.FC<{ template: GameTemplate, baseImage?: string, className: string, style: React.CSSProperties }> = ({ template, baseImage, className, style }) => {
    const { t } = useSessionTranslation();
    const [bgUrl, setBgUrl] = React.useState<string | null>(null);
    React.useEffect(() => {
        if (baseImage && template.globalVisuals?.playerLabelRect) {
            cropImageToDataUrl(baseImage, template.globalVisuals.playerLabelRect).then(setBgUrl);
        } else {
            setBgUrl(null);
        }
    }, [baseImage, template.globalVisuals?.playerLabelRect]);

    const finalStyle = { ...style };
    const hasTexture = !!(baseImage && template.globalVisuals?.playerLabelRect);

    if (hasTexture) {
        if (bgUrl) {
            finalStyle.backgroundImage = `url(${bgUrl})`;
            finalStyle.backgroundSize = '100% 100%';
        }
        finalStyle.border = 'none';

        const rect = template.globalVisuals?.playerLabelRect;
        if (rect && rect.width > 0 && rect.height > 0) {
            (finalStyle as any).aspectRatio = `${rect.width} / ${rect.height}`;
        }
    }

    return (
        <div className={className + " hyphenate"} style={finalStyle}>
            {!hasTexture && <span className="font-bold text-sm text-txt-secondary">{injectSoftHyphens(t('ss_player_label'))}</span>}
        </div>
    );
}

const ScreenshotView: React.FC<ScreenshotViewProps> = (props) => {
    const { id, className, style, session, template, zoomLevel, mode, layout, baseImage, customWinners, columnModeLabels } = props;
    const { t } = useSessionTranslation();

    const processedColumns = useMemo(() => groupScoreColumns(template.columns), [template.columns]);

    if (baseImage) {
        return (
            <div id={id} className={className} style={style}>
                <TexturedScreenshotView {...props} />
            </div>
        );
    }

    // Calculate Winners - [Refactor] Use shared util
    let winners: string[] = [];
    if (customWinners) {
        winners = customWinners;
    } else {
        const rule = session.scoringRule || 'HIGHEST_WINS';
        winners = calculateWinners(session.players, rule);
    }

    const containerClass = 'bg-app-bg';
    const headerIconBoxClass = 'bg-brand-primary/10 border border-brand-primary/20';
    const getColumnBorderRight = (color: string | undefined) => (color || 'rgb(var(--c-surface-border))');

    const rowBorderClass = 'border-surface-border';
    const borderRightClass = 'border-r';
    const borderBottomClass = 'border-b';
    const borderRight2Class = 'border-r-2';
    const rowBgClass = 'bg-surface-bg';

    const itemColWidth = layout ? layout.itemWidth : 70;
    const itemColStyle = { width: `${itemColWidth}px`, flexShrink: 0 };

    const getPlayerColStyle = (playerId: string) => {
        if (layout && layout.playerWidths[playerId]) {
            return { width: `${layout.playerWidths[playerId]}px`, flexShrink: 0 };
        }
        return { minWidth: '54px', flex: '1 1 0%' };
    };

    const playerHeaderRowStyle = layout?.playerHeaderHeight ? { height: `${layout.playerHeaderHeight}px` } : {};

    return (
        <div
            id={id}
            className={`text-txt-primary ${containerClass} ${className || ''}`}
            style={{
                fontSize: `${16 * zoomLevel}px`,
                fontFamily: 'Inter, sans-serif',
                width: 'fit-content',
                ...style
            }}
        >
            <div id={`ss-header-${mode}`} className="p-4 flex items-center gap-2 bg-app-bg rounded-b-xl mb-1 shadow-sm">
                <ScreenshotTitle session={session} template={template} iconBoxClass={headerIconBoxClass} />
            </div>

            <div id={`screenshot-content-${mode}`}>
                <div id={`ss-player-header-row-${mode}`} className={`flex items-stretch ${borderBottomClass} ${rowBorderClass} ${rowBgClass}`} style={playerHeaderRowStyle}>
                    <ScreenshotPlayerLabelCorner
                        template={template}
                        className={`${borderRightClass} ${rowBorderClass} p-2 flex items-center justify-center`}
                        style={itemColStyle}
                    />
                    {session.players.map((p, index) => (
                        <TexturedPlayerHeader
                            key={p.id}
                            player={p}
                            playerIndex={index}
                            baseImage={''}
                            onClick={() => { }}
                            isEditing={false}
                            className={`${borderRightClass} ${rowBorderClass} p-2 flex flex-col items-center justify-center`}
                            style={getPlayerColStyle(p.id)}
                        />
                    ))}
                </div>

                {processedColumns.map((col, index) => {
                    const isAlt = index % 2 !== 0;
                    const headerBgClass = isAlt ? 'bg-app-bg' : 'bg-surface-bg';

                    // [Fix] In simple mode without background, use standard min-height (4rem)
                    // This component block is only rendered if !baseImage.
                    const applyHeight = mode !== 'simple';
                    const rowClass = mode === 'simple' ? (isCompactAutoRow(col) ? 'min-h-[2.5rem]' : 'min-h-[4rem]') : '';

                    return (
                        <div
                            key={col.id}
                            id={`ss-row-${mode}-${col.id}`}
                            className={`flex ${rowClass} ${isAlt ? 'bg-app-bg' : 'bg-surface-bg'}`}
                            style={{ height: (applyHeight && layout?.rowHeights[col.id]) ? `${layout.rowHeights[col.id]}px` : undefined }}
                        >
                            <ScreenshotHeaderCell
                                col={col}
                                modeLabel={columnModeLabels?.get(col.id)}
                                className={`${borderRight2Class} ${borderBottomClass} ${rowBorderClass} ${isCompactAutoRow(col) ? 'px-1 py-1' : 'px-1 py-2'} text-center flex flex-col justify-center ${headerBgClass}`}
                                style={{ ...itemColStyle, borderRightColor: getColumnBorderRight(col.color) }}
                            >
                            </ScreenshotHeaderCell>

                            {col.isShared && session.players.length > 0 ? (
                                <div
                                    className={`relative flex items-center justify-center ${isCompactAutoRow(col) ? 'px-2 py-1' : 'p-2'}`}
                                    style={{
                                        // 優先使用 layout 來計算精確的玩家總寬度，若無則使用簡單估算 fallback
                                        ...(layout ? { width: `${session.players.reduce((sum, p) => sum + (layout.playerWidths[p.id] || 0), 0)}px` } : { flex: '1 1 0%', width: `${session.players.length * itemColWidth}px` }),
                                        borderRight: '1px solid rgb(var(--c-surface-border))',
                                        borderBottom: '1px solid rgb(var(--c-surface-border))'
                                    }}
                                >
                                    <ScoreCell
                                        player={session.players[0]}
                                        playerIndex={0}
                                        column={col}
                                        allColumns={template.columns}
                                        allPlayers={session.players}
                                        isActive={false}
                                        onClick={() => { }}
                                        screenshotMode={true}
                                        simpleMode={mode === 'simple'}
                                        baseImage={undefined}
                                        forceHeight={"h-full"}
                                        isAlt={isAlt}
                                        forceWidth="100%"
                                    />
                                    {col.overlayColumns.map(overlayCol => {
                                        if (!overlayCol.contentLayout) return null;
                                        return (
                                            <div key={overlayCol.id} className="absolute inset-0 z-10 pointer-events-none">
                                                <div className="w-full h-full">
                                                    <ScoreCell
                                                        player={session.players[0]}
                                                        playerIndex={0}
                                                        column={overlayCol}
                                                        allColumns={template.columns}
                                                        allPlayers={session.players}
                                                        isActive={false}
                                                        onClick={() => { }}
                                                        screenshotMode={true}
                                                        simpleMode={mode === 'simple'}
                                                        baseImage={undefined}
                                                        forceHeight={"h-full"}
                                                        forceWidth="100%"
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                session.players.map((p, index) => (
                                    <div key={p.id} style={getPlayerColStyle(p.id)} className="relative">
                                        <ScoreCell
                                            player={p}
                                            playerIndex={index}
                                            column={col}
                                            allColumns={template.columns}
                                            allPlayers={session.players} // Pass session players
                                            isActive={false}
                                            onClick={() => { }}
                                            screenshotMode={true}
                                            simpleMode={mode === 'simple'}
                                            baseImage={undefined}
                                            forceHeight={"h-full"}
                                            isAlt={isAlt}
                                        />

                                        {/* Render Overlays using ScoreCell directly */}
                                        {col.overlayColumns.map(overlayCol => {
                                            if (!overlayCol.contentLayout) return null;

                                            return (
                                                <div
                                                    key={overlayCol.id}
                                                    className="absolute inset-0 z-10 pointer-events-none"
                                                >
                                                    {/* Use wrapper to ensure height fill */}
                                                    <div className="w-full h-full">
                                                        <ScoreCell
                                                            player={p}
                                                            playerIndex={index}
                                                            column={overlayCol}
                                                            allColumns={template.columns}
                                                            allPlayers={session.players} // Pass session players
                                                            isActive={false}
                                                            onClick={() => { }}
                                                            screenshotMode={true}
                                                            simpleMode={mode === 'simple'}
                                                            baseImage={undefined}
                                                            forceHeight={"h-full"}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ))
                            )}
                        </div>
                    );
                })}

                <div id={`ss-totals-row-${mode}`} className={`flex items-stretch min-h-[2.5rem] border-t ${rowBorderClass} bg-app-bg`}>
                    <ScreenshotTotalLabel
                        template={template}
                        className={`${borderRightClass} ${rowBorderClass} p-2 flex items-center justify-center bg-surface-bg`}
                        style={itemColStyle}
                    />
                    {session.players.map((p, index) => (
                        <TexturedTotalCell
                            key={p.id}
                            player={p}
                            playerIndex={index}
                            isWinner={winners.includes(p.id)}
                            hasMultiplePlayers={session.players.length > 1}
                            baseImage={''}
                            scoringRule={session.scoringRule}
                            className={`${borderRightClass} ${rowBorderClass} flex items-center justify-center relative`}
                            style={getPlayerColStyle(p.id)}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
};

export default ScreenshotView;
