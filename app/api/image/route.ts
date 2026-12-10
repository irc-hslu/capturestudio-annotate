import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { promises as fs } from "fs";
import sharp from "sharp";
import { sessionTimeline, stemAt } from "@/lib/fs/timeline";

export const runtime = "nodejs";

/**
 * Returns the raw image bytes (no rotation).
 * The UI is responsible for visually rotating images.
 * With `w`, returns a JPEG downscaled to that width (for grid thumbnails).
 * `t` is a synchronized time step; 404 when the camera has no frame at that moment.
 */
export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const sessionPath = searchParams.get("sessionPath");
        const camIdx = searchParams.get("camIdx");
        const tStr = searchParams.get("t");

        if (!sessionPath || !camIdx || tStr == null) {
            return NextResponse.json({ error: "sessionPath, camIdx, t are required" }, { status: 400 });
        }

        const cam = String(parseInt(camIdx, 10)).padStart(2, "0");
        const colorDir = path.join(sessionPath, "orbbec", `cam${cam}`, "color");

        const stem = stemAt(await sessionTimeline(sessionPath), parseInt(camIdx, 10), parseInt(tStr, 10));
        if (stem == null) {
            return NextResponse.json({ error: "No frame at this time step" }, { status: 404 });
        }

        const filePath = path.join(colorDir, `${stem}.jpg`);
        const w = parseInt(searchParams.get("w") ?? "", 10);
        const buf = w > 0
            ? await sharp(filePath).resize({ width: w, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
            : await fs.readFile(filePath);

        return new NextResponse(new Uint8Array(buf), {
            status: 200,
            headers: {
                "Content-Type": "image/jpeg",
                "Cache-Control": "private, max-age=300",
            },
        });
    } catch (e: any) {
        return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
    }
}