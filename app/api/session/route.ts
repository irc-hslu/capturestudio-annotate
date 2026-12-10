import { NextRequest, NextResponse } from "next/server";
import path from "path";
import { promises as fs } from "fs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type CamSummary = {
    idx: number;
    colorDir: string;
    firstFilename: string | null;
    firstStem: string | null;
    numFrames: number;
    detectionsFile: string | null;
    annotatedT: number[];
};

async function listSortedJpgs(dir: string): Promise<string[]> {
    const files = await fs.readdir(dir);
    return files
        .filter((f) => f.toLowerCase().endsWith(".jpg"))
        .sort((a, b) => a.localeCompare(b));
}

/**
 * Frame indices of a camera that already carry work: the frame_idx of every stored
 * detection and every frame with a saved mask (mask/<stem>.jpg).
 */
async function annotatedFrameIdxs(camDir: string, jpgs: string[], detectionsFile: string | null): Promise<number[]> {
    const out = new Set<number>();
    if (detectionsFile) {
        try {
            const arr = JSON.parse(await fs.readFile(detectionsFile, "utf-8"));
            if (Array.isArray(arr)) {
                for (const it of arr) {
                    const v = it?.frame_idx;
                    out.add(typeof v === "number" ? Math.floor(v) : 0);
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
        if (masks.size) {
            jpgs.forEach((f, i) => {
                if (masks.has(f.replace(/\.[^.]+$/, ""))) out.add(i);
            });
        }
    } catch {
        // no mask dir yet
    }
    return [...out].filter((t) => t >= 0 && t < jpgs.length).sort((a, b) => a - b);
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

    const cams: CamSummary[] = [];
    for (const camName of camDirs) {
        const colorDir = path.join(orbbecDir, camName, "color");
        let jpgs: string[] = [];
        try {
            jpgs = await listSortedJpgs(colorDir);
        } catch {
            jpgs = [];
        }

        const firstFilename = jpgs.length ? jpgs[0] : null;
        const firstStem = firstFilename ? firstFilename.replace(/\.[^.]+$/, "") : null;
        const detectionsFile =
            firstStem != null
                ? path.join(orbbecDir, camName, "mask", `detections-${firstStem}.json`)
                : null;

        cams.push({
            idx: parseInt(camName.replace("cam", ""), 10),
            colorDir,
            firstFilename,
            firstStem,
            numFrames: jpgs.length,
            detectionsFile,
            annotatedT: await annotatedFrameIdxs(path.join(orbbecDir, camName), jpgs, detectionsFile),
        });
    }

    // Minimal payload: only per-camera summary; clients can later query /api/frames for lists.
    return NextResponse.json(
        { cams },
        { headers: { "Cache-Control": "no-store" } }
    );
}