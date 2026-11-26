import { Entity, TranslateGizmo, Vec3 } from 'playcanvas';

import type { Events } from './events';
import type { Scene } from './scene';

type Annotation = { text: string; details?: string; position: [number, number, number]; visible?: boolean };

const icon = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 10 10 20 2 12V4h8l10 6Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="7" cy="8" r="1.5" fill="currentColor"/></svg>';

class Annotations {
    private items: Annotation[] = [];
    private nodes: HTMLButtonElement[] = [];
    private active = false;
    private preview = false;
    private selected = -1;
    private saved = '[]';
    private start: { x: number; y: number } | null = null;
    private dragging = false;
    private busy = false;
    private readonly gizmo: TranslateGizmo;
    private readonly entity = new Entity('annotationPivot');
    private readonly previewExit = document.createElement('button');

    constructor(
        private events: Events,
        private scene: Scene,
        private canvas: HTMLCanvasElement,
        private canvasContainer: HTMLElement,
        private parent: HTMLElement
    ) {
        scene.app.root.addChild(this.entity);
        this.gizmo = new TranslateGizmo(scene.camera.camera, scene.gizmoLayer);
        this.gizmo.coordSpace = 'world';
        this.gizmo.on('render:update', () => { scene.forceRender = true; });
        this.gizmo.on('transform:start', () => { this.dragging = true; this.start = null; });
        this.gizmo.on('transform:move', () => {
            const item = this.items[this.selected];
            if (!item) return;
            const p = this.entity.getPosition();
            item.position = [p.x, p.y, p.z];
            this.project();
        });
        this.gizmo.on('transform:end', () => { this.dragging = false; this.start = null; });

        const resize = () => {
            this.gizmo.size = scene.camera.ortho
                ? 1125 / Math.max(1, scene.canvas.clientHeight)
                : 1200 / Math.max(1, scene.canvas.clientWidth, scene.canvas.clientHeight);
        };
        resize();
        events.on('camera.resize', resize);
        events.on('camera.ortho', resize);
        events.function('docSerialize.annotations', () => this.items.map((item) => ({ ...item, position: [...item.position] })));
        events.function('annotations.list', () => this.items.map((item, index) => ({ ...item, index })));
        events.function('annotations.setVisible', (index: number, visible: boolean) => {
            const item = this.items[index];
            if (!item || item.visible === visible) return;
            item.visible = visible;
            if (!visible && this.selected === index) {
                this.selected = -1;
                this.gizmo.detach();
            }
            this.rebuild();
        });
        events.function('annotations.remove', (index: number) => {
            if (!this.items[index]) return;
            this.items.splice(index, 1);
            if (this.selected === index) {
                this.selected = -1;
                this.gizmo.detach();
            } else if (this.selected > index) {
                this.selected--;
            }
            this.rebuild();
        });
        events.function('annotations.dirty', () => JSON.stringify(this.items) !== this.saved);
        events.function('docDeserialize.annotations', (items: Annotation[] = []) => {
            this.items = Array.isArray(items) ? items.filter((item) =>
                item && typeof item.text === 'string' && Array.isArray(item.position) &&
                item.position.length === 3 && item.position.every(Number.isFinite)
            ).map((item) => ({ ...item, visible: item.visible !== false, position: [...item.position] })) : [];
            this.saved = JSON.stringify(this.items);
            this.selected = -1;
            this.gizmo.detach();
            this.rebuild();
        });
        events.on('doc.saved', () => { this.saved = JSON.stringify(this.items); });
        events.on('scene.clear', () => {
            this.items = [];
            this.selected = -1;
            this.saved = '[]';
            this.gizmo.detach();
            this.rebuild();
        });
        events.on('postrender', () => this.project());
        events.on('preview.toggle', () => this.togglePreview());
        events.on('select.delete', () => {
            if (!this.active || this.selected < 0) return;
            this.items.splice(this.selected, 1);
            this.selected = -1;
            this.gizmo.detach();
            this.rebuild();
        });

        this.previewExit.type = 'button';
        this.previewExit.textContent = '返回编辑';
        this.previewExit.setAttribute('aria-label', '退出预览模式');
        Object.assign(this.previewExit.style, {
            position: 'fixed', top: '18px', right: '18px', zIndex: '10000', display: 'none',
            padding: '10px 16px', color: '#fff', background: '#25282d', border: '1px solid #ffffff44',
            borderRadius: '8px', cursor: 'pointer', font: '600 14px system-ui'
        });
        this.previewExit.addEventListener('click', () => this.togglePreview(false));
        document.body.appendChild(this.previewExit);
        document.addEventListener('keydown', this.onPreviewKey);
        this.rebuild();
    }

