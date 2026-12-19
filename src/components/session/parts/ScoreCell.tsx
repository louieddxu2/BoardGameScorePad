
import React, { useRef, useEffect } from 'react';
import { Player, ScoreColumn, ScoreValue } from '../../../types';
import { calculateColumnScore, getAutoColumnError, resolveSelectedOptions } from '../../../utils/scoring';
import TexturedScoreCell from './TexturedScoreCell';
import { Link2Off, AlertTriangle } from 'lucide-react';
import { getContrastTextStyles, getCurrentTheme } from '../../../utils/ui';
import { ContrastText } from '../../shared/ContrastText';
import { calculateDynamicFontSize } from '../../../utils/dynamicLayout';
import {
    formatDisplayNumber,
    getRawInputString,
    getProductInputStrings,
    getGhostPreview
} from '../../../utils/scoreDisplay';
import { isPlainAmount } from '../../../utils/scoreColumnFormula';
import { useSessionTranslation } from '../../../i18n/session';
import { injectSoftHyphens } from '../../../utils/text';
import { useTouchAction } from '../../shared/useTouchAction';
import { isCompactAutoRow } from './groupScoreColumns';

interface ScoreCellProps {
    player: Player;
    playerIndex: number;
    column: ScoreColumn;
    allColumns?: ScoreColumn[];
    allPlayers?: Player[];
    isActive: boolean;
    onClick: (e: React.MouseEvent) => void;
    forceHeight?: string;
    screenshotMode?: boolean;
    simpleMode?: boolean;
    baseImage?: string;
    isEditMode?: boolean;
    limitX?: number;
    isAlt?: boolean;
    previewValue?: any;
    forceWidth?: string; // [New] For enforcing full width in shared columns
    skipTextureRendering?: boolean;
    isReadOnly?: boolean;
    isEditable?: boolean;
}

interface CellContentProps {
    parts: number[];
    scoreValue?: ScoreValue;
    displayScore: number;
    hasInput: boolean;
    column: ScoreColumn;
    simpleMode: boolean;
    textStyle: React.CSSProperties;
    forceHeight?: string;
    screenshotMode?: boolean;
    autoError?: 'missing_dependency' | 'math_error' | null;
    previewValue?: any;
    previewDisplayScore?: number;
    isActive?: boolean;
}

// --- Sub-Components (Renderers) ---

