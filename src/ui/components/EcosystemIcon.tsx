import type { ComponentChildren, CSSProperties } from 'preact';
import { useId } from 'preact/hooks';
import { ICONS, type IconName } from './ecosystem/glyphs';
import type { IconNode } from './ecosystem/nodes';

interface Props {
    name: IconName;
    size: number;
    color: string;
    strokeWidth: number;
    class?: string;
    style?: CSSProperties;
    selected?: boolean;
}

type Drawing = { id: string; masks: ComponentChildren[]; fill: CSSProperties['fill']; stroke: number };

function shape(node: IconNode, key: string, props: Record<string, unknown>): ComponentChildren {
    switch (node.kind) {
        case 'path':
            return <path key={key} d={node.d} {...props} />;
        case 'circle':
            return <circle key={key} cx={node.cx} cy={node.cy} r={node.r} {...props} />;
        case 'rect':
            return (
                <rect key={key} x={node.x} y={node.y} width={node.width} height={node.height} rx={node.rx} {...props} />
            );
        default:
            return null;
    }
}

function holes(nodes: readonly IconNode[], key: string): ComponentChildren[] {
    return nodes.map((node, i) => {
        const k = `${key}-${i}`;
        if (node.kind === 'group')
            return (
                <g key={k} transform={`translate(${node.x} ${node.y}) scale(${node.scale})`}>
                    {holes(node.children, k)}
                </g>
            );
        if (node.kind === 'cut') return <g key={k}>{holes(node.children, k)}</g>;
        return shape(node, k, { fill: node.paint === 'solid' || node.paint === 'filled' ? '#000' : 'none' });
    });
}

function drawNodes(nodes: readonly IconNode[], draw: Drawing, scale: number, key: string): ComponentChildren[] {
    return nodes.map((node, i) => {
        const k = `${key}-${i}`;
        if (node.kind === 'group') {
            const inner = scale * node.scale;
            return (
                <g
                    key={k}
                    transform={`translate(${node.x} ${node.y}) scale(${node.scale})`}
                    style={{ strokeWidth: `calc(var(--ecosystem-icon-stroke, ${draw.stroke}) / ${inner})` }}
                >
                    {drawNodes(node.children, draw, inner, k)}
                </g>
            );
        }
        if (node.kind === 'cut') {
            const id = `${draw.id}-m${draw.masks.length}`;
            draw.masks.push(
                <mask key={id} id={id} maskUnits="userSpaceOnUse" x={-2} y={-2} width={28} height={28}>
                    <rect x={-2} y={-2} width={28} height={28} fill="#fff" stroke="none" />
                    <g
                        stroke="#000"
                        style={{
                            strokeWidth:
                                node.gap === 'line'
                                    ? `calc(var(--ecosystem-icon-stroke, ${draw.stroke}) / ${scale})`
                                    : node.gap,
                        }}
                    >
                        {holes(node.hole, k)}
                    </g>
                </mask>,
            );
            return (
                <g key={k} mask={`url(#${id})`}>
                    {drawNodes(node.children, draw, scale, k)}
                </g>
            );
        }
        const props: Record<string, unknown> = {};
        if (node.paint === 'solid') {
            props.fill = draw.fill;
            props.stroke = 'none';
        }
        if (node.paint === 'filled') props.fill = draw.fill;
        if (node.paint === 'dashed')
            props.style = {
                strokeDasharray: `calc(1.1 * var(--ecosystem-icon-stroke, ${draw.stroke}) / ${scale}) calc(2.5 * var(--ecosystem-icon-stroke, ${draw.stroke}) / ${scale})`,
            };
        return shape(node, k, props);
    });
}

export function EcosystemIcon({ name, size, color, strokeWidth, class: cls, style, selected }: Props) {
    const id = `eco${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
    const glyph = ICONS[name];
    const draw: Drawing = { id, masks: [], fill: style?.fill || color, stroke: strokeWidth };
    const body = drawNodes(selected && glyph.selected ? glyph.selected : glyph.nodes, draw, 1, 'n');
    const rootStyle =
        style?.strokeWidth == null ? style : { ...style, '--ecosystem-icon-stroke': String(style.strokeWidth) };
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={color}
            stroke-width={strokeWidth}
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            focusable="false"
            class={cls}
            style={rootStyle}
        >
            {draw.masks.length > 0 && <defs>{draw.masks}</defs>}
            {body}
        </svg>
    );
}
