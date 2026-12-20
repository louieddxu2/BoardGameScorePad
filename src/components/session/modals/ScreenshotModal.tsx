
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Copy, Download, Share, Loader2, Image as ImageIcon, LayoutPanelLeft } from 'lucide-react';
import { toBlob } from 'html-to-image';
import { GameSession, GameTemplate } from '../../../types';
import { ScreenshotLayout } from '../hooks/useSessionState';
import ScreenshotView from '../parts/ScreenshotView';
import { useToast } from '../../../hooks/useToast';
import { getTouchDistance } from '../../../utils/ui';
import { useSessionTranslation } from '../../../i18n/session';
import type { ModeColumnLabel } from '../../../i18n/scoreboard_modes';
import { useCommonTranslation } from '../../../i18n/common';
import { useModalBackHandler } from '../../../hooks/useModalBackHandler';
import { formatLocalDateStamp } from '../../../utils/localDate';

interface ScreenshotModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialMode: 'full' | 'simple';
    session: GameSession;
    template: GameTemplate;
    zoomLevel: number;
    layout: ScreenshotLayout | null;
    baseImage?: string;
    customWinners?: string[];
    columnModeLabels?: ReadonlyMap<string, ModeColumnLabel>;
}

interface SnapshotCache {
    blob: Blob | null;
    url: string | null;
}

const PIXEL_RATIO = 2; // Generate image at 2x resolution