const CellContentAuto: React.FC<CellContentProps> = ({ displayScore, forceHeight, autoError, textStyle }) => {
    const { t } = useSessionTranslation();
    return (
        <>
            {autoError && (
                <div className="absolute top-1 left-1 text-status-danger z-20" title={autoError === 'missing_dependency' ? t('error_ref_lost') : t('error_calc_div_zero')}>
                    {autoError === 'missing_dependency' ? <Link2Off size={14} /> : <AlertTriangle size={14} />}
                </div>
            )}
            <span className={`text-xl font-bold w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                {autoError ? 'ERR' : formatDisplayNumber(displayScore)}
            </span>
        </>
    );
};

const CellContentSelect: React.FC<CellContentProps> = ({ scoreValue, displayScore, hasInput, column, simpleMode, forceHeight, screenshotMode, textStyle }) => {
    // Use plural resolver to support multi-select
    const options = resolveSelectedOptions(column, scoreValue);
    const renderMode = column.renderMode || 'standard';

    // Label Only Mode (Mimic "Parts Only" from Sum Mode)
    if (renderMode === 'label_only') {
        return (
            <div className="w-full h-full flex flex-col items-center justify-center py-1 leading-tight overflow-hidden">
                {options.map((opt, optIdx) => {
                    const labelColor = opt.color || column.color || (screenshotMode ? 'rgb(var(--c-emerald-500))' : 'rgb(var(--c-emerald-400))');
                    const lines = opt.label.split(/\r\n|\r|\n/);
                    return lines.map((line, lineIdx) => (
                        <ContrastText
                            key={`${optIdx}-${lineIdx}`}
                            className="text-xl font-bold text-center break-words w-full hyphenate px-1"
                            color={labelColor}
                        >
                            {injectSoftHyphens(line)}
                        </ContrastText>
                    ));
                })}
            </div>
        );
    }

    // Standard Mode (Differentiated by single/multi select)
    if (!column.isMultiSelect) {
        // Single Select Case: Absolute Centering
        return (
            <div className="relative w-full h-full flex items-center justify-center">
                <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                    {hasInput ? formatDisplayNumber(displayScore) : ''}
                </span>

                {/* Floating label at bottom-right (Doesn't affect center position) */}
                {renderMode === 'standard' && !simpleMode && options.length > 0 && (
                    <div className="absolute bottom-1 right-1 flex flex-col items-end leading-[1.1] max-w-[85%] pointer-events-none pr-0.5">
                        <ContrastText
                            className="text-sm font-bold text-right truncate max-w-full drop-shadow-sm"
                            color={options[0].color || column.color || (screenshotMode ? 'rgb(var(--c-emerald-500))' : 'rgb(var(--c-emerald-400))')}
                        >
                            {injectSoftHyphens(options[0].label)}
                        </ContrastText>
                    </div>
                )}
            </div>
        );
    }

    // Multi-Select Case: Side-by-Side Flex Layout (Allows Height Expansion)
    return (
        <div className="relative w-full h-full">
            <div className="w-full h-full flex flex-row items-stretch overflow-hidden">
                {/* Left Side: Score Value (Total) */}
                <div className="flex-1 flex justify-center items-center min-w-0">
                    <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                        {hasInput ? formatDisplayNumber(displayScore) : ''}
                    </span>
                </div>

                {/* Right Side: Labels List (Vertical column that pushes height) */}
                {renderMode === 'standard' && !simpleMode && options.length > 0 && (
                    <div className="flex flex-col justify-end pb-1 pr-1 max-w-[55%]">
                        <div className="flex flex-col items-end leading-[1.1]">
                            {options.map((opt, optIdx) => {
                                const labelColor = opt.color || column.color || (screenshotMode ? 'rgb(var(--c-emerald-500))' : 'rgb(var(--c-emerald-400))');
                                return (
                                    <ContrastText
                                        key={optIdx}
                                        className="text-sm font-bold text-right truncate max-w-full"
                                        color={labelColor}
                                    >
                                        {injectSoftHyphens(opt.label)}
                                    </ContrastText>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

const CellContentProduct: React.FC<CellContentProps> = ({ parts, displayScore, hasInput, column, simpleMode, forceHeight, screenshotMode, textStyle, previewValue, isActive }) => {
    // [Refactor] Use utility to resolve display strings (handles "5." and "-0")
    const [displayA, displayB] = getProductInputStrings(previewValue, !!isActive, parts);

    const ua = column.subUnits?.[0] || '';
    const ub = column.subUnits?.[1] || '';

    const productUI = hasInput ? (
        <span className={`absolute bottom-1 right-1 flex items-baseline px-1 rounded max-w-full overflow-hidden ${screenshotMode ? '' : 'bg-surface-alt/80 border border-surface-border'}`}>
            <span className="text-sm font-bold font-mono text-brand-primary leading-none truncate">{displayA}</span>
            <span className="text-xs text-brand-primary/80 ml-[1px] leading-none">{ua}</span>
            <span className="text-sm text-txt-muted mx-[2px] leading-none">×</span>
            <span className="text-sm font-bold font-mono text-brand-primary leading-none truncate">{displayB}</span>
            <span className="text-xs text-brand-primary/80 ml-[1px] leading-none">{ub}</span>
        </span>
    ) : null;

    return (
        <>
            <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                {hasInput ? formatDisplayNumber(displayScore) : ''}
            </span>
            {!simpleMode && productUI}
        </>
    );
};

const CellContentSum: React.FC<CellContentProps> = ({ parts, displayScore, hasInput, column, simpleMode, forceHeight, textStyle, previewValue }) => {
    const showPartsSetting = column.showPartsInGrid ?? true;

    // [Refactor] Use utility to get ghost preview
    const preview = getGhostPreview(previewValue, column);
    const hasPreview = preview.val !== null;

    // --- Anti-Flicker Logic (Preserved) ---
    const prevHasPreview = useRef(hasPreview);
    const prevPartsLen = useRef(parts.length);
    const isGap = !hasPreview && prevHasPreview.current && parts.length === prevPartsLen.current;

    useEffect(() => {
        prevHasPreview.current = hasPreview;
        prevPartsLen.current = parts.length;
    });

    const shouldReserveSpace = hasPreview || isGap;
    // ---------------------------

    // Priority 1: Simple Mode (Total Only)
    if (simpleMode || showPartsSetting === false) {
        return (
            <div className="relative w-full h-full flex items-center justify-center">
                <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                    {hasInput ? formatDisplayNumber(displayScore) : ''}
                </span>
                {hasPreview && (
                    <span className="absolute bottom-1 right-1 text-sm font-bold text-status-warning italic animate-pulse whitespace-nowrap">
                        {preview.labelNode}
                    </span>
                )}
            </div>
        );
    }

    // Priority 2: "Parts Only" Mode (List Only)
    if (showPartsSetting === 'parts_only') {
        const fontSizeClass = 'text-xl';
        return (
            <div className="w-full h-full flex flex-col justify-center items-center overflow-hidden py-0.5 relative">
                {parts.map((part, i) => (
                    <div key={i} className={`${fontSizeClass} font-bold font-mono leading-tight truncate w-full text-center`}>
                        <span style={textStyle}>{formatDisplayNumber(part)}</span>
                    </div>
                ))}
                {hasPreview && (
                    <div className={`${fontSizeClass} font-bold font-mono leading-tight w-full text-center flex justify-center`}>
                        <span className="text-status-warning italic animate-pulse whitespace-nowrap">
                            {preview.labelNode}
                        </span>
                    </div>
                )}
            </div>
        );
    }

    // Priority 3: Standard Mode (Split View: Total + List)
    return (
        <div className="relative w-full h-full">
            <div className="w-full h-full flex flex-row items-stretch overflow-hidden">
                <div className="flex-1 flex justify-center items-center min-w-0">
                    <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-0.5 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                        {hasInput ? formatDisplayNumber(displayScore) : ''}
                    </span>
                </div>
                {/* Right Column: Parts List */}
                {(parts.length > 0 || shouldReserveSpace) && (
                    <div className="flex flex-col justify-end pb-1 pr-1 max-w-[50%]">
                        <div className="flex flex-col items-end font-mono leading-tight">
                            {parts.map((part, i) => (
                                <div key={i} className="flex items-baseline text-sm max-w-full justify-end">
                                    <span className="text-brand-primary font-bold truncate">{formatDisplayNumber(part)}</span>
                                    {column.unit && <span className="text-brand-primary/80 text-xs ml-0.5 truncate">{column.unit}</span>}
                                </div>
                            ))}
                            {/* Invisible Spacer */}
                            {shouldReserveSpace && (
                                <div className="h-[1.25rem] w-0"></div>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Absolute Preview Overlay */}
            {hasPreview && (
                <div className="absolute bottom-1 right-1 pointer-events-none">
                    <span className="text-status-warning font-bold italic animate-pulse text-sm whitespace-nowrap">
                        {preview.labelNode}
                    </span>
                </div>
            )}
        </div>
    );
};

const CellContentStandard: React.FC<CellContentProps> = ({ parts, displayScore, hasInput, column, simpleMode, forceHeight, textStyle, previewValue, previewDisplayScore, isActive }) => {
    const rawVal = parts[0];
    const computedStr = formatDisplayNumber(displayScore);
    const hasUnit = !!column.unit;

    // [Refactor] Use utility to get raw input string (handles active state, "5.", "-0")
    // If not active or empty, fall back to formatted saved value
    const displayRawStr = getRawInputString(previewValue, !!isActive) ?? formatDisplayNumber(rawVal);

    // Check if user is actively typing (isActive is sufficient proxy here combined with result)
    const isTyping = !!isActive;
    // In multiplayer mode the persisted session can arrive a moment after the local keypad preview.
    // Compare against the preview calculation while typing so that delay does not create a false hint.
    const activeComputedStr = isTyping && previewDisplayScore !== undefined
        ? formatDisplayNumber(previewDisplayScore)
        : computedStr;

    const showRawValHint = displayScore !== rawVal;

    // Show condition:
    // 1. Not Simple Mode
    // 2. AND (
    //      (Active AND (string differs from center OR has Unit)) OR 
    //      (Not Active AND HasInput AND (Calculated != Raw OR Has Unit))
    //    )
    const shouldShowBottomRight = !simpleMode && (
        (isTyping && (displayRawStr !== activeComputedStr || hasUnit)) ||
        (!isTyping && hasInput && (showRawValHint || hasUnit))
    );

    // An amount entered as is already stands in the center, so only its unit is left to show.
    const repeatsCenter = isPlainAmount(column) && displayRawStr === (isTyping ? activeComputedStr : computedStr);

    return (
        <>
            <span className={`text-xl font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} style={textStyle}>
                {hasInput ? computedStr : ''}
            </span>

            {shouldShowBottomRight && (
                <span className="absolute bottom-1 right-1 text-sm font-mono flex items-baseline max-w-full px-1">
                    {!repeatsCenter && <span className="text-brand-primary font-bold truncate">{displayRawStr}</span>}
                    {hasUnit && <span className="text-brand-primary/80 text-xs ml-0.5 truncate">{column.unit}</span>}
                </span>
            )}
        </>
    );
};

