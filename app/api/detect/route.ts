import { NextRequest, NextResponse } from 'next/server';
import path from 'path';
import { sessionTimeline, stemAt } from '@/lib/fs/timeline';

export const runtime = 'nodejs';

const BACKEND_URL =
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    process.env.BACKEND_URL ||
    'http://127.0.0.1:8060';

export async function POST(req: NextRequest) {
    const { sessionPath, camIdx, t = 0, rotation = 'NONE', minConfidence = 0.7, classNames } =
        await req.json();

    if (!sessionPath || camIdx == null) {
        return NextResponse.json(
            { error: 'sessionPath and camIdx are required' },
            { status: 400 }
        );
    }

    const cam = String(parseInt(camIdx, 10)).padStart(2, '0');
    const colorDir = path.join(sessionPath, 'orbbec', `cam${cam}`, 'color');
    const stem = stemAt(await sessionTimeline(sessionPath), parseInt(camIdx, 10), parseInt(String(t), 10));

    if (stem == null) {
        return NextResponse.json({ width: 0, height: 0, detections: [] });
    }

    const imgPath = path.join(colorDir, `${stem}.jpg`);

    const resp = await fetch(`${BACKEND_URL}/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            image_path: imgPath,
            rotation,
            min_confidence: Number(minConfidence),
            class_names: Array.isArray(classNames) ? classNames : undefined,
        }),
    });

    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
        const status = resp.status >= 500 ? 502 : resp.status;
        return NextResponse.json({ error: (typeof data?.detail === 'string' ? data.detail : data?.error) ?? `Detect failed (${resp.status})` }, { status });
    }
    if (!data) {
        return NextResponse.json({ error: 'Invalid response from backend' }, { status: 502 });
    }
    return NextResponse.json(data);
}