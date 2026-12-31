import { useEffect, useState } from 'react';
import { imageService } from '../../services/imageService';

/** The unmarked photos a result was read from; undefined while they load, and when one of them was deleted. */
export function useOriginals(ids: string[] | undefined) {
    const [photos, setPhotos] = useState<HTMLImageElement[]>();
    useEffect(() => {
        if (!ids?.length) return;
        let alive = true;
        const urls: string[] = [];
        const open = async (id: string) => {
            const stored = await imageService.getImage(id);
            if (!stored || !alive) throw new Error('photo');
            const photo = new Image();
            // The marks fit the photo as it was taken, also when it was turned since.
            photo.src = URL.createObjectURL(stored.rotationSource?.blob ?? stored.blob);
            urls.push(photo.src);
            await photo.decode();
            return photo;
        };
        Promise.all(ids.map(open)).then(opened => { if (alive) setPhotos(opened); }, () => undefined);
        return () => {
            alive = false;
            setPhotos(undefined);
            urls.forEach(url => URL.revokeObjectURL(url));
        };
    }, [ids]);
    return photos;
}