// --- Main Component ---

const ScoreCell: React.FC<ScoreCellProps> = (props) => {
    const { player, playerIndex, column, allColumns, allPlayers, isActive, onClick, forceHeight, screenshotMode = false, baseImage, isEditMode, limitX, isAlt, previewValue, forceWidth, skipTextureRendering, isReadOnly = false, isEditable = false } = props;
    const { t } = useSessionTranslation();
    const scoreData: ScoreValue | undefined = player.scores[column.id];
    const touchHandlers = useTouchAction<HTMLDivElement>((event) => {
        event.stopPropagation();
        onClick(event as React.MouseEvent<HTMLDivElement>);
    }, { moveThreshold: 10 });

    if (baseImage && column.visuals?.cellRect) {
        return (
            <TexturedScoreCell
                {...props}
                scoreValue={scoreData}
                baseImage={baseImage}
                rect={column.visuals.cellRect}
                minHeight={screenshotMode ? '100%' : '3rem'}
                skipTextureRendering={skipTextureRendering}
                touchHandlers={touchHandlers}
            />
        );
    }

    // --- Data Preparation ---
    const parts = scoreData?.parts || [];
    const scoringContext = allColumns ? { allColumns, playerScores: player.scores, allPlayers } : undefined;
    const displayScore = calculateColumnScore(column, parts, scoringContext, scoreData);
    const autoError = getAutoColumnError(column, scoringContext);
    const hasInput = column.isAuto ? true : parts.length > 0;
    const previewRawInput = getRawInputString(previewValue, isActive);
    const previewNumber = previewRawInput === undefined || previewRawInput === ''
        ? undefined
        : Number.parseFloat(previewRawInput);
    const previewParts = typeof previewNumber === 'number' && Number.isFinite(previewNumber)
        ? [previewNumber, ...parts.slice(1)]
        : undefined;
    const previewDisplayScore = previewParts
        ? calculateColumnScore(column, previewParts, scoringContext, { ...scoreData, parts: previewParts })
        : undefined;

    const hasLayout = !!column.contentLayout;

    // --- Visuals ---
    const minHeightClass = screenshotMode ? '' : (baseImage ? 'min-h-[3rem]' : isCompactAutoRow(column) ? 'min-h-[2.5rem]' : 'min-h-[4rem]');
    const borderStructureClasses = baseImage ? '' : 'border-r border-b';
    const cursorClass = hasLayout || isReadOnly ? 'cursor-default' : 'cursor-pointer';
    const pointerEventsClass = hasLayout ? 'pointer-events-none' : '';
    const baseContainerClasses = `w-full h-full ${forceHeight || ''} ${borderStructureClasses} relative ${cursorClass} ${pointerEventsClass} transition-colors select-none flex flex-col justify-center items-center overflow-hidden`;
    const containerStyle: React.CSSProperties = forceWidth ? { width: forceWidth, minWidth: forceWidth } : {};

    const isStandardAuto = !baseImage && column.isAuto;
    const autoBg = isAlt ? 'rgba(var(--c-grid-auto-bg-alt))' : 'rgba(var(--c-grid-auto-bg))';
    let visualStyles: React.CSSProperties = {};
    let visualClasses = '';

    if (screenshotMode) {
        if (baseImage) visualClasses = `bg-transparent h-full`;
        else if (isStandardAuto) {
            visualClasses = `h-full border-[rgba(var(--c-grid-auto-border))]`;
            visualStyles = { backgroundColor: autoBg };
        }
        else {
            const bg = isAlt ? 'rgba(var(--c-grid-cell-bg-alt))' : 'transparent';
            visualClasses = `h-full border-[rgba(var(--c-grid-cell-border))]`;
            visualStyles = { backgroundColor: bg };
        }
    } else {
        // Standard Grid View
        let bg = 'rgb(var(--c-grid-cell-bg))';
        let border = baseImage ? 'transparent' : 'rgba(var(--c-grid-cell-border))';
        let hoverBg = 'rgb(var(--c-surface-hover))';

        if (!baseImage && !isStandardAuto && isAlt) {
            bg = 'rgba(var(--c-grid-cell-bg-alt))';
        }

        if (isStandardAuto) {
            bg = autoBg;
            border = 'rgba(var(--c-grid-auto-border))';
            hoverBg = autoBg;
        }

        visualClasses = `${minHeightClass}`;
        visualStyles = { 
            backgroundColor: bg,
            borderColor: border,
            '--hover-bg': hoverBg 
        } as any;

        if (isActive && !hasLayout) {
          visualClasses += ` ring-2 ring-inset ring-[rgb(var(--c-grid-active-ring))] z-10`;
        } else if (isEditable && !hasLayout) {
          visualClasses += ' ring-1 ring-inset ring-brand-primary/45';
        } else if (isReadOnly && !hasLayout) {
          visualClasses += ' saturate-[0.78]';
        }
    }

    // --- Contrast Decision Logic ---
    const cellColor = autoError 
        ? 'rgb(var(--c-status-danger))' 
        : (hasInput 
            ? (displayScore < 0 ? 'rgb(var(--c-status-danger))' : 'rgb(var(--c-txt-primary))') 
            : 'rgb(var(--c-txt-muted))'
          );

    // Apply centralized contrast styles (shadows/protection) to the base text style
    const textStyle = { 
        ...getContrastTextStyles(cellColor, undefined, { isTextureMode: !!baseImage }),
        color: cellColor 
    };

    // --- Render Selection ---
    const renderContent = () => {
        const commonProps = { 
            parts, 
            scoreValue: scoreData, 
            displayScore, 
            hasInput, 
            column, 
            simpleMode: props.simpleMode || false, 
            forceHeight, 
            screenshotMode, 
            textStyle, 
            autoError, 
            previewValue, 
            previewDisplayScore,
            isActive 
        };

        if (column.isAuto) return <CellContentAuto {...commonProps} />;
        if (column.inputType === 'clicker' && !column.formula.includes('+next')) return <CellContentSelect {...commonProps} />;
        if (column.formula === 'a1×a2') return <CellContentProduct {...commonProps} />;
        if ((column.formula || '').includes('+next')) return <CellContentSum {...commonProps} />;

        return <CellContentStandard {...commonProps} />;
    };

    // Custom Layout Mode (Content Box)
    const finalContent = hasLayout ? (
        <div
            {...touchHandlers}
            className={`
            absolute flex items-center justify-center 
            ${!screenshotMode ? `border-2 rounded-md transition-all pointer-events-auto ${isReadOnly ? 'cursor-default' : 'cursor-pointer'}` : ''}
            ${!screenshotMode && isActive
                    ? 'border-[rgb(var(--c-grid-active-ring))] bg-[rgb(var(--c-grid-active-ring)_/_0.2)] ring-1 ring-[rgb(var(--c-grid-active-ring))]'
                    : (!screenshotMode ? (isEditable
                      ? 'border-brand-primary/50 hover:border-brand-primary/70 hover:bg-brand-primary/5'
                      : (isReadOnly ? 'border-transparent' : 'border-dashed border-[rgb(var(--c-txt-primary)_/_0.2)] hover:border-[rgb(var(--c-txt-primary)_/_0.5)] hover:bg-[rgb(var(--c-txt-primary)_/_0.05)]')) : '')
                }
        `}
            style={{
                left: `${column.contentLayout!.x}%`,
                top: `${column.contentLayout!.y}%`,
                width: `${column.contentLayout!.width}%`,
                height: `${column.contentLayout!.height}%`,
                containerType: 'size',
            } as React.CSSProperties}
        >
            {column.isAuto && autoError && (
                <div className="absolute top-0 right-0 text-status-danger z-20 translate-x-1/3 -translate-y-1/3 drop-shadow-md" title={autoError === 'missing_dependency' ? t('error_ref_lost') : t('error_calc_div_zero')}>
                    {autoError === 'missing_dependency' ? <Link2Off size={16} /> : <AlertTriangle size={16} />}
                </div>
            )}

            {(() => {
                let contentForCalc: string[] = [];
                const isSumParts = (column.formula || '').includes('+next');
                const isSelectList = column.inputType === 'clicker' && !isSumParts;
                const isPartsOnly = isSumParts && column.showPartsInGrid === 'parts_only';
                const isLabelOnly = isSelectList && column.renderMode === 'label_only';
                const options = hasInput && isLabelOnly ? resolveSelectedOptions(column, scoreData) : [];

                if (hasInput) {
                    if (autoError) {
                        contentForCalc = ['ERR'];
                    } else if (isPartsOnly) {
                        contentForCalc = parts.map(formatDisplayNumber);
                    } else if (isLabelOnly) {
                        contentForCalc = options.flatMap(opt => opt.label.split(/\r\n|\r|\n/));
                    } else {
                        contentForCalc = [formatDisplayNumber(displayScore)];
                    }
                }

                const dynamicFontSize = calculateDynamicFontSize(contentForCalc);

                if (hasInput && isPartsOnly) {
                    return (
                        <div className="flex flex-col items-center justify-center w-full h-full leading-none overflow-hidden" style={textStyle}>
                            {parts.map((p, i) => (
                                <span key={i} className="font-bold font-mono truncate w-full text-center" style={{ fontSize: dynamicFontSize }}>
                                    {formatDisplayNumber(p)}
                                </span>
                            ))}
                        </div>
                    );
                }

                if (hasInput && isLabelOnly) {
                    return (
                        <div className="flex flex-col items-center justify-center w-full h-full leading-tight overflow-hidden">
                            {options.map((opt, optIdx) => {
                                const labelColor = opt.color || column.color || (screenshotMode ? 'rgb(var(--c-emerald-500))' : 'rgb(var(--c-emerald-400))');
                                const lines = opt.label.split(/\r\n|\r|\n/);
                                return lines.map((line, lineIdx) => (
                                    <ContrastText
                                        key={`${optIdx}-${lineIdx}`}
                                        className="font-bold text-center break-words whitespace-pre-wrap w-full hyphenate"
                                        color={labelColor}
                                        style={{ fontSize: dynamicFontSize }}
                                    >
                                        {injectSoftHyphens(line)}
                                    </ContrastText>
                                ));
                            })}
                        </div>
                    );
                }

                return (
                    <ContrastText 
                        className={`font-bold tracking-tight w-full text-center truncate px-1 ${forceHeight ? 'leading-none' : ''}`} 
                        color={column.color || 'inherit'}
                        style={{ fontSize: dynamicFontSize }}
                    >
                        {hasInput ? (autoError ? 'ERR' : formatDisplayNumber(displayScore)) : ''}
                    </ContrastText>
                );
            })()}
        </div>
    ) : renderContent();

    return (
        <div 
            {...(hasLayout ? {} : touchHandlers)}
            className={`${baseContainerClasses} ${visualClasses}`} 
            style={{ ...containerStyle, ...visualStyles }}
        >
            {finalContent}
        </div>
    );
};

export default React.memo(ScoreCell);