    activate() {
        this.active = true;
        this.canvas.style.cursor = 'crosshair';
        this.nodes.forEach((node) => { node.style.pointerEvents = 'auto'; node.style.cursor = 'pointer'; });
        this.canvas.addEventListener('pointerdown', this.down);
        this.canvas.addEventListener('pointerup', this.up);
        if (this.selected >= 0) this.select(this.selected);
    }

    deactivate() {
        this.active = false;
        this.start = null;
        this.canvas.style.cursor = '';
        this.nodes.forEach((node) => {
            node.style.pointerEvents = this.preview ? 'auto' : 'none';
            node.style.cursor = this.preview ? 'pointer' : 'default';
        });
        this.canvas.removeEventListener('pointerdown', this.down);
        this.canvas.removeEventListener('pointerup', this.up);
        this.gizmo.detach();
        this.scene.forceRender = true;
    }

    private down = (e: PointerEvent) => {
        if (e.button === 0 && e.target === this.scene.canvas) this.start = { x: e.clientX, y: e.clientY };
    };

    private up = (e: PointerEvent) => {
        const start = this.start;
        this.start = null;
        if (!start || e.button !== 0 || this.dragging || this.busy || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
        const rect = this.canvas.getBoundingClientRect();
        this.busy = true;
        this.scene.camera.intersect((start.x - rect.left) / rect.width, (start.y - rect.top) / rect.height)
            .then((hit) => {
                if (!hit || !this.active) return;
                this.items.push({ text: '标注', details: '', position: [hit.position.x, hit.position.y, hit.position.z] });
                this.selected = this.items.length - 1;
                this.rebuild();
                this.select(this.selected);
            })
            .catch((error) => console.error('Annotation placement failed', error))
            .finally(() => { this.busy = false; });
    };

    private togglePreview(force?: boolean) {
        this.preview = force ?? !this.preview;
        document.body.classList.toggle('annotation-preview', this.preview);
        this.canvasContainer.classList.toggle('annotation-preview', this.preview);
        this.previewExit.style.display = this.preview ? 'block' : 'none';
        if (this.preview) {
            this.events.fire('tool.deactivate');
            this.gizmo.detach();
        }
        this.events.fire('preview.changed', this.preview);
        this.nodes.forEach((node) => {
            node.style.pointerEvents = this.preview ? 'auto' : 'none';
            node.style.cursor = this.preview ? 'pointer' : 'default';
            node.style.borderColor = this.preview ? '#fff' : node.dataset.selected === 'true' ? '#ff941f' : '#fff';
        });
        this.scene.forceRender = true;
    }

    private onPreviewKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && this.preview) this.togglePreview(false);
    };

    private showPopup(item: Annotation) {
        const overlay = document.createElement('div');
        Object.assign(overlay.style, {
            position: 'fixed', inset: '0', zIndex: '10001', display: 'grid', placeItems: 'center',
            padding: '24px', background: 'rgba(0,0,0,.6)', boxSizing: 'border-box'
        });
        const dialog = document.createElement('section');
        Object.assign(dialog.style, {
            width: 'min(480px, 100%)', padding: '24px', borderRadius: '14px', background: '#202328',
            color: '#fff', boxShadow: '0 16px 60px #0009', font: '15px/1.5 system-ui, sans-serif', boxSizing: 'border-box'
        });
        const title = document.createElement('h2');
        title.textContent = item.text;
        Object.assign(title.style, { margin: '0 0 12px', fontSize: '20px' });
        const details = document.createElement('p');
        details.textContent = item.details || '暂无详细说明';
        Object.assign(details.style, { margin: '0 0 20px', whiteSpace: 'pre-wrap' });
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = '关闭';
        Object.assign(close.style, {
            padding: '8px 16px', border: '0', borderRadius: '7px', color: '#fff',
            background: '#087eae', cursor: 'pointer', font: 'inherit'
        });
        close.addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
        dialog.append(title, details, close);
        overlay.append(dialog);
        document.body.append(overlay);
        close.focus();
    }

    private select(index: number) {
        this.selected = index;
        const item = this.items[index];
        if (!item) return;
        this.entity.setPosition(...item.position);
        this.gizmo.attach(this.entity);
        this.nodes.forEach((node, i) => {
            node.dataset.selected = String(i === index);
            node.style.borderColor = i === index ? '#ff941f' : '#fff';
        });
        this.scene.forceRender = true;
    }

    private rebuild() {
        this.nodes.forEach((node) => node.remove());
        this.nodes = this.items.map((item, index) => {
            const node = document.createElement('button');
            node.type = 'button';
            node.className = 'scene-annotation';
            node.innerHTML = icon;
            node.title = `${item.text}：点击选中，双击编辑文字和说明`;
            node.setAttribute('aria-label', item.text);
            Object.assign(node.style, {
                position: 'absolute', pointerEvents: this.preview || this.active ? 'auto' : 'none', transform: 'translate(-50%, -100%)',
                width: '42px', height: '42px', display: 'grid', placeItems: 'center',
                border: '2px solid #fff', borderRadius: '10px', cursor: this.preview || this.active ? 'pointer' : 'default',
                color: '#fff', background: '#087eae', boxShadow: '0 2px 8px #0008'
            });
            node.dataset.selected = String(index === this.selected);
            node.addEventListener('pointerdown', (e) => e.stopPropagation());
            node.addEventListener('pointerup', (e) => e.stopPropagation());
            node.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.preview) this.showPopup(this.items[index]);
                else {
                    if (!this.active) this.events.fire('tool.annotation');
                    this.select(index);
                }
            });
            node.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                if (this.preview) return;
                const current = this.items[index];
                const text = window.prompt('标签标题：', current.text);
                if (text === null) return;
                const details = window.prompt('弹窗说明：', current.details ?? '');
                current.text = text.trim() || '标注';
                current.details = details ?? current.details;
                this.rebuild();
            });
            this.parent.appendChild(node);
            return node;
        });
        this.project();
        this.scene.forceRender = true;
        this.events.fire('annotations.changed');
    }

    private project() {
        const { camera } = this.scene;
        const position = camera.mainCamera.getPosition();
        const forward = camera.mainCamera.forward;
        this.items.forEach((item, i) => {
            const point = new Vec3(...item.position);
            const visible = point.dot(forward) - position.dot(forward) > 0;
            camera.worldToScreen(point, point);
            const node = this.nodes[i];
            node.style.display = item.visible !== false && visible && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 ? 'grid' : 'none';
            node.style.left = `${point.x * this.canvas.clientWidth}px`;
            node.style.top = `${point.y * this.canvas.clientHeight}px`;
        });
    }
}

const previewStyle = document.createElement('style');
previewStyle.textContent =
    '#canvas-container.annotation-preview > :not(canvas):not(#annotation-container):not(.image-overlay-layer) { display: none !important; }';
document.head.appendChild(previewStyle);

export { Annotations };
