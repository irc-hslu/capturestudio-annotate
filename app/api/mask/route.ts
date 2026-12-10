import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { promises as fs } from "fs";
import { sessionTimeline, stemAt } from "@/lib/fs/timeline";

export const runtime = "nodejs";

// GET /api/mask?sessionPath=&camIdx=&t=
export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const sessionPath = searchParams.get("sessionPath") ?? "";
    const camIdx = Number(searchParams.get("camIdx") ?? "-1");
    const t = Number(searchParams.get("t") ?? "0");

    if (!sessionPath || camIdx < 0 || Number.isNaN(t)) {
        return NextResponse.json({ url: null }, { status: 200 });
    }

    const cam = String(camIdx).padStart(2, "0");
    const stem = stemAt(await sessionTimeline(sessionPath), camIdx, t);
    if (stem == null) return NextResponse.json({ url: null }, { status: 200 });

    const maskPath = path.join(sessionPath, "orbbec", `cam${cam}`, "mask", `${stem}.jpg`);
    try {
        await fs.access(maskPath);
        // stream via /api/mask/file
        const url = `/api/mask/file?sessionPath=${encodeURIComponent(sessionPath)}&camIdx=${camIdx}&t=${t}`;
        return NextResponse.json({ url }, { status: 200 });
    } catch {
        return NextResponse.json({ url: null }, { status: 200 });
    }
}