import path from "path";
import { promises as fs } from "fs";
import { colorDirPath } from "@/lib/paths";
import { enumerateCams, listJpgsSorted } from "@/lib/fs/session";

/**
 * Synchronized time steps of a session: frames of different cameras at the same t show the same moment.
 *
 * The steps come from the session's orbbec/multi_sync.info (written by the main repo's
 * SyncUtils.generate_multisync_info) when present, one step per cluster. Otherwise every frame of the camera
 * with the most frames is a step, and each other camera contributes the frame whose timestamp (the file name,
 * in ms) is nearest, if it lies within half a frame period plus 2 ms (the main repo's sync tolerance).
 * A camera without a frame at a step has null there.
 */
export type CamTimeline = {
    /** Color file names sorted by name, as listed in the folder; frame_idx on disk indexes this list. */
    files: string[];
    /** Stem shown at each step, or null. */
    stems: (string | null)[];
    /** Step of each stem that sits on the timeline. */
    stepOf: Map<string, number>;
};

export type Timeline = {
    source: "multi_sync" | "timestamps" | "positions";
    numSteps: number;
    cams: Map<number, CamTimeline>;
};

const stem = (f: string) => f.replace(/\.[^.]+$/, "");

/** Color frame rate from session_metadata.json, as SyncUtils.capture_fps reads it, else 30. */
async function captureFps(sessionPath: string): Promise<number> {
    for (const p of [path.join(sessionPath, "session_metadata.json"), path.join(sessionPath, "orbbec", "session_metadata.json")]) {
        try {
            const meta = JSON.parse(await fs.readFile(p, "utf-8"));
            let fps = meta?.system?.color_fps;
            if (!fps) {
                const profiles = Object.values(meta?.session_metadata?.cam_profiles ?? {}) as any[];
                fps = profiles.find((pr) => pr?.color?.fps)?.color?.fps;
            }
            if (fps) return Number(fps);
        } catch {
            // no metadata here
        }
    }
    return 30;
}

/** Clusters of multi_sync.info as lists of [camIdx, raw timestamp]; native struct layout 'QQI' + n * 'IQQ'. */
function parseMultiSync(buf: Buffer): [number, number][][] {
    const out: [number, number][][] = [];
    let o = 0;
    while (o + 20 <= buf.length) {
        const n = buf.readUInt32LE(o + 16);
        o += 20;
        const members: [number, number][] = [];
        for (let i = 0; i < n && o + 24 <= buf.length; i++, o += 24) {
            members.push([buf.readUInt32LE(o), Number(buf.readBigUInt64LE(o + 8))]);
        }
        out.push(members);
    }
    return out;
}

function buildFromMultiSync(listings: Map<number, string[]>, clusters: [number, number][][]): (string | null)[][] {
    const byTs = new Map<number, Map<number, string>>();
    for (const [cam, files] of listings) byTs.set(cam, new Map(files.map((f) => [Number(stem(f)), stem(f)])));
    const steps: (string | null)[][] = [];
    for (const members of clusters) {
        const row = new Map<number, string>();
        for (const [cam, ts] of members) {
            const s = byTs.get(cam)?.get(ts);
            if (s) row.set(cam, s);
        }
        // Clusters whose frames were all moved away since the file was written leave no step.
        if (row.size) steps.push([...listings.keys()].map((cam) => row.get(cam) ?? null));
    }
    return steps;
}

function buildFromTimestamps(listings: Map<number, string[]>, toleranceMs: number): (string | null)[][] {
    const cams = [...listings.keys()];
    const sorted = cams.map((cam) =>
        listings.get(cam)!.map((f) => ({ ts: Number(stem(f)), stem: stem(f) })).sort((a, b) => a.ts - b.ts)
    );
    const ref = sorted.reduce((best, s, k) => (s.length > sorted[best].length ? k : best), 0);
    const steps: (string | null)[][] = sorted[ref].map(() => cams.map(() => null));
    sorted.forEach((frames, k) => {
        if (k === ref) {
            frames.forEach((f, t) => (steps[t][k] = f.stem));
            return;
        }
        // Nearest frame per reference step, each frame used at most once (by its closest step).
        const usedBy = new Map<number, { t: number; d: number }>();
        let j = 0;
        sorted[ref].forEach(({ ts }, t) => {
            while (j + 1 < frames.length && Math.abs(frames[j + 1].ts - ts) <= Math.abs(frames[j].ts - ts)) j++;
            if (!frames.length) return;
            const d = Math.abs(frames[j].ts - ts);
            if (d > toleranceMs) return;
            const prev = usedBy.get(j);
            if (prev && prev.d <= d) return;
            if (prev) steps[prev.t][k] = null;
            usedBy.set(j, { t, d });
            steps[t][k] = frames[j].stem;
        });
    });
    return steps;
}

