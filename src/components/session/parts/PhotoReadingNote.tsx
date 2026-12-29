import React from 'react';
import { LoaderCircle } from 'lucide-react';
import { useBoardPhotoTranslation } from '../../../i18n/boardPhoto';

/** Takes the place of the keypad while a player's scores are being read from a photo. */
const PhotoReadingNote: React.FC = () => {
    const t = useBoardPhotoTranslation();
    return (
        <div role="status" className="flex-1 flex flex-col items-center justify-center gap-3 p-4 text-center text-txt-secondary">
            <LoaderCircle size={28} className="text-brand-primary motion-safe:animate-spin" />
            <p className="text-sm">{t('readingNote')}</p>
        </div>
    );
};

export default PhotoReadingNote;
