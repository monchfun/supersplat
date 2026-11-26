import type { Events } from './events';

type ImageOverlayState = {
    dataUrl: string;
    name: string;
    visible: boolean;
    opacity: number;
    scale: number;
};

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

class ImageOverlay {
    private state: ImageOverlayState = { dataUrl: '', name: '', visible: false, opacity: 0.5, scale: 50 };
    private saved = JSON.stringify(this.state);
    private readonly image = document.createElement('img');
    private readonly layer = document.createElement('div');

    constructor(
        private events: Events,
        canvasContainer: HTMLElement,
        annotationContainer: HTMLElement
    ) {
        this.layer.className = 'image-overlay-layer';
        this.image.className = 'image-overlay-image';
        this.image.alt = '';
        this.layer.appendChild(this.image);
        canvasContainer.insertBefore(this.layer, annotationContainer);

        events.function('imageOverlay.serialize', () => ({ ...this.state }));
        events.function('imageOverlay.dirty', () => JSON.stringify(this.state) !== this.saved);
        events.function('imageOverlay.deserialize', (state?: Partial<ImageOverlayState>) => {
            this.state = {
                dataUrl: typeof state?.dataUrl === 'string' ? state.dataUrl : '',
                name: typeof state?.name === 'string' ? state.name : '',
                visible: !!state?.visible,
                opacity: this.clamp(state?.opacity ?? 0.5, 0, 1),
                scale: this.clamp(state?.scale ?? 50, 10, 200)
            };
            this.saved = JSON.stringify(this.state);
            this.update();
        });
        events.function('imageOverlay.getState', () => ({ ...this.state }));
        events.on('doc.saved', () => {
            this.saved = JSON.stringify(this.state);
        });
        events.on('scene.clear', () => {
            this.state = { dataUrl: '', name: '', visible: false, opacity: 0.5, scale: 50 };
            this.saved = JSON.stringify(this.state);
            this.update();
        });
        events.on('imageOverlay.setVisible', (visible: boolean) => {
            this.state.visible = !!visible && !!this.state.dataUrl;
            this.update();
        });
        events.on('imageOverlay.setOpacity', (opacity: number) => {
            this.state.opacity = this.clamp(opacity, 0, 1);
            this.update();
        });
        events.on('imageOverlay.setScale', (scale: number) => {
            this.state.scale = this.clamp(scale, 10, 200);
            this.update();
        });
        events.on('imageOverlay.clear', () => {
            this.state.dataUrl = '';
            this.state.name = '';
            this.state.visible = false;
            this.update();
        });
        events.on('imageOverlay.upload', (file: File) => {
            void this.load(file);
        });
        this.update();
    }

    private clamp(value: number, min: number, max: number) {
        return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
    }

    private async load(file: File) {
        if (!file.type.startsWith('image/')) {
            console.warn('Image overlay rejected: selected file is not an image.');
            return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            console.warn('Image overlay rejected: image must be 8 MB or smaller.');
            return;
        }

        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error);
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(file);
        }).catch((error) => {
            console.error('Image overlay could not be read', error);
            return '';
        });
        if (!dataUrl) return;

        const decoded = new Image();
        decoded.src = dataUrl;
        try {
            await decoded.decode();
        } catch (error) {
            console.error('Image overlay could not be decoded', error);
            return;
        }

        this.state.dataUrl = dataUrl;
        this.state.name = file.name;
        this.state.visible = true;
        this.update();
    }

    private update() {
        if (this.state.dataUrl) {
            if (this.image.src !== this.state.dataUrl) this.image.src = this.state.dataUrl;
        } else {
            this.image.removeAttribute('src');
        }
        this.layer.hidden = !this.state.visible || !this.state.dataUrl;
        this.image.style.opacity = String(this.state.opacity);
        this.image.style.width = `${this.state.scale}%`;
        this.events.fire('imageOverlay.changed', { ...this.state });
    }
}

export { ImageOverlay };