const timelineCache: Map<string, { deps: unknown[]; timeline: Timeline }> =
    ((globalThis as any).__annotatorTimelines ??= new Map());

/**
 * Synchronized timeline of a session, rebuilt only when a camera's color listing or multi_sync.info changes.
 */
export async function sessionTimeline(sessionPath: string): Promise<Timeline> {
    const camIdxs = await enumerateCams(sessionPath);
    const listings = new Map<number, string[]>();
    for (const idx of camIdxs) listings.set(idx, await listJpgsSorted(colorDirPath(sessionPath, idx)));

    const syncPath = path.join(sessionPath, "orbbec", "multi_sync.info");
    const syncMtime = await fs.stat(syncPath).then((s) => s.mtimeMs, () => null);
    const deps = [syncMtime, ...camIdxs, ...listings.values()];
    const hit = timelineCache.get(sessionPath);
    if (hit && hit.deps.length === deps.length && hit.deps.every((d, i) => d === deps[i])) return hit.timeline;

    let source: Timeline["source"];
    let steps: (string | null)[][];
    const allFiles = [...listings.values()].flat();
    if (syncMtime != null) {
        source = "multi_sync";
        steps = buildFromMultiSync(listings, parseMultiSync(await fs.readFile(syncPath)));
    } else if (allFiles.every((f) => /^\d+$/.test(stem(f)))) {
        source = "timestamps";
        steps = buildFromTimestamps(listings, 1000 / (2 * (await captureFps(sessionPath))) + 2);
    } else {
        // File names carry no time: fall back to positions in each camera's list.
        source = "positions";
        const n = Math.max(0, ...[...listings.values()].map((l) => l.length));
        steps = Array.from({ length: n }, (_, t) => [...listings.values()].map((l) => (l[t] ? stem(l[t]) : null)));
    }

    const cams = new Map<number, CamTimeline>();
    [...listings.keys()].forEach((cam, k) => {
        const stems = steps.map((row) => row[k]);
        const stepOf = new Map<string, number>();
        stems.forEach((s, t) => s != null && stepOf.set(s, t));
        cams.set(cam, { files: listings.get(cam)!, stems, stepOf });
    });
    const timeline: Timeline = { source, numSteps: steps.length, cams };
    timelineCache.set(sessionPath, { deps, timeline });
    return timeline;
}

/** Stem a camera shows at step t (clamped to the timeline), or null when it has no frame at that moment. */
export function stemAt(tl: Timeline, camIdx: number, t: number): string | null {
    const cam = tl.cams.get(camIdx);
    if (!cam || !tl.numSteps || Number.isNaN(t)) return null;
    return cam.stems[Math.min(Math.max(0, Math.floor(t)), tl.numSteps - 1)];
}

/** Step of a camera-local frame index (frame_idx as stored in detections files), or -1 when it is off the timeline. */
export function stepOfLocal(tl: Timeline, camIdx: number, localIdx: number): number {
    const cam = tl.cams.get(camIdx);
    const f = cam?.files[localIdx];
    return f != null ? cam!.stepOf.get(stem(f)) ?? -1 : -1;
}

/** Camera-local frame index of the frame shown at step t, or -1 when the camera has none. */
export function localOfStep(tl: Timeline, camIdx: number, t: number): number {
    const s = stemAt(tl, camIdx, t);
    return s == null ? -1 : tl.cams.get(camIdx)!.files.findIndex((f) => stem(f) === s);
}

/** Detections as served to the UI: frame_idx turned from camera-local (as stored, default 0) into the time step. */
export function detectionsAtSteps(tl: Timeline, camIdx: number, arr: any[]): any[] {
    return arr.map((it) => ({ ...it, frame_idx: stepOfLocal(tl, camIdx, typeof it?.frame_idx === "number" ? Math.floor(it.frame_idx) : 0) }));
}
