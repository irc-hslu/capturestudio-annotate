import { NextRequest, NextResponse } from "next/server";
import { sessionTimeline } from "@/lib/fs/timeline";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const sessionPath = searchParams.get("sessionPath");
        const camIdx = searchParams.get("camIdx");

        if (!sessionPath || !camIdx) {
            return NextResponse.json({ error: "sessionPath and camIdx are required" }, { status: 400 });
        }

        // One entry per synchronized time step at which this camera has a frame.
        const stems = (await sessionTimeline(sessionPath)).cams.get(parseInt(camIdx, 10))?.stems ?? [];
        const frames = stems.flatMap((stem, t) => (stem == null ? [] : [{ t, filename: `${stem}.jpg`, stem }]));

        return NextResponse.json({ frames });
    } catch (e: any) {
        return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
    }
}