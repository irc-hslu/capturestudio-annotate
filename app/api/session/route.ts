import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { promises as fs } from "fs";
import { listJpgsSorted } from "@/lib/fs/session";
import { sessionTimeline, stepOfLocal, type Timeline } from "@/lib/fs/timeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type CamSummary = {
    idx: number;
    colorDir: string;
    firstFilename: string | null;
    firstStem: string | null;
    numFrames: number;
    recordedFrames: number;
    detectionsFile: string | null;
    annotatedT: number[];
    offTimelineDetections: number;
};

/**
 * Synchronized time steps of a camera that already carry work: the step of every stored
 * detection (its frame_idx is camera-local) and of every frame with a saved mask (mask/<stem>.jpg),
 * plus how many stored detections sit on frames that no time step shows (kept on disk, but not displayed).
 */
async function annotatedFrameIdxs(
    camDir: string,
    camIdx: number,
    tl: Timeline,
    detectionsFile: string | null
): Promise<{ steps: number[]; offTimeline: number }> {
    const out = new Set<number>();
    let offTimeline = 0;
    if (detectionsFile) {
        try {
            const arr = JSON.parse(await fs.readFile(detectionsFile, "utf-8"));
            if (Array.isArray(arr)) {
                for (const it of arr) {
                    const v = it?.frame_idx;
                    const t = stepOfLocal(tl, camIdx, typeof v === "number" ? Math.floor(v) : 0);
                    if (t < 0) offTimeline++;
                    else out.add(t);
                }
            }
        } catch {
            // no detections yet
        }
    }
    try {
        const masks = new Set(
            (await fs.readdir(path.join(camDir, "mask")))
                .filter((f) => f.toLowerCase().endsWith(".jpg"))
                .map((f) => f.replace(/\.[^.]+$/, ""))
        );
        const stepOf = tl.cams.get(camIdx)?.stepOf;
        for (const m of masks) {
            const t = stepOf?.get(m);
            if (t != null) out.add(t);
        }
    } catch {
        // no mask dir yet
    }
    return { steps: [...out].filter((t) => t >= 0 && t < tl.numSteps).sort((a, b) => a - b), offTimeline };
}

export async function POST(req: NextRequest) {
    try {
        return await openSession(req);
    } catch (e: any) {
        const status = e?.code === "ENOENT" || e?.code === "ENOTDIR" ? 404 : 500;
        return NextResponse.json({ error: String(e?.message ?? e) }, { status });
    }
}

async function openSession(req: NextRequest) {
    const body = await req.json();
    const sessionPath: string | undefined = body?.sessionPath;

    if (!sessionPath || typeof sessionPath !== "string") {
        return NextResponse.json({ error: "sessionPath is required" }, { status: 400 });
    }

    const orbbecDir = path.join(sessionPath, "orbbec");

    const entries = await fs.readdir(orbbecDir, { withFileTypes: true });
    const camDirs = entries
        .filter((d) => d.isDirectory() && /^cam\d{2}$/.test(d.name))
        .map((d) => d.name)
        .sort();

    const tl = await sessionTimeline(sessionPath);
    const cams: CamSummary[] = [];
    for (const camName of camDirs) {
        const colorDir = path.join(orbbecDir, camName, "color");
        const jpgs = await listJpgsSorted(colorDir);
        const idx = parseInt(camName.replace("cam", ""), 10);

        const firstFilename = jpgs.length ? jpgs[0] : null;
        const firstStem = firstFilename ? firstFilename.replace(/\.[^.]+$/, "") : null;
        const detectionsFile =
            firstStem != null
                ? path.join(orbbecDir, camName, "mask", `detections-${firstStem}.json`)
                : null;

        const annotated = await annotatedFrameIdxs(path.join(orbbecDir, camName), idx, tl, detectionsFile);
        cams.push({
            idx,
            colorDir,
            firstFilename,
            firstStem,
            // Time steps are synchronized across cameras, so every camera spans the whole timeline.
            numFrames: tl.numSteps,
            recordedFrames: jpgs.length,
            detectionsFile,
            annotatedT: annotated.steps,
            offTimelineDetections: annotated.offTimeline,
        });
    }

    // Minimal payload: only per-camera summary; clients can later query /api/frames for lists.
    return NextResponse.json(
        { cams, maxFrames: tl.numSteps, timeSource: tl.source },
        { headers: { "Cache-Control": "no-store" } }
    );
}