const ScreenshotModal: React.FC<ScreenshotModalProps> = ({
    isOpen,
    onClose,
    initialMode,
    session,
    template,
    zoomLevel,
    layout,
    baseImage,
    customWinners,
    columnModeLabels
}) => {
    const { t } = useSessionTranslation();
    const { t: tCommon } = useCommonTranslation();

    // [Refactor] Add back button interception for modal stability
    const { zIndex } = useModalBackHandler(isOpen, onClose, 'screenshot');
    const [activeMode, setActiveMode] = useState<'full' | 'simple'>(initialMode);

    const [snapshots, setSnapshots] = useState<{
        full: SnapshotCache;
        simple: SnapshotCache;
    }>({
        full: { blob: null, url: null },
        simple: { blob: null, url: null }
    });

    const [isGenerating, setIsGenerating] = useState(false);
    const [generationError, setGenerationError] = useState(false);

    // State to defer heavy DOM mounting
    const [isTargetsMounted, setIsTargetsMounted] = useState(false);

    const { showToast } = useToast();

    // --- Preview State ---
    const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });

    // We still keep this state to apply explicit width/height styles to the img tag to prevent layout thrashing
    const [imgLogicalSize, setImgLogicalSize] = useState({ width: 0, height: 0 });

    const containerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);

    // Interaction Refs
    const isDragging = useRef(false);
    const lastPos = useRef({ x: 0, y: 0 });
    const startPinchDist = useRef(0);
    const startPinchScale = useRef(1);

    // --- Reset / Fit Logic ---
    const fitToScreen = useCallback(() => {
        const container = containerRef.current;
        const img = imgRef.current;

        if (!container || !img) return;

        const naturalW = img.naturalWidth;
        const naturalH = img.naturalHeight;

        if (!naturalW || !naturalH) return;

        const logicalImgW = naturalW / PIXEL_RATIO;
        const logicalImgH = naturalH / PIXEL_RATIO;

        const containerW = container.clientWidth;
        const containerH = container.clientHeight;

        if (containerW === 0 || containerH === 0) return;

        const scale = Math.min(containerW / logicalImgW, containerH / logicalImgH);

        const x = (containerW - logicalImgW * scale) / 2;
        const y = (containerH - logicalImgH * scale) / 2;

        setTransform({ x, y, scale });
    }, []);

    const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
        const img = e.currentTarget;
        setImgLogicalSize({
            width: img.naturalWidth / PIXEL_RATIO,
            height: img.naturalHeight / PIXEL_RATIO
        });
        requestAnimationFrame(() => fitToScreen());
    };

    useEffect(() => {
        const container = containerRef.current;
        if (!container || !isOpen) return;

        const observer = new ResizeObserver(() => {
            if (snapshots[activeMode].url) {
                requestAnimationFrame(() => fitToScreen());
            }
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [isOpen, activeMode, snapshots, fitToScreen]);

    useEffect(() => {
        if (isOpen) {
            setActiveMode(initialMode);
            setTransform({ x: 0, y: 0, scale: 1 });
            setImgLogicalSize({ width: 0, height: 0 });
            setGenerationError(false);

            setIsTargetsMounted(false);
            const timer = setTimeout(() => {
                setIsTargetsMounted(true);
            }, 100);
            return () => clearTimeout(timer);
        } else {
            if (snapshots.full.url) URL.revokeObjectURL(snapshots.full.url);
            if (snapshots.simple.url) URL.revokeObjectURL(snapshots.simple.url);

            setSnapshots({
                full: { blob: null, url: null },
                simple: { blob: null, url: null }
            });
            setIsTargetsMounted(false);
            setGenerationError(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, initialMode]);

    useEffect(() => {
        setImgLogicalSize({ width: 0, height: 0 });
        if (isOpen) setGenerationError(false);
    }, [activeMode, isOpen]);

    // --- Generation Logic ---
    useEffect(() => {
        if (!isOpen || !isTargetsMounted) return;

        const generateCurrentMode = async () => {
            if (snapshots[activeMode].url) return;

            setGenerationError(false);
            setIsGenerating(true);

            const renderDelay = baseImage ? 800 : 300;
            await new Promise(r => setTimeout(r, renderDelay));

            const targetId = `screenshot-target-${activeMode}`;
            const targetWrapper = document.getElementById(targetId);

            if (!targetWrapper) {
                setIsGenerating(false);
                return;
            }

            try {
                // Get precise dimensions from the wrapper
                // max-content ensures this width is tight to the content
                const rect = targetWrapper.getBoundingClientRect();

                // Use Math.ceil to avoid sub-pixel clipping
                const width = Math.ceil(rect.width);
                const height = Math.ceil(rect.height);

                const backgroundColor = baseImage 
                    ? 'rgb(var(--c-white))' 
                    : 'rgb(var(--c-app-bg))';

                const blob = await toBlob(targetWrapper, {
                    backgroundColor: backgroundColor,
                    pixelRatio: PIXEL_RATIO,
                    width: width,
                    height: height,
                    style: {
                        transform: 'none',
                        margin: '0',
                        fontFamily: 'Inter, sans-serif'
                    }
                });

                if (blob) {
                    const url = URL.createObjectURL(blob);
                    setSnapshots(prev => ({
                        ...prev,
                        [activeMode]: { blob, url }
                    }));
                } else {
                    throw new Error("Blob creation returned null");
                }
            } catch (err) {
                console.error("Screenshot generation failed", err);
                setGenerationError(true);
                showToast({ message: t('photo_msg_capture_fail'), type: 'error' });
            } finally {
                setIsGenerating(false);
            }
        };

        generateCurrentMode();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, activeMode, isTargetsMounted]);

    // --- Interaction Handlers ---

    const handlePointerDown = (e: React.MouseEvent | React.TouchEvent) => {
        if (!snapshots[activeMode].url) return;
        e.stopPropagation();
        e.preventDefault();

        const isTouch = 'touches' in e;
        if (isTouch && (e as React.TouchEvent).touches.length === 2) {
            startPinchDist.current = getTouchDistance((e as React.TouchEvent).touches);
            startPinchScale.current = transform.scale;
            isDragging.current = false;
        } else {
            isDragging.current = true;
            const clientX = isTouch ? (e as React.TouchEvent).touches[0].clientX : (e as React.MouseEvent).clientX;
            const clientY = isTouch ? (e as React.TouchEvent).touches[0].clientY : (e as React.MouseEvent).clientY;
            lastPos.current = { x: clientX, y: clientY };
        }
    };

    const handleWheel = (e: React.WheelEvent) => {
        if (!snapshots[activeMode].url || !containerRef.current) return;
        e.stopPropagation();

        const scaleChange = -e.deltaY * 0.001;
        const newScale = Math.max(0.1, Math.min(5, transform.scale * (1 + scaleChange)));

        const rect = containerRef.current.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const imgX = (mouseX - transform.x) / transform.scale;
        const imgY = (mouseY - transform.y) / transform.scale;

        const newX = mouseX - (imgX * newScale);
        const newY = mouseY - (imgY * newScale);

        setTransform({ x: newX, y: newY, scale: newScale });
    };

    useEffect(() => {
        if (!isOpen) return;

        const onMove = (e: MouseEvent | TouchEvent) => {
            if (!isDragging.current && !('touches' in e && e.touches.length === 2)) return;
            if (e.cancelable) e.preventDefault();

            if ('touches' in e && e.touches.length === 2) {
                const dist = getTouchDistance(e.touches);
                if (startPinchDist.current > 0) {
                    const scaleFactor = dist / startPinchDist.current;
                    const newScale = Math.max(0.1, Math.min(5, startPinchScale.current * scaleFactor));

                    if (containerRef.current) {
                        const rect = containerRef.current.getBoundingClientRect();
                        const cx = rect.width / 2;
                        const cy = rect.height / 2;
                        const imgCx = (cx - transform.x) / transform.scale;
                        const imgCy = (cy - transform.y) / transform.scale;
                        const newTx = cx - (imgCx * newScale);
                        const newTy = cy - (imgCy * newScale);
                        setTransform({ x: newTx, y: newTy, scale: newScale });
                    }
                }
            } else if (isDragging.current) {
                const clientX = 'touches' in e ? e.touches[0].clientX : (e as MouseEvent).clientX;
                const clientY = 'touches' in e ? e.touches[0].clientY : (e as MouseEvent).clientY;

                const dx = clientX - lastPos.current.x;
                const dy = clientY - lastPos.current.y;
                setTransform(prev => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
                lastPos.current = { x: clientX, y: clientY };
            }
        };

        const onUp = () => {
            isDragging.current = false;
            startPinchDist.current = 0;
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('touchmove', onMove, { passive: false });
        window.addEventListener('mouseup', onUp);
        window.addEventListener('touchend', onUp);

        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('mouseup', onUp);
            window.removeEventListener('touchend', onUp);
        };
    }, [isOpen, transform]);


    const handleCopy = async () => {
        const currentBlob = snapshots[activeMode].blob;
        if (!currentBlob) return;
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': currentBlob })]);
            showToast({ message: t('photo_msg_copy_success'), type: 'success' });
        } catch (err) {
            console.error(err);
            showToast({ message: t('photo_msg_copy_fail'), type: 'error' });
        }
    };

    const handleDownload = () => {
        const currentBlob = snapshots[activeMode].blob;
        if (!currentBlob) return;
        const url = URL.createObjectURL(currentBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${template.name}_${activeMode}_${formatLocalDateStamp()}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast({ message: t('photo_msg_share_success'), type: 'success' });
    };

    const handleShare = async () => {
        const currentBlob = snapshots[activeMode].blob;
        if (!currentBlob) return;
        try {
            const file = new File([currentBlob], `${template.name}.png`, { type: 'image/png' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: template.name,
                    text: t('photo_share_text', { name: template.name })
                });
            } else {
                showToast({ message: t('photo_msg_share_no_support'), type: 'warning' });
            }
        } catch (err) {
            console.log('Share canceled or failed', err);
        }
    };

    if (!isOpen) return null;

    const currentPreviewUrl = snapshots[activeMode].url;

    const showImage = !!currentPreviewUrl;
    const showError = !showImage && generationError;
    const showLoading = !showImage && !showError;

    return (
        <div
            className="modal-backdrop flex items-center justify-center p-4 animate-in fade-in duration-200"
            style={{ zIndex }}
            onClick={onClose}
        >
            {/* 
        [Render Target Strategy: Off-screen Vertical]
        1. Fixed at top: -10000px, left: 0 to ensure it is off-screen but respects normal document flow logic.
        2. Width: max-content ensures it shrinks to fit the table exactly (preventing ghost width).
        3. zIndex: -1 just in case.
      */}
            <div style={{ position: 'fixed', top: '-10000px', left: 0, width: 'max-content', height: 'max-content', zIndex: -1 }}>
                {isTargetsMounted && (
                    <div
                        id={`screenshot-target-${activeMode}`}
                        style={{
                            display: 'block', // Default block behavior inside max-content wrapper
                            width: 'max-content' // Explicitly set max-content again on the wrapper just to be safe
                        }}
                    >
                        <ScreenshotView
                            session={session}
                            template={template}
                            zoomLevel={1}
                            mode={activeMode}
                            layout={layout}
                            baseImage={baseImage}
                            customWinners={customWinners}
                            columnModeLabels={columnModeLabels}
                        />
                    </div>
                )}
            </div>

            {/* Main Modal Container */}
            <div
                className="bg-modal-bg w-[95vw] h-[90vh] max-w-6xl rounded-2xl shadow-2xl border border-modal-border flex flex-col relative"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="flex-none bg-modal-bg-elevated px-4 py-3 rounded-t-2xl border-b border-surface-border flex items-center justify-between z-10">
                    <h3 className="text-lg font-bold text-txt-title flex items-center gap-2">
                        <Share size={20} className="text-brand-primary" /> {t('photo_modal_title')}
                    </h3>

                    <div className="flex bg-modal-bg-recessed rounded-lg p-1 border border-surface-border">
                        <button
                            onClick={() => setActiveMode('full')}
                            disabled={showLoading}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${activeMode === 'full' ? 'bg-brand-primary-deep text-txt-on-color shadow-sm' : 'text-txt-muted hover:text-txt-primary'}`}
                        >
                            <ImageIcon size={14} /> {t('photo_mode_full')}
                        </button>
                        <button
                            onClick={() => setActiveMode('simple')}
                            disabled={showLoading}
                            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${activeMode === 'simple' ? 'bg-status-info text-txt-on-color shadow-sm' : 'text-txt-muted hover:text-txt-primary'}`}
                        >
                            <LayoutPanelLeft size={14} /> {t('photo_mode_simple')}
                        </button>
                    </div>

                    <button onClick={onClose} className="p-2 text-txt-secondary hover:text-txt-title bg-surface-hover/50 hover:bg-surface-border-hover rounded-full transition-colors"><X size={20} /></button>
                </div>

                {/* Preview Area */}
                <div className="flex-1 min-h-0 bg-app-bg-deep relative flex flex-col z-0 overflow-hidden">
                    <div
                        ref={containerRef}
                        className="flex-1 min-h-0 w-full relative overflow-hidden bg-[radial-gradient(rgb(var(--c-surface-border)_/_0.5)_1px,transparent_1px)] [background-size:16px_16px] touch-none cursor-grab active:cursor-grabbing"
                        onMouseDown={handlePointerDown}
                        onTouchStart={handlePointerDown}
                        onWheel={handleWheel}
                        onDoubleClick={() => fitToScreen()}
                    >
                        {showLoading && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-brand-primary animate-in fade-in zoom-in duration-300 pointer-events-none">
                                <div className="relative">
                                    <div className="absolute inset-0 bg-brand-primary/20 blur-xl rounded-full animate-pulse"></div>
                                    <Loader2 size={48} className="animate-spin relative z-10" />
                                </div>
                                <span className="text-sm font-bold animate-pulse tracking-wider">{t('photo_msg_generating')}</span>
                            </div>
                        )}

                        {showImage && (
                            <img
                                ref={imgRef}
                                src={currentPreviewUrl!}
                                alt="Preview"
                                onLoad={handleImageLoad}
                                style={{
                                    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
                                    transformOrigin: 'top left',
                                    transition: isDragging.current ? 'none' : 'transform 0.2s ease-out',
                                    willChange: 'transform',
                                    width: imgLogicalSize.width ? `${imgLogicalSize.width}px` : 'auto',
                                    height: imgLogicalSize.height ? `${imgLogicalSize.height}px` : 'auto',
                                    maxWidth: 'none',
                                    maxHeight: 'none'
                                }}
                                className="absolute top-0 left-0 block pointer-events-none select-none shadow-2xl origin-top-left"
                                draggable={false}
                            />
                        )}

                        {showError && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
                                <span className="text-status-danger text-sm border border-status-danger/30 bg-status-danger/10 px-4 py-2 rounded-lg">{t('photo_msg_preview_fail')}</span>
                                <button onClick={() => { setSnapshots(p => ({ ...p, [activeMode]: { url: null, blob: null } })); setActiveMode(m => m); }} className="text-xs text-txt-muted underline pointer-events-auto">{tCommon('retry')}</button>
                            </div>
                        )}
                    </div>
                </div>

                {/* Actions Footer */}
                <div className="flex-none p-4 bg-modal-bg-elevated rounded-b-2xl border-t border-surface-border flex justify-center gap-4 z-10">
                    <button onClick={handleCopy} disabled={showLoading} className="flex-1 max-w-[200px] flex items-center justify-center gap-2 py-3 rounded-xl bg-surface-border hover:bg-surface-border-hover text-txt-title active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                        <Copy size={18} className="text-brand-primary" />
                        <span className="font-bold">{tCommon('copy')}</span>
                    </button>
                    <button onClick={handleDownload} disabled={showLoading} className="flex-1 max-w-[200px] flex items-center justify-center gap-2 py-3 rounded-xl bg-surface-border hover:bg-surface-border-hover text-txt-title active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                        <Download size={18} className="text-status-info" />
                        <span className="font-bold">{tCommon('download')}</span>
                    </button>
                    <button onClick={handleShare} disabled={showLoading} className="flex-1 max-w-[200px] flex items-center justify-center gap-2 py-3 rounded-xl bg-surface-border hover:bg-surface-border-hover text-txt-title active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
                        <Share size={18} className="text-brand-secondary" />
                        <span className="font-bold">{tCommon('share')}</span>
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ScreenshotModal;
