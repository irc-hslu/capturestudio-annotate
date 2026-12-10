import {NextRequest, NextResponse} from "next/server";
import path from "path";
import {promises as fs} from "fs";
import {listCamFrames} from "@/lib/fs/session";

export const runtime = "nodejs";

function pad2(n: number) {
    return String(n).padStart(2, "0");
}

export async function GET(req: NextRequest) {
    try {
        const {searchParams} = new URL(req.url);
        const sessionPath = searchParams.get("sessionPath");
        const camIdx = searchParams.get("camIdx");
        let stem = searchParams.get("stem");
        const tStr = searchParams.get("t");

        if (sessionPath && camIdx && !stem && tStr != null) {
            // Resolve the frame stem from its index, as /api/image does.
            const frames = await listCamFrames(sessionPath, parseInt(camIdx, 10));
            const t = parseInt(tStr, 10);
            stem = frames.length && t >= 0 ? frames[Math.min(t, frames.length - 1)].stem : null;
        }

        if (!sessionPath || !camIdx || !stem) {
            return NextResponse.json({error: "sessionPath, camIdx and stem or t required"}, {status: 400});
        }

        const cam = pad2(parseInt(camIdx, 10));
        const maskPath = path.join(sessionPath, "orbbec", `cam${cam}`, "mask", `${stem}.jpg`);
        const data = await fs.readFile(maskPath);
        return new NextResponse(data, {
            status: 200,
            headers: {
                "Content-Type": "image/jpeg",
                "Cache-Control": "no-store",
            },
        });
    } catch (e: any) {
        return NextResponse.json({error: "Mask not found"}, {status: 404});
    }
}