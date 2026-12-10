import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { promises as fs } from "fs";
import { withFileLock, writeFileAtomic } from "@/lib/io/atomic";
import { detectionsAtSteps, sessionTimeline } from "@/lib/fs/timeline";

function detectionsPath(sessionPath: string, camIdx: number, stem: string) {
    const cam = String(camIdx).padStart(2, "0");
    return path.join(sessionPath, "orbbec", `cam${cam}`, "mask", `detections-${stem}.json`);
}

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
    const body = await req.json();
    const sessionPath: string = body?.sessionPath;
    const camIdx: number = Number(body?.camIdx);
    const stem: string = body?.stem;
    const index: number = Number(body?.index);

    if (!sessionPath || isNaN(camIdx) || !stem || isNaN(index)) {
        return NextResponse.json(
            { error: "sessionPath, camIdx, stem, index are required" },
            { status: 400 }
        );
    }

    const fp = detectionsPath(sessionPath, camIdx, stem);

    const arr = await withFileLock(fp, async () => {
        let arr: any[] = [];
        try {
            const buf = await fs.readFile(fp, "utf-8");
            arr = JSON.parse(buf);
            if (!Array.isArray(arr)) arr = [];
        } catch (e: any) {
            // Only a missing file starts empty; an unreadable one must not be overwritten.
            if (e?.code !== "ENOENT") throw e;
            arr = [];
        }

        if (index >= 0 && index < arr.length) {
            arr.splice(index, 1);
        }

        await fs.mkdir(path.dirname(fp), { recursive: true });
        await writeFileAtomic(fp, JSON.stringify(arr, null, 2));
        return arr;
    });
    return NextResponse.json({ detections: detectionsAtSteps(await sessionTimeline(sessionPath), camIdx, arr) });
}